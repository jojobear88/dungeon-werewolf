'use strict';
// Werewolf game engine: phases, night actions, votes, events, win checks and the action log.
// The engine owns its timers; the room layer only forwards player input and broadcasts views.
const { BY_ID, EVENTS, EVENT_BY_ID, shuffle } = require('./roles');

const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const dice = () => 1 + rnd(6);

const PHASE_VI = {
  reveal: 'Nhận vai', evening: 'Hoàng hôn', night: 'Đêm', morning: 'Bình minh', discussion: 'Thảo luận',
  vote: 'Bỏ phiếu', defense: 'Biện minh', verdict: 'Phán quyết', runoff: 'Bỏ phiếu chung kết', execution: 'Kết quả',
  monster: 'Quái vật tấn công', ended: 'Kết thúc',
};
const TEAM_VI = { village: 'Phe Dân', wolf: 'Phe Sói', vampire: 'Ma cà rồng', zombie: 'Zombie' };

class Game {
  /**
   * players: [{id, name, avatar, color}] in seat order (GM excluded).
   * opts: settings from the room; opts.speed = ms per "second" (tests use small values).
   */
  constructor(players, deck, opts, hooks) {
    this.opts = opts;
    this.speed = opts.speed || 1000;
    this.hooks = hooks || {};
    this.startedAt = Date.now();
    this.day = 0;
    this.phase = 'reveal';
    this.log = [];
    this.publicLog = [];
    this.snapshots = [];
    this.chat = [];
    this.subs = {};          // night submissions: pid -> {key: [ids] | true}
    this.votes = {};
    this.verdict = {};
    this.ready = new Set();
    this.eventDeck = shuffle(EVENTS.map(e => e.id));
    this.event = null;       // event of the current night + following day
    this.forcedEvent = null;
    this.manaLifted = false;
    this.used = {};          // "role:pid" -> true for once-per-game abilities
    this.paused = null;
    this.result = null;
    this.phaseSeq = 0;       // bumps on every phase change (bots key their timers on it)
    this.botIds = new Set(opts.botIds || []);
    this.skip = new Set();   // humans who agreed to end the discussion early
    // deal
    const cards = shuffle(deck.slice());
    const imgUse = {};
    this.players = players.map((p, i) => {
      const role = cards[i];
      const r = BY_ID[role];
      const n = imgUse[role] = (imgUse[role] || 0) + 1;
      return {
        id: p.id, name: p.name, avatar: p.avatar, color: p.color, seat: i, bot: this.botIds.has(p.id),
        role, baseRole: role, img: r.imgs[(n - 1) % r.imgs.length],
        team: Game.teamOf(role), alive: true, kills: 0, notes: [], diedDay: null, deathPhase: null,
      };
    });
    this.byId = Object.fromEntries(this.players.map(p => [p.id, p]));
    this.L(0, 'setup', `Chia bài cho ${this.players.length} người: ` + this.players.map(p => `${p.name} = ${this.rn(p)}`).join(', '));
    // knowledge at the start
    const pack = this.players.filter(p => BY_ID[p.role].isWolf);
    for (const w of pack) this.note(w, `Bầy Sói của bạn: ${pack.map(x => x.name).join(', ')}.`);
    const twins = this.players.filter(p => p.role === 'twins');
    if (twins.length === 2) for (const t of twins) this.note(t, `Người anh em song sinh của bạn là ${twins.find(x => x !== t).name}.`);
    for (const p of this.players.filter(x => x.role === 'madscientist')) {
      const d = dice();
      p.needType = d <= 3 ? 'human' : 'wolf'; p.samples = [];
      this.note(p, `Xúc xắc ra ${d}: bạn cần 3 mẫu ${p.needType === 'wolf' ? 'Sói' : 'Người'}.`);
      this.L(0, 'setup', `🎲 Mad Scientist ${p.name} tung ${d} → cần mẫu ${p.needType === 'wolf' ? 'Sói' : 'Người'}.`);
    }
    for (const p of this.players) if (p.role === 'chef') p.rations = 0;
  }
  start() { this.setPhase('reveal', this.opts.revealTime || 25, () => this.startEvening()); }

  static teamOf(role) {
    const r = BY_ID[role];
    if (r.team === 'solo') return role === 'vampire' ? 'vampire' : role;
    return r.team;
  }

  // ------------------------------------------------------------------ helpers
  rn(p) { return BY_ID[p.role].name.replace(/^The /, ''); }
  teamName(t) { return TEAM_VI[t] || BY_ID[t]?.name.replace(/^The /, '') || t; }
  living() { return this.players.filter(p => p.alive); }
  isWolf(p) { return BY_ID[p.role].isWolf && !(p.wolfFrom && p.wolfFrom > this.day); }
  hunters() { // wolves that may pick a victim tonight
    const w = this.living().filter(p => this.isWolf(p));
    const active = w.filter(p => p.role !== 'pacifist');
    return active.length ? active : w;
  }
  L(day, phase, text) { this.log.push({ day, phase, text, t: Date.now() }); }
  logNow(text) { this.L(this.day, this.phaseGroup(), text); }
  pub(text, kind = 'info') { this.publicLog.push({ day: this.day, phase: this.phaseGroup(), text, kind, t: Date.now() }); this.logNow('📢 ' + text); }
  note(p, text) { p.notes.push({ day: this.day, text, t: Date.now() }); }
  phaseGroup() { return ['night', 'evening'].includes(this.phase) ? 'night' : ['reveal'].includes(this.phase) ? 'setup' : this.phase === 'ended' ? 'end' : 'day'; }
  emit() { this.hooks.changed && this.hooks.changed(); }
  neighbors(p) {
    const ring = this.players.filter(x => x.alive || x === p);
    const i = ring.indexOf(p), n = ring.length;
    if (n < 2) return { left: null, right: null };
    const left = ring[(i - 1 + n) % n], right = ring[(i + 1) % n];
    return { left, right: right === left ? null : right };
  }
  canTalk(p) {
    if (!p.alive) return false;
    if (BY_ID[p.role].mute) return false;
    if (p.mutedDay === this.day) return false;
    return true;
  }
  canVote(p) { return p.alive && p.role !== 'zombie' && p.team !== 'zombie'; }
  voteWeight(p) { return p.pilotDay === this.day ? 0 : 1; }
  magicOff(p) { return this.event === 'mana_overload' && !this.manaLifted && BY_ID[p.role].magic && p.role !== 'elf'; }

  // ------------------------------------------------------------------ timers
  setPhase(phase, secs, next) {
    clearTimeout(this._t);
    this.phase = phase;
    this.phaseSeq++;
    if (phase === 'discussion') this.skip = new Set();
    this.paused = null;
    this._next = next || null;
    this.endsAt = secs ? Date.now() + secs * this.speed : null;
    if (secs) this._t = setTimeout(() => this.advance(), secs * this.speed);
    this.hooks.save && this.hooks.save();
    this.emit();
  }
  advance() { const n = this._next; if (!n || this.phase === 'ended') return; this._next = null; clearTimeout(this._t); n(); }
  extend(secs) { if (!this.endsAt || this.paused) return; clearTimeout(this._t); this.endsAt += secs * this.speed; this._t = setTimeout(() => this.advance(), this.endsAt - Date.now()); this.emit(); }
  pause() { if (this.paused || !this.endsAt) return; clearTimeout(this._t); this.paused = this.endsAt - Date.now(); this.emit(); }
  resume() { if (!this.paused) return; this.endsAt = Date.now() + this.paused; this._t = setTimeout(() => this.advance(), this.paused); this.paused = null; this.emit(); }
  stop() { clearTimeout(this._t); this._next = null; this.halted = true; }

  // ------------------------------------------------------------------ reveal
  setReady(pid) {
    if (this.phase !== 'reveal') return;
    this.ready.add(pid);
    if (this.players.every(p => this.ready.has(p.id))) this.advance(); else this.emit();
  }

  // ------------------------------------------------------------------ evening / events
  startEvening() {
    const eventsOn = this.opts.events !== false && this.day + 1 >= (this.opts.eventFrom || 2);
    this.event = null; this.manaLifted = false;
    if (!eventsOn) return this.startNight();
    if (this.opts.gmMode === 'human') {
      this.setPhase('evening', 90, () => this.drawEvent());   // GM draws; fall back after 90 s
    } else {
      this.setPhase('evening', 2, () => this.drawEvent());
    }
  }
  drawEvent() {
    if (this.phase !== 'evening' || this.event) return;
    let id;
    if (this.forcedEvent) { id = this.forcedEvent; this.forcedEvent = null; }
    else {
      if (!this.eventDeck.length) this.eventDeck = shuffle(EVENTS.map(e => e.id));
      id = this.eventDeck.pop();
    }
    this.event = id;
    const e = EVENT_BY_ID[id];
    const text = `Sự kiện đêm ${this.day + 1}: ${e.name} — ${e.vi}`;
    this.publicLog.push({ day: this.day + 1, phase: 'night', text, kind: 'event', t: Date.now() });
    this.L(this.day + 1, 'night', '📢 ' + text);
    this.setPhase('evening', this.opts.eventTime || 10, () => this.startNight());
  }

