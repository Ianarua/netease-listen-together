let qrTimer = null;
let chatTimer = null;
let syncTimer = null;
let progressTimer = null;
let sseSource = null;
let nimConnected = false;
let nimRefreshDebounce = null;
let currentUserId = '';
let currentRoomId = '';
let currentChatRoomId = '';
let currentIsMulti = false;
let currentFirstSongId = '';
let currentPlayingTrack = null;
let lastChatKey = '';
let lastChatTime = 0;
let lastRoomListKey = '';
let lastMembersKey = '';
let pcPlayEnabled = false;
let loadedSongKey = '';
let loadingSongKey = '';
let loadingStartedAt = 0;
let finishedSongKey = '';
let syncReqSeq = 0;
let loadReqSeq = 0;
let lastNextSongId = '';
let lastSyncVersion = -1;
let lastSyncDurationMs = 0;
let switchSyncTimer = null;
let switchSyncRetries = 0;
let lastManualRefreshAt = 0;
let lastManualSyncAt = 0;
let lastEmojiSendAt = 0;
const MANUAL_COOLDOWN_MS = 3000;
const emojiState = { loaded: false, groups: [], activeGroupId: '', cache: new Map() };
let membersExpanded = false;
let playedCollapsed = false;
let lastNonZeroVol = 0.45;
const songUrlCache = new Map();
let activeTab = 'liked';
let userPlaylists = { liked: null, created: [], subscribed: [] };
let likedState = { songs: [], offset: 0, hasMore: true, loading: false, initialized: false };
let openedPlaylist = null; // { id, name, songs: [], offset: 0, hasMore: true, loading: false }
let searchState = { kw: '', songs: [], offset: 0, hasMore: false, loading: false };
const PAGE_SIZE = 60;
const SEARCH_SIZE = 30;

function showToast(msg, isErr = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('err', Boolean(isErr));
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), isErr ? 3600 : 2400);
}

function toggleLog() {
  document.getElementById('logBox').classList.toggle('hidden');
}

function setLog(obj) {
  document.getElementById('debugLog').textContent = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
}

async function checkAuth() {
  const r = await fetch('/api/auth/status').then(r => r.json());
  if (r.loggedIn) {
    clearInterval(qrTimer);
    document.getElementById('loginView').classList.add('hidden');
    document.getElementById('mainView').classList.remove('hidden');
    document.getElementById('userBox').classList.remove('hidden');
    document.getElementById('userName').textContent = r.nickname;
    document.getElementById('userAvatar').src = r.avatarUrl || '';
    currentUserId = String(r.userId || '');
    refreshRoom();
    loadPlaylists();
  } else {
    document.getElementById('loginView').classList.remove('hidden');
    document.getElementById('mainView').classList.add('hidden');
    document.getElementById('userBox').classList.add('hidden');
    initQr();
  }
}

async function initQr() {
  clearInterval(qrTimer);
  document.getElementById('qrStatus').textContent = '请用手机网易云音乐 App 扫码';
  const data = await fetch('/api/auth/qr').then(r => r.json());
  document.getElementById('qrImg').src = data.qrimg;
  qrTimer = setInterval(async () => {
    const chk = await fetch('/api/auth/qr/check?key=' + encodeURIComponent(data.unikey)).then(r => r.json());
    if (chk.code === 800) {
      document.getElementById('qrStatus').textContent = '二维码已过期，请点击刷新';
      clearInterval(qrTimer);
    } else if (chk.code === 802) {
      document.getElementById('qrStatus').textContent = '已扫码，请在手机上确认登录...';
    } else if (chk.code === 803) {
      document.getElementById('qrStatus').textContent = '登录成功！';
      clearInterval(qrTimer);
      checkAuth();
    }
  }, 2000);
}

async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  location.reload();
}

async function loadPlaylists() {
  const data = await fetch('/api/user/playlists').then(r => r.json());
  userPlaylists = data;
  likedState = { songs: [], offset: 0, hasMore: Boolean(data.liked?.id), loading: false, initialized: false };
  if (data.liked?.id) {
    await loadMoreLiked();
  } else {
    likedState.initialized = true;
    likedState.hasMore = false;
    renderLeftTab();
  }
}

async function loadMoreLiked() {
  if (!userPlaylists.liked?.id || likedState.loading || !likedState.hasMore) return;
  likedState.loading = true;
  updateFooterStatus('正在加载更多...');
  try {
    const tr = await fetch(`/api/playlist/tracks?id=${encodeURIComponent(userPlaylists.liked.id)}&limit=${PAGE_SIZE}&offset=${likedState.offset}`).then(r => r.json());
    const batch = tr.songs || [];
    likedState.songs.push(...batch);
    likedState.offset += batch.length;
    likedState.hasMore = Boolean(tr.hasMore) && batch.length > 0;
    likedState.initialized = true;
  } finally {
    likedState.loading = false;
    if (activeTab === 'liked') renderLeftTab(true);
  }
}

function switchTab(tab) {
  activeTab = tab;
  openedPlaylist = null;
  document.querySelectorAll('.tab').forEach(el => el.classList.remove('active'));
  document.getElementById('tab-' + tab)?.classList.add('active');
  document.getElementById('leftList').scrollTop = 0;
  renderLeftTab();
}

function backToPlaylists() {
  openedPlaylist = null;
  document.getElementById('leftList').scrollTop = 0;
  renderLeftTab();
}

async function openPlaylist(id, name) {
  openedPlaylist = { id, name, songs: [], offset: 0, hasMore: true, loading: false };
  document.getElementById('playlistNav').classList.remove('hidden');
  document.getElementById('playlistNavTitle').textContent = name;
  const left = document.getElementById('leftList');
  left.scrollTop = 0;
  left.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:24px 0;text-align:center;">正在加载歌单歌曲...</div>';
  await loadMorePlaylist();
}

