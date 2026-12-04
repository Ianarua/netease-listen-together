const express = require('express');
const {
  api,
  getCookie,
  requireAuth,
  callApi,
  callMulti,
  getCheckToken,
  extractErrMsg,
  isMultiOpOk,
  isRoomExpiredError,
  getSongMetaCached,
  fetchRoomMembers,
  fetchAllWaitSongs,
} = require('../services/netease');
const { closeNimChatroom, attachSseClient } = require('../services/nim');

const router = express.Router();

// GET /api/room/status (supports both MULTI_MATCH_SONG and 2-person rooms)
router.get('/status', requireAuth, async (req, res) => {
  try {
    const [statusRes, multiStatusRes] = await Promise.all([
      callApi(api.listentogether_status).catch(e => ({ body: { error: e.message } })),
      callMulti('/api/listen/together/multi/match/status/get', {}).catch(e => ({ body: { error: e.message } })),
    ]);

    const statusData = statusRes.body?.data || {};
    const multiSnap = multiStatusRes.body?.data?.multiLtRoomSnapshot || null;
    const roomInfo = statusData.roomInfo || multiSnap?.multiRoomInfoDTO || null;
    const roomId = roomInfo?.roomId || multiSnap?.roomId || req.query.roomId || null;
    const roomType = roomInfo?.roomType || (multiSnap ? 'MULTI_MATCH_SONG' : null);
    const isMulti = roomType === 'MULTI_MATCH_SONG' || Boolean(multiSnap?.roomId);

    if (isMulti && roomId) {
      const livePlay = multiSnap?.roomPlaySongInfo?.playSong;
      const liveBizId = livePlay?.songBizId ? String(livePlay.songBizId) : '';

      const [waitData, playedRes, memberData] = await Promise.all([
        fetchAllWaitSongs(roomId, liveBizId),
        callMulti('/api/listen/together/multi/match/played/song/list', {
          roomId,
          sort: 2,
          page: JSON.stringify({ size: 30, cursor: '' }),
        }).catch(e => ({ body: { error: e.message } })),
        fetchRoomMembers(roomId, multiSnap?.multiLtRoomUserAgg),
      ]);

      const playedSongs = (playedRes.body?.data?.songLists || []).map(item => {
        const s = item.songInfo || {};
        return {
          id: String(s.resourceId || ''),
          bizId: String(s.bizId || '0'),
          name: s.title || '',
          artists: Array.isArray(s.artistName) ? s.artistName.join(' / ') : '',
          cover: s.coverUrl || '',
          rcmdNickname: item.nickname || '',
          playing: Boolean(item.playing),
        };
      });

      // Prepend the exact currently playing song from multiSnap so #1 is always live
      if (livePlay?.songId) {
        const liveId = String(livePlay.songId);
        const liveBiz = liveBizId || '0';
        const meta = await getSongMetaCached(liveId);
        const rcmdName = multiSnap?.multiLtRoomUserAgg?.playingSongRcmd?.nickname || '';
        const existingIdx = playedSongs.findIndex(
          x => x.id === liveId && (liveBiz === '0' || x.bizId === liveBiz)
        );
        if (existingIdx !== -1) playedSongs.splice(existingIdx, 1);
        if (meta) {
          playedSongs.unshift({
            id: liveId,
            bizId: liveBiz,
            name: meta.name,
            artists: meta.artists,
            cover: meta.cover,
            rcmdNickname: rcmdName,
            playing: true,
          });
        }
      }

      return res.json({
        inRoom: true,
        isMulti: true,
        roomType: 'MULTI_MATCH_SONG',
        roomId,
        chatRoomId: String(roomInfo?.chatRoomId || multiSnap?.multiRoomInfoDTO?.chatRoomId || ''),
        roomTags: waitData.roomTags,
        onlineCount: memberData.onlineCount,
        onlineUsers: memberData.onlineUsers,
        tracks: waitData.queueSongs,
        playedTracks: playedSongs,
        multiStatusRaw: multiStatusRes.body,
      });
    }

    // Fallback: 2-person Listen Together room
    let tracks = [];
    let playlistData = null;
    if (roomId) {
      const pl = await callApi(api.listentogether_sync_playlist_get, { roomId }).catch(e => ({ body: { error: e.message } }));
      playlistData = pl.body?.data || pl.body;
      const displayIds = (playlistData?.displayList?.ids || playlistData?.displayList || []).map(String).filter(Boolean);
      if (displayIds.length > 0) {
        const detailRes = await callApi(api.song_detail, { ids: displayIds.slice(0, 50).join(',') });
        const songMap = new Map((detailRes.body?.songs || []).map(s => [String(s.id), s]));
        tracks = displayIds.slice(0, 50).map(id => {
          const s = songMap.get(id);
          return s
            ? { id: String(s.id), bizId: '0', name: s.name, artists: (s.ar || []).map(a => a.name).join(' / '), cover: s.al?.picUrl || '' }
            : { id, bizId: '0', name: `歌曲 ${id}`, artists: '', cover: '' };
        });
      }
    }

    res.json({
      inRoom: Boolean(statusData.inRoom && roomId),
      isMulti: false,
      roomType,
      roomId,
      tracks,
      playedTracks: [],
      statusRaw: statusRes.body,
      playlistData,
    });
  } catch (e) {
    res.status(500).json({ error: e.message, detail: e.body || null });
  }
});

