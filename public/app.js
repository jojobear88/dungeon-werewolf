/* Ma Sói – client. Plain JS, renders from the server's per-player view. */
'use strict';

const AVATARS = ['🦊', '🦉', '🐻', '🐰', '🦌', '🐱', '🐶', '🦁', '🐯', '🐼', '🐨', '🐸', '🦄', '🐲', '🐧', '🦝', '🐗', '🦅', '🐢', '🐙', '🦋', '🐝', '🦇', '🐍', '🐴', '🐮', '🐷', '🐭', '🐹', '🦔', '🦩', '🐞'];
const COLORS = ['#6aa8ff', '#ff7b6b', '#5fbf8a', '#d9b26a', '#b98cff', '#ff9ad5', '#4fd1c5', '#f6ad55', '#9ae6b4', '#90cdf4', '#fc8181', '#e9d8fd', '#c6a15b', '#68d391', '#f687b3', '#a0aec0'];
const TEAM = { village: ['Phe Dân', 'village'], wolf: ['Phe Sói', 'wolf'], vampire: ['Ma cà rồng', 'vampire'], zombie: ['Zombie', 'zombie'] };
const PHASE_ICON = { reveal: '🃏', evening: '🌆', night: '🌙', morning: '🌅', discussion: '🗣️', vote: '🗳️', runoff: '⚖️', defense: '🎤', verdict: '⚖️', execution: '🪢', monster: '👹', ended: '🏆' };
const NIGHTY = ['reveal', 'evening', 'night'];
const CH_NAME = { day: 'Cả làng', wolf: 'Bầy Sói', dead: 'Hồn ma', lobby: 'Phòng chờ' };

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = k => { try { return JSON.parse(localStorage.getItem('masoi.' + k)); } catch { return null; } };
const store = (k, v) => localStorage.setItem('masoi.' + k, JSON.stringify(v));
const cardUrl = img => `/cards/${img}.jpg`;

const S = {
  view: null, roles: {}, events: {}, offset: 0,
  profile: load('profile') || { name: '', avatar: Math.floor(Math.random() * AVATARS.length), color: Math.floor(Math.random() * COLORS.length) },
  sess: load('sess'),
  tab: 'chat', panelOpen: false, botCount: 1, sel: {}, mode: null, phaseKey: '', flipped: false, modal: null, seen: {}, unread: 0, lastChat: 0,
  joinCode: new URLSearchParams(location.search).get('room') || '',
  installEvt: null,
};

// ------------------------------------------------------------------ socket
const socket = io({ transports: ['websocket', 'polling'] });
const send = (ev, data) => new Promise(res => socket.emit(ev, data, r => { if (r && !r.ok) toast(r.error || 'Lỗi'); res(r || {}); }));
socket.on('connect', () => {
  if (S.sess) socket.emit('join', S.sess, r => { if (!r || !r.ok) { S.sess = null; store('sess', null); render(); } });
  else render();
});
socket.on('disconnect', () => toast('Mất kết nối, đang thử lại…'));
socket.on('state', v => {
  const prev = S.view;
  S.view = v;
  if (v.game) S.offset = v.game.now - Date.now();
  onState(prev, v);
  render();
});
socket.on('kicked', () => { S.sess = null; store('sess', null); S.view = null; toast('Bạn đã bị mời ra khỏi phòng'); render(); });

fetch('/api/roles').then(r => r.json()).then(d => {
  for (const r of d.roles) S.roles[r.id] = r;
  for (const e of d.events) S.events[e.id] = e;
  render();
}).catch(() => {});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installEvt = e; render(); });

// ------------------------------------------------------------------ helpers
const rname = id => (S.roles[id] ? S.roles[id].name.replace(/^The /, '') : id || '?');
const baseTeam = id => { const r = S.roles[id]; return !r ? '' : r.team === 'solo' ? (id === 'vampire' ? 'vampire' : id) : r.team; };
const teamInfo = t => TEAM[t] || [S.roles[t] ? rname(t) + ' (đơn độc)' : t, 'solo'];
const g = () => S.view && S.view.game;
const me = () => g() && g().me;
const pl = id => (g() ? g().players : S.view.players).find(p => p.id === id);
function av(p, cls = '') {
  if (!p) return '';
  return `<div class="av ${cls}" style="--c:${COLORS[p.color % COLORS.length]}">${AVATARS[p.avatar % AVATARS.length]}${p.connected === undefined ? '' : `<i class="dot ${p.connected ? '' : 'off'}"></i>`}</div>`;
}
function remaining() {
  const G = g(); if (!G || !G.endsAt) return null;
  if (G.paused) return G.paused / 1000;
  return Math.max(0, (G.endsAt - (Date.now() + S.offset)) / 1000);
}
const fmt = s => s == null ? '' : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : String(Math.ceil(s));
function toast(msg) {
  const d = document.createElement('div'); d.textContent = msg; $('#toast').appendChild(d);
  setTimeout(() => d.remove(), 3200);
}
function setHTML(el, html) { if (el && el._h !== html) { el.innerHTML = html; el._h = html; } }
const buzz = ms => navigator.vibrate && navigator.vibrate(ms);

// ------------------------------------------------------------------ state transitions
function onState(prev, v) {
  const G = v.game, P = prev && prev.game;
  if (!G) { S.modal = S.modal && ['gallery', 'exclude', 'card', 'help'].includes(S.modal.type) ? S.modal : null; return; }
  const key = `${G.day}:${G.phase}`;
  if (key !== S.phaseKey) {
    S.phaseKey = key; S.sel = {}; S.mode = null;
    if (S.modal && !['gallery', 'card', 'help'].includes(S.modal.type)) S.modal = null;
    if (G.phase === 'reveal') S.flipped = false;
    if (G.phase === 'night' && G.me && G.me.prompt && !G.me.prompt.disabled) buzz([60, 60, 60]);
    if (G.phase === 'verdict' && G.verdict && G.verdict.canVote) { S.modal = { type: 'verdict' }; buzz(120); }
    if (G.phase === 'morning' && !S.seen['m' + G.day]) { S.seen['m' + G.day] = 1; S.modal = { type: 'morning' }; }
    if (G.phase === 'monster') S.modal = { type: 'monster' };
    if (P && P.phase !== G.phase) toast(`${PHASE_ICON[G.phase] || ''} ${G.phaseVi}`);
  }
  if (G.phase === 'evening' && G.event && !S.seen['e' + G.day]) { S.seen['e' + G.day] = 1; S.modal = { type: 'event', flip: false }; setTimeout(() => { if (S.modal && S.modal.type === 'event') { S.modal.flip = true; render(); } }, 700); }
  if (G.phase === 'ended' && P && P.phase !== 'ended') { S.modal = null; S.tab = 'log'; }
  // seed the night selection from what was already submitted (reconnect)
  if (G.me && G.me.submitted && !Object.keys(S.sel).length) { S.sel = JSON.parse(JSON.stringify(G.me.submitted)); for (const k in S.sel) if (S.sel[k] === true) S.sel[k] = true; S.mode = G.me.prompt && G.me.prompt.exclusive ? Object.keys(S.sel)[0] || null : null; }
  const n = G.chat.length ? G.chat[G.chat.length - 1].t : 0;
  if (n > S.lastChat) { if (S.tab !== 'chat' || (innerWidth < 900 && !S.panelOpen)) S.unread += G.chat.filter(m => m.t > S.lastChat).length; S.lastChat = n; }
}