async function loadMorePlaylist() {
  if (!openedPlaylist || openedPlaylist.loading || !openedPlaylist.hasMore) return;
  const targetId = openedPlaylist.id;
  openedPlaylist.loading = true;
  updateFooterStatus('正在加载更多...');
  try {
    const tr = await fetch(`/api/playlist/tracks?id=${encodeURIComponent(targetId)}&limit=${PAGE_SIZE}&offset=${openedPlaylist.offset}`).then(r => r.json());
    if (!openedPlaylist || openedPlaylist.id !== targetId) return;
    const batch = tr.songs || [];
    openedPlaylist.songs.push(...batch);
    openedPlaylist.offset += batch.length;
    openedPlaylist.hasMore = Boolean(tr.hasMore) && batch.length > 0;
  } finally {
    if (openedPlaylist && openedPlaylist.id === targetId) {
      openedPlaylist.loading = false;
      renderLeftTab(true);
    }
  }
}

function updateFooterStatus(text) {
  const f = document.getElementById('listFooter');
  if (f) f.textContent = text;
}

function renderSongsHtml(songs, state) {
  if (!songs.length) {
    return '<div style="color:var(--muted);font-size:13px;padding:24px 0;text-align:center;">这里还没有歌曲</div>';
  }
  const rows = songs.map(s => `
    <div class="song-item">
      <img class="cover" src="${s.cover ? s.cover + '?param=80y80' : ''}" loading="lazy" alt="" />
      <div class="song-meta">
        <div class="song-name">${esc(s.name)}</div>
        <div class="song-sub">${esc(s.artists)}${s.album ? ' · ' + esc(s.album) : ''}</div>
      </div>
      <div class="actions">
        <button class="btn btn-sm btn-primary" onclick="addSong('${s.id}', false)">推荐</button>
        ${currentIsMulti ? '' : `<button class="btn btn-sm" onclick="addSong('${s.id}', true)">切歌</button>`}
      </div>
    </div>
  `).join('');
  const footerText = state.loading
    ? '正在加载更多...'
    : (state.hasMore ? `已加载 ${songs.length} 首 · 继续下滑加载更多` : `已全部加载完（共 ${songs.length} 首）`);
  return rows + `<div id="listFooter" style="color:var(--muted);font-size:12px;text-align:center;padding:12px 0;">${footerText}</div>`;
}

function renderLeftTab(preserveScroll = false) {
  const left = document.getElementById('leftList');
  const prevScroll = preserveScroll ? left.scrollTop : 0;
  const nav = document.getElementById('playlistNav');

  if (activeTab === 'search') {
    nav.classList.add('hidden');
    left.innerHTML = renderSongsHtml(searchState.songs, searchState);
    if (preserveScroll) left.scrollTop = prevScroll;
    return;
  }

  if (activeTab === 'liked') {
    nav.classList.add('hidden');
    if (!likedState.initialized) {
      left.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:24px 0;text-align:center;">正在加载我喜欢的音乐...</div>';
      return;
    }
    left.innerHTML = renderSongsHtml(likedState.songs, likedState);
    if (preserveScroll) left.scrollTop = prevScroll;
    return;
  }

  if (openedPlaylist) {
    nav.classList.remove('hidden');
    document.getElementById('playlistNavTitle').textContent = openedPlaylist.name;
    left.innerHTML = renderSongsHtml(openedPlaylist.songs, openedPlaylist);
    if (preserveScroll) left.scrollTop = prevScroll;
    return;
  }

  nav.classList.add('hidden');
  const pls = activeTab === 'created' ? (userPlaylists.created || []) : (userPlaylists.subscribed || []);
  if (!pls.length) {
    left.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:24px 0;text-align:center;">暂无歌单</div>';
    return;
  }
  left.innerHTML = pls.map(p => `
    <div class="song-item clickable" onclick="openPlaylist('${p.id}', '${escAttr(p.name)}')">
      <img class="cover" src="${p.cover ? p.cover + '?param=100y100' : ''}" loading="lazy" alt="" />
      <div class="song-meta">
        <div class="song-name">${esc(p.name)}</div>
        <div class="song-sub">${p.trackCount} 首歌曲</div>
      </div>
      <div class="actions" style="color:var(--muted);font-size:12px;">打开 ›</div>
    </div>
  `).join('');
}

async function searchSongs() {
  const kw = document.getElementById('kwInput').value.trim();
  if (!kw) return;
  document.getElementById('tab-search').classList.remove('hidden');
  activeTab = 'search';
  openedPlaylist = null;
  document.querySelectorAll('.tab').forEach(el => el.classList.remove('active'));
  document.getElementById('tab-search').classList.add('active');
  document.getElementById('playlistNav').classList.add('hidden');

  searchState = { kw, songs: [], offset: 0, hasMore: true, loading: false };
  const left = document.getElementById('leftList');
  left.scrollTop = 0;
  left.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:24px 0;text-align:center;">搜索中...</div>';
  await loadMoreSearch();
}

async function loadMoreSearch() {
  if (!searchState.kw || searchState.loading || !searchState.hasMore) return;
  const kw = searchState.kw;
  searchState.loading = true;
  updateFooterStatus('正在加载更多...');
  try {
    const data = await fetch(`/api/search?keywords=${encodeURIComponent(kw)}&limit=${SEARCH_SIZE}&offset=${searchState.offset}`).then(r => r.json());
    if (searchState.kw !== kw) return;
    const batch = data.songs || [];
    searchState.songs.push(...batch);
    searchState.offset += batch.length;
    searchState.hasMore = Boolean(data.hasMore) && batch.length > 0;
  } finally {
    if (searchState.kw === kw) {
      searchState.loading = false;
      if (activeTab === 'search') renderLeftTab(true);
    }
  }
}

document.getElementById('leftList').addEventListener('scroll', (e) => {
  const el = e.target;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 140) {
    if (activeTab === 'liked') loadMoreLiked();
    else if (activeTab === 'search') loadMoreSearch();
    else if (openedPlaylist) loadMorePlaylist();
  }
});

