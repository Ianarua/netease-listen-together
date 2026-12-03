const NIMChatroom = require('@yxim/nim-web-sdk/dist/SDK/NIM_Web_Chatroom_nodejs.js');
const { getCookie, callMulti } = require('./netease');

const NIM_APP_KEY = '3a6a3e48f6854dfa4e4464f3bdaec3b4';
const NIM_FALLBACK_ADDRS = ['chatwl01.yunxinfw.com:443', 'chatwl02.yunxinfw.com:443'];

const sseClients = new Set();

const nimState = {
  instance: null,
  chatroomId: '',
  roomId: '',
  connected: false,
  connecting: false,
  cachedAddrs: null,
  idleTimer: null,
};

function broadcastSse(event, payload) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch (e) {
      sseClients.delete(res);
    }
  }
}

function closeNimChatroom() {
  if (nimState.idleTimer) {
    clearTimeout(nimState.idleTimer);
    nimState.idleTimer = null;
  }
  if (nimState.instance) {
    try {
      nimState.instance.destroy();
    } catch (e) {}
    nimState.instance = null;
  }
  nimState.connected = false;
  nimState.connecting = false;
  nimState.chatroomId = '';
  nimState.roomId = '';
  broadcastSse('status', { nimConnected: false });
}

async function getNimAddresses() {
  if (nimState.cachedAddrs) return nimState.cachedAddrs;
  try {
    const r = await fetch(`https://lbs.netease.im/lbs/webconf.jsp?appkey=${NIM_APP_KEY}`);
    const body = await r.json();
    const links = Array.isArray(body?.common?.link) ? body.common.link : [];
    const chat = links.filter(v => typeof v === 'string' && v.includes('chatwl') && v.includes('.'));
    if (chat.length) nimState.cachedAddrs = chat;
  } catch (e) {}
  return nimState.cachedAddrs || NIM_FALLBACK_ADDRS;
}

async function ensureNimChatroom(roomId, chatroomId) {
  if (!getCookie() || !chatroomId) return;
  if (nimState.idleTimer) {
    clearTimeout(nimState.idleTimer);
    nimState.idleTimer = null;
  }
  if (nimState.chatroomId === String(chatroomId) && (nimState.connected || nimState.connecting)) {
    return;
  }

  closeNimChatroom();
  nimState.connecting = true;
  nimState.chatroomId = String(chatroomId);
  nimState.roomId = String(roomId || '');

  try {
    const tk = await callMulti('/api/middle/im/token-and-chatroom-addr/get', {
      bizName: 'music_listenTogether',
      roomId: String(chatroomId),
      appType: '6',
    });
    const d = tk.body?.data || {};
    const account = String(d.accId || d.uid || '');
    const token = String(d.token || '');
    if (!account || !token) {
      nimState.connecting = false;
      broadcastSse('status', { nimConnected: false, reason: 'missing_token' });
      return;
    }

    const addresses = await getNimAddresses();
    const inst = NIMChatroom.getInstance({
      appKey: NIM_APP_KEY,
      account,
      token,
      chatroomId: String(chatroomId),
      chatroomNick: 'web',
      chatroomAvatar: ' ',
      autoconnect: false,
      chatroomAddresses: addresses,
      secure: true,
      debug: false,
      onconnect: () => {
        nimState.connected = true;
        nimState.connecting = false;
        broadcastSse('status', { nimConnected: true, chatroomId: String(chatroomId) });
      },
      ondisconnect: (err) => {
        nimState.connected = false;
        nimState.connecting = false;
        broadcastSse('status', { nimConnected: false, reason: String(err?.message || err || 'disconnected') });
      },
      onerror: (err) => {
        broadcastSse('status', { nimConnected: nimState.connected, error: String(err?.message || err || 'error') });
      },
      onmsgs: (msgs) => {
        if (!Array.isArray(msgs) || !msgs.length) return;
        let hasChat = false;
        let hasRoomChange = false;
        let membersChanged = false;

        for (const m of msgs) {
          let customObj = null;
          if (typeof m?.custom === 'string') {
            try { customObj = JSON.parse(m.custom); } catch (e) {}
          } else if (m?.custom && typeof m.custom === 'object') {
            customObj = m.custom;
          }
          const extType = customObj?.serverExt?.type;
          if (extType === 30005) {
            membersChanged = true;
            continue;
          }
          if (m?.type === 'text' || m?.text) {
            hasChat = true;
          } else {
            hasRoomChange = true;
            hasChat = true;
          }
        }

        broadcastSse('nim', {
          ts: Date.now(),
          count: msgs.length,
          hasChat,
          hasRoomChange,
          membersChanged,
        });
      },
    });
    nimState.instance = inst;
  } catch (e) {
    nimState.connecting = false;
    broadcastSse('status', { nimConnected: false, error: e.message });
  }
}

function attachSseClient(req, res, roomId, chatRoomId) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  sseClients.add(res);
  res.write(
    `event: status\ndata: ${JSON.stringify({
      nimConnected: nimState.connected && nimState.chatroomId === chatRoomId,
    })}\n\n`
  );

  if (chatRoomId) ensureNimChatroom(roomId, chatRoomId);

  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (e) {}
  }, 20000);

  req.on('close', () => {
    clearInterval(ping);
    sseClients.delete(res);
    if (sseClients.size === 0) {
      nimState.idleTimer = setTimeout(() => {
        if (sseClients.size === 0) closeNimChatroom();
      }, 30000);
    }
  });
}

module.exports = {
  closeNimChatroom,
  ensureNimChatroom,
  attachSseClient,
};
