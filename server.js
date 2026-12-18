'use strict';
// Ma Sói online – room server. Serves the PWA and runs every room's game over Socket.IO.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./src/game');
const { BotBrain, makeBot } = require('./src/bots');
const { ROLES, EVENTS, generateDeck, deckPoints, BY_ID } = require('./src/roles');

const PORT = process.env.PORT || 3000;
const LOG_DIR = process.env.LOG_DIR || path.join(__dirname, 'data', 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });

const app = express();
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, file) => { if (/sw\.js$|index\.html$|\.webmanifest$/.test(file)) res.setHeader('Cache-Control', 'no-cache'); },
}));
app.get('/api/roles', (_req, res) => res.json({
  roles: ROLES.map(r => ({ id: r.id, name: r.name, vi: r.vi, team: r.team, points: r.points, img: r.img, magic: r.magic, mute: r.mute, basic: r.basic })),
  events: EVENTS,
}));
app.get('/api/logs/:file', (req, res) => {
  const f = path.basename(req.params.file);
  const full = path.join(LOG_DIR, f);
  if (!f.endsWith('.json') || !fs.existsSync(full)) return res.status(404).end();
  res.download(full);
});
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false }, pingInterval: 10000, pingTimeout: 20000 });

// ------------------------------------------------------------------ rooms
const rooms = new Map();
const DEFAULTS = {
  preset: 'full', excluded: [], events: true, eventFrom: 2, showDeck: true,
  revealTime: 25, nightTime: 60, morningTime: 10, discussTime: 300, voteTime: 60, defenseTime: 60, verdictTime: 20, eventTime: 10,
};
const LIMITS = { revealTime: [5, 120], nightTime: [15, 300], morningTime: [3, 60], discussTime: [10, 1800], voteTime: [10, 300], defenseTime: [10, 300], verdictTime: [5, 120], eventTime: [3, 60], eventFrom: [1, 5] };
const MIN_PLAYERS = 4, MAX_PLAYERS = 24;   // MAX_PLAYERS caps humans only; bots are unlimited
const MAX_BOTS_PER_ADD = 50;
const humans = room => room.players.filter(p => !p.bot);

const newCode = () => { let c; do { c = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); } while (rooms.has(c)); return c; };
const newId = () => crypto.randomBytes(6).toString('hex');
const clean = (s, n = 18) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);

function makePlayer(d) {
  return { id: newId(), token: crypto.randomBytes(16).toString('hex'), name: clean(d.name) || 'Người lạ', avatar: (d.avatar | 0) % 64, color: (d.color | 0) % 16, connected: true, sockets: new Set() };
}

function roomView(room, pid) {
  const me = room.players.find(p => p.id === pid);
  const isGM = room.gmMode === 'human' && room.gmId === pid;
  const v = {
    code: room.code, hostId: room.hostId, gmMode: room.gmMode, gmId: room.gmId, settings: room.settings, isGM,
    me: me ? { id: me.id, name: me.name, avatar: me.avatar, color: me.color } : null,
    players: room.players.map(p => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color, connected: p.connected, bot: !!p.bot })),
    lastLog: room.lastLogFile || null,
  };
  if (!room.game) v.chat = room.chat.slice(-100);
  if (room.game) v.game = room.game.view(pid, isGM);
  else {
    const n = room.players.length - (room.gmMode === 'human' && room.gmId ? 1 : 0);
    v.lobby = { count: n, bots: room.players.filter(p => p.bot).length, min: MIN_PLAYERS, max: MAX_PLAYERS, wolves: Math.max(1, Math.floor((n + 1) / 4)) };
  }
  return v;
}

function broadcast(room) {
  if (room._bc) return;
  room._bc = setImmediate(() => {
    room._bc = null;
    for (const p of room.players) for (const sid of p.sockets) io.to(sid).emit('state', roomView(room, p.id));
  });
}

function saveLog(room) {
  const g = room.game;
  if (!g) return;
  if (!room.logFile) {
    const d = new Date(g.startedAt), z = n => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
    room.logFile = `${room.code}-${ts}.json`;
  }
  const data = { room: room.code, gmMode: room.gmMode, gm: room.gmId ? (room.players.find(p => p.id === room.gmId) || {}).name : 'Máy', ...g.record() };
  fs.writeFile(path.join(LOG_DIR, room.logFile), JSON.stringify(data, null, 1), () => {});
  if (g.phase === 'ended') room.lastLogFile = room.logFile;
}