async function manualRefreshRoom() {
  const now = Date.now();
  const left = MANUAL_COOLDOWN_MS - (now - lastManualRefreshAt);
  if (left > 0) {
    showToast(`刷新太快啦，${Math.ceil(left / 1000)} 秒后再试~`);
    return;
  }
  lastManualRefreshAt = now;
  const btn = document.getElementById('refreshRoomBtn');
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '刷新中...';
  try {
    await refreshRoom();
    showToast('✅ 房间状态已刷新');
  } catch (e) {
    showToast('❌ 刷新房间失败', true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

async function manualSyncPlayback() {
  if (!currentRoomId || !currentIsMulti) {
    showToast('当前未在多人一起听房间内');
    return;
  }
  const now = Date.now();
  const left = MANUAL_COOLDOWN_MS - (now - lastManualSyncAt);
  if (left > 0) {
    showToast(`同步太快啦，${Math.ceil(left / 1000)} 秒后再试~`);
    return;
  }
  lastManualSyncAt = now;
  const btn = document.getElementById('syncBtn');
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⟳ 同步中...';
  try {
    await syncPlayback(true);
    showToast('✅ 已对齐房间进度');
  } catch (e) {
    showToast('❌ 同步进度失败', true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

async function refreshRoom(skipSync = false) {
  const data = await fetch('/api/room/status').then(r => r.json());
  setLog(data);
  const dot = document.getElementById('roomDot');
  const badge = document.getElementById('roomBadge');
  const roomIdText = document.getElementById('roomIdText');
  const list = document.getElementById('roomList');

  currentRoomId = data.roomId || '';
  currentChatRoomId = data.chatRoomId || '';
  currentIsMulti = Boolean(data.isMulti);
  currentPlayingTrack = (data.playedTracks || []).find(t => t.playing) || (data.playedTracks || [])[0] || null;

  if (currentIsMulti && currentRoomId) {
    refreshChat();
    if (!skipSync) syncPlayback(false);
    connectRoomSse(currentRoomId, currentChatRoomId);
    setupRoomTimers();
  } else {
    disconnectRoomSse();
    if (chatTimer) { clearInterval(chatTimer); chatTimer = null; }
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  }

  const leaveBtn = document.getElementById('leaveRoomBtn');
  const joinCard = document.getElementById('joinRoomCard');
  const membersBox = document.getElementById('membersBox');
  const membersSummary = document.getElementById('membersSummary');
  const membersList = document.getElementById('membersList');

  if (data.inRoom && data.roomId) {
    dot.classList.add('on');
    badge.className = 'badge ok';
    badge.textContent = data.isMulti
      ? (nimConnected ? '多人一起听 · 实时长连接' : '多人一起听 · 已连接')
      : '双人一起听 · 已连接';
    roomIdText.textContent = (data.roomTags?.length ? data.roomTags.join(' / ') : '');
    leaveBtn.classList.remove('hidden');
    joinCard.classList.add('hidden');
    renderMembers(data.onlineUsers || [], data.onlineCount);
  } else {
    dot.classList.remove('on');
    badge.className = 'badge warn';
    badge.textContent = '未在房间中';
    roomIdText.textContent = '';
    leaveBtn.classList.add('hidden');
    membersBox.classList.add('hidden');
    joinCard.classList.remove('hidden');
    resetPlayerBar();
  }

  const tracks = data.tracks || [];
  const played = data.playedTracks || [];
  currentFirstSongId = tracks[0]?.id || '';

  if (!tracks.length && !played.length) {
    if (lastRoomListKey !== 'empty') {
      lastRoomListKey = 'empty';
      list.innerHTML = '<div style="color:var(--muted);font-size:13px;padding:24px 0;text-align:center;">暂无房间歌单（请先在手机端进入一起听房间，再点刷新）</div>';
    }
    return;
  }

  const roomKey = JSON.stringify([
    played.map(t => [t.id, t.bizId, t.playing]),
    tracks.map(t => [t.id, t.bizId, t.upCnt, t.selfRcmd]),
  ]);
  if (roomKey === lastRoomListKey) return;
  lastRoomListKey = roomKey;
  const prevRoomScroll = list.scrollTop;
  const prevPlayedScroll = document.getElementById('playedScrollBox')?.scrollTop || 0;

  let html = '';
  if (played.length) {
    html += `<div class="played-panel">`;
    html += `<div class="played-header" onclick="togglePlayed()">`;
    html += `<span>🎧 当前 / 最近播放（${played.length}）</span>`;
    html += `<span id="playedArrow">${playedCollapsed ? '展开 ▾' : '收起 ▴'}</span>`;
    html += `</div>`;
    html += `<div class="played-scroll-box ${playedCollapsed ? 'hidden' : ''}" id="playedScrollBox">`;
    html += played.map(t => `
      <div class="song-item ${t.playing ? 'is-playing' : ''}">
        <img class="cover" src="${t.cover ? t.cover + '?param=64y64' : ''}" loading="lazy" alt="" />
        <div class="song-meta">
          <div class="song-name"><span class="played-tag ${t.playing ? 'now' : 'past'}">${t.playing ? '播放中' : '已播'}</span>${esc(t.name)}</div>
          <div class="song-sub">${esc(t.artists)}${t.rcmdNickname ? ' · 推荐: ' + esc(t.rcmdNickname) : ''}</div>
        </div>
        ${t.playing ? `
        <div class="actions">
          <button class="btn btn-sm" onclick="multiOp('${t.id}','${t.bizId}',3)">赞</button>
          <button class="btn btn-sm" onclick="multiOp('${t.id}','${t.bizId}',4)">切歌</button>
        </div>` : ''}
      </div>
    `).join('');
    html += `</div></div>`;
  }

  html += `<div class="queue-section-label">待播队列（${tracks.length}）</div>`;
  if (tracks.length) {
    html += tracks.map(t => `
      <div class="song-item">
        <img class="cover" src="${t.cover ? t.cover + '?param=80y80' : ''}" loading="lazy" alt="" />
        <div class="song-meta">
          <div class="song-name">${esc(t.name)}</div>
          <div class="song-sub">${esc(t.artists)}${t.rcmdNickname ? ' · ' + esc(t.rcmdNickname) : ''}${t.upCnt ? ' · 顶:' + t.upCnt : ''}</div>
        </div>
        <div class="actions">
          ${currentIsMulti
            ? `<button class="btn btn-sm" onclick="multiOp('${t.id}','${t.bizId}',2)">顶</button>` +
              (t.selfRcmd ? `<button class="btn btn-sm" onclick="multiOp('${t.id}','${t.bizId}',7)">删</button>` : '')
            : `<button class="btn btn-sm" onclick="playSong('${t.id}')">切这首</button>`}
        </div>
      </div>
    `).join('');
  } else {
    html += '<div style="color:var(--muted);font-size:12px;text-align:center;padding:12px 0;">待播队列为空，去左边推荐一首吧~</div>';
  }
  list.innerHTML = html;
  list.scrollTop = prevRoomScroll;
  const pBox = document.getElementById('playedScrollBox');
  if (pBox) pBox.scrollTop = prevPlayedScroll;
}

async function addSong(songId, playNow) {
  try {
    const res = await fetch('/api/room/add-song', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ songId, playNow })
    }).then(r => r.json());
    setLog(res);
    if (res.ok) {
      showToast('推荐成功！已加入房间待播队列');
      refreshRoom();
    } else {
      const msg = res.message || res.res?.message || res.detail?.message || res.error || '推荐失败';
      showToast('❌ ' + msg, true);
    }
  } catch (e) {
    showToast('❌ 网络异常，推荐失败', true);
  }
}

async function multiOp(songId, bizId, operate) {
  try {
    const res = await fetch('/api/room/multi-operate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: currentRoomId, songId, bizId, operate })
    }).then(r => r.json());
    setLog(res);
    if (res.ok) {
      showToast('操作成功！');
      refreshRoom();
      if (operate === 4) setTimeout(() => syncPlayback(true), 350);
    } else {
      const msg = res.message || res.res?.message || res.detail?.message || res.error || '操作失败';
      showToast('❌ ' + msg, true);
    }
  } catch (e) {
    showToast('❌ 网络异常，操作失败', true);
  }
}

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function renderMembers(users, onlineCount) {
  const membersBox = document.getElementById('membersBox');
  const membersSummary = document.getElementById('membersSummary');
  const membersList = document.getElementById('membersList');
  const total = Math.max(Number(onlineCount) || 0, users.length);
  if (total > 0 || users.length > 0) {
    membersBox.classList.remove('hidden');
    const mKey = `${total}|` + users.map(u => `${u.uid}:${u.nickname}`).join('|');
    if (mKey !== lastMembersKey) {
      lastMembersKey = mKey;
      membersSummary.textContent = `当前房间成员（${total} 人）`;
      membersList.innerHTML = users.map(u => `
        <span class="member-chip">
          <img class="member-avatar" src="${u.avatar ? u.avatar + '?param=40y40' : ''}" onerror="this.style.display='none'" alt="" />
          <span>${esc(u.nickname)}</span>
        </span>
      `).join('');
    }
    membersList.classList.toggle('hidden', !membersExpanded);
    document.getElementById('membersArrow').textContent = membersExpanded ? '▴' : '▾';
  } else {
    membersBox.classList.add('hidden');
  }
}

async function refreshMembers() {
  if (!currentRoomId || !currentIsMulti) return;
  try {
    const data = await fetch('/api/room/members?roomId=' + encodeURIComponent(currentRoomId)).then(r => r.json());
    renderMembers(data.onlineUsers || [], data.onlineCount);
  } catch (e) {}
}

function toggleMembers() {
  membersExpanded = !membersExpanded;
  document.getElementById('membersList').classList.toggle('hidden', !membersExpanded);
  document.getElementById('membersArrow').textContent = membersExpanded ? '▴' : '▾';
}

function togglePlayed() {
  playedCollapsed = !playedCollapsed;
  const box = document.getElementById('playedScrollBox');
  const arrow = document.getElementById('playedArrow');
  if (box) box.classList.toggle('hidden', playedCollapsed);
  if (arrow) arrow.textContent = playedCollapsed ? '展开 ▾' : '收起 ▴';
}

function setVolume(val) {
  const slider = Math.max(0, Math.min(1, Number(val)));
  const audio = document.getElementById('pcAudio');
  // Uniform dB-linear loudness curve (-40dB at 1% to 0dB at 100%, +4dB per 10%)
  audio.volume = slider === 0 ? 0 : Math.pow(10, (slider - 1) * 2);
  if (slider > 0) lastNonZeroVol = slider;
  document.getElementById('volSlider').value = String(slider);
  document.getElementById('volText').textContent = Math.round(slider * 100) + '%';
  document.getElementById('volMuteBtn').textContent = slider === 0 ? '🔇' : (slider < 0.4 ? '🔉' : '🔊');
  localStorage.setItem('lt_pc_vol', String(slider));
}

function toggleMute() {
  const cur = Number(document.getElementById('volSlider').value);
  if (cur > 0) setVolume(0);
  else setVolume(lastNonZeroVol || 0.45);
}

(function initAudioControls() {
  const savedVol = localStorage.getItem('lt_pc_vol');
  const initVal = savedVol !== null ? Number(savedVol) : 0.45;
  document.getElementById('volSlider').value = String(initVal);
  setVolume(initVal);

  function scheduleSwitchSync(delayMs = 400) {
    clearTimeout(switchSyncTimer);
    switchSyncRetries++;
    const nextDelay = switchSyncRetries > 15 ? 2000 : delayMs;
    switchSyncTimer = setTimeout(() => {
      switchSyncTimer = null;
      syncPlayback(false);
    }, nextDelay);
  }
  window._scheduleSwitchSync = scheduleSwitchSync;

  const audio = document.getElementById('pcAudio');
  audio.addEventListener('ended', () => {
    if (!pcPlayEnabled) return;
    console.log('[player] ended:', loadedSongKey);
    finishedSongKey = loadedSongKey;
    loadingSongKey = '';
    loadingStartedAt = 0;
    switchSyncRetries = 0;
    loadReqSeq++;
    audio.onloadedmetadata = null;
    audio.oncanplay = null;
    audio.pause();
    // Wait cleanly for server to advance to the next song (no local early-jump)
    scheduleSwitchSync(250);
  });

  audio.addEventListener('error', () => {
    if (!pcPlayEnabled) return;
    console.warn('[player] error:', audio.error?.code, loadingSongKey || loadedSongKey);
    const badId = (loadingSongKey || loadedSongKey).split(':')[0] || '';
    if (badId) songUrlCache.delete(badId);
    loadedSongKey = '';
    loadingSongKey = '';
    loadingStartedAt = 0;
    loadReqSeq++;
    scheduleSwitchSync(1000);
  });

  let watchdogTicks = 0;
  progressTimer = setInterval(() => {
    if (!pcPlayEnabled) return;
    if (!audio.paused && lastSyncDurationMs > 0) {
      const durSec = audio.duration && isFinite(audio.duration) ? audio.duration : lastSyncDurationMs / 1000;
      document.getElementById('pCur').textContent = fmtTime(audio.currentTime);
      document.getElementById('pDur').textContent = fmtTime(durSec);
      document.getElementById('pFill').style.width = Math.min(100, (audio.currentTime / durSec) * 100).toFixed(1) + '%';
    }

    // Self-healing playback watchdog (runs every 1s)
    watchdogTicks++;
    if (watchdogTicks % 4 !== 0) return;

    // 1. Stuck in ended state (or paused right at track end without ended event)
    const nearEndPaused = audio.paused && isFinite(audio.duration) && audio.duration > 5 && audio.currentTime >= audio.duration - 0.25;
    if ((audio.ended || nearEndPaused) && !switchSyncTimer && !loadingSongKey) {
      if (!finishedSongKey && loadedSongKey) finishedSongKey = loadedSongKey;
      scheduleSwitchSync(300);
      return;
    }

    // 2. Stuck loading for >6s -> clear cache & retry
    if (loadingSongKey && Date.now() - loadingStartedAt > 6000) {
      console.warn('[player] watchdog: load timeout for', loadingSongKey);
      const badId = loadingSongKey.split(':')[0] || '';
      if (badId) songUrlCache.delete(badId);
      loadingSongKey = '';
      loadingStartedAt = 0;
      loadedSongKey = '';
      syncPlayback(false);
      return;
    }

    // 3. Loaded & buffered, not ended, yet stuck paused -> resume automatically
    if (audio.paused && !audio.ended && !nearEndPaused && !loadingSongKey && loadedSongKey && !finishedSongKey && audio.readyState >= 2) {
      audio.play().catch(err => console.warn('[player] watchdog play failed:', err?.name || err));
    }
  }, 250);
})();

async function getSongUrlCached(songId) {
  const sid = String(songId);
  const cached = songUrlCache.get(sid);
  if (cached && Date.now() - cached.ts < 8 * 60 * 1000) return cached.url;
  const u = await fetch('/api/song/url?id=' + encodeURIComponent(sid)).then(r => r.json());
  if (u.ok && u.url) {
    songUrlCache.set(sid, { url: u.url, ts: Date.now() });
    return u.url;
  }
  return '';
}

function setupRoomTimers() {
  if (chatTimer) { clearInterval(chatTimer); chatTimer = null; }
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  if (!currentIsMulti || !currentRoomId) return;
  // When NIM real-time push is connected, only send 25s official heartbeat + light backup
  // When disconnected, fall back to 3s sync + 4s chat polling
  if (nimConnected) {
    syncTimer = setInterval(() => syncPlayback(false), 25000);
  } else {
    syncTimer = setInterval(() => syncPlayback(false), 3000);
    chatTimer = setInterval(refreshChat, 4000);
  }
}

function disconnectRoomSse() {
  if (sseSource) {
    try { sseSource.close(); } catch (e) {}
    sseSource = null;
  }
  nimConnected = false;
}

function connectRoomSse(roomId, chatRoomId) {
  if (!roomId || !chatRoomId) return;
  if (sseSource && sseSource._chatRoomId === chatRoomId) return;
  disconnectRoomSse();

  const url = `/api/room/events?roomId=${encodeURIComponent(roomId)}&chatRoomId=${encodeURIComponent(chatRoomId)}`;
  const es = new EventSource(url);
  es._chatRoomId = chatRoomId;

  es.addEventListener('status', (ev) => {
    try {
      const st = JSON.parse(ev.data);
      nimConnected = Boolean(st.nimConnected);
      const badge = document.getElementById('roomBadge');
      if (currentRoomId && currentIsMulti) {
        badge.className = 'badge ok';
        badge.textContent = nimConnected ? '多人一起听 · 实时长连接' : '多人一起听 · 轮询兜底';
      }
      setupRoomTimers();
    } catch (e) {}
  });

  es.addEventListener('nim', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      clearTimeout(nimRefreshDebounce);
      nimRefreshDebounce = setTimeout(() => {
        if (msg.membersChanged) refreshMembers();
        if (msg.hasChat) refreshChat();
        if (msg.hasRoomChange) {
          syncPlayback(false);
          refreshRoom(true);
        }
      }, 220);
    } catch (e) {}
  });

  es.onerror = () => {
    if (nimConnected) {
      nimConnected = false;
      setupRoomTimers();
    }
  };

  sseSource = es;
}