  // ------------------------------------------------------------------ night
  startNight() {
    this.day += 1;
    if (this.phase === 'reveal') this.event = null;
    this.subs = {};
    this.wolfPicksLive = {};
    this.L(this.day, 'night', `—— Đêm ${this.day} bắt đầu${this.event ? ' (sự kiện: ' + EVENT_BY_ID[this.event].name + ')' : ''} ——`);
    this.setPhase('night', this.opts.nightTime || 60, () => this.resolveNight());
  }

  /** The popup a player gets tonight, or null. */
  promptFor(p) {
    if (this.phase !== 'night') return null;
    const N = this.day, ev = this.event;
    const others = this.living().filter(x => x !== p).map(x => x.id);
    const all = this.living().map(x => x.id);
    const once = k => !this.used[k + ':' + p.id];
    const S = (key, label, pickN, candidates, extra) => ({ key, label, pick: pickN, candidates: candidates || [], ...extra });
    const P = (text, sections, extra) => ({ role: p.role, title: BY_ID[p.role].name, text, sections, ...extra });

    // dead Lycanthrope may come back
    if (!p.alive) {
      if (p.role === 'lycan' && p.lycanNight === N && once('lycan'))
        return P('Bạn bị treo cổ hôm nay. Bạn có muốn trở lại làm Sói vào ngày mai?', [S('return', 'Trở lại làm Sói', 0)], { exclusive: true });
      return null;
    }
    if (p.team === 'zombie' && p.role !== 'zombie') return null;
    const off = this.magicOff(p);
    if (off) return P('Ma lực quá tải: kỹ năng phép thuật của bạn bị vô hiệu đêm nay.', [], { disabled: true });

    const sections = [];
    // wolf pack
    if (this.isWolf(p)) {
      const hunting = this.hunters().includes(p);
      const holy = ev === 'holy_ground';
      let k = ev === 'bloodbath' ? 1 : 1 + (ev === 'blood_moon' ? 1 : 0) + (this.cubRage === N ? 1 : 0);
      const prey = this.living().filter(x => !this.isWolf(x)).map(x => x.id);
      if (holy) sections.push(S('info', 'Đất thánh: bầy Sói không thể đi săn đêm nay.', 0, [], { info: true }));
      else if (hunting) sections.push(S('kill', ev === 'bloodbath' ? 'Tắm máu: bạn tự chọn 1 nạn nhân của riêng mình' : `Chọn ${k} nạn nhân (cả bầy nên chọn giống nhau)`, k, prey, { pack: true }));
      else sections.push(S('info', 'Bạn là Sói hiền: chưa được chọn nạn nhân khi vẫn còn Sói khác.', 0, [], { info: true }));
      if (!holy && hunting && p.role === 'cerberus' && once('cerberus')) sections.push(S('cerberus', 'Dùng sức mạnh 3 đầu: giết thêm 2 người ngồi cạnh nạn nhân (1 lần/ván)', 0, [], { toggle: true }));
      if (p.role === 'alpha') sections.push(S('mark', 'Đánh dấu 1 người: nếu bạn bị loại ban ngày, họ chết theo', 1, others, { optional: true }));
      if (p.role === 'wolfwizard') sections.push(S('enchant', 'Phù phép 1 Sói: Tiên tri sẽ thấy họ là Người', 1, this.living().filter(x => this.isWolf(x)).map(x => x.id), { optional: true }));
      if (p.role === 'direwolf' && N === 1) sections.push(S('companion', 'Chọn bạn đồng hành: họ chết thì bạn chết theo', 1, others));
      return P('Bầy Sói thức dậy.', sections, { wolf: true });
    }
    const r = p.role;
    const one = (label, cands, extra) => P(BY_ID[r].vi, [S('t', label, 1, cands, extra)]);
    switch (r) {
      case 'seer': return one('Soi 1 người: Người hay Sói?', others);
      case 'mystic': case 'hacker': return one('Xem vai của 1 người', others);
      case 'revealer': return P(BY_ID[r].vi, [S('t', 'Chọn 2 người để so phe', 2, others)]);
      case 'inspector': return one('Điều tra 1 người: đã giết bao nhiêu người?', others);
      case 'birdkeeper': return one('Thả chim theo dõi 1 người', others);
      case 'hierophant': return once('hierophant') ? P(BY_ID[r].vi, [S('use', 'Xem số Sói còn sống (1 lần/ván)', 0)], { exclusive: true }) : null;
      case 'cyborg': return P(BY_ID[r].vi, [S('peek', 'Mở mắt xem Sói tấn công ai (20% bị phát hiện)', 0)], { exclusive: true });
      case 'doctor': return one('Chữa cho 1 người (có thể chọn bản thân)', all);
      case 'healer': return one('Chữa cho 1 người', all);
      case 'wizard': return p.shattered ? null : one(`Đặt khiên phép (khiên còn ${2 - (p.shieldHits || 0)} lần đỡ)`, all);
      case 'guard': return one('Canh gác 1 người (bạn sẽ chết thay họ)', others);
      case 'priest': return once('priest') ? P(BY_ID[r].vi, [S('t', 'Ban phước 1 người: không gì làm hại được họ đêm nay (1 lần/ván)', 1, all)], { exclusive: true }) : null;
      case 'witch': {
        const s = [];
        if (once('witch_heal')) s.push(S('heal', 'Bình cứu: bảo vệ 1 người đêm nay', 1, all));
        if (once('witch_poison')) s.push(S('poison', 'Bình độc: giết 1 người', 1, others));
        return s.length ? P(BY_ID[r].vi, s, { exclusive: true }) : null;
      }
      case 'alchemist': {
        const s = [S('brew_heal', 'Pha bình cứu (thay bình đang giữ)', 0), S('brew_poison', 'Pha bình độc (thay bình đang giữ)', 0)];
        if (p.potion) s.unshift(S('use', `Dùng bình ${p.potion === 'heal' ? 'cứu' : 'độc'} đang giữ lên 1 người`, 1, p.potion === 'heal' ? all : others));
        return P(`${BY_ID[r].vi} Đang giữ: ${p.potion ? (p.potion === 'heal' ? 'bình cứu' : 'bình độc') : 'không có'}.`, s, { exclusive: true });
      }
      case 'necromancer': {
        if (!once('necromancer')) return null;
        const recent = this.players.filter(x => !x.alive && x.diedDay === N - 1 && !x.noRevive).map(x => x.id);
        return recent.length ? P(BY_ID[r].vi, [S('t', 'Hồi sinh 1 người vừa chết (1 lần/ván)', 1, recent, { dead: true })], { exclusive: true }) : null;
      }
      case 'hunter': return one('Ngắm súng vào 1 người: nếu bạn chết, họ chết theo', others);
      case 'ranger': return once('ranger') ? P(BY_ID[r].vi, [S('t', 'Hạ gục 1 người (1 lần/ván)', 1, others)], { exclusive: true }) : null;
      case 'arsonist': return once('arsonist') ? P(BY_ID[r].vi, [S('t', 'Đốt nhà 1 người (1 lần/ván)', 1, others)], { exclusive: true }) : null;
      case 'painter': return one('Vẽ chân dung 1 người', others);
      case 'pilot': return once('pilot') ? P(BY_ID[r].vi, [S('fly', 'Bay tuần tra đêm nay (1 lần/ván)', 0)], { exclusive: true }) : null;
      case 'believer': return once('believer') ? P(BY_ID[r].vi, [S('use', 'Dẫn mọi người tới đất thánh: sự kiện tới là Holy Ground', 0)], { exclusive: true }) : null;
      case 'darkmage': return once('darkmage') ? P(BY_ID[r].vi, [S('use', 'Sự kiện tới là Mana Overload', 0)], { exclusive: true }) : null;
      case 'whitesage': return once('whitesage') && ev === 'mana_overload' ? P(BY_ID[r].vi, [S('use', 'Gỡ bỏ Mana Overload ngay đêm nay', 0)], { exclusive: true }) : null;
      case 'blacksmith': return one('Gia cố trang bị cho 1 người', all);
      case 'policeman': return one('Còng tay 1 người', others);
      case 'bard': return one('Hát ru 1 người', others);
      case 'dancer': return one('Múa cho 1 người (không trùng đêm trước)', others.filter(id => id !== p.lastDance));
      case 'fairy': return one('Chọc phá 1 người', others);
      case 'druid': return one('Câm lặng 1 người vào ngày mai', others);
      case 'cupid': return N === 1 ? P(BY_ID[r].vi, [S('t', 'Chọn 2 người yêu nhau', 2, all)]) : null;
      case 'gangmember': return N === 1 ? P(BY_ID[r].vi, [S('t', 'Chọn 2 kẻ thù', 2, others)]) : null;
      case 'sorcerer': return one('Tìm Tiên tri: chọn 1 người', others);
      case 'murderer': return one('Giết 1 người (nếu là Sói, bạn chết)', others, { optional: true });
      case 'poisoner': return (p.potions ?? 2) > 0 ? P(`${BY_ID[r].vi} Còn ${p.potions ?? 2} bình.`, [S('t', 'Đầu độc 1 người', 1, others)], { exclusive: true }) : null;
      case 'piper': return one('Mê hoặc 1 người', others.filter(id => !(p.marks || []).includes(id)));
      case 'rescuer': return one('Đưa 1 người lên tàu', others.filter(id => !(p.marks || []).includes(id)));
      case 'cultleader': return one('Kết nạp 1 người vào giáo phái', others.filter(id => !(p.marks || []).includes(id)));
      case 'santa': return one('Tặng quà cho 1 người', others);
      case 'madscientist': return one('Hạ gục và lấy mẫu 1 người', others.filter(id => !(p.samples || []).includes(id)));
      case 'vampire': return P(BY_ID[r].vi, [S('drink', 'Hút máu 1 người', 1, others.filter(id => this.byId[id].team !== 'vampire')), S('turn', 'Biến 1 người thành Ma cà rồng', 1, others.filter(id => this.byId[id].team !== 'vampire'))], { exclusive: true });
      case 'zombie': return P('Đàn Zombie chung nhau cắn 1 người mỗi đêm (chọn khác nhau thì máy chọn ngẫu nhiên).', [S('t', 'Cắn 1 người', 1, others.filter(id => this.byId[id].team !== 'zombie'), { horde: true, pack: true })]);
      default: return null;
    }
  }