// ------------------------------------------------------------------ render root
function render() {
  const v = S.view, G = g();
  const home = !v;
  document.body.className = [home ? 'home' : '', !G || NIGHTY.includes(G.phase) && G.phase !== 'ended' ? 'night' : 'day',
    G && G.event && ['blood_moon', 'bloodbath'].includes(G.event.id) && NIGHTY.includes(G.phase) ? 'blood' : '',
    G && G.event && G.event.id === 'solar_eclipse' && !NIGHTY.includes(G.phase) ? 'eclipse' : ''].join(' ');
  if (!v) { setHTML($('#main'), homeHTML()); setHTML($('#top'), ''); renderModal(); return; }
  setHTML($('#top'), topHTML());
  const ae = document.activeElement;
  if (!(ae && ae.matches('#main input, #main select'))) setHTML($('#main'), G ? gameHTML() : lobbyHTML());
  renderSide();
  renderModal();
  tick();
}

// ------------------------------------------------------------------ home
function homeHTML() {
  const p = S.profile;
  return `<div class="hero"><h1>MA SÓI</h1><p>Đêm trăng tròn, bầy Sói lẩn trong làng. Ai là kẻ phản bội?</p></div>
  <div class="home-grid">
    <div class="card-box">
      <h3 style="margin-top:0">Nhân vật của bạn</h3>
      <div class="row"><div class="av lg" style="--c:${COLORS[p.color]}">${AVATARS[p.avatar]}</div>
        <div class="grow field"><label>Tên hiển thị</label><input id="nameIn" maxlength="18" value="${esc(p.name)}" placeholder="Ví dụ: Sói Già"></div></div>
      <div class="avatar-picker" style="margin-top:10px">${AVATARS.map((a, i) => `<button data-a="avatar" data-v="${i}" class="${i === p.avatar ? 'on' : ''}">${a}</button>`).join('')}</div>
      <div class="color-picker">${COLORS.map((c, i) => `<button data-a="color" data-v="${i}" class="${i === p.color ? 'on' : ''}" style="background:${c}" aria-label="màu ${i + 1}"></button>`).join('')}</div>
    </div>
    <div class="card-box">
      <button class="btn gold lg block" data-a="create">🌕 Tạo phòng mới</button>
      <div class="divider"></div>
      <div class="row"><input id="codeIn" class="grow" maxlength="5" placeholder="Mã phòng" value="${esc(S.joinCode)}" style="text-transform:uppercase;letter-spacing:.25em;font-weight:700">
        <button class="btn" data-a="join">Vào phòng</button></div>
    </div>
    <div class="row" style="justify-content:center">
      <button class="btn ghost sm" data-a="gallery">📖 Thư viện vai</button>
      <button class="btn ghost sm" data-a="help">❔ Cách chơi</button>
      ${S.installEvt ? '<button class="btn ghost sm" data-a="install">📲 Cài ứng dụng</button>' : ''}
    </div>
  </div>`;
}

// ------------------------------------------------------------------ top bar
function topHTML() {
  const v = S.view, G = g();
  if (!G) return `<div class="topbar"><div class="phase"><span class="ic">🏚️</span><div><b>Phòng chờ</b><span>${v.players.length} người</span></div></div>
    <div class="grow"></div><span class="code-chip" data-a="copy" title="Sao chép link mời">#${v.code}</span><button class="btn sm ghost" data-a="leave">Rời</button></div>`;
  const r = remaining();
  const ev = G.event;
  return `<div class="topbar">
    <div class="phase"><span class="ic">${PHASE_ICON[G.phase] || '🌙'}</span><div><b>${esc(G.phaseVi)}</b><span>${G.phase === 'reveal' ? 'Chuẩn bị' : G.phase === 'evening' ? 'Trước đêm ' + (G.day + 1) : G.phase === 'night' ? 'Đêm ' + G.day : 'Ngày ' + G.day}${v.isGM ? ' · Quản trò' : ''}</span></div></div>
    <div class="grow"></div>
    ${ev ? `<div class="event-chip" data-a="showEvent"><img src="${cardUrl(ev.img)}" alt=""><span>${esc(ev.name)}</span></div>` : ''}
    ${r != null ? `<div class="timer" id="timer">${G.paused ? '⏸' : fmt(r)}</div>` : ''}
  </div>`;
}
function tick() {
  const el = $('#timer'), G = g(); if (!el || !G) return;
  const r = remaining(); if (r == null) return;
  el.textContent = G.paused ? '⏸' : fmt(r);
  const key = { night: 'nightTime', discussion: 'discussTime', vote: 'voteTime', runoff: 'voteTime', defense: 'defenseTime', verdict: 'verdictTime', reveal: 'revealTime', morning: 'morningTime', evening: 'eventTime' }[G.phase];
  const total = (key && S.view.settings[key]) || { execution: 7, monster: 10 }[G.phase] || 60;
  el.style.setProperty('--p', Math.min(1, r / Math.max(total, r || 1)));
  el.classList.toggle('warn', r <= 10 && !G.paused);
}
setInterval(tick, 250);