const EMPTY_COVER_SVG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='8' fill='%2320242f'/%3E%3Cpath d='M30 14v15.2a4.5 4.5 0 1 1-2-3.7V18h-8v13.2a4.5 4.5 0 1 1-2-3.7V14h12z' fill='%235b6478'/%3E%3C/svg%3E";

function resetPlayerBar() {
  const audio = document.getElementById('pcAudio');
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  pcPlayEnabled = false;
  const btn = document.getElementById('pToggleBtn');
  if (btn) {
    btn.textContent = '▶ 开启电脑播放';
    btn.classList.add('btn-primary');
  }
  const pCover = document.getElementById('pCover');
  if (pCover) {
    pCover.src = EMPTY_COVER_SVG;
    pCover.dataset.src = EMPTY_COVER_SVG;
  }
  const pTitle = document.getElementById('pTitle');
  const pArtist = document.getElementById('pArtist');
  if (pTitle) pTitle.textContent = '暂未加入房间';
  if (pArtist) pArtist.textContent = '加入一起听房间后即可同步播放';
  const pCur = document.getElementById('pCur');
  const pDur = document.getElementById('pDur');
  const pFill = document.getElementById('pFill');
  if (pCur) pCur.textContent = '00:00';
  if (pDur) pDur.textContent = '00:00';
  if (pFill) pFill.style.width = '0%';
  loadedSongKey = '';
  loadingSongKey = '';
  finishedSongKey = '';
  lastNextSongId = '';
  lastSyncVersion = -1;
  lastSyncDurationMs = 0;
  currentPlayingTrack = null;
  clearTimeout(switchSyncTimer);
  loadReqSeq++;
}