  submitNight(pid, acts) {
    if (this.phase !== 'night') return 'Không phải ban đêm';
    const p = this.byId[pid];
    const pr = p && this.promptFor(p);
    if (!pr || pr.disabled) return 'Bạn không có hành động đêm nay';
    const clean = {};
    for (const s of pr.sections) {
      const v = acts && acts[s.key];
      if (v == null || v === false) continue;
      if (s.pick === 0) { if (v === true) clean[s.key] = true; continue; }
      const ids = [...new Set([].concat(v))].filter(id => s.candidates.includes(id));
      if (ids.length !== s.pick) return `Cần chọn đúng ${s.pick} người cho "${s.label}"`;
      clean[s.key] = ids;
    }
    if (pr.exclusive && Object.keys(clean).length > 1) return 'Chỉ được chọn 1 hành động';
    this.subs[pid] = clean;
    const done = this.players.filter(x => { const q = this.promptFor(x); return q && !q.disabled && q.sections.some(s => !s.info); });
    if (done.every(x => this.subs[x.id])) { clearTimeout(this._t); this._t = setTimeout(() => this.advance(), Math.min(1500, this.speed * 1.5)); }
    this.emit();
    return null;
  }

  resolveNight() {
    const N = this.day, ev = this.event;
    const sub = this.subs;
    const P = id => this.byId[id];
    const deaths = [];        // {p, cause, by}
    const credit = (ids, n = 1) => { for (const id of [].concat(ids || [])) if (P(id)) P(id).kills += n; };
    const blocked = new Set();
    const acted = new Set(Object.keys(sub).filter(id => Object.keys(sub[id]).length));
    const act = (p, key) => {
      if (!p || blocked.has(p.id) || this.magicOff(p)) return null;
      if (!p.alive && !(p.role === 'lycan' && key === 'return')) return null;
      return sub[p.id] && sub[p.id][key];
    };
    const roleP = r => this.players.filter(p => p.role === r && (p.alive || r === 'lycan'));
    const say = (p, t) => this.note(p, t);
    const log = t => this.L(N, 'night', t);

    // 0. White Sage lifts Mana Overload before anything else
    for (const p of roleP('whitesage')) if (act(p, 'use')) { this.used['whitesage:' + p.id] = true; this.manaLifted = true; log(`${p.name} (White Sage) gỡ bỏ Mana Overload.`); }

    // 1. blockers, in a fixed order
    for (const r of ['policeman', 'bard', 'dancer', 'fairy', 'madscientist']) {
      for (const p of roleP(r)) {
        const t = act(p, 't'); if (!t) continue;
        const v = P(t[0]); blocked.add(v.id);
        const verb = { policeman: 'còng tay', bard: 'hát ru', dancer: 'múa cho', fairy: 'chọc phá', madscientist: 'hạ gục và lấy mẫu' }[r];
        log(`${p.name} (${this.rn(p)}) ${verb} ${v.name}.`);
        if (r === 'dancer') p.lastDance = v.id;
        if (r === 'fairy' && this.isWolf(v)) { deaths.push({ p, cause: 'Chọc nhầm Sói', by: [v.id] }); log(`→ ${v.name} là Sói, Fairy ${p.name} bị giết.`); }
        if (r === 'madscientist') {
          p.samples.push(v.id);
          const ok = (p.needType === 'wolf') === this.isWolf(v);
          if (ok) p.goodSamples = (p.goodSamples || 0) + 1;
          say(p, `Mẫu của ${v.name}: ${this.isWolf(v) ? 'Sói' : 'Người'}. Đã có ${p.goodSamples || 0}/3 mẫu cần thiết.`);
        }
      }
    }
    for (const id of blocked) if (sub[id]) log(`→ Hành động của ${P(id).name} bị vô hiệu.`);

    // 2. Wolf Wizard enchantment, then information roles
    const enchanted = new Set();
    for (const p of roleP('wolfwizard')) { const t = act(p, 'enchant'); if (t) { enchanted.add(t[0]); log(`${p.name} (Wolf Wizard) phù phép ${P(t[0]).name}.`); } }
    const looksWolf = v => (this.isWolf(v) && !enchanted.has(v.id)) || v.role === 'sorcerer';
    for (const p of roleP('seer')) { const t = act(p, 't'); if (t) { const v = P(t[0]); const w = looksWolf(v); say(p, `${v.name} là ${w ? 'SÓI 🐺' : 'NGƯỜI 🧑'}.`); log(`${p.name} (Seer) soi ${v.name} → ${w ? 'Sói' : 'Người'}.`); } }
    for (const r of ['mystic', 'hacker']) for (const p of roleP(r)) { const t = act(p, 't'); if (t) { const v = P(t[0]); say(p, `Vai của ${v.name}: ${BY_ID[v.role].name}.`); log(`${p.name} (${this.rn(p)}) xem vai ${v.name} → ${this.rn(v)}.`); } }
    for (const p of roleP('revealer')) { const t = act(p, 't'); if (t) { const [a, b] = t.map(P); const same = a.team === b.team; say(p, `${a.name} và ${b.name} ${same ? 'CÙNG phe' : 'KHÁC phe'}.`); log(`${p.name} (Revealer) so ${a.name} & ${b.name} → ${same ? 'cùng' : 'khác'} phe.`); } }
    for (const p of roleP('inspector')) { const t = act(p, 't'); if (t) { const v = P(t[0]); say(p, `${v.name} đã giết ${v.kills} người.`); log(`${p.name} (Inspector) điều tra ${v.name} → ${v.kills} mạng.`); } }
    for (const p of roleP('hierophant')) if (act(p, 'use')) { this.used['hierophant:' + p.id] = true; const n = this.living().filter(x => this.isWolf(x)).length; say(p, `Còn ${n} Sói đang sống.`); log(`${p.name} (Hierophant) biết còn ${n} Sói.`); }
    for (const p of roleP('sorcerer')) { const t = act(p, 't'); if (t) { const v = P(t[0]); const s = v.role === 'seer'; say(p, `${v.name} ${s ? 'CHÍNH LÀ' : 'không phải'} Tiên tri.`); log(`${p.name} (Sorcerer) tìm Tiên tri ở ${v.name} → ${s ? 'đúng' : 'sai'}.`); } }

    // 3. marks and one-shot utilities
    for (const p of roleP('cupid')) { const t = act(p, 't'); if (t) { this.lovers = t; const [a, b] = t.map(P); say(a, `Bạn đã yêu ${b.name} 💘. Nếu một người chết, người kia chết theo.`); say(b, `Bạn đã yêu ${a.name} 💘. Nếu một người chết, người kia chết theo.`); log(`${p.name} (Cupid) ghép đôi ${a.name} 💘 ${b.name}.`); } }
    for (const p of roleP('gangmember')) { const t = act(p, 't'); if (t) { p.enemies = t; log(`${p.name} (Gang Member) chọn kẻ thù: ${t.map(id => P(id).name).join(', ')}.`); } }
    for (const p of roleP('direwolf')) { const t = act(p, 'companion'); if (t) { p.companion = t[0]; log(`${p.name} (Dire Wolf) chọn bạn đồng hành ${P(t[0]).name}.`); } }
    for (const p of roleP('hunter')) { const t = act(p, 't'); p.aim = t ? t[0] : null; if (t) log(`${p.name} (Hunter) ngắm ${P(t[0]).name}.`); }
    for (const p of roleP('alpha')) { const t = act(p, 'mark'); if (t) { p.mark = t[0]; log(`${p.name} (Alpha) đánh dấu ${P(t[0]).name}.`); } }
    for (const p of roleP('druid')) { const t = act(p, 't'); if (t) { P(t[0]).mutedDay = N; say(P(t[0]), 'Bạn bị Druid yểm bùa câm: hôm nay bạn không được nói.'); log(`${p.name} (Druid) làm câm ${P(t[0]).name}.`); } }
    for (const r of ['piper', 'rescuer', 'cultleader']) for (const p of roleP(r)) { const t = act(p, 't'); if (t) { (p.marks = p.marks || []).push(t[0]); const msg = { piper: 'bị Piper mê hoặc 🎶', rescuer: 'được đưa lên tàu cứu hộ ⛵', cultleader: 'được kết nạp vào giáo phái 🕯' }[r]; say(P(t[0]), `Bạn ${msg}.`); log(`${p.name} (${this.rn(p)}) chọn ${P(t[0]).name}.`); } }
    for (const p of roleP('santa')) { const t = act(p, 't'); if (t) { const v = P(t[0]); (p.gifts = p.gifts || []).push(v.team === 'village'); say(v, 'Bạn nhận được một món quà từ Santa 🎁.'); log(`${p.name} (Santa) tặng quà ${v.name} (${v.team === 'village' ? 'người tốt' : 'không phải người tốt'}).`); } }
    for (const p of roleP('blacksmith')) { const t = act(p, 't'); if (t) { P(t[0]).reinforcedDay = N; log(`${p.name} (Blacksmith) gia cố cho ${P(t[0]).name}.`); } }
    for (const p of roleP('believer')) if (act(p, 'use')) { this.used['believer:' + p.id] = true; this.forcedEvent = 'holy_ground'; log(`${p.name} (Believer) ép sự kiện tới là Holy Ground.`); }
    for (const p of roleP('darkmage')) if (act(p, 'use')) { this.used['darkmage:' + p.id] = true; this.forcedEvent = 'mana_overload'; log(`${p.name} (Dark Mage) ép sự kiện tới là Mana Overload.`); }
    let pilotFly = false;
    for (const p of roleP('pilot')) if (act(p, 'fly')) { this.used['pilot:' + p.id] = true; pilotFly = true; p.pilotDay = N; log(`${p.name} (Pilot) bay tuần tra: chặn đòn của Sói đêm nay.`); }

    // protections
    const prot = { doctor: new Set(), healer: new Set(), heal: new Set(), priest: new Set(), guard: {}, shield: {}, painter: new Set() };
    const healed = new Set();
    for (const p of roleP('doctor')) { const t = act(p, 't'); if (t) { prot.doctor.add(t[0]); healed.add(t[0]); log(`${p.name} (Doctor) chữa cho ${P(t[0]).name}.`); } }
    for (const p of roleP('healer')) { const t = act(p, 't'); if (t) { prot.healer.add(t[0]); healed.add(t[0]); log(`${p.name} (Healer) chữa cho ${P(t[0]).name}.`); } }
    for (const p of roleP('wizard')) { const t = act(p, 't'); if (t) { prot.shield[t[0]] = p; log(`${p.name} (Wizard) đặt khiên cho ${P(t[0]).name}.`); } }
    for (const p of roleP('guard')) { const t = act(p, 't'); if (t) { prot.guard[t[0]] = p; log(`${p.name} (Guard) canh gác ${P(t[0]).name}.`); } }
    for (const p of roleP('painter')) { const t = act(p, 't'); if (t) { prot.painter.add(t[0]); log(`${p.name} (Painter) vẽ chân dung ${P(t[0]).name}.`); } }
    for (const p of roleP('priest')) { const t = act(p, 't'); if (t) { this.used['priest:' + p.id] = true; prot.priest.add(t[0]); healed.add(t[0]); log(`${p.name} (Priest) ban phước cho ${P(t[0]).name}.`); const v = P(t[0]); if (v.role === 'possessed') { v.role = 'adventurer'; v.team = 'village'; say(v, 'Sức mạnh thánh đã giải thoát bạn: bạn trở lại làm Adventurer (phe Dân).'); log(`→ ${v.name} (Possessed) được giải thoát, trở về phe Dân.`); } } }
    for (const p of roleP('witch')) {
      const h = act(p, 'heal'); if (h) { this.used['witch_heal:' + p.id] = true; prot.heal.add(h[0]); healed.add(h[0]); log(`${p.name} (Witch) dùng bình cứu cho ${P(h[0]).name}.`); }
    }
    for (const p of roleP('alchemist')) {
      if (act(p, 'brew_heal')) { p.potion = 'heal'; log(`${p.name} (Alchemist) pha bình cứu.`); }
      if (act(p, 'brew_poison')) { p.potion = 'poison'; log(`${p.name} (Alchemist) pha bình độc.`); }
      const u = act(p, 'use');
      if (u && p.potion === 'heal') { prot.heal.add(u[0]); healed.add(u[0]); log(`${p.name} (Alchemist) dùng bình cứu cho ${P(u[0]).name}.`); p.potion = null; }
    }

    // 4. attacks
    const attacks = [];   // {t, wolf: bool, by: [ids], cause}
    const holy = ev === 'holy_ground';
    let wolfVictims = [];
    const hunters = this.hunters();
    if (!holy) {
      if (ev === 'bloodbath') {
        for (const w of hunters) { const t = act(w, 'kill'); if (t) { wolfVictims.push(t[0]); attacks.push({ t: t[0], wolf: true, by: [w.id], cause: 'Sói tấn công' }); log(`${w.name} (Sói) tắm máu: tấn công ${P(t[0]).name}.`); } }
        this.bloodbathDay = N;
      } else {
        const k = 1 + (ev === 'blood_moon' ? 1 : 0) + (this.cubRage === N ? 1 : 0);
        const picks = {};
        for (const w of hunters) { const t = act(w, 'kill'); if (t) for (const id of t) (picks[id] = picks[id] || []).push(w.id); }
        let cands = Object.keys(picks);
        if (cands.length) log(`Bầy Sói chọn: ${hunters.map(w => `${w.name} → ${(act(w, 'kill') || []).map(id => P(id).name).join(' + ') || '(không chọn)'}`).join('; ')}.`);
        if (cands.length > k) { cands = shuffle(cands).slice(0, k); log(`🎲 Bầy Sói chọn khác nhau, máy chọn ngẫu nhiên: ${cands.map(id => P(id).name).join(', ')}.`); }
        wolfVictims = cands;
        for (const id of cands) attacks.push({ t: id, wolf: true, by: picks[id], cause: 'Sói tấn công' });
      }
      if (pilotFly && attacks.length) { log('→ Pilot chặn mọi đòn tấn công của Sói đêm nay.'); attacks.length = 0; wolfVictims = []; }
      // Orthos / Cerberus extra victims next to the first victim
      const first = wolfVictims[0] && P(wolfVictims[0]);
      if (first) {
        const nb = this.neighbors(first);
        const extra = [];
        for (const o of roleP('orthos')) if (o.alive && !blocked.has(o.id) && nb.left && !this.isWolf(nb.left)) extra.push({ t: nb.left.id, by: [o.id], who: 'Orthos' });
        for (const c of roleP('cerberus')) if (act(c, 'cerberus')) {
          this.used['cerberus:' + c.id] = true;
          for (const x of [nb.left, nb.right]) if (x && !this.isWolf(x)) extra.push({ t: x.id, by: [c.id], who: 'Cerberus' });
        }
        for (const e of extra) if (!attacks.some(a => a.t === e.t)) { attacks.push({ t: e.t, wolf: true, by: e.by, cause: e.who }); log(`${e.who} tấn công thêm ${P(e.t).name} (ngồi cạnh nạn nhân).`); }
      }
    } else log('Đất thánh: Sói không thể đi săn.');
    for (const p of roleP('murderer')) { const t = act(p, 't'); if (t) { const v = P(t[0]); log(`${p.name} (Murderer) ra tay với ${v.name}.`); if (this.isWolf(v)) deaths.push({ p, cause: 'Ám sát nhầm Sói', by: [v.id] }); else attacks.push({ t: v.id, wolf: false, by: [p.id], cause: 'Murderer' }); } }
    for (const p of roleP('ranger')) { const t = act(p, 't'); if (t) { this.used['ranger:' + p.id] = true; attacks.push({ t: t[0], wolf: false, by: [p.id], cause: 'Ranger' }); log(`${p.name} (Ranger) hạ gục ${P(t[0]).name}.`); } }
    for (const p of roleP('arsonist')) {
      const t = act(p, 't'); if (!t) continue;
      this.used['arsonist:' + p.id] = true;
      const v = P(t[0]); attacks.push({ t: v.id, wolf: false, by: [p.id], cause: 'Arsonist' });
      const nb = this.neighbors(v);
      for (const x of [nb.left, nb.right]) if (x && this.isWolf(x)) attacks.push({ t: x.id, wolf: false, by: [p.id], cause: 'Arsonist (lửa lan)' });
      log(`${p.name} (Arsonist) đốt nhà ${v.name}.`);
    }
    for (const p of roleP('witch')) { const t = act(p, 'poison'); if (t) { this.used['witch_poison:' + p.id] = true; attacks.push({ t: t[0], wolf: false, by: [p.id], cause: 'Witch (độc)' }); log(`${p.name} (Witch) đầu độc ${P(t[0]).name}.`); } }
    for (const p of roleP('alchemist')) { const u = act(p, 'use'); if (u && p.potion === 'poison') { attacks.push({ t: u[0], wolf: false, by: [p.id], cause: 'Alchemist (độc)' }); log(`${p.name} (Alchemist) đầu độc ${P(u[0]).name}.`); p.potion = null; } }
    for (const p of roleP('poisoner')) { const t = act(p, 't'); if (t) { p.potions = (p.potions ?? 2) - 1; const v = P(t[0]); v.poisoned = { night: N, by: p.id }; log(`${p.name} (Poisoner) đầu độc chậm ${v.name} (chết sau 2 ngày nếu không được chữa).`); } }
    // Cyborg peeks after the hunt is decided
    for (const p of roleP('cyborg')) if (act(p, 'peek')) {
      say(p, wolfVictims.length ? `Bạn thấy Sói tấn công: ${wolfVictims.map(id => P(id).name).join(', ')}.` : 'Bạn không thấy Sói tấn công ai.');
      log(`${p.name} (Cyborg) mở mắt nhìn trộm.`);
      if (Math.random() < 0.2 && hunters.length && !holy) { attacks.push({ t: p.id, wolf: false, by: hunters.map(w => w.id), cause: 'Cyborg bị phát hiện' }); log('🎲 Sói phát hiện Cyborg đang mở mắt!'); }
    }

    // 5. resolve attacks
    const orcHit = new Set();
    for (const a of attacks) {
      const v = P(a.t); if (!v || !v.alive) continue;
      const done = msg => log(`→ ${v.name}: ${msg}`);
      if (prot.priest.has(v.id)) { done('được Priest bảo vệ, không hề hấn gì.'); continue; }
      if (prot.heal.has(v.id)) { done('được bình cứu cứu sống.'); continue; }
      if (!a.wolf) { deaths.push({ p: v, cause: a.cause, by: a.by }); continue; }
      const g = prot.guard[v.id];
      if (g && g.alive && g !== v) { done(`Guard ${g.name} chết thay.`); deaths.push({ p: g, cause: 'Chết thay (Guard)', by: a.by }); continue; }
      if (prot.doctor.has(v.id)) { done('được Doctor chữa khỏi.'); continue; }
      const wiz = prot.shield[v.id];
      if (wiz && !wiz.shattered) { wiz.shieldHits = (wiz.shieldHits || 0) + 1; if (wiz.shieldHits >= 2) wiz.shattered = true; done(`khiên phép đỡ đòn (${wiz.shieldHits}/2).`); continue; }
      if (v.role === 'berserker' && ['blood_moon', 'bloodbath'].includes(ev)) { done('Berserker cuồng nộ đẩy lùi Sói.'); continue; }
      if (v.role === 'cursed') { v.role = 'werewolf'; v.team = 'wolf'; v.wolfFrom = N + 1; say(v, 'Bạn bị Sói cắn nhưng không chết: từ đêm mai bạn thức dậy cùng bầy Sói 🐺.'); for (const w of this.players.filter(x => this.isWolf(x))) say(w, `${v.name} (Cursed) đã hoá Sói và sẽ đi săn cùng bầy từ đêm mai.`); done('là Cursed, hoá thành Sói.'); continue; }
      if (v.role === 'warrior' && !this.used['warrior:' + v.id]) { this.used['warrior:' + v.id] = true; say(v, 'Bạn đã đẩy lùi đòn của Sói, vũ khí đã gãy.'); done('Warrior đỡ đòn, vũ khí gãy.'); continue; }
      if (v.role === 'lumberjack' && !this.used['lumberjack:' + v.id]) {
        this.used['lumberjack:' + v.id] = true; done('Lumberjack dùng cưa máy tự vệ.');
        const att = hunters.filter(w => w.alive);
        if (att.length >= 2) { const d = dice(); const w = att[(d - 1) % att.length]; deaths.push({ p: w, cause: 'Cưa máy của Lumberjack', by: [v.id] }); log(`🎲 Xúc xắc ${d}: ${w.name} bị Lumberjack hạ gục.`); }
        continue;
      }
      if (v.role === 'chef' && v.rations > 0) { v.rations--; done('Chef ăn khẩu phần và sống sót.'); continue; }
      if (v.role === 'orc') { orcHit.add(v.id); if (v.orcHitNight !== N - 1) { done('Orc da dày, hồi phục hoàn toàn.'); continue; } }
      if (prot.painter.has(v.id)) { const d = dice(); if (d >= 4) { done(`🎲 Painter tung ${d}: sống sót.`); continue; } log(`🎲 Painter tung ${d}: không cứu được.`); }
      if (prot.healer.has(v.id)) { v.delayedDeath = N + 1; done('được Healer chữa tạm, sẽ chết sau 1 ngày.'); continue; }
      deaths.push({ p: v, cause: a.cause, by: a.by });
    }
    for (const p of this.players) if (p.role === 'orc') p.orcHitNight = orcHit.has(p.id) ? N : p.orcHitNight;

    // 6. conversions (vampire, zombie)
    for (const p of roleP('vampire')) {
      if (!p.alive) continue;
      const d = act(p, 'drink'), t = act(p, 'turn');
      if (d) { const v = P(d[0]); if (prot.priest.has(v.id)) { log(`${p.name} (Vampire) không thể hút máu ${v.name} (được ban phước).`); continue; } v.bites = (v.bites || 0) + 1; log(`${p.name} (Vampire) hút máu ${v.name} (${v.bites}/3).`); say(v, `Bạn bị Ma cà rồng hút máu (${v.bites}/3) 🩸.`); if (v.bites >= 3) deaths.push({ p: v, cause: 'Mất máu (Vampire)', by: [p.id] }); }
      if (t) { const v = P(t[0]); if (prot.priest.has(v.id)) continue; if (this.isWolf(v)) { deaths.push({ p, cause: 'Biến Sói thành Ma cà rồng', by: [v.id] }); log(`${p.name} (Vampire) cố biến Sói ${v.name} và tự huỷ.`); } else { v.team = 'vampire'; say(v, 'Bạn đã bị biến thành Ma cà rồng 🧛. Bạn thắng cùng Vampire.'); log(`${p.name} (Vampire) biến ${v.name} thành Ma cà rồng.`); } }
    }
    const zPicks = this.players.filter(x => x.alive && x.role === 'zombie').map(p => act(p, 't')).filter(Boolean).map(t => t[0]);
    if (zPicks.length) {
      const z = this.players.find(x => x.alive && x.role === 'zombie' && act(x, 't'));
      const p = z; const v = P(pick(zPicks));
      if (new Set(zPicks).size > 1) log(`🎲 Đàn Zombie chọn khác nhau, máy chọn ${v.name}.`);
      if (prot.priest.has(v.id) || deaths.some(d => d.p === v)) { log(`Zombie không cắn được ${v.name}.`); } else {
      v.role = 'zombie'; v.team = 'zombie'; v.wolfFrom = null;
      say(v, 'Bạn bị Zombie cắn 🧟: giờ bạn là Zombie, không được nói và bỏ phiếu, mỗi đêm cắn 1 người.');
      log(`Đàn Zombie cắn ${v.name} → hoá Zombie.`);
      }
    }

    // 7. delayed deaths (healer, poison)
    for (const p of this.living()) {
      if (p.delayedDeath === N && !deaths.some(d => d.p === p)) { deaths.push({ p, cause: 'Vết thương cũ (Healer chỉ cứu tạm)', by: [] }); p.delayedDeath = null; }
      if (p.poisoned) {
        if (healed.has(p.id)) { log(`→ ${p.name} được chữa khỏi độc.`); p.poisoned = null; }
        else if (N - p.poisoned.night >= 2) { deaths.push({ p, cause: 'Trúng độc (Poisoner)', by: [p.poisoned.by] }); p.poisoned = null; }
      }
    }

    // 8. apply deaths, then revivals
    const killed = [];
    for (const d of deaths) if (d.p.alive && !killed.includes(d.p)) { credit(d.by); this.kill(d.p, d.cause, killed); }
    const revived = [];
    for (const p of roleP('necromancer')) { const t = act(p, 't'); if (t && p.alive) { const v = P(t[0]); if (!v.alive && !killed.includes(v)) { this.used['necromancer:' + p.id] = true; v.alive = true; v.diedDay = null; revived.push(v); log(`${p.name} (Necromancer) hồi sinh ${v.name}.`); } } }
    for (const p of this.players.filter(x => x.role === 'lycan' && !x.alive)) if (act(p, 'return')) { this.used['lycan:' + p.id] = true; p.alive = true; p.diedDay = null; p.role = 'werewolf'; p.team = 'wolf'; p.wolfFrom = N + 1; revived.push(p); say(p, 'Bạn đã trở lại với tư cách Sói 🐺.'); log(`${p.name} (Lycanthrope) trở lại làm Sói.`); }

    // mark which players were awake (for the Bird Keeper)
    for (const p of roleP('birdkeeper')) { const t = act(p, 't'); if (t) { const v = P(t[0]); const awake = acted.has(v.id) || this.isWolf(v); say(p, `${v.name} ${awake ? 'CÓ thức dậy' : 'KHÔNG thức dậy'} đêm qua.`); log(`${p.name} (Bird Keeper) theo dõi ${v.name} → ${awake ? 'thức' : 'ngủ'}.`); } }
    for (const id of blocked) if (sub[id] && P(id).alive) say(P(id), 'Đêm qua có điều gì đó ngăn bạn dùng kỹ năng.');

    this.nightReport = { killed, revived };
    this.startMorning();
  }