function startGame(room) {
  const seats = room.players.filter(p => !(room.gmMode === 'human' && p.id === room.gmId));
  if (seats.length < MIN_PLAYERS) return `Cần ít nhất ${MIN_PLAYERS} người chơi`;
  const s = room.settings;
  const deck = generateDeck(seats.length, { preset: s.preset, excluded: s.excluded, events: s.events });
  room.logFile = null;
  stopGame(room);
  const botIds = seats.filter(p => p.bot).map(p => p.id);
  const game = room.game = new Game(seats.map(p => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color })), deck,
    { ...s, gmMode: room.gmMode, botIds },
    { changed: () => { broadcast(room); if (room.brain && room.game === game) room.brain.poke(); }, save: () => saveLog(room) });
  room.brain = botIds.length ? new BotBrain(game, botIds) : null;
  room.game.L(0, 'setup', `Quản trò: ${room.gmMode === 'human' ? (room.players.find(p => p.id === room.gmId) || {}).name : 'Máy'}. Bộ bài ${deck.length} lá, tổng điểm ${deckPoints(deck) > 0 ? '+' : ''}${deckPoints(deck)}.`);
  room.game.start();
  return null;
}

function stopGame(room) {
  if (room.game) room.game.stop();
  if (room.brain) { room.brain.stop(); room.brain = null; }
}