async function leaveRoom() {
  if (!currentRoomId) return;
  if (!confirm('确定要退出当前多人一起听房间吗？')) return;
  if (chatTimer) { clearInterval(chatTimer); chatTimer = null; }
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  clearTimeout(switchSyncTimer);
  disconnectRoomSse();
  const leavingRoomId = currentRoomId;
  currentRoomId = '';
  currentChatRoomId = '';
  currentIsMulti = false;
  const res = await fetch('/api/room/leave', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId: leavingRoomId })
  }).then(r => r.json());
  setLog(res);
  lastChatKey = '';
  lastChatTime = 0;
  lastRoomListKey = '';
  lastMembersKey = '';
  resetPlayerBar();
  document.getElementById('chatList').innerHTML = '<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px 0;">已退出房间</div>';
  showToast(res.ok ? '已退出房间，可在右侧粘贴新链接进房' : (res.res?.message || '退房返回异常'));
  refreshRoom();
}

async function joinRoomByUrl() {
  const url = document.getElementById('joinUrlInput').value.trim();
  if (!url) return showToast('请先粘贴分享链接');
  const res = await fetch('/api/room/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url })
  }).then(r => r.json());
  setLog(res);
  if (res.ok) {
    document.getElementById('joinUrlInput').value = '';
    showToast('成功加入房间！');
    refreshRoom();
  } else {
    showToast(res.error || res.res?.message || '加入失败，请点「日志」查看');
  }
}