  /** Kill a player and resolve chained deaths (lovers, hunter, dire wolf companion). */
  kill(p, cause, list, phase) {
    if (!p.alive) return;
    p.alive = false; p.diedDay = this.day; p.deathPhase = phase || (this.phase === 'night' ? 'night' : 'day'); p.cause = cause;
    list.push(p);
    this.L(this.day, p.deathPhase, `☠ ${p.name} (${this.rn(p)}) chết — ${cause}.`);
    if (p.role === 'angel' && this.day <= 1 && !p.angelWon) { p.angelWon = true; this.L(this.day, p.deathPhase, `👼 ${p.name} (Angel) chết sớm và đạt điều kiện thắng.`); }
    if (this.lovers && this.lovers.includes(p.id)) { const o = this.byId[this.lovers.find(id => id !== p.id)]; if (o.alive) this.kill(o, 'Đau buồn vì người yêu', list, phase); }
    if (p.role === 'hunter' && p.aim) { const t = this.byId[p.aim]; if (t.alive) { p.kills++; this.kill(t, 'Phát súng của Hunter', list, phase); } }
    for (const d of this.players.filter(x => x.role === 'direwolf' && x.companion === p.id && x.alive)) this.kill(d, 'Bạn đồng hành của Dire Wolf đã chết', list, phase);
  }

