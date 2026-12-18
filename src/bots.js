'use strict';
// Server-side bot players ("máy"). A BotBrain drives every bot seat of one game:
// it readies up, acts at night, talks during the discussion, defends itself on the
// gallows and votes. Bots only use what their own seat may know (their notes, their
// pack, the public chat); they never peek at hidden roles.
const { BY_ID } = require('./roles');

const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const chance = p => Math.random() < p;
const fill = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => o[k] ?? '');

const BOT_NAMES = ['Hùng', 'Lan', 'Minh', 'Thảo', 'Tuấn', 'Vy', 'Khoa', 'Ngọc', 'Phúc', 'Trang', 'Long', 'Mai', 'Bảo', 'Hà', 'Quân', 'Yến',
  'Đạt', 'Linh', 'Sơn', 'Nhi', 'Huy', 'Châu', 'Nam', 'Hạnh', 'Tâm', 'Duy', 'Kiên', 'My', 'Vũ', 'Oanh', 'Tín', 'Hương'];

const INFO = new Set(['seer', 'mystic', 'hacker', 'revealer', 'inspector', 'birdkeeper', 'sorcerer']);
const PROTECT = new Set(['doctor', 'healer', 'wizard', 'guard', 'priest', 'blacksmith', 'necromancer', 'painter']);
const PAIR_RANDOM = new Set(['cupid']);
const ACCUSE = /sói|nghi|treo|đáng ngờ|khả nghi|giết|loại|vote|bỏ phiếu cho|phiếu cho/;
const DEFEND = /không phải sói|người tốt|là người|tin |tha |vô tội|dân lành|trong sạch|đừng nghi|có lý/;
const CLAIM = /(tôi|mình|tui|em|tao) là/;

const T = {
  open: ['Chào cả làng, hôm nay ai có thông tin gì thì chia sẻ nhé.', 'Đêm qua yên bình quá, Sói đang giấu mình kỹ đấy.', 'Mình chưa có manh mối gì, mọi người nói trước đi.',
    'Ai có vai thông tin thì lên tiếng đi, đừng để làng bỏ phiếu mù.'],
  dead: ['Đêm qua {dead} chết, tội thật. Mình nghĩ Sói đang nhắm người nói nhiều.', '{dead} vừa ra đi, ai thấy điều gì lạ không?', 'Mất {dead} rồi, hôm nay phải treo đúng người.'],
  accuse: ['Mình thấy {x} khá đáng nghi.', '{x} nói ít quá, có gì giấu không?', 'Mình đề nghị treo {x} hôm nay.', 'Phiếu của mình sẽ dành cho {x}.',
    'Cách {x} phản ứng làm mình nghi lắm.', 'Mình nghi {x} là Sói, mọi người thấy sao?', '{x} cứ đổ tội lung tung, nghi quá.'],
  trust: ['Mình tin {x} là người tốt.', 'Đừng nghi {x}, mình thấy {x} nói có lý.'],
  agree: ['Mình đồng ý với {who}, {x} rất đáng nghi.', 'Như {who} nói, {x} cần giải thích.'],
  reply: ['Tôi không phải Sói! {who} đổ tội cho tôi làm gì?', 'Tôi là dân lành mà. Nghi tôi thì {who} mới đáng ngờ đấy.', 'Bình tĩnh nào {who}, tôi không có gì để giấu.',
    '{who} ơi, nghi tôi thì làng mất thời gian thôi. Sói đang cười đấy.', 'Sao lại là tôi? Tôi còn đang nghi {x} kìa.'],
  defendClaim: ['Tôi là {role}. Treo tôi thì làng mất một người có ích!', 'Nói thật nhé: tôi là {role}. Đừng phí phiếu vào tôi.'],
  defend: ['Tôi không phải Sói, xin mọi người tha cho tôi.', 'Người đáng nghi là {x}, không phải tôi.', 'Nếu treo tôi, ngày mai mọi người sẽ hối hận đấy.',
    'Tôi chỉ là dân thường cố tìm Sói thôi mà.', 'Hãy nhìn {x} kìa, người đó mới đáng nghi.'],
  pile: ['Đừng tin {x}, treo đi!', 'Lời biện minh của {x} không thuyết phục.', '{x} đang nói dối, mình chắc vậy.'],
  spare: ['Mình thấy {x} nói có lý, tha cho {x} đi.', 'Chưa đủ bằng chứng, mình tha {x}.'],
  wolfPick: ['Mình chọn {x} nhé.', 'Cắn {x} đi anh em.', 'Đêm nay xử {x}.'],
};