async function togglePcPlay() {
  const audio = document.getElementById('pcAudio');
  const btn = document.getElementById('pToggleBtn');
  if (!pcPlayEnabled && (!currentRoomId || !currentIsMulti)) {
    showToast('当前未在多人一起听房间中，请先加入房间');
    return;
  }
  pcPlayEnabled = !pcPlayEnabled;
  if (pcPlayEnabled) {
    btn.textContent = '⏸ 停止电脑播放';
    btn.classList.remove('btn-primary');
    showToast('已开启电脑同步播放！现在可以断开手机蓝牙了');
    await syncPlayback(true);
  } else {
    btn.textContent = '▶ 开启电脑播放';
    btn.classList.add('btn-primary');
    loadingSongKey = '';
    loadReqSeq++;
    clearTimeout(switchSyncTimer);
    audio.pause();
    showToast('已暂停电脑播放（仅影响本机）');
  }
}

async function syncPlayback(forceSeek = false) {
  if (!currentRoomId || !currentIsMulti) return;
  const mySyncSeq = ++syncReqSeq;
  try {
    const data = await fetch('/api/room/sync?roomId=' + encodeURIComponent(currentRoomId)).then(r => r.json());
    if (mySyncSeq !== syncReqSeq) return;
    const fetchedAt = Date.now();
    if (data.roomClosed) {
      if (chatTimer) { clearInterval(chatTimer); chatTimer = null; }
      if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
      clearTimeout(switchSyncTimer);
      disconnectRoomSse();
      currentRoomId = '';
      currentChatRoomId = '';
      currentIsMulti = false;
      resetPlayerBar();
      showToast(data.message || '当前一起听房间已结束', true);
      refreshRoom();
      return;
    }
    if (!data.ok || !data.songId) return;

    lastSyncDurationMs = data.durationMs || 0;
    const targetSec = (data.playedTimeMs || 0) / 1000;
    const songKey = `${data.songId}:${data.bizId || '0'}`;

    if (data.song) {
      document.getElementById('pTitle').textContent = data.song.name || '未知歌曲';
      document.getElementById('pArtist').textContent = data.song.artists || '';
      if (data.song.cover) {
        const pCover = document.getElementById('pCover');
        const cUrl = data.song.cover + '?param=96y96';
        if (pCover.dataset.src !== cUrl) {
          pCover.dataset.src = cUrl;
          pCover.src = cUrl;
        }
      }
      currentPlayingTrack = { id: data.songId, bizId: data.bizId };
    }

    if (!pcPlayEnabled) {
      document.getElementById('pCur').textContent = fmtTime(targetSec);
      document.getElementById('pDur').textContent = fmtTime(lastSyncDurationMs / 1000);
      if (lastSyncDurationMs > 0) {
        document.getElementById('pFill').style.width = Math.min(100, (data.playedTimeMs / lastSyncDurationMs) * 100).toFixed(1) + '%';
      }
    }

    // Preload next song URL silently so track switching has near-zero delay
    lastNextSongId = data.nextSongId || '';
    if (lastNextSongId) {
      const nextCached = songUrlCache.get(lastNextSongId);
      if (!nextCached || Date.now() - nextCached.ts >= 8 * 60 * 1000) {
        getSongUrlCached(lastNextSongId).catch(() => {});
      }
    }

    // If room version/song changed, refresh the right queue list (skipSync=true to avoid double-sync loop)
    if (lastSyncVersion !== -1 && data.version !== lastSyncVersion) {
      refreshRoom(true);
    }
    lastSyncVersion = data.version;

    if (!pcPlayEnabled) return;

    const audio = document.getElementById('pcAudio');
    const durSec = lastSyncDurationMs / 1000;

    // If this exact song instance already finished locally and server hasn't switched yet, wait quietly
    if (finishedSongKey && songKey === finishedSongKey) {
      if (!audio.paused) audio.pause();
      if (window._scheduleSwitchSync) window._scheduleSwitchSync(400);
      return;
    }
    // Server switched to a new song -> clear finishedSongKey & retry counter
    if (finishedSongKey && songKey !== finishedSongKey) {
      finishedSongKey = '';
      switchSyncRetries = 0;
      clearTimeout(switchSyncTimer);
    }

    // If we are already loading this exact song (within 8s and not manual forceSeek), let it finish untouched!
    if (!forceSeek && loadingSongKey === songKey && Date.now() - loadingStartedAt < 8000) return;

    if (loadedSongKey !== songKey || !audio.src || audio.error || (loadingSongKey === songKey && forceSeek)) {
      // Don't start a song that is already within the last 2s of ending
      if (durSec > 5 && targetSec >= durSec - 2.0) {
        if (window._scheduleSwitchSync) window._scheduleSwitchSync(1200);
        return;
      }
      const myLoadSeq = ++loadReqSeq;
      loadingSongKey = songKey;
      loadingStartedAt = Date.now();
      let url = '';
      try {
        url = await getSongUrlCached(data.songId);
      } catch (e) {
        if (myLoadSeq === loadReqSeq) {
          loadingSongKey = '';
          loadingStartedAt = 0;
        }
        if (window._scheduleSwitchSync) window._scheduleSwitchSync(1000);
        return;
      }
      if (myLoadSeq !== loadReqSeq || loadingSongKey !== songKey) return;
      if (!url) {
        loadingSongKey = '';
        loadingStartedAt = 0;
        showToast('该歌曲暂无可播音源（可能需要 VIP 或无版权）', true);
        return;
      }
      audio.pause();
      loadedSongKey = songKey;
      let seekDone = false;
      let playDone = false;
      const doSeek = () => {
        if (seekDone || myLoadSeq !== loadReqSeq) return;
        seekDone = true;
        const compensatedSec = targetSec + (Date.now() - fetchedAt) / 1000;
        const minSeekSec = forceSeek ? 0.5 : 2.0;
        if (isFinite(audio.duration) && compensatedSec > minSeekSec && compensatedSec < audio.duration - 1.5) {
          audio.currentTime = compensatedSec;
        }
      };
      const doPlay = () => {
        if (playDone || myLoadSeq !== loadReqSeq) return;
        playDone = true;
        loadingSongKey = '';
        loadingStartedAt = 0;
        audio.onloadedmetadata = null;
        audio.oncanplay = null;
        doSeek();
        if (pcPlayEnabled) {
          audio.play().catch(err => {
            console.warn('[player] play() rejected:', err?.name || err);
            playDone = false;
          });
        }
      };
      audio.onloadedmetadata = doSeek;
      audio.oncanplay = doPlay;
      audio.src = url;
      audio.load();
    } else {
      // Never call play() on an ended audio element (HTML5 audio.play() rewinds to 00:00!)
      if (audio.paused && !audio.ended && audio.readyState >= 2 && (!durSec || targetSec < durSec - 2.0)) {
        audio.play().catch(() => {});
      }
      if (!audio.ended && audio.readyState >= 2) {
        const drift = Math.abs(audio.currentTime - targetSec);
        // Ignore small early-track lead (e.g. seamless jump started 2s ahead of server's 00:00)
        const isEarlyStartLead = !forceSeek && audio.currentTime < 6 && targetSec < 3 && audio.currentTime > targetSec;
        if (!isEarlyStartLead && (forceSeek || drift > 4.5)) {
          if (isFinite(audio.duration) && targetSec < audio.duration - 1.5) {
            audio.currentTime = targetSec;
          }
        }
      }
    }
  } catch (e) {}
}