  // ------------------------------------------------------------------ day
  startMorning() {
    const { killed, revived } = this.nightReport;
    const names = killed.map(p => p.name);
    this.pub(killed.length ? `Đêm qua có ${killed.length} người chết: ${names.join(', ')}.` : 'Đêm qua bình yên, không ai chết.', 'death');
    for (const p of revived) this.pub(`${p.name} đã trở về từ cõi chết!`, 'revive');
    this.snapshot();
    if (this.checkWin()) return;
    // day modifiers
    this.roundsLeft = 1;
    for (const p of this.players) if (p.troubleNight === this.day && p.alive) { this.roundsLeft = 2; this.pub(`${p.name} (Troublemaker) đã sống sót: hôm nay có 2 vòng bỏ phiếu.`); }
    this.setPhase('morning', this.opts.morningTime || 10, () => this.startDiscussion());
  }

  startDiscussion() {
    this.setPhase('discussion', this.opts.discussTime || 300, () => this.afterDiscussion());
  }
  /** Humans whose agreement ends the discussion early: living humans, or every human once all of them are dead. */
  skipVoters() {
    const humans = this.players.filter(p => !p.bot);
    const alive = humans.filter(p => p.alive);
    return alive.length ? alive : humans;
  }
  voteSkip(pid, on) {
    if (this.phase !== 'discussion') return 'Chỉ dùng trong lúc thảo luận';
    const voters = this.skipVoters();
    if (!voters.some(p => p.id === pid)) return 'Bạn không thể biểu quyết';
    if (on === false) this.skip.delete(pid); else this.skip.add(pid);
    if (voters.length && voters.every(p => this.skip.has(p.id))) {
      this.pub('Tất cả người chơi đã đồng ý: kết thúc thảo luận, chuyển sang bỏ phiếu.');
      this.advance();
      return null;
    }
    this.emit();
    return null;
  }
  afterDiscussion() {
    const ev = this.event;
    if (ev === 'immense_loss') { this.pub('An Immense Loss: hôm nay không bỏ phiếu.'); return this.endDay(); }
    if (ev === 'monster_outbreak') return this.monsterAttack();
    this.startVote();
  }