class BotBrain {
  constructor(game, botIds) {
    this.g = game;
    this.ids = botIds.filter(id => game.byId[id]);
    this.mem = {};
    for (const id of this.ids) this.mem[id] = { sus: {}, known: {}, checked: new Set(), notesSeen: 0, claimed: false, told: new Set(), replies: 0, replySeq: 0 };
    this.pub = {};          // public suspicion, from the day chat
    this.claims = {};       // pid -> role id they claimed in chat
    this.accusers = {};     // pid -> Set of pids who accused them today
    this.chatSeen = 0;
    this.seq = -1;
    this.timers = new Set();
    this.queued = false;
  }

  // ------------------------------------------------------------------ plumbing
  poke() {
    if (this.queued || this.done()) return;
    this.queued = true;
    setImmediate(() => { this.queued = false; if (!this.done()) this.tick(); });
  }
  done() {
    if (this.g.halted || this.g.phase === 'ended') { this.stop(); return true; }
    return false;
  }
  stop() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); }
  /** Run fn after `secs` game-seconds, only if the phase has not changed meanwhile. */
  after(secs, fn) {
    const seq = this.g.phaseSeq;
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (this.done() || this.g.phaseSeq !== seq) return;
      try { fn(); } catch (e) { console.error('bot', e); }
    }, Math.max(0, secs) * this.g.speed);
    this.timers.add(t);
  }
  tick() {
    this.readChat();
    if (this.g.phaseSeq !== this.seq) { this.seq = this.g.phaseSeq; this.onPhase(); }
  }
  phaseTime(key, def) { return this.g.opts[key] || def; }
  me(id) { return this.g.byId[id]; }
  alive(id) { const p = this.me(id); return p && p.alive; }
  say(id, ch, text) { const p = this.me(id); if (p) this.g.postChat(id, false, ch, text, p.name); }
  canSpeak(id) { const g = this.g; const p = this.me(id); return p && g.chatChannels(p, false).includes('day') && g.canTalk(p); }

  // ------------------------------------------------------------------ knowledge
  learn(id) {
    const g = this.g, p = this.me(id), m = this.mem[id];
    for (; m.notesSeen < p.notes.length; m.notesSeen++) {
      const text = p.notes[m.notesSeen].text;
      for (const q of g.players) {
        if (q.id === id) continue;
        if (text.startsWith(q.name + ' là ')) { m.known[q.id] = /SÓI/.test(text) ? 'wolf' : 'human'; m.checked.add(q.id); m.fresh = q.id; }
        else if (text.startsWith(`Vai của ${q.name}: `)) {
          const r = Object.values(BY_ID).find(x => text.endsWith(`: ${x.name}.`));
          if (r) { m.known[q.id] = r.isWolf ? 'wolf' : 'human'; m.knownRole = m.knownRole || {}; m.knownRole[q.id] = r.id; m.checked.add(q.id); m.fresh = q.id; }
        } else if (text.startsWith(`Mẫu của ${q.name}: `)) m.known[q.id] = /Sói/.test(text) ? 'wolf' : 'human';
        else if (text.startsWith(q.name + ' đã giết ')) { m.checked.add(q.id); const n = parseInt(text.slice(q.name.length + 9), 10); if (n > 0) m.sus[q.id] = (m.sus[q.id] || 0) + 3 * n; }
      }
    }
  }
  wolfSide(p) { return this.g.isWolf(p) || p.team === 'wolf'; }
  /** How much bot `id` wants player q gone (higher = more suspicious / more dangerous). */
  score(id, q) {
    const g = this.g, me = this.me(id), m = this.mem[id];
    if (!q || q.id === id) return -1e9;
    if (m.sus[q.id] == null) m.sus[q.id] = Math.random() * 2;
    let s = m.sus[q.id];
    if (g.lovers && g.lovers.includes(id) && g.lovers.includes(q.id)) return -1e6;
    if (g.isWolf(me)) {
      if (g.isWolf(q)) return -1e6;
      s += (this.pub[q.id] || 0) * -0.3;                 // let the village keep hanging its own suspects
      if (this.claims[q.id]) s += 6;                     // dangerous: claimed a power role
      if (q.revealed) s += 4;
      if ((this.accusers[id] || new Set()).has(q.id)) s += 5;
      return s;
    }
    if (me.team !== 'village' && q.team === me.team && me.team !== 'wolf') return -1e6;   // vampire / zombie mates
    s += this.pub[q.id] || 0;
    if (m.known[q.id] === 'wolf') s += 100;
    if (m.known[q.id] === 'human') s -= 40;
    if (q.revealed) s -= 20;
    if (this.claims[q.id] === 'seer') s -= 4;
    if (me.team === 'village' && (this.accusers[id] || new Set()).has(q.id)) s += 3;  // I know I'm innocent
    return s;
  }
  best(id, cands, n = 1) {
    return cands.map(c => ({ c, s: this.score(id, this.me(c)) + Math.random() * 1.5 })).sort((a, b) => b.s - a.s).slice(0, n).map(x => x.c);
  }

  // ------------------------------------------------------------------ chat reading
  nameKey(name) { return String(name).replace(/[^\p{L}\p{N} ]/gu, '').trim().toLowerCase(); }
  mentions(text) {
    const lower = text.toLowerCase();
    if (!this.nameRe) {
      const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      this.nameRe = this.g.players.map(q => { const k = this.nameKey(q.name); return [q, k.length >= 2 ? new RegExp(`(?<![\\p{L}\\p{N}])${esc(k)}(?![\\p{L}\\p{N}])`, 'u') : null]; });
    }
    return this.nameRe.filter(([, re]) => re && re.test(lower)).map(([q]) => q);
  }
  readChat() {
    const g = this.g, chat = g.chat;
    if (this.chatSeen > chat.length) this.chatSeen = 0;   // chat got trimmed
    for (; this.chatSeen < chat.length; this.chatSeen++) {
      const msg = chat[this.chatSeen];
      if (msg.ch !== 'day' || msg.day !== g.day) continue;
      const speaker = g.byId[msg.from];
      if (!speaker) continue;
      const text = msg.text.toLowerCase();
      const claim = CLAIM.test(text) && Object.values(BY_ID).find(r => text.includes(r.name.replace(/^The /, '').toLowerCase()) || (r.id === 'seer' && /tiên tri/.test(text)));
      if (claim && !claim.isWolf) this.claims[speaker.id] = claim.id;
      for (const q of this.mentions(msg.text)) {
        if (q.id === speaker.id) continue;
        if (DEFEND.test(text)) { this.pub[q.id] = (this.pub[q.id] || 0) - (claim ? 6 : 1.5); continue; }
        if (!ACCUSE.test(text)) continue;
        this.pub[q.id] = (this.pub[q.id] || 0) + (claim && /là sói/.test(text) ? 8 : 2);
        (this.accusers[q.id] = this.accusers[q.id] || new Set()).add(speaker.id);
        if (q.bot && this.mem[q.id] && (!speaker.bot || chance(0.5))) this.reply(q.id, speaker);   // bots answer bots only sometimes
      }
    }
  }
  reply(id, accuser) {
    const g = this.g, m = this.mem[id];
    if (!['discussion', 'defense'].includes(g.phase) || !this.canSpeak(id)) return;
    if (m.replySeq !== g.phaseSeq) { m.replySeq = g.phaseSeq; m.replies = 0; }
    if (m.replies >= 2) return;
    m.replies++;
    this.after(2 + Math.random() * 4, () => {
      if (!this.canSpeak(id)) return;
      const x = this.best(id, g.living().filter(q => q.id !== id && q.id !== accuser.id).map(q => q.id))[0];
      this.say(id, 'day', fill(pick(T.reply), { who: accuser.name, x: x ? this.me(x).name : 'người khác' }));
    });
  }

  // ------------------------------------------------------------------ phases
  onPhase() {
    const g = this.g;
    for (const id of this.ids) this.learn(id);
    switch (g.phase) {
      case 'reveal': for (const id of this.ids) this.after(1 + Math.random() * 4, () => g.setReady(id)); break;
      case 'night': this.planNight(); break;
      case 'morning': this.accusers = {}; for (const k in this.pub) this.pub[k] *= 0.5; break;
      case 'discussion': this.planTalk(); break;
      case 'vote': case 'runoff': this.planVote(); break;
      case 'defense': this.planDefense(); break;
      case 'verdict': this.planVerdict(); break;
    }
  }

  // ------------------------------------------------------------------ night
  planNight() {
    const g = this.g, span = Math.min(10, this.phaseTime('nightTime', 60) * 0.4);
    const wolves = this.ids.filter(id => this.alive(id) && g.isWolf(this.me(id)));
    for (const id of this.ids) {
      if (wolves.includes(id)) continue;
      this.after(2 + Math.random() * span, () => this.night(id));
    }
    // wolves act one after another so the pack agrees on a victim
    wolves.sort(() => Math.random() - 0.5).forEach((id, i) => this.after(2 + i * 0.7 + Math.random() * Math.min(4, span), () => this.night(id)));
  }
  night(id) {
    const g = this.g, p = this.me(id);
    const pr = g.promptFor(p);
    if (!pr || pr.disabled) return;
    this.learn(id);
    const secs = pr.sections.filter(s => !s.info);
    if (!secs.length) return;
    const acts = {};
    if (pr.wolf) {
      for (const s of secs) {
        if (s.key === 'kill') {
          const packPicks = g.living().filter(x => x.id !== id && g.isWolf(x)).flatMap(x => (g.subs[x.id] && g.subs[x.id].kill) || []).filter(c => s.candidates.includes(c));
          const chosen = [...new Set(packPicks)].slice(0, s.pick);
          for (const c of this.best(id, s.candidates.filter(c => !chosen.includes(c)), s.pick)) if (chosen.length < s.pick) chosen.push(c);
          if (chosen.length === s.pick) acts.kill = chosen;
        } else if (s.pick === 0) { if (chance(0.3)) acts[s.key] = true; }
        else if (s.candidates.length >= s.pick && (!s.optional || chance(0.5))) acts[s.key] = s.key === 'mark' ? this.best(id, s.candidates, s.pick) : s.candidates.slice().sort(() => Math.random() - 0.5).slice(0, s.pick);
      }
      if (acts.kill && !g.chat.some(m => m.ch === 'wolf' && m.day === g.day && g.byId[m.from] && g.byId[m.from].bot))
        this.say(id, 'wolf', fill(pick(T.wolfPick), { x: acts.kill.map(c => this.me(c).name).join(' và ') }));
      return g.submitNight(id, acts);
    }
    const plan = s => this.target(id, p, s);
    if (pr.exclusive) {
      const options = secs.map(s => ({ s, d: this.desire(id, p, s) })).filter(o => o.d > 0).sort((a, b) => b.d - a.d);
      const o = options.find(x => chance(x.d));
      if (o) { const t = plan(o.s); if (t) acts[o.s.key] = t; }
    } else {
      for (const s of secs) { if (s.optional && chance(0.4)) continue; const t = plan(s); if (t) acts[s.key] = t; }
    }
    return g.submitNight(id, acts);
  }
  /** Probability-like wish to use an exclusive section tonight. */
  desire(id, p, s) {
    if (s.key === 'return') return 1;
    if (s.pick === 0) return { brew_heal: p.potion ? 0 : 0.6, brew_poison: p.potion ? 0 : 0.4, peek: 0.5, use: 0.35, fly: 0.25 }[s.key] ?? 0.3;
    if (s.key === 'heal' || PROTECT.has(p.role)) return 0.55;
    const top = this.best(id, s.candidates)[0];
    const sc = top ? this.score(id, this.me(top)) : 0;
    if (INFO.has(p.role)) return 1;
    return sc > 4 ? 0.8 : p.role === 'vampire' ? 0.9 : 0.3;
  }
  target(id, p, s) {
    if (s.pick === 0) return chance(this.desire(id, p, s)) ? true : null;
    const c = s.candidates;
    if (c.length < s.pick) return null;
    const m = this.mem[id];
    if (s.key === 'heal' || (s.key === 'use' && p.potion === 'heal') || PROTECT.has(p.role)) {
      if (s.dead) return [pick(c)];
      const claimed = c.find(x => this.claims[x] === 'seer' && x !== id);
      if (claimed && chance(0.6)) return [claimed];
      if (c.includes(id) && chance(0.4)) return [id];
      return [c.map(x => ({ x, s: -this.score(id, this.me(x)) + Math.random() * 3 })).sort((a, b) => b.s - a.s)[0].x];
    }
    if (PAIR_RANDOM.has(p.role)) return c.slice().sort(() => Math.random() - 0.5).slice(0, s.pick);
    if (INFO.has(p.role)) {
      if (p.role === 'sorcerer') { const cl = c.find(x => this.claims[x] === 'seer'); if (cl) return [cl]; }
      const fresh = c.filter(x => !m.checked.has(x));
      return this.best(id, fresh.length >= s.pick ? fresh : c, s.pick);
    }
    return this.best(id, c, s.pick);
  }

  // ------------------------------------------------------------------ discussion
  planTalk() {
    const g = this.g;
    const total = this.phaseTime('discussTime', 300);
    const span = Math.max(4, Math.min(total * 0.75, 70));
    const talkers = this.ids.filter(id => this.alive(id));
    const informed = talkers.filter(id => { const m = this.mem[id]; return m.fresh && !m.told.has(m.fresh + ':' + g.day); });
    const others = talkers.filter(id => !informed.includes(id)).sort(() => Math.random() - 0.5).slice(0, Math.max(2, 6 - informed.length));
    informed.forEach(id => this.after(2 + Math.random() * span * 0.3, () => this.talk(id, true)));
    others.forEach(id => {
      this.after(3 + Math.random() * span, () => this.talk(id));
      if (chance(0.4)) this.after(span * 0.6 + Math.random() * span * 0.4, () => this.talk(id));
    });
    for (const id of talkers) if (chance(0.1)) { const a = g.dayAbilities(this.me(id))[0]; if (a) this.after(5 + Math.random() * span, () => g.dayAbility(id, a.kind)); }
  }
  talk(id, informed) {
    const g = this.g, p = this.me(id), m = this.mem[id];
    if (!this.canSpeak(id)) return;
    this.learn(id);
    const others = g.living().filter(q => q.id !== id);
    if (!others.length) return;
    const name = x => this.me(x).name;
    const wolf = g.isWolf(p);
    // share what the seat knows
    if (!wolf && m.fresh && !m.told.has(m.fresh + ':' + g.day) && this.alive(m.fresh)) {
      m.told.add(m.fresh + ':' + g.day);
      const x = m.fresh, roleName = BY_ID[p.role].name.replace(/^The /, '');
      if (m.knownRole && m.knownRole[x]) return this.say(id, 'day', `Tôi là ${roleName}. Đêm qua tôi xem được ${name(x)} là ${BY_ID[m.knownRole[x]].name.replace(/^The /, '')}${m.known[x] === 'wolf' ? ' — SÓI đấy, treo ngay!' : '.'}`);
      if (p.role === 'seer') return this.say(id, 'day', `Tôi là Tiên tri. Đêm qua tôi soi ${name(x)}: ${m.known[x] === 'wolf' ? 'là SÓI 🐺! Treo ' + name(x) + ' đi.' : 'là người tốt.'}`);
      if (m.known[x] === 'wolf') return this.say(id, 'day', `Tôi có thông tin: ${name(x)} là Sói. Tin tôi đi.`);
    }
    if (informed) return;
    // a wolf sometimes fakes a Seer claim on a villager
    if (wolf && !m.claimed && g.day >= 1 && chance(0.12)) {
      m.claimed = true;
      const x = this.best(id, others.map(q => q.id))[0];
      return this.say(id, 'day', `Tôi là Tiên tri. Đêm qua tôi soi ${name(x)}: là SÓI! Mọi người treo ${name(x)} đi.`);
    }
    // react to the current mood or accuse someone
    const top = this.best(id, others.map(q => q.id))[0];
    const deadToday = g.players.filter(q => !q.alive && q.diedDay === g.day && q.deathPhase === 'night');
    const r = Math.random();
    let text;
    if (this.score(id, this.me(top)) < 1.5 && r < 0.5) text = deadToday.length && chance(0.6) ? fill(pick(T.dead), { dead: pick(deadToday).name }) : pick(T.open);
    else if (r < 0.15) {
      const friend = others.map(q => q.id).sort((a, b) => this.score(id, this.me(a)) - this.score(id, this.me(b)))[0];
      text = fill(pick(T.trust), { x: name(friend) });
    } else {
      const leader = [...(this.accusers[top] || [])].find(a => a !== id && g.byId[a]);
      text = leader && chance(0.5) ? fill(pick(T.agree), { who: name(leader), x: name(top) }) : fill(pick(T.accuse), { x: name(top) });
    }
    this.say(id, 'day', text);
  }

  // ------------------------------------------------------------------ vote / defense / verdict
  planVote() {
    const g = this.g, span = Math.max(2, Math.min(12, this.phaseTime('voteTime', 60) * 0.5));
    for (const id of this.ids) this.after(1.5 + Math.random() * span, () => this.vote(id));
  }
  vote(id) {
    const g = this.g, p = this.me(id);
    if (!p.alive || !g.canVote(p) || id in g.votes) return;
    if (g.phase === 'runoff' && g.debatePair && g.debatePair.includes(id)) return;
    this.learn(id);
    if (g.blind) return g.castVote(id, pick(Object.keys(g.blind)));
    const cands = g.voteCands.filter(c => c !== id);
    if (!cands.length) return g.castVote(id, null);
    const tally = g.tally();
    const scored = cands.map(c => ({ c, s: this.score(id, this.me(c)) + (tally[c] || 0) * (g.isWolf(p) ? 1.2 : 0.8) + Math.random() * 1.5 })).sort((a, b) => b.s - a.s);
    g.castVote(id, scored[0].s < -50 ? null : scored[0].c);
  }
  planDefense() {
    const g = this.g;
    const span = Math.max(4, this.phaseTime('defenseTime', 60) * 0.7);
    const accused = g.debatePair || (g.accused ? [g.accused] : []);
    for (const a of accused) if (this.mem[a]) {
      this.after(1.5 + Math.random() * 2, () => this.defend(a, 0));
      this.after(span * 0.45 + Math.random() * span * 0.3, () => this.defend(a, 1));
    }
    const commenters = this.ids.filter(id => this.alive(id) && !accused.includes(id)).sort(() => Math.random() - 0.5).slice(0, 2);
    for (const id of commenters) if (chance(0.7)) this.after(span * 0.3 + Math.random() * span * 0.6, () => this.comment(id, pick(accused)));
  }
  defend(id, step) {
    const g = this.g, p = this.me(id), m = this.mem[id];
    if (!this.canSpeak(id)) return;
    const others = g.living().filter(q => q.id !== id && !(g.lovers && g.lovers.includes(q.id) && g.lovers.includes(id)));
    const x = others.length ? this.me(this.best(id, others.map(q => q.id))[0]).name : 'người khác';
    if (step === 0) {
      let role = null;
      if (g.isWolf(p) || p.team !== 'village') {
        const fake = (g.deckSummary() || []).filter(d => d.team === 'village' && d.id !== 'adventurer').map(d => d.id);
        if (fake.length && chance(0.6)) role = pick(fake);
      } else if (p.role !== 'adventurer' && chance(0.75)) role = p.role;
      if (role) { m.claimed = true; return this.say(id, 'day', fill(pick(T.defendClaim), { role: BY_ID[role].name.replace(/^The /, '') })); }
    }
    this.say(id, 'day', fill(pick(T.defend), { x }));
  }
  comment(id, target) {
    const g = this.g;
    if (!target || !this.canSpeak(id)) return;
    const q = this.me(target);
    const s = this.score(id, q);
    this.say(id, 'day', fill(pick(s > 2 ? T.pile : T.spare), { x: q.name }));
  }
  planVerdict() {
    const span = Math.max(2, Math.min(8, this.phaseTime('verdictTime', 20) * 0.5));
    for (const id of this.ids) this.after(1 + Math.random() * span, () => this.verdict(id));
  }
  verdict(id) {
    const g = this.g, p = this.me(id);
    if (!p.alive || !g.canVote(p) || id === g.accused || id in g.verdict) return;
    const a = this.me(g.accused);
    if (!a) return;
    this.learn(id);
    let kill;
    if (g.isWolf(p)) kill = g.isWolf(a) ? chance(0.1) : chance(0.8);
    else { const s = this.score(id, a); kill = s > 50 ? true : s < -10 ? false : chance(s > 2 ? 0.8 : s > 0.8 ? 0.6 : 0.35); }
    g.castVerdict(id, kill ? 'kill' : 'spare');
  }
}

/** A bot seat for the room layer. */
function makeBot(room, idFn) {
  const used = new Set(room.players.map(p => p.name.toLowerCase()));
  let base = pick(BOT_NAMES), name = `${base} 🤖`, n = 2;
  for (let i = 0; used.has(name.toLowerCase()) && i < BOT_NAMES.length; i++) { base = BOT_NAMES[(BOT_NAMES.indexOf(base) + 1) % BOT_NAMES.length]; name = `${base} 🤖`; }
  while (used.has(name.toLowerCase())) name = `${base} ${n++} 🤖`;
  return { id: idFn(), token: null, name, avatar: rnd(64), color: rnd(16), connected: true, bot: true, sockets: new Set() };
}

module.exports = { BotBrain, makeBot, BOT_NAMES };