function renderChatItemHtml(m) {
  if (m.msgType === 0) {
    const isMe = m.sendUid === currentUserId;
    const textHtml = m.text ? `<span>${esc(m.text)}</span>` : (!m.emojiUrl ? `<span style="color:var(--muted)">[${esc(m.emojiName || '表情')}]</span>` : '');
    const emojiHtml = m.emojiUrl ? `<img class="chat-emoji" src="${esc(m.emojiUrl)}" loading="lazy" alt="${esc(m.emojiName || '表情')}" />` : '';
    return `
      <div class="chat-msg">
        <img class="chat-avatar" src="${m.avatarUrl ? m.avatarUrl + '?param=48y48' : ''}" onerror="this.style.display='none'" alt="" />
        <div class="chat-body">
          <span class="chat-name ${isMe ? 'me' : ''}">${esc(m.nickname)}</span>
          ${textHtml}${emojiHtml}
        </div>
      </div>
    `;
  }
  const isLike = m.msgType === 1;
  return `<div class="chat-sys ${isLike ? 'like' : ''}">${isLike ? '👍 ' : '🎵 '}${esc(m.text)}</div>`;
}

async function refreshChat(forceScroll = false) {
  if (!currentRoomId || !currentIsMulti) return;
  try {
    const data = await fetch('/api/room/chat?roomId=' + encodeURIComponent(currentRoomId)).then(r => r.json());
    const msgs = data.messages || [];
    const newestTime = msgs.length ? msgs[msgs.length - 1].sendTime : 0;
    const key = msgs.length ? `${msgs.length}:${newestTime}:${msgs[msgs.length - 1].text}:${msgs[msgs.length - 1].emojiUrl || ''}` : 'empty';
    if (key === lastChatKey && !forceScroll) return;

    const box = document.getElementById('chatList');
    const nearBottom = forceScroll || (box.scrollHeight - box.scrollTop - box.clientHeight < 80);
    if (!msgs.length) {
      lastChatKey = 'empty';
      lastChatTime = 0;
      box.innerHTML = '<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px 0;">还没有消息，发一句打个招呼吧~</div>';
      return;
    }

    // Incremental append: only insert brand-new messages so existing avatars NEVER flicker!
    if (lastChatTime > 0 && newestTime >= lastChatTime) {
      const added = msgs.filter(m => m.sendTime > lastChatTime);
      if (added.length > 0 && added.length < msgs.length) {
        box.insertAdjacentHTML('beforeend', added.map(renderChatItemHtml).join(''));
        lastChatKey = key;
        lastChatTime = newestTime;
        if (nearBottom) box.scrollTop = box.scrollHeight;
        return;
      }
    }

    lastChatKey = key;
    lastChatTime = newestTime;
    box.innerHTML = msgs.map(renderChatItemHtml).join('');
    if (nearBottom) box.scrollTop = box.scrollHeight;
  } catch (e) {}
}

async function sendChat() {
  const input = document.getElementById('chatInput');
  const text = input.value.trim();
  if (!text) return;
  if (!currentRoomId || !currentChatRoomId) {
    showToast('未检测到多人聊天室，请先刷新房间');
    return;
  }
  input.value = '';
  try {
    const res = await fetch('/api/room/chat/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: currentRoomId, chatRoomId: currentChatRoomId, text })
    }).then(r => r.json());
    setLog(res);
    if (res.ok) {
      refreshChat(true);
    } else {
      input.value = text;
      showToast('❌ ' + (res.message || res.res?.message || '发送失败'), true);
    }
  } catch (e) {
    input.value = text;
    showToast('❌ 网络异常，消息发送失败', true);
  }
}