  monsterAttack() {
    const alive = this.living();
    let d = dice(), v = alive[rnd(alive.length)];
    const rolls = [`${d} → ${v.name}`];
    if (v.role === 'martialartist' || v.reinforcedDay === this.day) {
      d = dice(); v = alive[rnd(alive.length)]; rolls.push(`tung lại ${d} → ${v.name}`);
    }
    this.monster = { rolls, victim: v.id };
    const list = [];
    this.kill(v, 'Quái vật (Monster Outbreak)', list, 'day');
    this.pub(`🎲 Quái vật tràn vào: ${rolls.join(', ')}. ${list.map(x => x.name).join(', ')} đã chết.`, 'death');
    for (const c of this.living().filter(x => x.role === 'chef')) { c.rations = (c.rations || 0) + 1; this.note(c, `Bạn chế biến được 1 khẩu phần (đang có ${c.rations}).`); }
    this.setPhase('monster', 10, () => (this.checkWin() ? null : this.endDay()));
  }

  startVote(candidates) {
    this.votes = {};
    this.voteCands = candidates || this.living().map(p => p.id);
    this.blind = this.event === 'solar_eclipse' ? Object.fromEntries(shuffle(this.voteCands.slice()).map((id, i) => ['c' + (i + 1), id])) : null;
    this.setPhase(candidates ? 'runoff' : 'vote', this.opts.voteTime || 60, () => this.tallyVote());
  }
  castVote(pid, target) {
    if (!['vote', 'runoff'].includes(this.phase)) return 'Không phải lúc bỏ phiếu';
    const p = this.byId[pid];
    if (!p || !this.canVote(p)) return 'Bạn không thể bỏ phiếu';
    if (this.blind && target) target = this.blind[target];
    if (target && !this.voteCands.includes(target)) return 'Lựa chọn không hợp lệ';
    if (this.phase === 'runoff' && this.debatePair && this.debatePair.includes(pid)) return 'Người bị đưa lên không bỏ phiếu';
    this.votes[pid] = target || null;
    const voters = this.living().filter(x => this.canVote(x) && !(this.phase === 'runoff' && this.debatePair.includes(x.id)));
    if (voters.every(x => x.id in this.votes)) { clearTimeout(this._t); this._t = setTimeout(() => this.advance(), Math.min(1500, this.speed * 1.5)); }
    this.emit();
    return null;
  }
  tally() {
    const c = {};
    for (const [vid, t] of Object.entries(this.votes)) if (t) c[t] = (c[t] || 0) + this.voteWeight(this.byId[vid]);
    return c;
  }
  tallyVote() {
    const c = this.tally();
    const max = Math.max(0, ...Object.values(c));
    const top = Object.keys(c).filter(id => c[id] === max && max > 0);
    const desc = Object.entries(this.votes).map(([v, t]) => `${this.byId[v].name}→${t ? this.byId[t].name : 'bỏ qua'}${this.voteWeight(this.byId[v]) ? '' : ' (không tính)'}`).join(', ');
    this.logNow(`Phiếu bầu: ${desc || 'không ai bỏ phiếu'}.`);
    if (this.phase === 'runoff') {
      if (top.length !== 1) { this.pub('Vòng chung kết hoà phiếu: không ai bị loại.'); return this.nextRound(); }
      return this.eliminate(this.byId[top[0]], 'Bị loại sau vòng tranh luận');
    }
    if (this.event === 'debate' && !this.debateDone) {
      const order = Object.keys(c).sort((a, b) => c[b] - c[a]);
      if (order.length < 2) { this.pub('Không đủ 2 người để tranh luận.'); if (order.length === 1) { this.accused = order[0]; return this.startDefense(); } return this.nextRound(); }
      this.debatePair = order.slice(0, 2); this.debateDone = true;
      this.pub(`Debate Showdown: ${this.debatePair.map(id => this.byId[id].name).join(' và ')} lên đối chất.`);
      this.accused = null;
      return this.setPhase('defense', this.opts.defenseTime || 60, () => this.startVote(this.debatePair));
    }
    if (top.length !== 1) { this.pub(max ? 'Hoà phiếu: không ai bị đưa lên giàn treo.' : 'Không có phiếu bầu nào.'); return this.nextRound(); }
    this.accused = top[0];
    if (this.event === 'scapegoat') { this.pub(`Scapegoat: ${this.byId[top[0]].name} bị chọn và chết ngay, không cần biện minh.`); return this.eliminate(this.byId[top[0]], 'Vật tế thần (Scapegoat)'); }
    this.startDefense();
  }
  startDefense() {
    this.pub(`${this.byId[this.accused].name} bị đưa lên giàn treo và có ${this.opts.defenseTime || 60} giây để biện minh.`);
    this.setPhase('defense', this.opts.defenseTime || 60, () => this.startVerdict());
  }
  startVerdict() {
    this.verdict = {};
    this.setPhase('verdict', this.opts.verdictTime || 20, () => this.tallyVerdict());
  }
  castVerdict(pid, choice) {
    if (this.phase !== 'verdict') return 'Không phải lúc phán quyết';
    const p = this.byId[pid];
    if (!p || !this.canVote(p) || pid === this.accused) return 'Bạn không thể bỏ phiếu';
    if (!['kill', 'spare'].includes(choice)) return 'Lựa chọn không hợp lệ';
    this.verdict[pid] = choice;
    const voters = this.living().filter(x => this.canVote(x) && x.id !== this.accused);
    if (voters.every(x => x.id in this.verdict)) { clearTimeout(this._t); this._t = setTimeout(() => this.advance(), Math.min(1200, this.speed * 1.2)); }
    this.emit();
    return null;
  }
  verdictCount() {
    let kill = 0, spare = 0;
    for (const [vid, c] of Object.entries(this.verdict)) { const w = this.voteWeight(this.byId[vid]); if (c === 'kill') kill += w; else spare += w; }
    return { kill, spare };
  }
  tallyVerdict() {
    const v = this.byId[this.accused];
    const { kill, spare } = this.verdictCount();
    this.logNow(`Phán quyết cho ${v.name}: Giết ${kill} – Tha ${spare} (${Object.entries(this.verdict).map(([a, c]) => `${this.byId[a].name}:${c === 'kill' ? 'giết' : 'tha'}`).join(', ')}).`);
    if (kill > spare) return this.eliminate(v, 'Bị dân làng treo cổ', { kill, spare });
    this.lastResult = { spared: v.id, kill, spare };
    this.pub(`${v.name} được tha (Giết ${kill} – Tha ${spare}).`, 'spare');
    this.setPhase('execution', 6, () => this.nextRound());
  }
  eliminate(v, cause, counts) {
    const sacrifice = this.event === 'sacrifice';
    const list = [];
    if (sacrifice) { v.noRevive = true; cause = 'Bị Sói ăn thịt (The Sacrifice)'; }
    this.kill(v, cause, list, 'day');
    this.lastResult = { killed: v.id, ...(counts || {}) };
    this.pub(sacrifice ? `${v.name} đã hy sinh làm mồi cho bầy Sói.` : `${v.name} đã bị treo cổ${counts ? ` (Giết ${counts.kill} – Tha ${counts.spare})` : ''}.`, 'death');
    const others = list.filter(x => x !== v);
    if (others.length) this.pub(`Cùng lúc đó, ${others.map(x => x.name).join(', ')} cũng đã chết.`, 'death');
    if (!sacrifice) {
      if (v.role === 'tanner') { this.tannerWin = v.id; }
      if (v.role === 'wolfcub') { this.cubRage = this.day + 1; this.logNow('Werewolf Cub bị treo: đêm nay bầy Sói được giết 2 người.'); }
      if (v.role === 'lycan') v.lycanNight = this.day + 1;
    }
    if (v.role === 'alpha' && v.mark) { const t = this.byId[v.mark]; if (t.alive) { const l2 = []; this.kill(t, 'Lời nguyền của Alpha Werewolf', l2, 'day'); this.pub(`${l2.map(x => x.name).join(', ')} cũng chết theo.`, 'death'); } }
    this.setPhase('execution', 7, () => (this.checkWin() ? null : this.nextRound()));
  }
  nextRound() {
    this.accused = null; this.debatePair = null;
    this.roundsLeft = (this.roundsLeft || 1) - 1;
    if (this.roundsLeft > 0 && this.living().length > 2) { this.pub('Vòng bỏ phiếu tiếp theo bắt đầu.'); return this.startVote(); }
    this.endDay();
  }
  endDay() {
    this.debateDone = false;
    if (this.bloodbathDay === this.day) {
      const wolves = this.living().filter(p => this.isWolf(p));
      if (wolves.length) { const w = pick(wolves); const l = []; this.kill(w, 'Hậu quả Bloodbath', l, 'day'); this.pub(`Sau cuộc tắm máu, ${l.map(x => x.name).join(', ')} đã chết.`, 'death'); }
    }
    if (this.checkWin()) return;
    this.L(this.day, 'day', `—— Hết ngày ${this.day} ——`);
    this.startEvening();
  }

