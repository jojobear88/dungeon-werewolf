'use strict';
// Role catalogue. Points come from BANG_DIEM.md (positive helps the village, negative helps the wolves).
// team: village | wolf | solo | zombie.  isWolf: counts as a werewolf for parity and wakes with the pack.
// magic: disabled by the Mana Overload event.  mute: can never chat.  basic: included in the "Cơ bản" preset.

const R = (id, o) => ({ id, max: 1, magic: false, mute: false, isWolf: false, basic: false, ...o });

const ROLES = [
  // ---------------- Village ----------------
  R('adventurer', { name: 'The Adventurer', vi: 'Dân thường. Tìm và loại bỏ Sói.', team: 'village', points: 1, max: 99, basic: true, imgs: ['adventurer-1', 'adventurer-2', 'adventurer-3', 'adventurer-4'] }),
  R('seer', { name: 'The Seer', vi: 'Mỗi đêm soi 1 người: là Người hay Sói.', team: 'village', points: 7, magic: true, basic: true }),
  R('mystic', { name: 'The Mystic Diviner', vi: 'Mỗi đêm biết chính xác vai của 1 người.', team: 'village', points: 9, magic: true, img: 'mystic-diviner' }),
  R('hacker', { name: 'The Hacker', vi: 'Mỗi đêm xem dữ liệu, biết vai của 1 người.', team: 'village', points: 9 }),
  R('revealer', { name: 'The Revealer', vi: 'Mỗi đêm chọn 2 người, biết họ có cùng phe không.', team: 'village', points: 4, magic: true }),
  R('inspector', { name: 'The Inspector', vi: 'Mỗi đêm biết 1 người đã giết bao nhiêu người (không tính vote).', team: 'village', points: 5 }),
  R('hierophant', { name: 'The Hierophant', vi: 'Một lần mỗi ván: biết còn bao nhiêu Sói sống.', team: 'village', points: 3, magic: true }),
  R('birdkeeper', { name: 'The Bird Keeper', vi: 'Mỗi đêm thả chim xem 1 người có thức dậy không.', team: 'village', points: 2, img: 'bird-keeper' }),
  R('cyborg', { name: 'The Cyborg', vi: 'Mỗi đêm có thể mở mắt xem Sói tấn công ai (20% bị phát hiện và bị giết).', team: 'village', points: 6 }),
  R('doctor', { name: 'The Doctor', vi: 'Mỗi đêm chữa 1 người; nếu bị Sói tấn công thì sống.', team: 'village', points: 5, basic: true }),
  R('healer', { name: 'The Healer', vi: 'Mỗi đêm chữa 1 người; nếu bị Sói tấn công thì sống thêm 1 ngày.', team: 'village', points: 3, magic: true }),
  R('wizard', { name: 'The Wizard', vi: 'Mỗi đêm đặt khiên phép cho 1 người. Khiên vỡ sau 2 lần đỡ đòn.', team: 'village', points: 4, magic: true }),
  R('guard', { name: 'The Guard', vi: 'Mỗi đêm canh 1 người; nếu họ bị Sói tấn công, bạn chết thay.', team: 'village', points: 3, basic: true }),
  R('priest', { name: 'The Priest', vi: 'Một lần mỗi ván: bảo vệ 1 người khỏi mọi tác động trong đêm.', team: 'village', points: 3, magic: true, basic: true }),
  R('witch', { name: 'The Witch', vi: '1 bình cứu (bảo vệ 1 người trong đêm) và 1 bình độc (giết 1 người).', team: 'village', points: 4, magic: true, basic: true }),
  R('alchemist', { name: 'The Alchemist', vi: 'Mỗi đêm điều chế 1 bình (cứu hoặc độc); chỉ giữ 1 bình.', team: 'village', points: 6, magic: true }),
  R('necromancer', { name: 'The Necromancer', vi: 'Một lần mỗi ván: hồi sinh 1 người vừa chết, giữ nguyên vai.', team: 'village', points: 4, magic: true }),
  R('hunter', { name: 'The Hunter', vi: 'Mỗi đêm ngắm 1 người; khi bạn chết, người đó chết theo.', team: 'village', points: 3, basic: true, imgs: ['hunter', 'hunter-2'] }),
  R('ranger', { name: 'The Ranger', vi: 'Một lần mỗi ván: giết 1 người vào ban đêm.', team: 'village', points: 3, basic: true }),
  R('arsonist', { name: 'The Arsonist', vi: 'Một lần mỗi ván: đốt nhà 1 người; Sói ngồi cạnh cũng chết.', team: 'village', points: 4 }),
  R('warrior', { name: 'The Warrior', vi: 'Tự động đỡ 1 đòn tấn công của Sói (một lần).', team: 'village', points: 2, basic: true, imgs: ['warrior', 'warrior-2'] }),
  R('lumberjack', { name: 'The Lumberjack', vi: 'Tự động đỡ 1 đòn của Sói; nếu có từ 2 Sói, 1 Sói ngẫu nhiên bị loại.', team: 'village', points: 3 }),
  R('orc', { name: 'The Orc', vi: 'Chỉ chết nếu bị Sói tấn công 2 đêm liên tiếp. Không được nói.', team: 'village', points: 3, mute: true }),
  R('painter', { name: 'The Painter', vi: 'Mỗi đêm vẽ chân dung 1 người; nếu họ bị Sói tấn công, tung xúc xắc 50% sống.', team: 'village', points: 3 }),
  R('pilot', { name: 'The Pilot', vi: 'Một lần mỗi ván: bay tuần tra, chặn đòn của Sói đêm đó. Phiếu bầu hôm sau không tính.', team: 'village', points: 3 }),
  R('believer', { name: 'The Believer', vi: 'Một lần mỗi ván: buộc sự kiện tiếp theo là Holy Ground.', team: 'village', points: 3 }),
  R('berserker', { name: 'The Berserker', vi: 'Trong Blood Moon hoặc Bloodbath, đòn của Sói lên bạn vô hiệu.', team: 'village', points: 1 }),
  R('martialartist', { name: 'The Martial Artist', vi: 'Nếu bị chọn trong Monster Outbreak, được tung lại xúc xắc 1 lần.', team: 'village', points: 1, img: 'martial-artist' }),
  R('blacksmith', { name: 'The Blacksmith', vi: 'Mỗi đêm gia cố 1 người: nếu bị quái vật chọn hôm sau, tung lại xúc xắc.', team: 'village', points: 1 }),
  R('chef', { name: 'The Chef', vi: 'Sống sót qua mỗi Monster Outbreak được 1 khẩu phần; khẩu phần đỡ 1 đòn của Sói.', team: 'village', points: 2 }),
  R('policeman', { name: 'The Policeman', vi: 'Mỗi đêm còng tay 1 người: họ không dùng được kỹ năng đêm đó.', team: 'village', points: 3 }),
  R('dancer', { name: 'The Dancer', vi: 'Mỗi đêm múa cho 1 người: họ quên dùng kỹ năng. Không chọn 1 người 2 đêm liền.', team: 'village', points: 3 }),
  R('bard', { name: 'The Bard', vi: 'Mỗi đêm hát ru 1 người: họ ngủ say, không dậy được đêm đó.', team: 'village', points: 3, magic: true }),
  R('druid', { name: 'The Druid', vi: 'Mỗi đêm câm 1 người: họ không được nói vào hôm sau.', team: 'village', points: 1, magic: true }),
  R('judge', { name: 'The Judge', vi: 'Một lần mỗi ván, ban ngày: lộ vai để mở thêm 1 vòng bỏ phiếu.', team: 'village', points: 3 }),
  R('troublemaker', { name: 'The Troublemaker', vi: 'Một lần mỗi ván: lộ vai; nếu sống qua đêm, hôm sau có 2 vòng bỏ phiếu.', team: 'village', points: 1 }),
  R('twins', { name: 'The Twin Brothers', vi: 'Đêm đầu tiên biết người anh em song sinh của mình.', team: 'village', points: 2, max: 2, basic: true, imgs: ['twin-brothers', 'twin-brothers-2'], img: 'twin-brothers' }),
  R('whitesage', { name: 'The White Sage', vi: 'Một lần mỗi ván: gỡ bỏ hiệu ứng Mana Overload.', team: 'village', points: 2, img: 'white-sage' }),
  R('elf', { name: 'The Elf', vi: 'Người dị giới, miễn nhiễm Mana Overload. Không được nói.', team: 'village', points: 1, mute: true }),
  R('fairy', { name: 'The Fairy', vi: 'Mỗi đêm chọc 1 người: họ mất kỹ năng đêm đó. Nếu chọc Sói, bạn chết. Không được nói.', team: 'village', points: -3, mute: true, magic: true }),
  R('darkmage', { name: 'The Dark Mage', vi: 'Một lần mỗi ván: buộc sự kiện tiếp theo là Mana Overload.', team: 'village', points: -1, img: 'dark-mage' }),
  R('lycan', { name: 'The Lycanthrope', vi: 'Phe Dân. Nếu bị treo cổ, đêm đó có thể quay lại làm Sói.', team: 'village', points: -4, img: 'lycanthrope' }),
  R('cupid', { name: 'The Cupid', vi: 'Đêm đầu chọn 2 người yêu nhau: 1 người chết, người kia chết theo. Thắng phụ nếu cả 2 sống tới cuối.', team: 'village', points: -3, basic: true }),
  R('cursed', { name: 'The Cursed', vi: 'Là Dân cho tới khi bị Sói cắn: không chết mà hoá Sói từ đêm sau.', team: 'village', points: -3, basic: true, imgs: ['cursed', 'cursed-2'] }),
  // ---------------- Wolves ----------------
  R('werewolf', { name: 'The Werewolf', vi: 'Mỗi đêm cùng bầy Sói chọn 1 người để cắn.', team: 'wolf', isWolf: true, points: -5, max: 6, basic: true, imgs: ['werewolf-1', 'werewolf-2', 'werewolf-3'] }),
  R('wolfcub', { name: 'The Werewolf Cub', vi: 'Sói. Nếu bạn bị treo cổ, đêm đó bầy Sói được cắn 2 người.', team: 'wolf', isWolf: true, points: -8, basic: true, img: 'werewolf-cub' }),
  R('alpha', { name: 'The Alpha Werewolf', vi: 'Sói. Mỗi đêm đánh dấu 1 người; nếu bạn bị loại ban ngày, người đó chết theo.', team: 'wolf', isWolf: true, points: -8, img: 'alpha-werewolf' }),
  R('wolfwizard', { name: 'The Wolf Wizard', vi: 'Sói. Mỗi đêm phù phép 1 Sói: Tiên tri thấy họ là Người.', team: 'wolf', isWolf: true, points: -8, magic: true, img: 'wolf-wizard' }),
  R('direwolf', { name: 'The Dire Wolf', vi: 'Sói. Đêm đầu chọn bạn đồng hành; họ chết thì bạn chết theo.', team: 'wolf', isWolf: true, points: -4, basic: true, img: 'dire-wolf' }),
  R('orthos', { name: 'The Orthos', vi: 'Sói. Người ngồi bên trái nạn nhân của bầy cũng bị tấn công.', team: 'wolf', isWolf: true, points: -9 }),
  R('cerberus', { name: 'The Cerberus', vi: 'Sói. Một lần mỗi ván: cả 2 người ngồi cạnh nạn nhân cũng bị tấn công.', team: 'wolf', isWolf: true, points: -9 }),
  R('pacifist', { name: 'The Pacifist Wolf', vi: 'Sói. Thức cùng bầy nhưng không được chọn nạn nhân cho tới khi là Sói cuối cùng.', team: 'wolf', isWolf: true, points: -4, img: 'pacifist-wolf' }),
  R('minion', { name: 'The Minion', vi: 'Phe Sói nhưng không biết Sói là ai. Tiên tri thấy bạn là Người.', team: 'wolf', points: -4, basic: true }),
  R('sorcerer', { name: 'The Sorcerer', vi: 'Phe Sói. Mỗi đêm tìm Tiên tri. Tiên tri thấy bạn là Sói.', team: 'wolf', points: -5, magic: true, basic: true }),
  R('murderer', { name: 'The Murderer', vi: 'Phe Sói. Mỗi đêm giết 1 người; nếu đó là Sói thì bạn chết.', team: 'wolf', points: -5 }),
  R('poisoner', { name: 'The Poisoner', vi: 'Phe Sói. 2 bình độc: nạn nhân chết sau 2 ngày nếu không được chữa.', team: 'wolf', points: -4 }),
  R('possessed', { name: 'The Possessed', vi: 'Phe Sói. Nếu được Linh mục bảo vệ, bạn trở lại phe Dân.', team: 'wolf', points: -3, imgs: ['possessed', 'possessed-2'] }),
  // ---------------- Solo / neutral ----------------
  R('tanner', { name: 'The Tanner', vi: 'Bạn thắng nếu bị treo cổ.', team: 'solo', points: -2, basic: true }),
  R('angel', { name: 'The Angel', vi: 'Thắng nếu chết vào ngày 1 hoặc đêm 1. Sau đó là Dân thường.', team: 'solo', points: 2 }),
  R('piper', { name: 'The Piper', vi: 'Mỗi đêm mê hoặc 1 người. Thắng khi mọi người còn sống đều bị mê hoặc.', team: 'solo', points: 2 }),
  R('rescuer', { name: 'The Rescuer', vi: 'Mỗi đêm đưa 1 người lên tàu. Thắng khi mọi người còn sống đều đã lên tàu.', team: 'solo', points: 2 }),
  R('cultleader', { name: 'The Cult Leader', vi: 'Mỗi đêm kết nạp 1 người. Thắng khi mọi người còn sống đều vào giáo phái.', team: 'solo', points: 1, img: 'cult-leader' }),
  R('santa', { name: 'The Santa', vi: 'Mỗi đêm tặng quà 1 người. Thắng phụ nếu mọi món quà (ít nhất 2) đều tới người phe Dân.', team: 'solo', points: 2 }),
  R('madscientist', { name: 'The Mad Scientist', vi: 'Mỗi đêm hạ gục và lấy mẫu 1 người (họ mất kỹ năng). Thắng khi đủ 3 mẫu đúng loại.', team: 'solo', points: 2, img: 'mad-scientist' }),
  R('slime', { name: 'The Slime', vi: 'Thắng phụ nếu còn sống tới cuối ván.', team: 'solo', points: 0 }),
  R('gangmember', { name: 'The Gang Member', vi: 'Đêm đầu chọn 2 kẻ thù. Thắng phụ nếu cả 2 chết còn bạn sống.', team: 'solo', points: 0, img: 'gang-member' }),
  R('vampire', { name: 'The Vampire', vi: 'Mỗi đêm hút máu hoặc biến 1 người thành Ma cà rồng (biến Sói thì bạn chết). Thắng khi mọi người sống đều là Ma cà rồng.', team: 'solo', points: -7 }),
  R('zombie', { name: 'The Zombie', vi: 'Không nói, không bỏ phiếu. Mỗi đêm cắn 1 người biến thành Zombie. Thắng khi mọi người sống đều là Zombie.', team: 'zombie', points: -3, mute: true }),
];

