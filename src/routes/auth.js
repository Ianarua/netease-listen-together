const express = require('express');
const { api, getCookie, setCookie, callApi } = require('../services/netease');
const { closeNimChatroom } = require('../services/nim');

const router = express.Router();

// GET /api/auth/status
router.get('/status', async (req, res) => {
  if (!getCookie()) return res.json({ loggedIn: false });
  try {
    const r = await callApi(api.login_status);
    const profile = r.body?.data?.profile;
    if (profile && profile.userId) {
      return res.json({
        loggedIn: true,
        userId: profile.userId,
        nickname: profile.nickname,
        avatarUrl: profile.avatarUrl,
      });
    }
    return res.json({ loggedIn: false });
  } catch (e) {
    return res.json({ loggedIn: false, error: e.message });
  }
});

// GET /api/auth/qr
router.get('/qr', async (req, res) => {
  try {
    const keyRes = await api.login_qr_key({});
    const unikey = keyRes.body?.data?.unikey;
    const qrRes = await api.login_qr_create({ key: unikey, qrimg: true });
    res.json({ unikey, qrimg: qrRes.body?.data?.qrimg, qrurl: qrRes.body?.data?.qrurl });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/auth/qr/check
router.get('/qr/check', async (req, res) => {
  try {
    const r = await api.login_qr_check({ key: req.query.key });
    const code = r.body?.code;
    if (code === 803 && r.body?.cookie) {
      setCookie(r.body.cookie);
    }
    res.json({ code, message: r.body?.message });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  closeNimChatroom();
  setCookie('');
  res.json({ ok: true });
});

module.exports = router;