  // ------------------------------------------------------------------ day abilities (Judge, Troublemaker)
  dayAbility(pid, kind) {
    const p = this.byId[pid];
    if (!p || !p.alive) return 'Không hợp lệ';
    const dayPhases = ['morning', 'discussion', 'vote', 'defense', 'verdict', 'execution'];
    if (!dayPhases.includes(this.phase)) return 'Chỉ dùng vào ban ngày';
    if (kind === 'judge' && p.role === 'judge' && !this.used['judge:' + pid]) {
      this.used['judge:' + pid] = true; p.revealed = true; this.roundsLeft = (this.roundsLeft || 1) + 1;
      this.pub(`${p.name} lộ diện là Thẩm phán (Judge): hôm nay có thêm 1 vòng bỏ phiếu.`, 'reveal');
    } else if (kind === 'troublemaker' && p.role === 'troublemaker' && !this.used['troublemaker:' + pid]) {
      this.used['troublemaker:' + pid] = true; p.revealed = true; p.troubleNight = this.day + 1;
      this.pub(`${p.name} lộ diện là Kẻ gây rối (Troublemaker): nếu sống qua đêm nay, ngày mai có 2 vòng bỏ phiếu.`, 'reveal');
    } else return 'Không thể dùng';
    this.emit();
    return null;
  }
  dayAbilities(p) {
    if (!p.alive) return [];
    const a = [];
    if (p.role === 'judge' && !this.used['judge:' + p.id]) a.push({ kind: 'judge', label: 'Lộ vai Thẩm phán: thêm 1 vòng bỏ phiếu' });
    if (p.role === 'troublemaker' && !this.used['troublemaker:' + p.id]) a.push({ kind: 'troublemaker', label: 'Lộ vai Kẻ gây rối: ngày mai 2 vòng bỏ phiếu' });
    return a;
  }

  // ------------------------------------------------------------------ win check
  checkWin() {
    const alive = this.living();
    const end = (team, text, winnerIds) => { this.finish(team, text, winnerIds); return true; };
    if (this.tannerWin) return end('tanner', `${this.byId[this.tannerWin].name} (Tanner) bị treo cổ và giành chiến thắng!`, [this.tannerWin]);
    if (!alive.length) return end('none', 'Không còn ai sống sót. Hoà!', []);
    for (const r of ['piper', 'rescuer', 'cultleader']) for (const p of alive.filter(x => x.role === r)) {
      const rest = alive.filter(x => x !== p);
      if (rest.length && rest.every(x => (p.marks || []).includes(x.id))) return end(r, `${p.name} (${this.rn(p)}) đã thu phục tất cả người còn sống!`, [p.id]);
    }
    for (const p of alive.filter(x => x.role === 'madscientist')) if ((p.goodSamples || 0) >= 3) return end('madscientist', `${p.name} (Mad Scientist) đã thu đủ mẫu thí nghiệm!`, [p.id]);
    if (alive.every(p => p.team === 'zombie')) return end('zombie', 'Đại dịch Zombie đã nuốt chửng ngôi làng!', this.players.filter(p => p.team === 'zombie').map(p => p.id));
    if (alive.every(p => p.team === 'vampire')) return end('vampire', 'Ma cà rồng đã thống trị ngôi làng!', this.players.filter(p => p.team === 'vampire').map(p => p.id));
    const wolves = alive.filter(p => this.isWolf(p) || (BY_ID[p.role].isWolf && p.wolfFrom));
    const threats = alive.filter(p => p.team === 'vampire' || p.team === 'zombie');
    if (!wolves.length && !threats.length) return end('village', 'Phe Dân đã tiêu diệt toàn bộ Sói!', this.players.filter(p => p.team === 'village').map(p => p.id));
    if (wolves.length && wolves.length >= alive.length - wolves.length && !threats.length) return end('wolf', 'Bầy Sói đã áp đảo ngôi làng!', this.players.filter(p => p.team === 'wolf').map(p => p.id));
    if (this.day > 40) return end('none', 'Ván đấu quá dài, kết thúc hoà.', []);
    return false;
  }

  finish(team, text, winnerIds) {
    this.stop();
    const side = [];
    const alive = id => this.byId[id] && this.byId[id].alive;
    for (const p of this.players) {
      if (p.angelWon) side.push({ id: p.id, text: `${p.name} (Angel) chết trong ngày/đêm đầu tiên.` });
      if (p.role === 'slime' && p.alive) side.push({ id: p.id, text: `${p.name} (Slime) sống sót tới cuối.` });
      if (p.role === 'cupid' && this.lovers && this.lovers.every(alive)) side.push({ id: p.id, text: `${p.name} (Cupid): cả hai người yêu đều sống.` });
      if (p.role === 'gangmember' && p.alive && p.enemies && p.enemies.every(id => !alive(id))) side.push({ id: p.id, text: `${p.name} (Gang Member): cả 2 kẻ thù đã chết.` });
      if (p.role === 'santa' && (p.gifts || []).length >= 2 && p.gifts.every(Boolean)) side.push({ id: p.id, text: `${p.name} (Santa): mọi món quà đều tới tay người tốt.` });
    }
    this.snapshot(true);
    this.result = { team, text, winners: winnerIds, side };
    this.L(this.day, 'end', `🏆 ${text} Người thắng: ${winnerIds.map(id => this.byId[id].name).join(', ') || '—'}.` + (side.length ? ' Thắng phụ: ' + side.map(s => s.text).join(' ') : ''));
    this.phase = 'ended'; this.endsAt = null; this.endedAt = Date.now();
    this.hooks.save && this.hooks.save();
    this.emit();
  }

  snapshot(final) {
    this.snapshots.push({
      label: final ? 'Kết thúc' : `Ngày ${this.day}`, day: this.day,
      rows: this.players.map(p => ({ id: p.id, role: p.role, team: p.team, alive: p.alive })),
    });
  }