// ------------------------------------------------------------------ sockets
io.on('connection', socket => {
  let room = null, player = null;
  const ok = (cb, data) => typeof cb === 'function' && cb({ ok: true, ...data });
  const fail = (cb, error) => typeof cb === 'function' && cb({ ok: false, error });
  const attach = (r, p) => {
    room = r; player = p;
    p.sockets.add(socket.id); p.connected = true;
    socket.join(r.code);
    r.lastActive = Date.now();
    broadcast(r);
  };
  const guard = fn => (...args) => {
    const cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
    try {
      if (!room || !player || !rooms.has(room.code)) return fail(cb, 'Bạn chưa ở trong phòng');
      const r = room;
      r.lastActive = Date.now();
      const err = fn(...args);
      if (err) fail(cb, err); else { ok(cb); if (rooms.has(r.code)) broadcast(r); }
    } catch (e) { console.error(e); fail(cb, 'Lỗi máy chủ'); }
  };
  const isHost = () => room.hostId === player.id;
  const isGM = () => room.gmMode === 'human' && room.gmId === player.id;

  socket.on('create', (d, cb) => {
    if (room) return fail(cb, 'Bạn đang ở trong một phòng');
    const p = makePlayer(d || {});
    const r = { code: newCode(), hostId: p.id, gmMode: 'machine', gmId: null, settings: { ...DEFAULTS }, players: [p], game: null, chat: [], createdAt: Date.now(), lastActive: Date.now() };
    rooms.set(r.code, r);
    attach(r, p);
    ok(cb, { code: r.code, pid: p.id, token: p.token });
  });

  socket.on('join', (d, cb) => {
    d = d || {};
    const r = rooms.get(String(d.code || '').toUpperCase().trim());
    if (!r) return fail(cb, 'Không tìm thấy phòng');
    let p = d.pid && r.players.find(x => x.id === d.pid && x.token === d.token);
    if (!p) {
      if (r.game && r.game.phase !== 'ended') return fail(cb, 'Ván đang diễn ra, không thể vào thêm');
      if (humans(r).length >= MAX_PLAYERS + 1) return fail(cb, 'Phòng đã đầy');
      p = makePlayer(d);
      if (r.players.some(x => x.name.toLowerCase() === p.name.toLowerCase())) p.name = (p.name + ' ' + (r.players.length + 1)).slice(0, 20);
      r.players.push(p);
    }
    if (room && room !== r) { player.sockets.delete(socket.id); socket.leave(room.code); }
    attach(r, p);
    ok(cb, { code: r.code, pid: p.id, token: p.token });
  });

  socket.on('profile', guard(d => {
    if (room.game && room.game.phase !== 'ended') return 'Không đổi được khi đang chơi';
    player.name = clean(d.name) || player.name; player.avatar = (d.avatar | 0) % 64; player.color = (d.color | 0) % 16;
  }));

  socket.on('leave', guard(() => {
    if (room.game && room.game.phase !== 'ended') { player.sockets.delete(socket.id); player.connected = player.sockets.size > 0; socket.leave(room.code); room = null; return null; }
    removePlayer(room, player);
    socket.leave(room.code);
    room = null; player = null;
  }));

  socket.on('settings', guard(d => {
    if (!isHost()) return 'Chỉ chủ phòng được đổi cài đặt';
    if (room.game && room.game.phase !== 'ended') return 'Ván đang diễn ra';
    const s = room.settings;
    for (const k of Object.keys(LIMITS)) if (d[k] != null) { const [a, b] = LIMITS[k]; s[k] = Math.max(a, Math.min(b, Math.round(+d[k]) || s[k])); }
    if (d.preset) s.preset = d.preset === 'basic' ? 'basic' : 'full';
    if (d.events != null) s.events = !!d.events;
    if (d.showDeck != null) s.showDeck = !!d.showDeck;
    if (Array.isArray(d.excluded)) s.excluded = d.excluded.filter(id => BY_ID[id] && id !== 'adventurer' && id !== 'werewolf');
    if (d.gmMode) { room.gmMode = d.gmMode === 'human' ? 'human' : 'machine'; if (room.gmMode === 'human' && !room.gmId) room.gmId = room.hostId; }
    if ('gmId' in d && room.gmMode === 'human' && room.players.some(p => p.id === d.gmId && !p.bot)) room.gmId = d.gmId;
  }));

  socket.on('addBots', guard(n => {
    if (!isHost()) return 'Chỉ chủ phòng được thêm máy';
    if (room.game && room.game.phase !== 'ended') return 'Ván đang diễn ra';
    n = Math.max(1, Math.min(MAX_BOTS_PER_ADD, Math.round(+n) || 1));
    for (let i = 0; i < n; i++) room.players.push(makeBot(room, newId));
  }));

  socket.on('clearBots', guard(() => {
    if (!isHost()) return 'Chỉ chủ phòng được xoá máy';
    if (room.game && room.game.phase !== 'ended') return 'Ván đang diễn ra';
    room.players = room.players.filter(p => !p.bot);
  }));

  socket.on('kick', guard(pid => {
    if (!isHost()) return 'Chỉ chủ phòng được mời ra';
    if (room.game && room.game.phase !== 'ended') return 'Ván đang diễn ra';
    const p = room.players.find(x => x.id === pid);
    if (!p || p === player) return 'Không hợp lệ';
    for (const sid of p.sockets) io.to(sid).emit('kicked');
    removePlayer(room, p);
  }));

  socket.on('start', guard(() => {
    if (!isHost()) return 'Chỉ chủ phòng được bắt đầu';
    if (room.game && room.game.phase !== 'ended') return 'Ván đang diễn ra';
    return startGame(room);
  }));

  socket.on('lobby', guard(() => {
    if (!isHost()) return 'Chỉ chủ phòng';
    if (room.game && room.game.phase !== 'ended') return 'Ván đang diễn ra';
    stopGame(room);
    room.game = null;
    room.players = room.players.filter(p => p.connected);
    if (!room.players.some(p => p.id === room.hostId) && humans(room).length) room.hostId = humans(room)[0].id;
  }));

  const G = fn => guard((...a) => { if (!room.game) return 'Chưa bắt đầu'; return fn(room.game, ...a); });
  socket.on('ready', G(g => { g.setReady(player.id); }));
  socket.on('night', G((g, acts) => g.submitNight(player.id, acts || {})));
  socket.on('vote', G((g, t) => g.castVote(player.id, t || null)));
  socket.on('verdict', G((g, c) => g.castVerdict(player.id, c)));
  socket.on('ability', G((g, kind) => g.dayAbility(player.id, kind)));
  socket.on('skipTalk', G((g, on) => g.voteSkip(player.id, on !== false)));
  socket.on('chat', guard(d => {
    const text = String((d && d.text) || '').trim().slice(0, 300);
    if (!text) return 'Tin nhắn trống';
    if (!room.game) {
      room.chat.push({ ch: 'lobby', from: player.id, name: player.name, text, t: Date.now() });
      if (room.chat.length > 200) room.chat.splice(0, 50);
      return null;
    }
    return room.game.postChat(player.id, isGM(), d.ch, text, player.name);
  }));
  socket.on('gm', G((g, cmd) => {
    if (!isGM() && !(room.gmMode === 'machine' && isHost() && cmd === 'end')) return 'Chỉ quản trò';
    switch (cmd) {
      case 'skip': g.advance(); break;
      case 'extend': g.extend(30); break;
      case 'pause': g.pause(); break;
      case 'resume': g.resume(); break;
      case 'draw': g.drawEvent(); break;
      case 'end': g.finish('none', 'Quản trò đã kết thúc ván đấu.', []); break;
      default: return 'Lệnh không hợp lệ';
    }
  }));

  socket.on('disconnect', () => {
    if (!player) return;
    player.sockets.delete(socket.id);
    player.connected = player.sockets.size > 0;
    if (room) broadcast(room);
  });
});

function removePlayer(room, p) {
  room.players = room.players.filter(x => x !== p);
  const people = humans(room);
  if (!people.length) { stopGame(room); rooms.delete(room.code); return; }
  if (room.hostId === p.id) room.hostId = (people.find(x => x.connected) || people[0]).id;
  if (room.gmId === p.id) room.gmId = room.gmMode === 'human' ? room.hostId : null;
  broadcast(room);
}

// drop rooms nobody touched for 8 hours
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) if (now - r.lastActive > 8 * 3600e3 || (!humans(r).some(p => p.connected) && now - r.lastActive > 3600e3)) {
    stopGame(r);
    rooms.delete(code);
  }
}, 10 * 60e3).unref();

server.listen(PORT, () => console.log(`Ma Sói đang chạy tại http://localhost:${PORT}`));
module.exports = { server, rooms };