// ------------------------------------------------------------------ lobby
function lobbyHTML() {
  const v = S.view, host = v.hostId === v.me.id, s = v.settings, L = v.lobby;
  const link = `${location.origin}/?room=${v.code}`;
  const dis = host ? '' : 'disabled';
  const sw = (key, opts, val) => `<div class="switch" aria-disabled="${!host}">${opts.map(([k, t]) => `<button data-a="set" data-k="${key}" data-v="${k}" class="${String(val) === String(k) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  const num = (key, label, val, unit) => `<div class="field"><label>${label}</label><input type="number" data-set="${key}" value="${val}" ${dis} min="1"> <span class="small muted">${unit ?? 'giây'}</span></div>`;
  return `<div class="card-box center">
      <div class="muted">Mã phòng</div>
      <div class="room-code">${v.code}</div>
      <div class="row" style="justify-content:center"><button class="btn sm" data-a="copy">🔗 Sao chép link</button>${navigator.share ? '<button class="btn sm" data-a="share">📤 Chia sẻ</button>' : ''}</div>
      <div class="small muted" style="margin-top:6px">${esc(link)}</div>
    </div>
    <div class="card-box">
      <div class="row between"><h3 style="margin:0">Người chơi (${v.players.length})</h3><span class="pill">${L.count} người nhận vai · ~${L.wolves} Sói</span></div>
      <div class="plist" style="margin-top:10px">${v.players.map(p => `<div class="pitem">${av(p)}<div style="min-width:0"><div class="nm">${esc(p.name)}${p.id === v.me.id ? ' (bạn)' : ''}</div>
        <div class="small muted">${p.bot ? '🤖 Máy' : ''}${p.id === v.hostId ? '👑 Chủ phòng ' : ''}${v.gmMode === 'human' && v.gmId === p.id ? '🎩 Quản trò' : ''}</div></div>
        ${host && p.id !== v.me.id ? `<button class="x" data-a="kick" data-v="${p.id}" title="Mời ra">✕</button>` : ''}</div>`).join('')}</div>
      ${host ? `<div class="row bot-row"><span class="small muted">Thêm máy (không giới hạn, mỗi lần tối đa 50):</span>
        <input id="botCount" type="number" min="1" max="50" value="${S.botCount}">
        <button class="btn sm" data-a="addBots">🤖 Thêm máy</button>
        ${L.bots ? `<button class="btn sm ghost" data-a="clearBots">Xoá ${L.bots} máy</button>` : ''}</div>` : ''}
    </div>
    <div class="card-box">
      <h3 style="margin-top:0">Cài đặt ván chơi ${host ? '' : '<span class="small muted">(chủ phòng chỉnh)</span>'}</h3>
      <div class="field"><label>Quản trò</label>${sw('gmMode', [['machine', '🤖 Máy làm quản trò'], ['human', '🎩 Người chơi làm quản trò']], v.gmMode)}</div>
      ${v.gmMode === 'human' ? `<div class="field"><label>Người làm quản trò (không nhận vai)</label><select data-set="gmId" ${dis}>${v.players.filter(p => !p.bot).map(p => `<option value="${p.id}" ${p.id === v.gmId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label>Bộ vai</label>${sw('preset', [['basic', 'Cơ bản (dễ chơi)'], ['full', 'Đầy đủ (tất cả lá)']], s.preset)}</div>
      <div class="row"><div class="field"><label>Thẻ sự kiện</label>${sw('events', [[true, 'Bật'], [false, 'Tắt']], s.events)}</div>
        ${s.events ? num('eventFrom', 'Rút sự kiện từ đêm', s.eventFrom, '') : ''}
        <div class="field"><label>Công khai danh sách vai trong ván</label>${sw('showDeck', [[true, 'Có'], [false, 'Không']], s.showDeck)}</div></div>
      <div class="settings-grid">
        ${num('discussTime', 'Thảo luận', s.discussTime)}${num('voteTime', 'Bỏ phiếu', s.voteTime)}${num('defenseTime', 'Biện minh', s.defenseTime)}
        ${num('verdictTime', 'Giết hay tha', s.verdictTime)}${num('nightTime', 'Ban đêm', s.nightTime)}${num('revealTime', 'Xem vai', s.revealTime)}
      </div>
      <div class="row" style="margin-top:8px"><button class="btn sm" data-a="exclude">🃏 Chọn lá được dùng (${s.excluded.length ? 'bỏ ' + s.excluded.length + ' lá' : 'tất cả'})</button>
        <span class="small muted">Máy tự chia bài ngẫu nhiên theo số người, giữ tổng điểm gần 0 để cân bằng.</span></div>
    </div>
    <div class="card-box center">
      ${host ? `<button class="btn gold lg" data-a="start" ${L.count < L.min ? 'disabled' : ''}>🌙 Bắt đầu ván chơi</button>
        <div class="small muted" style="margin-top:6px">${L.count < L.min ? `Cần ít nhất ${L.min} người nhận vai` : 'Khuyên dùng 6–16 người'}</div>`
      : '<div class="muted">Đang chờ chủ phòng bắt đầu…</div>'}
      ${v.lastLog ? `<div style="margin-top:8px"><a href="/api/logs/${esc(v.lastLog)}">⬇ Tải nhật ký ván trước</a></div>` : ''}
    </div>`;
}

// ------------------------------------------------------------------ game main
function gameHTML() {
  const G = g(), M = G.me, v = S.view;
  let h = '';
  if (M && !M.alive && G.phase !== 'ended') h += `<div class="dead-banner">☠ Bạn đã chết. Hãy theo dõi trong im lặng — bạn chỉ có thể nói ở kênh Hồn ma.</div>`;
  h += stageHTML(G, M);
  if (v.isGM && G.phase !== 'ended') h += `<div class="card-box">${gmControlsHTML(G)}</div>`;
  return h;
}

function stageHTML(G, M) {
  const P = id => G.players.find(p => p.id === id);
  switch (G.phase) {
    case 'reveal': {
      if (!M) return `<div class="stage"><div class="big">Người chơi đang xem vai</div><p class="muted">${G.ready.length}/${G.players.length} đã sẵn sàng.</p></div>${villageHTML(G)}`;
      const ready = G.ready.includes(M.id);
      return `<div class="stage"><div class="big">Vai của bạn</div><p class="muted">Chạm vào lá bài để lật. Đừng để ai nhìn thấy!</p>
        ${flipCard(M.img, S.flipped, 'flip')}
        ${S.flipped ? `<h2>${esc(M.roleName)}</h2><p>${esc(M.roleVi)}</p><p><span class="pill team-${teamInfo(M.team)[1]}">${esc(teamInfo(M.team)[0])}</span></p>${notesHTML(M.notes)}` : ''}
        <button class="btn gold lg" data-a="ready" ${ready ? 'disabled' : ''}>${ready ? '✓ Đã sẵn sàng' : 'Tôi đã nhớ vai'}</button>
        <p class="small muted">${G.ready.length}/${G.players.length} người sẵn sàng</p></div>`;
    }
    case 'evening': {
      const can = S.view.isGM && G.gm && G.gm.canDraw;
      if (!G.event) return `<div class="stage"><div class="big">Hoàng hôn buông xuống…</div>
        ${flipCard(null, false)}
        ${can ? '<button class="btn gold lg" data-a="gm" data-v="draw">🎴 Rút thẻ sự kiện</button>' : `<p class="muted">${S.view.gmMode === 'human' ? 'Quản trò đang rút thẻ sự kiện…' : 'Máy đang rút thẻ sự kiện…'}</p>`}</div>`;
      return `<div class="stage"><div class="big">Sự kiện đêm nay</div>${flipCard(G.event.img, true, 'showEvent', true)}<h2>${esc(G.event.name)}</h2><p>${esc(G.event.vi)}</p></div>`;
    }
    case 'night': {
      if (M && M.prompt) return promptHTML(G, M);
      return `<div class="sleep"><div class="z">💤</div><div class="big serif" style="font-size:1.6rem;color:var(--gold2)">Cả làng đã ngủ say</div>
        <p class="muted">${M && M.alive ? 'Bạn không có hành động đêm nay. Hãy nhắm mắt và chờ bình minh…' : 'Bóng tối bao trùm ngôi làng…'}</p>
        ${S.view.isGM ? `<p class="small">Đang chờ: ${G.gm.waiting.map(id => esc(P(id).name)).join(', ') || 'không ai'}</p>` : ''}</div>`;
    }
    case 'morning': {
      const last = [...G.publicLog].reverse().find(l => l.kind === 'death' && l.day === G.day);
      return `<div class="stage"><div class="big">Bình minh ngày ${G.day}</div>${announceHTML(last)}${myNightNotes(G, M)}</div>${villageHTML(G)}`;
    }
    case 'discussion': {
      const K = G.skip;
      const skip = K && K.need ? `<div class="skip-box">${K.can ? `<button class="btn sm ${K.mine ? 'gold' : ''}" data-a="skipTalk">${K.mine ? '✓ Đã đồng ý bỏ phiếu ngay' : '⏩ Đồng ý bỏ phiếu ngay'}</button>` : ''}
        <span class="small muted">${K.count}/${K.need} người chơi (không tính máy) đồng ý kết thúc thảo luận</span></div>` : '';
      return `<div class="stage"><div class="big">Thảo luận</div><p class="muted">Trao đổi, nghi ngờ, buộc tội. Sau đó cả làng sẽ bỏ phiếu.${G.event && ['immense_loss', 'monster_outbreak'].includes(G.event.id) ? ' <b>Hôm nay không bỏ phiếu.</b>' : ''}</p>
        ${M && M.mutedToday ? '<p class="pill red">🤐 Bạn bị câm hôm nay</p>' : ''}${abilitiesHTML(M)}${skip}
        ${S.view.isGM || (M && M.alive) ? '<button class="btn sm" data-a="tab" data-v="chat">💬 Mở trò chuyện</button>' : ''}</div>${villageHTML(G)}`;
    }
    case 'vote': case 'runoff': {
      const V = G.vote;
      if (V.blind) {
        return `<div class="stage"><div class="big">🌑 Nhật thực – bỏ phiếu mù</div><p class="muted">Không ai nhìn thấy ai. Chọn một lá bài úp, mỗi lá là một người.</p>
          <p class="small">${V.count} phiếu đã bỏ</p></div>
          <div class="village">${V.blind.map((k, i) => `<div class="seat ${V.canVote ? 'pickable' : ''} ${V.mine === k ? 'sel' : ''}" data-a="${V.canVote ? 'vote' : ''}" data-v="${k}"><img class="mini-card" src="/cards/back.jpg" alt=""><div class="nm">Lá ${i + 1}</div></div>`).join('')}</div>
          ${V.canVote ? `<div class="center" style="margin-top:10px"><button class="btn sm ghost" data-a="vote" data-v="">Bỏ qua</button></div>` : ''}`;
      }
      const title = G.phase === 'runoff' ? 'Vòng chung kết' : 'Bỏ phiếu treo cổ';
      return `<div class="stage"><div class="big">${title}</div><p class="muted">${V.canVote ? 'Chạm vào người bạn muốn treo cổ. Chạm lại để rút phiếu.' : 'Bạn không thể bỏ phiếu.'}</p>${abilitiesHTML(M)}</div>
        ${villageHTML(G, { vote: V })}
        ${V.canVote ? `<div class="center" style="margin-top:10px"><button class="btn sm ghost ${V.mine === null ? 'gold' : ''}" data-a="vote" data-v="">Không bỏ phiếu ai</button></div>` : ''}`;
    }
    case 'defense': {
      const who = G.debatePair || [G.accused];
      const mine = M && who.includes(M.id);
      return `<div class="stage"><div class="big">${G.debatePair ? 'Đối chất' : 'Lời biện minh'}</div>
        <div class="row" style="justify-content:center;gap:24px;margin:14px 0">${who.map(id => `<div class="center">${av(P(id), 'lg')}<h2>${esc(P(id).name)}</h2></div>`).join('')}</div>
        <p>${mine ? '<b>Đến lượt bạn! Hãy thuyết phục dân làng tha cho bạn.</b>' : 'Hãy lắng nghe lời biện minh.'}</p>${abilitiesHTML(M)}</div>`;
    }
    case 'verdict': {
      const a = P(G.accused), V = G.verdict;
      return `<div class="stage"><div class="big">Giết hay tha?</div><div class="center">${av(a, 'lg')}<h2>${esc(a.name)}</h2></div>
        <p class="muted">${V.count} người đã phán quyết.</p>
        ${V.canVote ? `<div class="verdict-btns" style="max-width:420px;margin:0 auto"><button class="btn red ${V.mine === 'kill' ? 'chosen' : ''}" data-a="verdict" data-v="kill">🪢 Treo cổ</button><button class="btn green ${V.mine === 'spare' ? 'chosen' : ''}" data-a="verdict" data-v="spare">🕊️ Tha</button></div>`
        : M && M.id === G.accused ? '<p><b>Dân làng đang quyết định số phận của bạn…</b></p>' : ''}
        ${V.detail ? `<p class="small">Quản trò thấy: Giết ${V.detail.kill} – Tha ${V.detail.spare}</p>` : ''}</div>`;
    }
    case 'execution': {
      const R = G.verdictResult || {};
      const last = [...G.publicLog].reverse().find(l => l.day === G.day);
      return `<div class="stage"><div class="big">${R.killed ? '🪢 Bản án đã được thi hành' : '🕊️ Được tha bổng'}</div>
        ${R.killed || R.spared ? `<div class="center">${av(P(R.killed || R.spared), 'lg')}</div>` : ''}${announceHTML(last)}</div>${villageHTML(G)}`;
    }
    case 'monster': {
      const last = [...G.publicLog].reverse().find(l => l.kind === 'death' && l.day === G.day);
      return `<div class="stage"><div class="big">👹 Quái vật tràn vào làng!</div><div class="dice">🎲</div>${announceHTML(last)}</div>${villageHTML(G)}`;
    }
    case 'ended': return summaryHTML(G);
  }
  return villageHTML(G);
}

function flipCard(img, flipped, act, glow) {
  return `<div class="tcard ${flipped ? 'flip' : ''} ${glow ? 'glow' : ''}" ${act ? `data-a="${act}"` : ''}><div class="in">
    <div class="face back"><img src="/cards/back.jpg" alt="mặt sau"></div>
    <div class="face front">${img ? `<img src="${cardUrl(img)}" alt="">` : ''}</div></div></div>`;
}
function announceHTML(l) {
  if (!l) return '';
  const peace = /bình yên|được tha|không ai/.test(l.text);
  return `<div class="announce ${peace ? 'peace' : ''}">${esc(l.text)}</div>`;
}
function notesHTML(notes) { return (notes || []).length ? notes.map(n => `<div class="note">${esc(n.text)}</div>`).join('') : ''; }
function myNightNotes(G, M) {
  if (!M) return '';
  const n = M.notes.filter(x => x.day === G.day);
  return n.length ? `<div class="card-box" style="max-width:560px;margin:10px auto;text-align:left"><h3 style="margin-top:0">🔮 Điều bạn biết đêm qua</h3>${notesHTML(n)}</div>` : '';
}
function abilitiesHTML(M) {
  if (!M || !M.dayAbilities || !M.dayAbilities.length) return '';
  return `<div class="row" style="justify-content:center;margin:8px 0">${M.dayAbilities.map(a => `<button class="btn sm gold" data-a="ability" data-v="${a.kind}">${esc(a.label)}</button>`).join('')}</div>`;
}

// ------------------------------------------------------------------ village grid
function villageHTML(G, o = {}) {
  const M = G.me, vote = o.vote, pickSec = o.pick;
  const voters = {};
  if (vote && vote.who) for (const [a, t] of Object.entries(vote.who)) if (t) (voters[t] = voters[t] || []).push(a);
  const packPicks = {};
  if (pickSec && pickSec.pack && M.pack) for (const w of M.pack) for (const t of w.picks) (packPicks[t] = packPicks[t] || []).push(w.name);
  const packIcon = pickSec && pickSec.horde ? '🧟' : '🐺';
  return `<div class="village">${G.players.map(p => {
    let cls = 'seat', act = '', extra = '';
    if (!p.alive) cls += ' dead';
    if (M && p.id === M.id) cls += ' me';
    if (G.accused === p.id || (G.debatePair || []).includes(p.id)) cls += ' accused';
    if (vote && vote.canVote && vote.candidates.includes(p.id)) { cls += ' pickable'; act = `data-a="vote" data-v="${p.id}"`; if (vote.mine === p.id) cls += ' sel'; }
    if (pickSec) {
      const ok = pickSec.candidates.includes(p.id);
      if (ok) { cls += ' pickable'; act = `data-a="pick" data-k="${pickSec.key}" data-v="${p.id}"`; }
      else cls += ' dim';
      if ([].concat(S.sel[pickSec.key] || []).includes(p.id)) cls += ' sel';
      if (!ok && !p.alive && !pickSec.dead) return '';
    }
    const n = vote && vote.tally ? vote.tally[p.id] : 0;
    if (n) extra += `<span class="badge">${n}</span>`;
    if (packPicks[p.id]) extra += `<span class="packpicks" title="${esc(packPicks[p.id].join(', '))}">${packIcon}×${packPicks[p.id].length}</span>`;
    const role = p.role ? `<div class="rl">${esc(rname(p.role))}${p.team && p.team !== baseTeam(p.role) ? ' · ' + esc(teamInfo(p.team)[0]) : ''}</div>` : '';
    const marks = (p.wolf ? '🐺' : '') + (p.zombie ? '🧟' : '') + (p.lover ? '💘' : '') + (p.muted && p.alive ? '🤐' : '');
    return `<div class="${cls}" ${act}>${marks ? `<span class="wolfmark">${marks}</span>` : ''}${extra}${av(p)}<div class="nm">${esc(p.name)}</div>${role}
      ${voters[p.id] ? `<div class="voters">${voters[p.id].map(id => av(G.players.find(x => x.id === id), 'sm')).join('')}</div>` : ''}
      ${p.tags && p.tags.length && S.view.isGM ? `<div class="tagline">${p.tags.map(esc).join(' · ')}</div>` : ''}
      ${!p.alive && G.phase === 'ended' && p.cause ? `<div class="tagline">${esc(p.cause)}</div>` : ''}</div>`;
  }).join('')}</div>`;
}

// ------------------------------------------------------------------ night prompt
function promptHTML(G, M) {
  const pr = M.prompt;
  const sub = M.submitted;
  let h = `<div class="card-box prompt"><div class="head"><img class="mini-card" src="${cardUrl(M.img)}" alt="" data-a="showCard"><div><h2>${esc(pr.title)}</h2><p class="muted" style="margin:.2em 0">${esc(pr.text)}</p></div></div>`;
  if (pr.disabled) return h + '</div>';
  const secs = pr.sections;
  for (const s of secs) {
    if (s.info) { h += `<div class="sec info">${esc(s.label)}</div>`; continue; }
    const on = pr.exclusive ? S.mode === s.key : true;
    if (pr.exclusive) h += `<div class="sec opt ${on ? 'on' : ''}" data-a="mode" data-v="${s.key}"><div class="lbl">${on ? '◉' : '○'} ${esc(s.label)}</div>`;
    else h += `<div class="sec"><div class="lbl">${esc(s.label)}${s.pick > 1 ? ` <span class="small muted">(chọn ${s.pick})</span>` : ''}</div>`;
    if (s.pick === 0 && !pr.exclusive) h += `<label class="toggle"><input type="checkbox" data-a="toggle" data-v="${s.key}" ${S.sel[s.key] ? 'checked' : ''}> Dùng</label>`;
    if (s.pick > 0 && on) h += villageHTML(G, { pick: s });
    if (s.pack && M.pack) h += `<div class="small muted" style="margin-top:8px">${s.horde ? 'Đàn Zombie' : 'Bầy Sói'}: ${M.pack.map(w => `${esc(w.name)} → ${w.picks.map(id => esc(G.players.find(p => p.id === id).name)).join(' + ') || '…'}`).join(' · ')}</div>`;
    h += '</div>';
  }
  h += `<div class="row" style="justify-content:center;margin-top:8px"><button class="btn gold" data-a="submit">✔ Xác nhận</button><button class="btn ghost" data-a="skipNight">Bỏ qua đêm nay</button></div>`;
  if (sub) h += `<p class="center submitted">✓ Đã gửi${Object.keys(sub).length ? '' : ' (bỏ qua)'} — có thể đổi ý trước khi hết giờ.</p>`;
  if (pr.wolf) h += '<p class="center small muted">Bầy Sói nên chọn cùng một nạn nhân. Nếu chọn khác nhau, máy sẽ chọn ngẫu nhiên. Trò chuyện ở kênh “Bầy Sói”.</p>';
  return h + '</div>';
}

// ------------------------------------------------------------------ GM controls
function gmControlsHTML(G) {
  return `<h3 style="margin-top:0">🎩 Bảng điều khiển quản trò</h3><div class="gm-controls">
    <button class="btn sm gold" data-a="gm" data-v="skip">⏭ Sang bước tiếp</button>
    <button class="btn sm" data-a="gm" data-v="extend">⏱ +30 giây</button>
    ${G.paused ? '<button class="btn sm" data-a="gm" data-v="resume">▶ Tiếp tục</button>' : '<button class="btn sm" data-a="gm" data-v="pause">⏸ Tạm dừng</button>'}
    ${G.gm.canDraw ? '<button class="btn sm gold" data-a="gm" data-v="draw">🎴 Rút sự kiện</button>' : ''}
    <button class="btn sm red" data-a="gmEnd">⏹ Kết thúc ván</button></div>
    <p class="small muted">Vai của từng người, hành động đêm và nhật ký đầy đủ ở thẻ “Quản trò” bên cạnh.</p>`;
}
function gmPanelHTML(G) {
  const P = id => G.players.find(p => p.id === id);
  const rows = G.players.map(p => `<tr class="${p.alive ? '' : 'dead'}"><td>${av(p, 'sm')}</td><td><b>${esc(p.name)}</b><div class="small team-${teamInfo(p.team)[1]}">${esc(teamInfo(p.team)[0])}</div></td>
    <td><img class="thumb" src="${cardUrl(p.img)}" alt=""></td><td>${esc(rname(p.role))}${p.baseRole !== p.role ? `<div class="small muted">gốc: ${esc(rname(p.baseRole))}</div>` : ''}
    ${(p.tags || []).length ? `<div class="small muted">${p.tags.map(esc).join(' · ')}</div>` : ''}
    ${G.gm.subs[p.id] != null ? `<div class="small" style="color:var(--green)">🌙 ${esc(G.gm.subs[p.id] || 'bỏ qua')}</div>` : G.gm.waiting.includes(p.id) ? '<div class="small" style="color:var(--gold2)">⏳ chưa chọn</div>' : ''}</td></tr>`).join('');
  return `<table class="gm-table"><tbody>${rows}</tbody></table><h3>Nhật ký chi tiết</h3>${logHTML(G.gm.log)}`;
}
function logHTML(log) {
  let h = '', cur = '';
  for (const e of log) {
    const k = e.phase === 'setup' ? 'Chuẩn bị' : e.phase === 'end' ? 'Kết thúc' : `${e.phase === 'night' ? 'Đêm' : 'Ngày'} ${e.day}`;
    if (k !== cur) { cur = k; h += `<div class="logday">${k}</div>`; }
    h += `<div class="logline ${e.kind || (/☠/.test(e.text) ? 'death' : /Sự kiện/.test(e.text) ? 'event' : '')}">${esc(e.text)}</div>`;
  }
  return h || '<p class="muted">Chưa có gì.</p>';
}

// ------------------------------------------------------------------ summary
function summaryHTML(G) {
  const R = G.result, host = S.view.hostId === S.view.me.id;
  const winners = new Set(R.winners.concat(R.side.map(s => s.id)));
  const label = { village: '🏡 Phe Dân chiến thắng', wolf: '🐺 Bầy Sói chiến thắng', vampire: '🧛 Ma cà rồng chiến thắng', zombie: '🧟 Zombie chiến thắng', none: '⚖️ Không ai thắng' }[R.team] || `⭐ ${rname(R.team)} chiến thắng`;
  const snaps = R.snapshots;
  const table = `<div class="sum-wrap"><table class="sum-table"><thead><tr><th>Người chơi</th>${snaps.map(s => `<th>${esc(s.label)}</th>`).join('')}</tr></thead><tbody>
    ${R.players.map(p => `<tr class="${winners.has(p.id) ? 'win' : ''}"><td><div class="row" style="gap:6px;flex-wrap:nowrap">${av(p, 'sm')} ${esc(p.name)} ${winners.has(p.id) ? '🏆' : ''}</div></td>
      ${snaps.map(s => { const r = s.rows.find(x => x.id === p.id); return `<td class="${r.alive ? '' : 'dead'}"><span class="team-${teamInfo(r.team)[1]}">${esc(rname(r.role))}</span>${r.alive ? '' : ' ☠'}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div>`;
  return `<div class="winner"><div class="trophy">🏆</div><h1 class="serif" style="margin:.2em 0;color:var(--gold2)">${esc(label)}</h1><p>${esc(R.text)}</p>
      ${R.side.length ? `<p class="small">Thắng phụ: ${R.side.map(s => esc(s.text)).join(' ')}</p>` : ''}</div>
    <div class="card-box"><h3 style="margin-top:0">Vai của mọi người qua từng ngày</h3>${table}</div>
    <div class="card-box"><div class="gallery">${R.players.map(p => `<div class="g" data-a="showCardOf" data-v="${p.id}"><img src="${cardUrl(p.img)}" alt=""><div class="center small" style="padding:4px">${esc(p.name)}${p.alive ? '' : ' ☠'}</div></div>`).join('')}</div></div>
    <div class="card-box"><div class="row between"><h3 style="margin:0">Nhật ký hành động</h3><button class="btn sm" data-a="downloadLog">⬇ Tải nhật ký</button></div>${logHTML(R.log)}</div>
    <div class="card-box center">${host ? '<button class="btn gold lg" data-a="start">🔁 Chơi ván mới</button> <button class="btn" data-a="toLobby">🏚️ Về phòng chờ</button>' : '<p class="muted">Chờ chủ phòng bắt đầu ván mới…</p>'}</div>`;
}

// ------------------------------------------------------------------ side panel
function renderSide() {
  const v = S.view, G = g();
  const tabs = [['chat', '💬 Trò chuyện']];
  if (G) { if (G.me) tabs.push(['role', '🃏 Vai']); tabs.push(['log', '📜 Thông báo']); if (v.isGM) tabs.push(['gm', '🎩 Quản trò']); }
  else tabs.push(['rules', '📖 Luật']);
  if (!tabs.some(t => t[0] === S.tab)) S.tab = 'chat';
  const mobile = innerWidth < 900;
  $('#side').classList.toggle('collapsed', mobile && !S.panelOpen);
  setHTML($('#tabs'), tabs.map(([k, t]) => `<button data-a="tab" data-v="${k}" class="${S.tab === k && (!mobile || S.panelOpen) ? 'on' : ''}">${t}${k === 'chat' && S.unread ? `<span class="n">${S.unread}</span>` : ''}</button>`).join(''));
  let h = '';
  if (S.tab === 'chat') {
    const chat = G ? G.chat : v.chat || [];
    h = chat.length ? chat.map(m => `<div class="msg ${m.ch} ${/Quản trò/.test(m.name) ? 'gm' : ''}"><b>${esc(m.name)}</b>${m.ch !== 'day' && m.ch !== 'lobby' ? ` <span class="pill">${CH_NAME[m.ch]}</span>` : ''}<span class="t">${new Date(m.t).toLocaleTimeString('vi', { hour: '2-digit', minute: '2-digit' })}</span><div>${esc(m.text)}</div></div>`).join('') : '<p class="muted center">Chưa có tin nhắn.</p>';
    if (S.panelOpen || !mobile) S.unread = 0;
  } else if (S.tab === 'role' && G && G.me) {
    const M = G.me;
    h = `<div class="row" style="align-items:flex-start;flex-wrap:nowrap"><img class="mini-card" style="width:96px" src="${cardUrl(M.img)}" data-a="showCard" alt=""><div><h2 style="margin:0">${esc(M.roleName)}</h2>
      <span class="pill team-${teamInfo(M.team)[1]}">${esc(teamInfo(M.team)[0])}</span><p class="small">${esc(M.roleVi)}</p></div></div>
      <h3>Những gì bạn biết</h3>${notesHTML(M.notes) || '<p class="muted small">Chưa có thông tin.</p>'}
      ${G.deckRoles ? `<h3>Các vai trong ván</h3><div class="row" style="gap:6px">${G.deckRoles.map(d => `<span class="pill team-${d.team === 'solo' ? 'solo' : d.team}" data-a="roleInfo" data-v="${d.id}" style="cursor:pointer">${esc(rname(d.id))}${d.n > 1 ? ' ×' + d.n : ''}</span>`).join('')}</div>` : ''}`;
  } else if (S.tab === 'log' && G) {
    h = logHTML(G.publicLog.map(l => ({ ...l, text: l.text })));
  } else if (S.tab === 'gm' && G && v.isGM) {
    h = gmPanelHTML(G);
  } else if (S.tab === 'rules') h = rulesHTML();
  const panel = $('#panel');
  const atBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 40;
  setHTML(panel, h);
  if (S.tab === 'chat' && atBottom) panel.scrollTop = panel.scrollHeight;
  // chat form
  const chans = G ? G.canChat : ['lobby'];
  const form = $('#chatForm');
  form.classList.toggle('hidden', S.tab !== 'chat' || !chans.length || (G && G.me && chans.length === 1 && chans[0] === 'day' && !G.me.canTalk && G.phase !== 'ended'));
  const sel = $('#chatCh');
  const opts = chans.map(c => `<option value="${c}">${CH_NAME[c]}</option>`).join('');
  if (sel._h !== opts) { const cur = sel.value; sel.innerHTML = opts; sel._h = opts; if (chans.includes(cur)) sel.value = cur; else if (G && G.phase === 'night' && chans.includes('wolf')) sel.value = 'wolf'; }
  sel.classList.toggle('hidden', chans.length < 2);
}

function rulesHTML() {
  return `<h3 style="margin-top:0">Vòng chơi</h3>
  <div class="note">🌙 <b>Đêm:</b> các vai có kỹ năng đêm thức dậy và chọn mục tiêu trên máy của mình. Bầy Sói chọn chung 1 nạn nhân (chọn khác nhau thì máy chọn ngẫu nhiên).</div>
  <div class="note">🌅 <b>Bình minh:</b> công bố người chết, không tiết lộ nguyên nhân và vai.</div>
  <div class="note">🗣️ <b>Thảo luận</b> (mặc định 5 phút) → 🗳️ <b>Bỏ phiếu</b> chọn người bị treo → 🎤 <b>Biện minh</b> 1 phút → ⚖️ <b>Giết hay tha</b>: nhiều phiếu Giết hơn thì người đó bị loại (vai vẫn giữ bí mật).</div>
  <div class="note">🌆 <b>Hoàng hôn:</b> rút thẻ sự kiện cho đêm nay và ngày hôm sau.</div>
  <div class="note">🏆 <b>Kết thúc:</b> máy công bố toàn bộ vai theo từng ngày và nhật ký hành động.</div>
  <h3>Điều kiện thắng</h3><p class="small">Phe Dân thắng khi hết Sói (và hết Ma cà rồng/Zombie). Phe Sói thắng khi số Sói ≥ số người còn lại. Các vai đơn độc có điều kiện riêng trên lá bài.</p>`;
}

// ------------------------------------------------------------------ modals
function renderModal() {
  const m = S.modal, G = g();
  if (!m) { setHTML($('#modal'), ''); return; }
  let body = '', wide = false, closable = true;
  if (m.type === 'event' && G && G.event) {
    body = `<div class="center"><div class="muted">Sự kiện đêm ${G.day + (G.phase === 'evening' ? 1 : 0)}</div>${flipCard(G.event.img, m.flip !== false, null, true)}<h2>${esc(G.event.name)}</h2><p>${esc(G.event.vi)}</p></div>`;
  } else if (m.type === 'verdict' && G && G.phase === 'verdict') {
    const a = G.players.find(p => p.id === G.accused);
    body = `<div class="center"><h2>⚖️ Phán quyết</h2>${av(a, 'lg')}<h2>${esc(a.name)}</h2><p class="muted">Treo cổ hay tha cho người này?</p>
      <div class="verdict-btns"><button class="btn red ${G.verdict.mine === 'kill' ? 'chosen' : ''}" data-a="verdict" data-v="kill">🪢 Treo cổ</button><button class="btn green ${G.verdict.mine === 'spare' ? 'chosen' : ''}" data-a="verdict" data-v="spare">🕊️ Tha</button></div></div>`;
  } else if (m.type === 'morning' && G) {
    const last = [...G.publicLog].reverse().find(l => l.kind === 'death' && l.day === G.day);
    const rev = G.publicLog.filter(l => l.kind === 'revive' && l.day === G.day);
    body = `<div class="center"><div style="font-size:3rem">🌅</div><h2>Bình minh ngày ${G.day}</h2>${announceHTML(last)}${rev.map(announceHTML).join('')}</div>${myNightNotes(G, G.me)}
      <div class="center"><button class="btn gold" data-a="closeModal">Đã hiểu</button></div>`;
  } else if (m.type === 'monster' && G && G.monster) {
    body = `<div class="center"><h2>👹 Monster Outbreak</h2><div class="dice">🎲</div>${G.monster.rolls.map(r => `<p>${esc(r)}</p>`).join('')}<p><b>${esc(G.players.find(p => p.id === G.monster.victim).name)}</b> đã bị quái vật bắt đi.</p></div>`;
  } else if (m.type === 'card') {
    body = `<div class="center">${flipCard(m.img, true, null, true)}${m.title ? `<h2>${esc(m.title)}</h2>` : ''}${m.text ? `<p>${esc(m.text)}</p>` : ''}</div>`;
  } else if (m.type === 'gallery' || m.type === 'exclude') {
    wide = true;
    const host = S.view && S.view.hostId === S.view.me.id && !g();
    const ex = new Set(S.view ? S.view.settings.excluded : []);
    const roles = Object.values(S.roles);
    const groups = [['village', 'Phe Dân'], ['wolf', 'Phe Sói'], ['solo', 'Đơn độc'], ['zombie', 'Zombie']];
    body = `<h2>${m.type === 'exclude' ? 'Chọn lá được dùng' : 'Thư viện vai'}</h2>${m.type === 'exclude' ? `<p class="small muted">${host ? 'Chạm để bật/tắt một lá. ' : ''}Adventurer và Werewolf luôn được dùng.</p>` : ''}
      ${groups.map(([t, n]) => `<h3>${n}</h3><div class="gallery">${roles.filter(r => r.team === t).map(r => `<div class="g ${m.type === 'exclude' && ex.has(r.id) ? 'off' : ''}" data-a="${m.type === 'exclude' && host ? 'toggleRole' : 'roleInfo'}" data-v="${r.id}" title="${esc(r.vi)}">
        <img src="${cardUrl(r.img)}" alt="${esc(r.name)}" loading="lazy"><span class="pill pts ${r.points > 0 ? 'green' : r.points < 0 ? 'red' : ''}">${r.points > 0 ? '+' : ''}${r.points}</span></div>`).join('')}</div>`).join('')}
      <h3>Thẻ sự kiện</h3><div class="gallery">${Object.values(S.events).map(e => `<div class="g" data-a="eventInfo" data-v="${e.id}"><img src="${cardUrl(e.img)}" alt="${esc(e.name)}" loading="lazy"></div>`).join('')}</div>`;
  } else if (m.type === 'help') {
    body = `<h2>Cách chơi</h2><ol><li>Một người <b>tạo phòng</b> và gửi mã/link cho mọi người.</li><li>Mỗi người mở link trên máy của mình, đặt tên và chọn hình đại diện.</li>
      <li>Chủ phòng chọn <b>máy</b> hoặc <b>một người chơi</b> làm quản trò, chỉnh thời gian rồi bấm <b>Bắt đầu</b>.</li><li>Máy chia vai ngẫu nhiên, cân bằng theo điểm của các lá.</li></ol>${rulesHTML()}`;
  } else if (m.type === 'confirmEnd') {
    body = `<h2>Kết thúc ván?</h2><p>Ván sẽ dừng ngay và công bố toàn bộ vai.</p><div class="row"><button class="btn red" data-a="gm" data-v="end">Kết thúc</button><button class="btn" data-a="closeModal">Huỷ</button></div>`;
  } else { S.modal = null; setHTML($('#modal'), ''); return; }
  setHTML($('#modal'), `<div class="overlay" data-a="${closable ? 'overlay' : ''}"><div class="dialog ${wide ? 'wide' : ''}"><button class="close" data-a="closeModal" aria-label="Đóng">✕</button>${body}</div></div>`);
}

// ------------------------------------------------------------------ actions
const ACT = {
  async create() { if (!saveProfile()) return; const r = await send('create', S.profile); if (r.ok) setSess(r); },
  async join() {
    if (!saveProfile()) return;
    const code = ($('#codeIn').value || '').trim().toUpperCase();
    if (code.length < 4) return toast('Nhập mã phòng');
    const prev = S.sess && S.sess.code === code ? S.sess : {};
    const r = await send('join', { code, ...S.profile, pid: prev.pid, token: prev.token });
    if (r.ok) setSess(r);
  },
  avatar(v) { S.profile.avatar = +v; keepName(); store('profile', S.profile); render(); },
  color(v) { S.profile.color = +v; keepName(); store('profile', S.profile); render(); },
  gallery() { S.modal = { type: 'gallery' }; render(); },
  exclude() { S.modal = { type: 'exclude' }; render(); },
  help() { S.modal = { type: 'help' }; render(); },
  install() { if (S.installEvt) { S.installEvt.prompt(); S.installEvt = null; render(); } },
  copy() { const link = `${location.origin}/?room=${S.view.code}`; (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => toast('Đã sao chép link mời'), () => prompt('Link mời', link)); },
  share() { navigator.share({ title: 'Ma Sói', text: `Vào phòng Ma Sói, mã ${S.view.code}`, url: `${location.origin}/?room=${S.view.code}` }).catch(() => {}); },
  async leave() { if (!confirm('Rời phòng?')) return; await send('leave'); S.sess = null; store('sess', null); S.view = null; history.replaceState(null, '', '/'); render(); },
  kick(v) { if (confirm('Mời người này ra khỏi phòng?')) send('kick', v); },
  set(v, el) { const k = el.dataset.k; send('settings', { [k]: v === 'true' ? true : v === 'false' ? false : v }); },
  toggleRole(v) { const ex = new Set(S.view.settings.excluded); ex.has(v) ? ex.delete(v) : ex.add(v); send('settings', { excluded: [...ex] }); },
  start() { send('start'); },
  addBots() { const n = Math.max(1, Math.min(50, parseInt(($('#botCount') || {}).value, 10) || 1)); S.botCount = n; send('addBots', n); },
  clearBots() { if (confirm('Xoá tất cả máy khỏi phòng?')) send('clearBots'); },
  skipTalk() { const K = g().skip; send('skipTalk', !(K && K.mine)); },
  toLobby() { send('lobby'); },
  flip() { S.flipped = !S.flipped; render(); },
  ready() { S.flipped = true; send('ready'); },
  mode(v) { const pr = me().prompt; if (S.mode !== v) { S.mode = v; S.sel = {}; const s = pr.sections.find(x => x.key === v); if (s && s.pick === 0) S.sel[v] = true; } render(); },
  pick(v, el) {
    const pr = me().prompt, key = el.dataset.k, s = pr.sections.find(x => x.key === key);
    if (pr.exclusive && S.mode !== key) { S.mode = key; S.sel = {}; }
    let cur = [].concat(S.sel[key] || []);
    if (cur.includes(v)) cur = cur.filter(x => x !== v);
    else { cur.push(v); while (cur.length > s.pick) cur.shift(); }
    S.sel[key] = cur; render();
  },
  toggle(v, el) { S.sel[v] = el.checked; render(); },
  async submit() {
    const pr = me().prompt, acts = {};
    for (const s of pr.sections) {
      if (s.info || (pr.exclusive && S.mode !== s.key)) continue;
      const val = S.sel[s.key];
      if (s.pick === 0) { if (val === true) acts[s.key] = true; continue; }
      const ids = [].concat(val || []);
      if (!ids.length) continue;
      if (ids.length !== s.pick) return toast(`Hãy chọn ${s.pick} người cho: ${s.label}`);
      acts[s.key] = ids;
    }
    if (pr.exclusive && !S.mode) return toast('Hãy chọn một hành động, hoặc bấm Bỏ qua');
    const r = await send('night', acts); if (r.ok) toast('Đã gửi lựa chọn');
  },
  skipNight() { S.sel = {}; S.mode = null; send('night', {}); },
  vote(v) { const V = g().vote; send('vote', V.mine === v && v ? null : v || null); },
  verdict(v) { send('verdict', v).then(r => { if (r.ok && S.modal && S.modal.type === 'verdict') { S.modal = null; render(); } }); },
  ability(v) { if (confirm('Lộ vai của bạn cho cả làng?')) send('ability', v); },
  gm(v) { if (S.modal && S.modal.type === 'confirmEnd') S.modal = null; send('gm', v); },
  gmEnd() { S.modal = { type: 'confirmEnd' }; render(); },
  tab(v) { const mobile = innerWidth < 900; if (mobile && S.tab === v && S.panelOpen) S.panelOpen = false; else { S.tab = v; S.panelOpen = true; } if (v === 'chat') S.unread = 0; render(); if (v === 'chat') setTimeout(() => { const p = $('#panel'); p.scrollTop = p.scrollHeight; }, 0); },
  showEvent() { S.modal = { type: 'event' }; render(); },
  showCard() { const M = me(); S.modal = { type: 'card', img: M.img, title: M.roleName, text: M.roleVi }; render(); },
  showCardOf(v) { const p = g().result.players.find(x => x.id === v); S.modal = { type: 'card', img: p.img, title: `${p.name} – ${rname(p.role)}`, text: p.cause ? 'Chết: ' + p.cause : 'Sống sót' }; render(); },
  roleInfo(v) { const r = S.roles[v]; S.modal = { type: 'card', img: r.img, title: `${r.name} (${r.points > 0 ? '+' : ''}${r.points})`, text: r.vi, back: S.modal }; render(); },
  eventInfo(v) { const e = S.events[v]; S.modal = { type: 'card', img: e.img, title: e.name, text: e.vi, back: S.modal }; render(); },
  closeModal() { S.modal = S.modal && S.modal.back ? S.modal.back : null; render(); },
  overlay(_v, _el, ev) { if (ev.target.classList.contains('overlay')) ACT.closeModal(); },
  downloadLog() {
    const R = g().result;
    const lines = [`MA SÓI – Phòng ${S.view.code}`, `Kết quả: ${R.text}`, '', 'VAI CỦA NGƯỜI CHƠI:', ...R.players.map(p => `- ${p.name}: ${rname(p.baseRole)}${p.baseRole !== p.role ? ' → ' + rname(p.role) : ''} (${teamInfo(p.team)[0]})${p.alive ? '' : ' – chết ngày ' + p.diedDay + ': ' + p.cause}`), '', 'NHẬT KÝ:'];
    let cur = '';
    for (const e of R.log) { const k = e.phase === 'setup' ? 'Chuẩn bị' : e.phase === 'end' ? 'Kết thúc' : `${e.phase === 'night' ? 'Đêm' : 'Ngày'} ${e.day}`; if (k !== cur) { cur = k; lines.push('', `== ${k} ==`); } lines.push(e.text); }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
    a.download = `masoi-${S.view.code}-${new Date().toISOString().slice(0, 10)}.txt`; a.click();
  },
};
function keepName() { const n = $('#nameIn'); if (n) S.profile.name = n.value.trim(); }
function saveProfile() {
  keepName();
  if (!S.profile.name) { toast('Hãy đặt tên cho nhân vật của bạn'); $('#nameIn') && $('#nameIn').focus(); return false; }
  store('profile', S.profile); return true;
}
function setSess(r) { S.sess = { code: r.code, pid: r.pid, token: r.token }; store('sess', S.sess); history.replaceState(null, '', `/?room=${r.code}`); }

document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-a]');
  if (!el || !el.dataset.a) return;
  if (el.tagName === 'INPUT' && el.type === 'checkbox' && ev.type === 'click') { ACT[el.dataset.a] && ACT[el.dataset.a](el.dataset.v, el, ev); return; }
  const fn = ACT[el.dataset.a];
  if (fn) { if (el.dataset.a !== 'overlay') ev.stopPropagation(); fn(el.dataset.v, el, ev); }
});
document.addEventListener('change', ev => {
  const el = ev.target;
  if (el.dataset && el.dataset.set) send('settings', { [el.dataset.set]: el.value });
  if (el.id === 'botCount') S.botCount = Math.max(1, Math.min(50, parseInt(el.value, 10) || 1));
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Enter' && ev.target.id === 'codeIn') ACT.join();
  if (ev.key === 'Enter' && ev.target.id === 'botCount') ACT.addBots();
  if (ev.key === 'Escape' && S.modal) ACT.closeModal();
});
$('#chatForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const inp = $('#chatInput'), text = inp.value.trim();
  if (!text) return;
  const ch = g() ? $('#chatCh').value || g().canChat[0] : 'lobby';
  const r = await send('chat', { ch, text });
  if (r.ok) inp.value = '';
});
window.addEventListener('resize', () => render());
render();