  // ------------------------------------------------------------------ chat
  chatChannels(p, isGM) {
    if (this.phase === 'ended') return ['day'];
    if (isGM) return ['day', 'wolf', 'dead'];
    if (!p) return [];
    if (!p.alive) return ['dead'];
    const ch = [];
    if (this.phase !== 'night') ch.push('day');
    if (this.phase === 'night' && this.isWolf(p)) ch.push('wolf');
    return ch;
  }
  readChannels(p, isGM) {
    if (isGM || this.phase === 'ended') return ['day', 'wolf', 'dead'];
    if (!p) return ['day'];
    const ch = ['day'];
    if (this.isWolf(p) && p.alive) ch.push('wolf');
    if (!p.alive) ch.push('dead');
    return ch;
  }
  postChat(pid, isGM, ch, text, name) {
    const p = this.byId[pid];
    if (!this.chatChannels(p, isGM).includes(ch)) return 'Bạn không thể nói ở kênh này';
    if (!isGM && ch === 'day' && this.phase !== 'ended' && !this.canTalk(p)) return 'Bạn không được nói hôm nay';
    this.chat.push({ ch, from: pid, name: isGM ? `${name} (Quản trò)` : p ? p.name : name, text: String(text).slice(0, 300), t: Date.now(), day: this.day });
    if (this.chat.length > 600) this.chat.splice(0, 100);
    this.emit();
    return null;
  }

  // ------------------------------------------------------------------ views
  publicPlayer(p, me, isGM) {
    const revealAll = isGM || this.phase === 'ended';
    const self = me && me.id === p.id;
    const wolfMate = me && this.isWolf(me) && me.alive && this.isWolf(p);
    const o = { id: p.id, name: p.name, avatar: p.avatar, color: p.color, seat: p.seat, alive: p.alive, diedDay: p.diedDay, bot: p.bot };
    if (revealAll || self || p.revealed) Object.assign(o, { role: p.role, img: p.img, team: p.team });
    else if (wolfMate) Object.assign(o, { wolf: true });
    else if (me && me.alive && me.role === 'zombie' && p.role === 'zombie') Object.assign(o, { zombie: true });
    if (me && this.lovers && this.lovers.includes(me.id) && this.lovers.includes(p.id) && !self) o.lover = true;
    if (revealAll) Object.assign(o, { baseRole: p.baseRole, cause: p.cause, kills: p.kills, tags: this.tags(p) });
    if ((revealAll || self) && (p.mutedDay === this.day || BY_ID[p.role].mute)) o.muted = true;
    return o;
  }
  tags(p) {
    const t = [];
    if (this.lovers && this.lovers.includes(p.id)) t.push('💘 Người yêu');
    if (p.poisoned) t.push('☠ Trúng độc');
    if (p.delayedDeath) t.push('🩹 Sắp chết');
    if (p.bites) t.push(`🩸 Bị hút máu ${p.bites}/3`);
    if (p.role === 'chef' && p.rations) t.push(`🍖 ${p.rations} khẩu phần`);
    if (p.wolfFrom && p.wolfFrom > this.day) t.push('🌑 Sắp hoá Sói');
    for (const q of this.players) if ((q.marks || []).includes(p.id)) t.push({ piper: '🎶 Bị mê hoặc', rescuer: '⛵ Trên tàu', cultleader: '🕯 Giáo phái' }[q.role] || '');
    if (p.aim) t.push(`🎯 Ngắm ${this.byId[p.aim].name}`);
    if (p.mark) t.push(`🐾 Đánh dấu ${this.byId[p.mark].name}`);
    if (p.companion) t.push(`🤝 Đồng hành ${this.byId[p.companion].name}`);
    if (p.enemies) t.push(`⚔ Kẻ thù: ${p.enemies.map(id => this.byId[id].name).join(', ')}`);
    return t.filter(Boolean);
  }

  view(pid, isGM) {
    const me = this.byId[pid] || null;
    const v = {
      day: this.day, phase: this.phase, phaseVi: PHASE_VI[this.phase], endsAt: this.endsAt, paused: this.paused, now: Date.now(),
      event: this.event && this.phase !== 'reveal' ? EVENT_BY_ID[this.event] : null,
      players: this.players.map(p => this.publicPlayer(p, me, isGM)),
      publicLog: this.publicLog.slice(-80),
      chat: this.chat.filter(m => this.readChannels(me, isGM).includes(m.ch)).slice(-150),
      canChat: this.chatChannels(me, isGM),
      accused: this.accused, debatePair: this.debatePair, lastResult: this.lastResult, monster: this.phase === 'monster' ? this.monster : null,
      deckRoles: this.opts.showDeck !== false || isGM ? this.deckSummary() : null,
    };
    if (['vote', 'runoff'].includes(this.phase)) {
      v.vote = { candidates: this.voteCands, mine: me ? this.votes[me.id] : undefined, canVote: !!me && this.canVote(me) && !(this.phase === 'runoff' && this.debatePair.includes(me.id)) };
      if (this.blind) {
        v.vote.blind = Object.keys(this.blind);
        v.vote.candidates = [];
        if (me && this.votes[me.id]) v.vote.mine = Object.keys(this.blind).find(k => this.blind[k] === this.votes[me.id]);
        v.vote.count = Object.keys(this.votes).length;
        if (isGM) v.vote.tally = this.tally();
      } else {
        v.vote.tally = this.tally();
        v.vote.who = Object.fromEntries(Object.entries(this.votes).map(([a, t]) => [a, t]));
      }
    }
    if (this.phase === 'verdict') {
      v.verdict = { mine: me ? this.verdict[me.id] : undefined, canVote: !!me && this.canVote(me) && me.id !== this.accused, count: Object.keys(this.verdict).length };
      if (isGM) v.verdict.detail = this.verdictCount();
    }
    if (this.phase === 'discussion') {
      const voters = this.skipVoters();
      v.skip = { count: voters.filter(p => this.skip.has(p.id)).length, need: voters.length, mine: !!me && this.skip.has(me.id), can: !!me && voters.includes(me) };
    }
    if (this.phase === 'execution' && this.lastResult) v.verdictResult = this.lastResult;
    if (this.phase === 'reveal') v.ready = [...this.ready];
    if (me) {
      v.me = {
        id: me.id, role: me.role, img: me.img, team: me.team, teamVi: this.teamName(me.team), alive: me.alive,
        roleName: BY_ID[me.role].name, roleVi: BY_ID[me.role].vi, notes: me.notes.slice(-40),
        canTalk: this.canTalk(me), canVote: this.canVote(me), dayAbilities: this.dayAbilities(me),
        mutedToday: me.mutedDay === this.day,
      };
      const pr = this.promptFor(me);
      if (pr) {
        v.me.prompt = pr;
        v.me.submitted = this.subs[me.id] || null;
        if (pr.wolf) v.me.pack = this.living().filter(x => this.isWolf(x)).map(x => ({ id: x.id, name: x.name, picks: (this.subs[x.id] && this.subs[x.id].kill) || [] }));
        else if (pr.sections.some(s => s.horde)) v.me.pack = this.living().filter(x => x.role === 'zombie').map(x => ({ id: x.id, name: x.name, picks: (this.subs[x.id] && this.subs[x.id].t) || [] }));
      }
    }
    if (isGM) {
      v.gm = {
        log: this.log.slice(-400),
        subs: Object.fromEntries(Object.entries(this.subs).map(([id, s]) => [id, Object.entries(s).map(([k, x]) => `${k}: ${x === true ? '✓' : x.map(t => this.byId[t].name).join(', ')}`).join(' · ')])),
        waiting: this.phase === 'night' ? this.players.filter(x => { const q = this.promptFor(x); return q && !q.disabled && q.sections.some(s => !s.info) && !this.subs[x.id]; }).map(x => x.id) : [],
        canDraw: this.phase === 'evening' && !this.event,
      };
    }
    if (this.phase === 'ended') v.result = this.summary();
    return v;
  }

  deckSummary() {
    const c = {};
    for (const p of this.players) c[p.baseRole] = (c[p.baseRole] || 0) + 1;
    return Object.entries(c).map(([id, n]) => ({ id, n, name: BY_ID[id].name, team: BY_ID[id].team, img: BY_ID[id].img }));
  }

  summary() {
    return {
      ...this.result,
      snapshots: this.snapshots,
      log: this.log,
      players: this.players.map(p => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color, role: p.role, baseRole: p.baseRole, img: p.img, team: p.team, alive: p.alive, cause: p.cause, diedDay: p.diedDay, kills: p.kills })),
    };
  }

  /** Everything needed to write a log file. */
  record() {
    return {
      startedAt: new Date(this.startedAt).toISOString(), endedAt: this.endedAt ? new Date(this.endedAt).toISOString() : null,
      day: this.day, phase: this.phase, result: this.result,
      players: this.players.map(p => ({ name: p.name, role: BY_ID[p.role].name, startRole: BY_ID[p.baseRole].name, team: p.team, alive: p.alive, cause: p.cause || null })),
      log: this.log.map(e => ({ ...e, t: new Date(e.t).toISOString() })),
    };
  }
}

module.exports = { Game, PHASE_VI };
