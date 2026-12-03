const express = require('express');
const { requireAuth, callMulti, extractErrMsg, isRoomExpiredError } = require('../services/netease');
const { closeNimChatroom } = require('../services/nim');

const router = express.Router();

// GET /api/room/chat?roomId=...
router.get('/room/chat', requireAuth, async (req, res) => {
  const roomId = req.query.roomId;
  if (!roomId) return res.json({ messages: [] });

  try {
    const r = await callMulti('/api/listen/together/multi/match/msg/history', {
      roomId: String(roomId),
      direction: 0,
      page: JSON.stringify({ size: 40 }),
    });
    const records = r.body?.data?.records || [];
    const messages = records.map(m => {
      const body = m.imChatRoomMsgBody || {};
      const richText = Array.isArray(body.msgRichText?.contentTextList)
        ? body.msgRichText.contentTextList.map(seg => seg.text || '').join('')
        : '';
      const emoji = body.emoji || m.emoji || null;
      return {
        sendUid: String(m.sendUid || ''),
        nickname: m.nickname || '',
        avatarUrl: m.avatarUrl || '',
        sendTime: m.sendTime || 0,
        msgType: m.msgType,
        text: body.text || body.mainStateText || richText || '',
        emojiUrl: emoji?.emojiImgUrl || '',
        emojiName: emoji?.emojiName || emoji?.name || '',
      };
    });
    res.json({ messages });
  } catch (e) {
    if (isRoomExpiredError(e)) {
      closeNimChatroom();
      return res.json({ messages: [], roomClosed: true });
    }
    res.status(500).json({ error: e.message });
  }
});

// POST /api/room/chat/send (text & official emoji stickers)
router.post('/room/chat/send', requireAuth, async (req, res) => {
  const { roomId, chatRoomId, text, emoji } = req.body || {};
  const cleanText = String(text || (emoji ? (emoji.emojiName || '[表情]') : '')).trim();
  if (!roomId || !chatRoomId || (!cleanText && !emoji)) {
    return res.status(400).json({ ok: false, message: '缺少房间信息或消息内容' });
  }

  try {
    const extObj = {
      bizType: 'listenTogether',
      ltType: 'MULTI_MATCH_SONG',
      roomId: String(roomId),
    };
    if (emoji && emoji.emojiImgUrl) {
      extObj.emoji = {
        emojiId: Number(emoji.emojiId || 0),
        emojiGroupId: Number(emoji.emojiGroupId || 0),
        emojiImgUrl: String(emoji.emojiImgUrl),
        emojiName: String(emoji.emojiName || ''),
        width: Number(emoji.width || 300),
        height: Number(emoji.height || 300),
        format: String(emoji.format || 'png'),
      };
    }

    const r = await callMulti('/api/middle/im/chatroom/send', {
      chatroomId: String(chatRoomId),
      msgType: 0,
      clientExt: JSON.stringify(extObj),
      msgBody: JSON.stringify({ msg: cleanText || '[表情]', msgType: 0 }),
    });
    const ok = r.body?.code === 200;
    const codeMsg = r.body?.code === 405
      ? '发送太频繁啦，稍等几秒再试'
      : (r.body?.code === 407 ? '消息内容被网易云拦截，请修改后再发' : '');

    res.json({
      ok,
      message: ok ? '发送成功' : (codeMsg || extractErrMsg(r.body, '发送失败')),
      res: r.body,
    });
  } catch (e) {
    const code = e.body?.code || e.status;
    const codeMsg = code === 405
      ? '发送太频繁啦，稍等几秒再试'
      : (code === 407 ? '消息内容被网易云拦截，请修改后再发' : '');

    res.json({
      ok: false,
      message: codeMsg || extractErrMsg(e, '发送失败'),
      error: e.message,
      detail: e.body || null,
    });
  }
});

// GET /api/emoji/groups
router.get('/emoji/groups', requireAuth, async (req, res) => {
  try {
    const r = await callMulti('/api/social/emoji/groups', { resourceType: 3 });
    const groups = (r.body?.data?.emojiGroups || []).map(g => ({
      id: String(g.id),
      name: g.name || '表情',
      edit: Boolean(g.edit),
    }));
    res.json({ groups });
  } catch (e) {
    res.status(500).json({ error: e.message, groups: [] });
  }
});

// GET /api/emoji/group?id=...&cursor=...
router.get('/emoji/group', requireAuth, async (req, res) => {
  const id = req.query.id;
  const cursor = String(req.query.cursor || '');
  if (!id) return res.status(400).json({ error: '缺少分组 id', emojis: [] });

  try {
    const r = await callMulti('/api/social/emoji/groups/detail/page', {
      emojiGroupId: Number(id) || id,
      cursor,
      size: 30,
    });
    const d = r.body?.data || {};
    const emojis = (d.emojis || [])
      .map(e => ({
        emojiId: e.emojiId || 0,
        emojiGroupId: e.emojiGroupId || Number(id) || 0,
        emojiName: e.emojiName || e.name || '',
        emojiImgUrl: e.emojiImgUrl || '',
        width: e.width || 300,
        height: e.height || 300,
        format: e.format || 'png',
      }))
      .filter(e => e.emojiImgUrl);

    res.json({
      emojis,
      hasMore: Boolean(d.page?.more),
      cursor: d.page?.cursor ? String(d.page.cursor) : '',
    });
  } catch (e) {
    res.status(500).json({ error: e.message, emojis: [], hasMore: false, cursor: '' });
  }
});

module.exports = router;