async function toggleEmojiPicker(ev) {
  if (ev) ev.stopPropagation();
  const picker = document.getElementById('emojiPicker');
  const willOpen = picker.classList.contains('hidden');
  picker.classList.toggle('hidden', !willOpen);
  if (!willOpen) return;
  if (!emojiState.loaded) {
    await loadEmojiGroups();
  } else {
    renderEmojiPicker();
  }
}

async function loadEmojiGroups() {
  const grid = document.getElementById('emojiGrid');
  grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12px;text-align:center;padding:24px 0;">正在加载表情分组...</div>';
  try {
    const data = await fetch('/api/emoji/groups').then(r => r.json());
    emojiState.groups = data.groups || [];
    emojiState.loaded = true;
    if (!emojiState.groups.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12px;text-align:center;padding:24px 0;">暂无可用表情</div>';
      return;
    }
    // Prefer official "一起听" or first non-custom group, fallback to first group
    const def = emojiState.groups.find(g => g.name.includes('一起听'))
      || emojiState.groups.find(g => !g.edit)
      || emojiState.groups[0];
    await selectEmojiGroup(def.id);
  } catch (e) {
    grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12px;text-align:center;padding:24px 0;">加载表情失败</div>';
  }
}

async function selectEmojiGroup(groupId) {
  emojiState.activeGroupId = String(groupId);
  renderEmojiTabs();
  if (!emojiState.cache.has(emojiState.activeGroupId)) {
    emojiState.cache.set(emojiState.activeGroupId, { emojis: [], cursor: '', hasMore: true, loading: false });
    await loadMoreEmojis(emojiState.activeGroupId);
  } else {
    renderEmojiGrid();
  }
}

async function loadMoreEmojis(groupId = emojiState.activeGroupId) {
  const st = emojiState.cache.get(groupId);
  if (!st || st.loading || !st.hasMore) return;
  st.loading = true;
  renderEmojiGrid();
  try {
    const data = await fetch(`/api/emoji/group?id=${encodeURIComponent(groupId)}&cursor=${encodeURIComponent(st.cursor)}`).then(r => r.json());
    st.emojis.push(...(data.emojis || []));
    st.cursor = data.cursor || '';
    st.hasMore = Boolean(data.hasMore) && Boolean(st.cursor);
  } finally {
    st.loading = false;
    if (emojiState.activeGroupId === groupId) renderEmojiGrid();
  }
}

function renderEmojiTabs() {
  const tabs = document.getElementById('emojiTabs');
  tabs.innerHTML = emojiState.groups.map(g => `
    <button class="emoji-tab ${String(g.id) === emojiState.activeGroupId ? 'active' : ''}" onclick="selectEmojiGroup('${escAttr(g.id)}')">${esc(g.name)}</button>
  `).join('');
}

function renderEmojiGrid() {
  const grid = document.getElementById('emojiGrid');
  const st = emojiState.cache.get(emojiState.activeGroupId);
  if (!st) return;
  if (!st.emojis.length && st.loading) {
    grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12px;text-align:center;padding:24px 0;">正在加载表情...</div>';
    return;
  }
  if (!st.emojis.length) {
    grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12px;text-align:center;padding:24px 0;">这个分组还没有表情哦</div>';
    return;
  }
  let html = st.emojis.map((em, idx) => `
    <button class="emoji-btn" onclick="sendEmoji(${idx})" title="${esc(em.emojiName || '表情')}">
      <img src="${esc(em.emojiImgUrl)}" loading="lazy" alt="${esc(em.emojiName || '表情')}" />
    </button>
  `).join('');
  if (st.hasMore) {
    html += `<button class="btn btn-sm" style="grid-column:1/-1;margin-top:4px;" onclick="loadMoreEmojis()">${st.loading ? '加载中...' : '加载更多表情'}</button>`;
  }
  grid.innerHTML = html;
}

function renderEmojiPicker() {
  renderEmojiTabs();
  renderEmojiGrid();
}

async function sendEmoji(idx) {
  if (!currentRoomId || !currentChatRoomId) {
    showToast('未检测到多人聊天室，请先刷新房间');
    return;
  }
  const now = Date.now();
  if (now - lastEmojiSendAt < 1500) {
    showToast('发表情太快啦，稍等一下~');
    return;
  }
  const st = emojiState.cache.get(emojiState.activeGroupId);
  const em = st?.emojis?.[idx];
  if (!em) return;
  lastEmojiSendAt = now;
  document.getElementById('emojiPicker').classList.add('hidden');
  try {
    const res = await fetch('/api/room/chat/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: currentRoomId,
        chatRoomId: currentChatRoomId,
        text: em.emojiName || '[表情]',
        emoji: em,
      })
    }).then(r => r.json());
    setLog(res);
    if (res.ok) {
      refreshChat(true);
    } else {
      showToast('❌ ' + (res.message || res.res?.message || '表情发送失败'), true);
    }
  } catch (e) {
    showToast('❌ 网络异常，表情发送失败', true);
  }
}

document.addEventListener('click', (e) => {
  const picker = document.getElementById('emojiPicker');
  const btn = document.getElementById('emojiToggleBtn');
  if (picker && !picker.classList.contains('hidden') && !picker.contains(e.target) && e.target !== btn) {
    picker.classList.add('hidden');
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const picker = document.getElementById('emojiPicker');
    if (picker) picker.classList.add('hidden');
  }
});

function likeCurrentSong() {
  if (!currentPlayingTrack) {
    showToast('当前没有检测到正在播放的歌曲');
    return;
  }
  multiOp(currentPlayingTrack.id, currentPlayingTrack.bizId, 3);
  setTimeout(() => refreshChat(true), 600);
}

async function playSong(targetSongId) {
  const res = await fetch('/api/room/play-song', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetSongId, formerSongId: currentFirstSongId })
  }).then(r => r.json());
  setLog(res);
  showToast(res.ok ? '切歌指令已发送！' : '切歌失败，可点右上角「日志」查看');
}

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
function escAttr(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

checkAuth();
