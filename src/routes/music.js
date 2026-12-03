const express = require('express');
const { api, requireAuth, callApi } = require('../services/netease');

const router = express.Router();

// GET /api/search?keywords=...&limit=30&offset=0
router.get('/search', async (req, res) => {
  const keywords = (req.query.keywords || '').trim();
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  if (!keywords) return res.json({ songs: [], hasMore: false });

  try {
    const r = await callApi(api.cloudsearch, { keywords, type: 1, limit, offset });
    const rawSongs = r.body?.result?.songs || [];
    const total = r.body?.result?.songCount || 0;
    const songs = rawSongs.map(s => ({
      id: String(s.id),
      name: s.name,
      artists: (s.ar || []).map(a => a.name).join(' / '),
      album: s.al?.name || '',
      cover: s.al?.picUrl || '',
      dt: s.dt || 0,
    }));
    res.json({ songs, total, hasMore: offset + songs.length < total && songs.length > 0 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/user/playlists
router.get('/user/playlists', requireAuth, async (req, res) => {
  try {
    const authRes = await callApi(api.login_status);
    const uid = authRes.body?.data?.profile?.userId;
    if (!uid) return res.status(401).json({ error: '登录态失效' });

    const r = await callApi(api.user_playlist, { uid, limit: 100, offset: 0 });
    const all = (r.body?.playlist || []).map(p => ({
      id: String(p.id),
      name: p.name,
      cover: p.coverImgUrl || '',
      trackCount: p.trackCount || 0,
      specialType: p.specialType,
      creatorId: String(p.creator?.userId || ''),
    }));

    const liked = all.find(p => p.specialType === 5) || all[0] || null;
    const created = all.filter(p => p.creatorId === String(uid) && (!liked || p.id !== liked.id));
    const subscribed = all.filter(p => p.creatorId !== String(uid));

    res.json({ liked, created, subscribed });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/playlist/tracks?id=...&limit=60&offset=0
router.get('/playlist/tracks', requireAuth, async (req, res) => {
  const id = req.query.id;
  const limit = Math.min(Number(req.query.limit) || 60, 150);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  if (!id) return res.status(400).json({ error: '缺少歌单 id' });

  try {
    const r = await callApi(api.playlist_track_all, { id, limit, offset });
    const songs = (r.body?.songs || []).map(s => ({
      id: String(s.id),
      name: s.name,
      artists: (s.ar || []).map(a => a.name).join(' / '),
      album: s.al?.name || '',
      cover: s.al?.picUrl || '',
    }));
    res.json({ songs, hasMore: songs.length >= limit });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/song/url?id=... (320kbps MP3)
router.get('/song/url', requireAuth, async (req, res) => {
  const id = req.query.id;
  if (!id) return res.status(400).json({ error: '缺少歌曲 id' });

  try {
    const u = await callApi(api.song_url, { id: String(id), br: 320000 });
    const item = u.body?.data?.[0] || {};
    res.json({
      ok: Boolean(item.url),
      url: item.url || '',
      br: item.br || 0,
      type: item.type || '',
      time: item.time || 0,
      freeTrialInfo: item.freeTrialInfo || null,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