// GET /api/room/members?roomId=...
router.get('/members', requireAuth, async (req, res) => {
  const roomId = String(req.query.roomId || '');
  if (!roomId) return res.json({ onlineCount: 0, onlineUsers: [] });
  const data = await fetchRoomMembers(roomId);
  res.json(data);
});

// POST /api/room/add-song
router.post('/add-song', requireAuth, async (req, res) => {
  const { songId, playNow, roomId: manualRoomId } = req.body || {};
  if (!songId) return res.status(400).json({ error: '缺少 songId' });

  try {
    const [authRes, statusRes, multiStatusRes] = await Promise.all([
      callApi(api.login_status),
      callApi(api.listentogether_status).catch(() => ({ body: {} })),
      callMulti('/api/listen/together/multi/match/status/get', {}).catch(() => ({ body: {} })),
    ]);
    const userId = authRes.body?.data?.profile?.userId;
    const statusData = statusRes.body?.data || {};
    const multiSnap = multiStatusRes.body?.data?.multiLtRoomSnapshot || null;
    const roomId = manualRoomId || statusData.roomInfo?.roomId || multiSnap?.roomId;
    const roomType = statusData.roomInfo?.roomType || (multiSnap ? 'MULTI_MATCH_SONG' : null);

    if (!roomId) {
      return res.status(400).json({ error: '当前账号未检测到在任何“一起听”房间内' });
    }

    if (roomType === 'MULTI_MATCH_SONG' || multiSnap) {
      try {
        const checkToken = await getCheckToken();
        const addRes = await callMulti('/api/listen/together/multi/match/song/operate', {
          roomId,
          songId: String(songId),
          bizId: '0',
          operate: 1,
          checkToken,
        });
        const ok = isMultiOpOk(addRes.body);
        return res.json({
          ok,
          isMulti: true,
          message: ok ? '推荐成功' : extractErrMsg(addRes.body, '推荐失败'),
          res: addRes.body,
        });
      } catch (err) {
        return res.json({
          ok: false,
          isMulti: true,
          message: extractErrMsg(err, '该歌曲暂不支持推荐'),
          res: err.body || { error: err.message },
        });
      }
    }

    // 2-person room fallback
    const plRes = await callApi(api.listentogether_sync_playlist_get, { roomId });
    const pl = plRes.body?.data || {};
    const extractIds = val => (Array.isArray(val) ? val.map(String) : val && Array.isArray(val.ids) ? val.ids.map(String) : []);
    const displayList = extractIds(pl.displayList);
    const randomList = extractIds(pl.randomList);
    const sid = String(songId);
    const newDisplay = [sid, ...displayList.filter(x => x !== sid)];
    const newRandom = randomList.length ? [sid, ...randomList.filter(x => x !== sid)] : [...newDisplay];

    let version = 1;
    if (Array.isArray(pl.version) && pl.version.length > 0) {
      const mine = pl.version.find(v => String(v.userId) === String(userId));
      version = (mine ? Number(mine.version) : Number(pl.version[0].version || 0)) + 1;
    } else if (typeof pl.version === 'number') {
      version = pl.version + 1;
    }

    const syncRes = await callApi(api.listentogether_sync_list_command, {
      roomId,
      commandType: 'REPLACE',
      userId,
      version,
      randomList: newRandom.join(','),
      displayList: newDisplay.join(','),
    });

    let playRes = null;
    if (playNow) {
      playRes = await callApi(api.listentogether_play_command, {
        roomId,
        commandType: 'GOTO',
        progress: 0,
        playStatus: 'PLAY',
        formerSongId: displayList[0] || sid,
        targetSongId: sid,
        clientSeq: Date.now(),
      }).catch(e => ({ body: { error: e.message } }));
    }

    res.json({
      ok: syncRes.body?.code === 200,
      message: extractErrMsg(syncRes.body, '操作失败'),
      syncRes: syncRes.body,
      playRes: playRes?.body || null,
    });
  } catch (e) {
    res.status(500).json({ ok: false, message: extractErrMsg(e, '推荐失败'), error: e.message, detail: e.body || null });
  }
});

// POST /api/room/multi-operate (2=顶歌, 3=点赞, 4=切歌, 5=红心, 7=移除)
router.post('/multi-operate', requireAuth, async (req, res) => {
  const { roomId, songId, bizId, operate } = req.body || {};
  if (!roomId || !songId || !operate) return res.status(400).json({ error: '缺少参数' });

  try {
    const checkToken = await getCheckToken();
    const r = await callMulti('/api/listen/together/multi/match/song/operate', {
      roomId,
      songId: String(songId),
      bizId: String(bizId || '0'),
      operate: Number(operate),
      checkToken,
    });
    const ok = isMultiOpOk(r.body);
    res.json({ ok, message: ok ? '操作成功' : extractErrMsg(r.body, '操作失败'), res: r.body });
  } catch (e) {
    res.json({ ok: false, message: extractErrMsg(e, '操作失败'), error: e.message, detail: e.body || null });
  }
});