const BY_ID = Object.fromEntries(ROLES.map(r => [r.id, r]));
for (const r of ROLES) { if (!r.img) r.img = (r.imgs && r.imgs[0]) || r.id; if (!r.imgs) r.imgs = [r.img]; }

const EVENTS = [
  { id: 'immense_loss', name: 'An Immense Loss', img: 'event-an-immense-loss', when: 'day', vi: 'Cả làng đau buồn. Hôm nay không bỏ phiếu.' },
  { id: 'blood_moon', name: 'Blood Moon', img: 'event-blood-moon', when: 'night', vi: 'Đêm nay bầy Sói được cắn 2 người.' },
  { id: 'bloodbath', name: 'Bloodbath', img: 'event-bloodbath', when: 'night', vi: 'Mỗi Sói tự cắn 1 người. Sau đó 1 Sói ngẫu nhiên chết vào cuối ngày hôm sau.' },
  { id: 'debate', name: 'Debate Showdown', img: 'event-debate-showdown', when: 'day', vi: 'Hôm nay chọn 2 người có nhiều phiếu nhất, cả làng bầu 1 trong 2.' },
  { id: 'holy_ground', name: 'Holy Ground', img: 'event-holy-ground', when: 'night', vi: 'Đất thánh: đêm nay Sói không thể đi săn.' },
  { id: 'mana_overload', name: 'Mana Overload', img: 'event-mana-overload', when: 'both', vi: 'Quá tải ma lực: kỹ năng của các vai dùng phép bị vô hiệu đêm nay.' },
  { id: 'monster_outbreak', name: 'Monster Outbreak', img: 'event-monster-outbreak', when: 'day', vi: 'Quái vật tràn vào: hôm nay không bỏ phiếu, xúc xắc chọn 1 người chết.' },
  { id: 'scapegoat', name: 'Scapegoat', img: 'event-scapegoat', when: 'day', vi: 'Người bị bầu nhiều nhất hôm nay chết ngay, không cần biện minh.' },
  { id: 'solar_eclipse', name: 'Solar Eclipse', img: 'event-solar-eclipse', when: 'day', vi: 'Nhật thực: phiếu bầu hôm nay bị xáo trộn ngẫu nhiên.' },
  { id: 'sacrifice', name: 'The Sacrifice', img: 'event-the-sacrifice', when: 'day', vi: 'Người bị loại hôm nay sẽ làm mồi cho Sói; đêm đó Sói không đi săn.' },
];
const EVENT_BY_ID = Object.fromEntries(EVENTS.map(e => [e.id, e]));

