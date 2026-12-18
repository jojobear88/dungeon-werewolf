'use strict';
// Games played only by server-side bots (BotBrain), plus checks for the "vote now" agreement.
// node test/botsim.js [games]
const assert = require('assert');
const { Game } = require('../src/game');
const { BotBrain } = require('../src/bots');
const { generateDeck } = require('../src/roles');

function playBots(n, opts = {}) {
  return new Promise((resolve, reject) => {
    const players = Array.from({ length: n }, (_, i) => ({ id: 'b' + i, name: 'Máy ' + i, avatar: i, color: i }));
    const botIds = players.map(p => p.id);
    let brain, updates = 0;
    const g = new Game(players, generateDeck(n, opts), { speed: 0.5, ...opts, botIds }, {
      changed: () => { if (++updates > 200000) { g.stop(); reject(new Error('too many updates')); } brain && brain.poke(); },
      save: () => { if (g.phase === 'ended') resolve(g); },
    });
    brain = new BotBrain(g, botIds);
    const t = setTimeout(() => { g.stop(); reject(new Error(`stuck in ${g.phase} day ${g.day}`)); }, 60000);
    g.start();
    const done = () => clearTimeout(t);
    g.hooks.save = () => { if (g.phase === 'ended') { done(); resolve(g); } };
  });
}

async function skipTest() {
  // 2 humans + 4 bots: the discussion ends only when both living humans agree; bots are never asked
  const players = ['h1', 'h2', 'b1', 'b2', 'b3', 'b4'].map(id => ({ id, name: id, avatar: 0, color: 0 }));
  const g = new Game(players, generateDeck(6, {}), { speed: 1, discussTime: 1000, events: false, botIds: ['b1', 'b2', 'b3', 'b4'] }, {});
  g.startDiscussion();
  assert.equal(g.phase, 'discussion');
  assert.deepEqual(g.skipVoters().map(p => p.id), ['h1', 'h2']);
  assert.ok(g.voteSkip('b1'), 'a bot may not vote to skip');
  assert.equal(g.voteSkip('h1'), null);
  assert.equal(g.phase, 'discussion');
  assert.deepEqual(g.view('h2').skip, { count: 1, need: 2, mine: false, can: true });
  assert.equal(g.voteSkip('h1', false), null);           // withdraw
  assert.equal(g.voteSkip('h2'), null);
  assert.equal(g.phase, 'discussion');
  assert.equal(g.voteSkip('h1'), null);
  assert.equal(g.phase, 'vote', 'all humans agreed → vote');
  // dead humans do not count while another human lives
  g.stop();
  const g2 = new Game(players, generateDeck(6, {}), { speed: 1, discussTime: 1000, events: false, botIds: ['b1', 'b2', 'b3', 'b4'] }, {});
  g2.byId.h2.alive = false;
  g2.startDiscussion();
  g2.voteSkip('h1');
  assert.equal(g2.phase, 'vote');
  g2.stop();
  console.log('skip agreement: ok');
}

(async () => {
  await skipTest();
  const total = +process.argv[2] || 40;
  const stats = {}; let chat = 0, days = 0;
  for (let i = 0; i < total; i++) {
    const n = i % 10 === 9 ? 40 + Math.floor(Math.random() * 40) : 4 + Math.floor(Math.random() * 16);
    const opts = { preset: Math.random() < 0.3 ? 'basic' : 'full', eventFrom: 1 + Math.floor(Math.random() * 2), discussTime: 60 };
    try {
      const g = await playBots(n, opts);
      stats[g.result.team] = (stats[g.result.team] || 0) + 1;
      chat += g.chat.filter(m => m.ch === 'day').length; days += g.day;
      if (i === 0) console.log('sample chat:\n  ' + g.chat.filter(m => m.ch === 'day').slice(0, 8).map(m => `${m.name}: ${m.text}`).join('\n  '));
    } catch (e) { console.error('GAME', i, 'n=' + n, e.stack); process.exit(1); }
  }
  console.log(`${total} bot games, avg ${(days / total).toFixed(1)} days, ${(chat / Math.max(1, days)).toFixed(1)} day-chat lines per day`, stats);
  process.exit(0);
})();
