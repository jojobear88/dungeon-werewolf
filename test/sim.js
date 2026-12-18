'use strict';
// Headless simulation: bots play many random games against the engine to catch crashes and stuck games.
const { Game } = require('../src/game');
const { generateDeck, ROLES } = require('../src/roles');
const pick = a => a[Math.floor(Math.random() * a.length)];

function playOne(n, opts) {
  return new Promise((resolve, reject) => {
    const players = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'Bot' + i, avatar: 0, color: 0 }));
    const deck = opts.deck || generateDeck(n, opts);
    let g, pending = false, guard = 0;
    const act = () => {
      pending = false;
      try {
        if (g.phase === 'ended') return;
        if (g.phase === 'reveal') for (const p of g.players) if (Math.random() < 0.5) g.setReady(p.id);
        if (g.phase === 'evening' && opts.gmMode === 'human' && !g.event) g.drawEvent();
        if (g.phase === 'night') for (const p of g.players) {
          if (g.subs[p.id] || Math.random() < 0.3) continue;
          const pr = g.promptFor(p); if (!pr || pr.disabled) continue;
          const acts = {};
          const secs = pr.exclusive ? [pick(pr.sections)].filter(Boolean) : pr.sections;
          for (const s of secs) {
            if (s.info) continue;
            if (s.pick === 0) { if (Math.random() < 0.5) acts[s.key] = true; continue; }
            if (s.candidates.length < s.pick || Math.random() < 0.15) continue;
            const c = s.candidates.slice().sort(() => Math.random() - .5);
            acts[s.key] = c.slice(0, s.pick);
          }
          const err = g.submitNight(p.id, acts);
          if (err) throw new Error('submit: ' + err + ' ' + JSON.stringify(acts));
        }
        if (['vote', 'runoff'].includes(g.phase)) for (const p of g.living()) {
          if (p.id in g.votes || Math.random() < 0.3) continue;
          const v = g.view(p.id).vote; if (!v.canVote) continue;
          const opts2 = v.blind || v.candidates;
          g.castVote(p.id, Math.random() < 0.1 ? null : (Math.random() < 0.6 ? opts2[0] : pick(opts2)));
        }
        if (g.phase === 'verdict') for (const p of g.living()) if (!(p.id in g.verdict) && p.id !== g.accused && g.canVote(p) && Math.random() < 0.7) g.castVerdict(p.id, Math.random() < 0.6 ? 'kill' : 'spare');
        if (['discussion', 'morning'].includes(g.phase) && Math.random() < 0.05) for (const p of g.living()) for (const a of g.dayAbilities(p)) g.dayAbility(p.id, a.kind);
        for (const p of g.players) { g.view(p.id, false); }
        g.view(null, true);
        if (g.phase === 'night' && Math.random() < 0.2) g.postChat(pick(g.players).id, false, 'wolf', 'hi');
      } catch (e) { g.stop(); reject(e); }
    };
    g = new Game(players, deck, { speed: 0.2, ...opts }, {
      changed: () => { if (++guard > 20000) { g.stop(); reject(new Error('too many updates')); } if (!pending) { pending = true; setImmediate(act); } },
      save: () => { if (g.phase === 'ended') resolve(g); },
    });
    g.start();
  });
}

(async () => {
  const stats = {}; let games = 0, days = 0;
  const total = +process.argv[2] || 300;
  for (let i = 0; i < total; i++) {
    const n = 4 + Math.floor(Math.random() * 15);
    const opts = { preset: Math.random() < 0.3 ? 'basic' : 'full', gmMode: Math.random() < 0.3 ? 'human' : 'machine', eventFrom: 1 + Math.floor(Math.random() * 2) };
    if (i < ROLES.length) { // make sure every role appears at least once
      const d = generateDeck(n, opts); if (!d.includes(ROLES[i].id)) d[d.findIndex(x => x !== 'werewolf') || 0] = ROLES[i].id; opts.deck = d;
    }
    try {
      const g = await playOne(n, opts);
      games++; days += g.day;
      stats[g.result.team] = (stats[g.result.team] || 0) + 1;
      if (i % 20 === 0) process.stderr.write(i + ' ');
    } catch (e) { console.error('GAME', i, 'n=' + n, e.stack); process.exit(1); }
  }
  console.log(`\n${games} games, avg ${(days / games).toFixed(1)} days`, stats);
  process.exit(0);
})();
