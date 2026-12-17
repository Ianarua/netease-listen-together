const fs = require('fs');
const os = require('os');
const path = require('path');

// @neteasecloudmusicapienhanced/api/util/request.js reads os.tmpdir()/anonymous_token synchronously on require
const anonTokenPath = path.resolve(os.tmpdir(), 'anonymous_token');
if (!fs.existsSync(anonTokenPath)) {
  fs.writeFileSync(anonTokenPath, '', 'utf8');
}

const request = require('@neteasecloudmusicapienhanced/api/util/request');
const createOption = require('@neteasecloudmusicapienhanced/api/util/option');

let _api = null;
function getApi() {
  if (!_api) _api = require('@neteasecloudmusicapienhanced/api');
  return _api;
}
const api = new Proxy({}, {
  get(_, prop) {
    return getApi()[prop];
  },
});

const COOKIE_FILE = path.join(__dirname, '..', '..', '.cookie.txt');

let cachedCookie = fs.existsSync(COOKIE_FILE)
  ? fs.readFileSync(COOKIE_FILE, 'utf8').trim()
  : '';

const songMetaCache = new Map();

function getCookie() {
  return cachedCookie;
}

function setCookie(cookie) {
  cachedCookie = (cookie || '').trim();
  if (cachedCookie) {
    fs.writeFileSync(COOKIE_FILE, cachedCookie, 'utf8');
  } else if (fs.existsSync(COOKIE_FILE)) {
    fs.unlinkSync(COOKIE_FILE);
  }
}

function requireAuth(req, res, next) {
  if (!cachedCookie) {
    return res.status(401).json({ error: '请先扫码登录' });
  }
  next();
}

async function callApi(fn, params = {}) {
  return fn({ ...params, cookie: cachedCookie });
}

async function callMulti(endpoint, data = {}) {
  return request(endpoint, data, createOption({ cookie: cachedCookie }, 'eapi'));
}

async function getCheckToken() {
  try {
    const r = await callApi(api.register_checktoken_v3, {});
    return String(r.body?.token || r.body?.data?.token || '');
  } catch (e) {
    return '';
  }
}

function extractErrMsg(errOrBody, fallback = '操作失败') {
  if (!errOrBody) return fallback;
  const body = errOrBody.body || errOrBody;
  return (
    body?.data?.failedMsg ||
    body?.message ||
    body?.msg ||
    body?.data?.message ||
    errOrBody.message ||
    fallback
  );
}

function isMultiOpOk(body) {
  return body?.code === 200 && body?.data?.result !== false;
}

function isRoomExpiredError(err) {
  return err?.status === 488 || err?.body?.code === 488;
}

async function getSongMetaCached(songId) {
  const sid = String(songId || '');
  if (!sid) return null;
  if (songMetaCache.has(sid)) return songMetaCache.get(sid);

  const d = await callApi(api.song_detail, { ids: sid }).catch(() => null);
  const s = d?.body?.songs?.[0];
  if (!s) return null;

  const meta = {
    id: sid,
    name: s.name || '',
    artists: (s.ar || []).map(a => a.name).join(' / '),
    cover: s.al?.picUrl || '',
  };
  songMetaCache.set(sid, meta);
  return meta;
}

/**
 * Fetch complete online member list for a MULTI_MATCH_SONG room.
 * Falls back to status snapshot preview users if the full list endpoint fails.
 */
async function fetchRoomMembers(roomId, fallbackAgg = null) {
  try {
    const r = await callMulti('/api/listen/together/multi/match/room/user/list', {
      roomId: String(roomId),
      page: JSON.stringify({ size: 100, cursor: '' }),
    });
    const d = r.body?.data || {};
    const list = (d.multiLtRoomUserDTOList || [])
      .filter(u => !u.leave)
      .map(u => ({
        uid: String(u.userId || u.uid || ''),
        nickname: u.nickname || '',
        avatar: u.avatarUrl || u.avatar || '',
      }));
    if (list.length) {
      const onlineCount = Number.isInteger(d.totalUserNum) ? d.totalUserNum : list.length;
      return { onlineCount, onlineUsers: list };
    }
  } catch (e) {}

  const fallbackUsers = (fallbackAgg?.onlineUserInfos || []).map(u => ({
    uid: String(u.uid || ''),
    nickname: u.nickname || '',
    avatar: u.avatar || '',
  }));
  const fallbackCount = Number.isInteger(fallbackAgg?.onlineNums)
    ? fallbackAgg.onlineNums
    : fallbackUsers.length;
  return { onlineCount: fallbackCount, onlineUsers: fallbackUsers };
}

/**
 * Fetch up to 5 pages (150 tracks) of the multi-room waiting queue,
 * excluding the currently playing entry by bizId.
 */
async function fetchAllWaitSongs(roomId, liveBizId = '') {
  const all = [];
  const seenBiz = new Set();
  let roomTags = [];
  let cursor = '';

  for (let pageIdx = 0; pageIdx < 5; pageIdx++) {
    const r = await callMulti('/api/listen/together/multi/match/wait/song/list', {
      roomId: String(roomId),
      page: JSON.stringify({ size: 30, cursor }),
    }).catch(() => null);
    const d = r?.body?.data;
    if (!d) break;
    if (pageIdx === 0 && Array.isArray(d.roomTagList)) roomTags = d.roomTagList;

    for (const item of d.songLists || []) {
      const s = item.songInfo || {};
      const bizId = String(s.bizId || '0');
      if (liveBizId && liveBizId !== '0' && bizId === liveBizId) continue;
      if (bizId !== '0' && seenBiz.has(bizId)) continue;
      if (bizId !== '0') seenBiz.add(bizId);

      all.push({
        id: String(s.resourceId || ''),
        bizId,
        name: s.title || '',
        artists: Array.isArray(s.artistName) ? s.artistName.join(' / ') : '',
        cover: s.coverUrl || '',
        rcmdNickname: item.nickname || '',
        selfRcmd: Boolean(item.selfRcmd),
        upCnt: s.upCnt || 0,
        uped: Boolean(item.uped || s.uped),
      });
    }

    const nextCursor = d.page?.cursor ? String(d.page.cursor) : '';
    if (!d.page?.more || !nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  return { queueSongs: all, roomTags };
}

module.exports = {
  api,
  getCookie,
  setCookie,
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
};