const BASIC_POOL = ROLES.filter(r => r.basic).map(r => r.id);

// ------------------------------------------------------------------ deck generation
function shuffle(a, rnd = Math.random) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function deckPoints(deck) { return deck.reduce((s, id) => s + BY_ID[id].points, 0); }

/**
 * Build a deck for n players whose points sum close to 0.
 * opts.preset: 'basic' | 'full'; opts.excluded: role ids never used.
 */
function generateDeck(n, opts = {}) {
  const excluded = new Set(opts.excluded || []);
  const needsEvents = ['berserker', 'martialartist', 'chef', 'blacksmith', 'believer', 'darkmage', 'whitesage', 'elf'];
  const allowed = (opts.preset === 'basic' ? BASIC_POOL : ROLES.map(r => r.id))
    .filter(id => !excluded.has(id) && id !== 'adventurer' && (opts.events !== false || !needsEvents.includes(id)));
  const wolfCount = Math.max(1, Math.floor((n + 1) / 4));
  const wolfPool = allowed.filter(id => BY_ID[id].isWolf && id !== 'werewolf');
  const otherPool = allowed.filter(id => !BY_ID[id].isWolf);
  const maxSolo = n >= 10 ? 2 : 1;
  const maxHelpers = n >= 10 ? 2 : 1;                      // wolf-side roles that are not werewolves
  const isHelper = id => BY_ID[id].team === 'wolf' && !BY_ID[id].isWolf;
  const EXCLUSIVE = [['mystic', 'hacker']];                // same ability, never together
  const blocked = (deck, id) => (isHelper(id) && deck.filter(isHelper).length >= maxHelpers) ||
    EXCLUSIVE.some(g => g.includes(id) && deck.some(d => d !== id && g.includes(d)));
  let best = null;
  for (let attempt = 0; attempt < 400; attempt++) {
    const deck = [];
    // wolves: mostly plain werewolves, sometimes a special wolf
    for (let i = 0; i < wolfCount; i++) {
      if (wolfPool.length && Math.random() < (i === 0 ? 0.45 : 0.3)) {
        const c = wolfPool[Math.floor(Math.random() * wolfPool.length)];
        if (!deck.includes(c)) { deck.push(c); continue; }
      }
      deck.push(excluded.has('werewolf') && wolfPool.length ? wolfPool[0] : 'werewolf');
    }
    // an information role for the village when the table is big enough
    const info = ['seer', 'mystic', 'hacker', 'revealer'].filter(id => otherPool.includes(id));
    if (n >= 5 && info.length) deck.push(Math.random() < 0.7 && otherPool.includes('seer') ? 'seer' : info[Math.floor(Math.random() * info.length)]);
    // fill the rest at random, respecting max copies and solo limits
    const pool = shuffle(otherPool.slice());
    for (const id of pool) {
      if (deck.length >= n) break;
      const r = BY_ID[id];
      if (deck.includes(id) || blocked(deck, id)) continue;
      if (r.team === 'solo' || r.team === 'zombie') { if (deck.filter(d => ['solo', 'zombie'].includes(BY_ID[d].team)).length >= maxSolo) continue; }
      if (id === 'twins') { if (deck.length + 2 > n) continue; deck.push('twins', 'twins'); continue; }
      if (Math.random() < 0.5) continue;            // leave room for plain adventurers
      deck.push(id);
    }
    while (deck.length < n) deck.push('adventurer');
    // hill-climb towards 0 points by swapping non-wolf, non-info slots
    let pts = deckPoints(deck);
    for (let it = 0; it < 300 && Math.abs(pts) > 1; it++) {
      const i = Math.floor(Math.random() * deck.length);
      const cur = deck[i]; if (BY_ID[cur].isWolf || cur === 'twins' || info.includes(cur)) continue;
      const cand = Math.random() < 0.35 ? 'adventurer' : pool[Math.floor(Math.random() * pool.length)];
      if (!cand || cand === 'twins' || cand === cur) continue;
      if (cand !== 'adventurer' && (deck.includes(cand) || blocked(deck.filter((_, j) => j !== i), cand))) continue;
      const cr = BY_ID[cand];
      if ((cr.team === 'solo' || cr.team === 'zombie') && deck.filter(d => ['solo', 'zombie'].includes(BY_ID[d].team)).length >= maxSolo) continue;
      const np = pts - BY_ID[cur].points + cr.points;
      if (Math.abs(np) < Math.abs(pts)) { deck[i] = cand; pts = np; }
    }
    if (!best || Math.abs(pts) < Math.abs(deckPoints(best))) best = deck.slice();
    if (Math.abs(pts) <= 1) break;
  }
  return best.sort((a, b) => BY_ID[a].team.localeCompare(BY_ID[b].team) || BY_ID[a].points - BY_ID[b].points);
}

module.exports = { ROLES, BY_ID, EVENTS, EVENT_BY_ID, BASIC_POOL, generateDeck, deckPoints, shuffle };