// GET /api/room/sync?roomId=... (Multi-room heartbeat & playback sync)
router.get('/sync', requireAuth, async (req, res) => {
  const roomId = req.query.roomId;
  if (!roomId) return res.status(400).json({ error: '缺少 roomId' });

  try {
    const hb = await callMulti('/api/listen/together/multi/match/heartbeat', { roomId: String(roomId) });
    const info = hb.body?.data?.roomPlaySongInfo || null;
    const songId = info?.playSong?.songId ? String(info.playSong.songId) : '';
    const bizId = info?.playSong?.songBizId ? String(info.playSong.songBizId) : '0';
    const songMeta = songId ? await getSongMetaCached(songId) : null;
    const nextSongId = info?.firstNextSong?.songId ? String(info.firstNextSong.songId) : '';

    res.json({
      ok: hb.body?.code === 200,
      roomClosed: Boolean(hb.body?.data?.roomInfoDTO?.roomClosed),
      songId,
      bizId,
      nextSongId,
      playedTimeMs: Number(info?.playedTime || 0),
      durationMs: Number(info?.songDuration || 0),
      version: Number(info?.version || 0),
      song: songMeta,
    });
  } catch (e) {
    if (isRoomExpiredError(e)) {
      closeNimChatroom();
      return res.json({ ok: false, roomClosed: true, code: 488, message: e.body?.message || '一起听已失效' });
    }
    res.status(500).json({ error: e.message });
  }
});

// POST /api/room/join (supports full share URL or roomId + inviterUid)
router.post('/join', requireAuth, async (req, res) => {
  let { url, roomId, inviterUid } = req.body || {};
  if (url && typeof url === 'string') {
    try {
      const m = url.match(/https?:\/\/[^\s]+/);
      const parsed = new URL(m ? m[0] : url.trim());
      roomId = roomId || parsed.searchParams.get('roomId') || '';
      inviterUid = inviterUid || parsed.searchParams.get('inviterUid') || parsed.searchParams.get('inviterId') || '';
    } catch (e) {}
  }
  if (!roomId || !inviterUid) {
    return res.status(400).json({ error: '请粘贴包含 roomId 和 inviterUid 的完整邀请链接' });
  }

  try {
    const checkToken = await getCheckToken();
    const r = await callMulti('/api/listen/together/multi/match/ack', {
      roomId: String(roomId).trim(),
      inviterUid: String(inviterUid).trim(),
      agree: true,
      checkToken,
    });
    const ok = r.body?.code === 200 && r.body?.data?.success !== false;
    res.json({
      ok,
      message: ok ? '加入成功' : extractErrMsg(r.body, '加入房间失败'),
      roomId,
      inviterUid,
      res: r.body,
    });
  } catch (e) {
    res.json({ ok: false, error: extractErrMsg(e, '加入房间失败'), message: extractErrMsg(e, '加入房间失败'), detail: e.body || null });
  }
});

// POST /api/room/leave
router.post('/leave', requireAuth, async (req, res) => {
  const { roomId } = req.body || {};
  if (!roomId) return res.status(400).json({ error: '当前不在房间内' });

  try {
    closeNimChatroom();
    const r = await callMulti('/api/listen/together/multi/match/exit', {
      roomId: String(roomId),
      exitType: 'NORMAL_END',
    });
    res.json({ ok: r.body?.code === 200, res: r.body });
  } catch (e) {
    res.status(500).json({ error: e.message, detail: e.body || null });
  }
});

// GET /api/room/events (SSE stream bridged from NIM chatroom WebSocket)
router.get('/events', (req, res) => {
  if (!getCookie()) return res.status(401).end();
  const roomId = String(req.query.roomId || '');
  const chatRoomId = String(req.query.chatRoomId || '');
  attachSseClient(req, res, roomId, chatRoomId);
});

// POST /api/room/play-song (2-person room switch track)
router.post('/play-song', requireAuth, async (req, res) => {
  const { targetSongId, formerSongId, roomId: manualRoomId } = req.body || {};
  try {
    const statusRes = await callApi(api.listentogether_status);
    const roomId = manualRoomId || statusRes.body?.data?.roomInfo?.roomId;
    if (!roomId) return res.status(400).json({ error: '未检测到房间' });

    const r = await callApi(api.listentogether_play_command, {
      roomId,
      commandType: 'GOTO',
      progress: 0,
      playStatus: 'PLAY',
      formerSongId: String(formerSongId || targetSongId),
      targetSongId: String(targetSongId),
      clientSeq: Date.now(),
    });
    res.json({ ok: r.body?.code === 200, res: r.body });
  } catch (e) {
    res.status(500).json({ error: e.message, detail: e.body || null });
  }
});

module.exports = router;
