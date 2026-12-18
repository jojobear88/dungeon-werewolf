'use strict';
// Fill a room with bot players for testing: node test/bots.js <ROOM> [count] [url]
const { io } = require('socket.io-client');
const [code, count = 6, url = 'http://localhost:3000'] = process.argv.slice(2);
if (!code) { console.log('Dùng: node test/bots.js <MÃ PHÒNG> [số bot] [url]'); process.exit(1); }
const NAMES = ['Hùng', 'Lan', 'Minh', 'Thảo', 'Tuấn', 'Vy', 'Khoa', 'Ngọc', 'Phúc', 'Trang', 'Long', 'Mai', 'Bảo', 'Hà', 'Quân', 'Yến'];
const pick = a => a[Math.floor(Math.random() * a.length)];
const later = (fn, ms = 300 + Math.random() * 1500) => setTimeout(fn, ms);

for (let i = 0; i < +count; i++) {
  const s = io(url, { transports: ['websocket'] });
  let done = '';
  s.on('connect', () => s.emit('join', { code, name: NAMES[i % NAMES.length] + ' 🤖', avatar: i * 3, color: i }, r => console.log(r.ok ? `bot ${i} vào phòng` : r.error)));
  s.on('state', v => {
    const g = v.game; if (!g || !g.me) return;
    const key = `${g.day}:${g.phase}:${g.accused || ''}`;
    if (done === key) return;
    if (g.phase === 'reveal') { done = key; later(() => s.emit('ready')); }
    if (g.phase === 'night' && g.me.prompt && !g.me.prompt.disabled) {
      done = key;
      const pr = g.me.prompt, acts = {};
      const secs = pr.exclusive ? [pick(pr.sections)] : pr.sections;
      for (const sec of secs) {
        if (!sec || sec.info) continue;
        if (sec.pick === 0) { if (Math.random() < .4) acts[sec.key] = true; continue; }
        if (sec.candidates.length >= sec.pick) acts[sec.key] = sec.candidates.slice().sort(() => Math.random() - .5).slice(0, sec.pick);
      }
      later(() => s.emit('night', acts));
    }
    if (['vote', 'runoff'].includes(g.phase) && g.vote.canVote) {
      done = key; const c = g.vote.blind || g.vote.candidates.filter(id => id !== g.me.id);
      later(() => s.emit('vote', pick(c)), 1000 + Math.random() * 3000);
    }
    if (g.phase === 'verdict' && g.verdict.canVote) { done = key; later(() => s.emit('verdict', Math.random() < .6 ? 'kill' : 'spare')); }
    if (g.phase === 'discussion' && g.me.alive && g.me.canTalk && Math.random() < .5) { done = key; later(() => s.emit('chat', { ch: 'day', text: pick(['Tôi nghi người bên trái quá…', 'Đêm qua tôi ngủ say, không biết gì.', 'Đừng treo tôi, tôi là dân!', 'Ai là Tiên tri thì lên tiếng đi.']) })); }
  });
}
