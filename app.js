'use strict';
/* =====================================================================
   @K.hyooo_ · MINT RETRO OS  —  interactions
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const mqDesktop = window.matchMedia('(min-width: 900px)');

/* ---------------------------------------------------------------- clock */
(function clock() {
  const el = $('#clock');
  const tick = () => {
    const d = new Date();
    el.textContent = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  tick();
  setInterval(tick, 15000);
})();

/* ------------------------------------------------------- desktop scaling */
const stage = $('#stage');
let scale = 1;
function fitStage() {
  if (!mqDesktop.matches) {
    stage.style.transform = '';
    stage.style.marginBottom = '';
    scale = 1;
    $$('.win').forEach((w) => { w.style.left = ''; w.style.top = ''; w.style.zIndex = ''; });
    return;
  }
  const avail = Math.min(window.innerWidth - 32, 1080);
  scale = Math.min(1, avail / 1080);
  stage.style.transform = scale < 1 ? `scale(${scale})` : '';
  stage.style.marginBottom = scale < 1 ? `${Math.round(800 * (scale - 1))}px` : '';
}
fitStage();
window.addEventListener('resize', fitStage);

/* ------------------------------------------------------- window handling */
let zTop = 10;
function focusWin(w) {
  w.classList.add('focus');
  w.style.zIndex = String(++zTop);
}

$$('.win').forEach((w) => {
  const tb = w.querySelector('.tb');
  if (!tb) return;

  w.addEventListener('pointerdown', () => focusWin(w));

  let drag = null;
  tb.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.xbtn') || !mqDesktop.matches) return;
    const r = w.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const left = (r.left - sr.left) / scale;
    const top = (r.top - sr.top) / scale;
    w.style.left = left + 'px';
    w.style.top = top + 'px';
    drag = { sx: e.clientX, sy: e.clientY, left, top, w: w.offsetWidth, h: w.offsetHeight };
    focusWin(w);
    w.classList.add('dragging');
    try { tb.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });

  tb.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.sx) / scale;
    const dy = (e.clientY - drag.sy) / scale;
    let left = drag.left + dx;
    let top = drag.top + dy;
    left = Math.max(140 - drag.w, Math.min(1080 - 140, left));
    top = Math.max(-10, Math.min(800 - 90, top));
    w.style.left = left + 'px';
    w.style.top = top + 'px';
  });

  const stop = (e) => {
    if (!drag) return;
    drag = null;
    w.classList.remove('dragging');
    try { tb.releasePointerCapture(e.pointerId); } catch (_) {}
  };
  tb.addEventListener('pointerup', stop);
  tb.addEventListener('pointercancel', stop);
  tb.addEventListener('dragstart', (e) => e.preventDefault());
});

/* =====================================================================
   AUDIO — one AudioContext for blips and music.
   iOS cuts the context off when another app takes the sound or the app
   goes to the background. It comes back as 'suspended' or 'interrupted',
   and an 'interrupted' context often refuses to resume at all — so a wake
   first asks it to run, then pokes the output with one silent sample,
   and swaps in a brand new context when it still will not run.
   ===================================================================== */
const AudioCtxCtor = window.AudioContext || window.webkitAudioContext;
let ac = null;
let master = null;
let lastWake = 0;
let lastSwap = 0;
let swapTimer = 0;

function buildAudio() {
  if (!AudioCtxCtor) return null;
  try { ac = new AudioCtxCtor(); } catch (_) { ac = null; return null; }
  try {
    master = ac.createGain();
    master.gain.value = 0.5;
    master.connect(ac.destination);
  } catch (_) { master = null; }
  return ac;
}

function dropAudio() {
  const old = ac;
  ac = null;
  master = null;
  if (old && old.close) { try { old.close(); } catch (_) { /* already gone */ } }
}

/* one silent sample straight to the destination */
function pingAudio() {
  if (!ac) return;
  try {
    const b = ac.createBuffer(1, 1, ac.sampleRate);
    const s = ac.createBufferSource();
    s.buffer = b;
    s.connect(ac.destination);
    s.start(0);
  } catch (_) { /* nothing to wake yet */ }
}

function askAudio() {
  if (!ac) return;
  try {
    const p = ac.resume();
    if (p && typeof p.then === 'function') p.then(null, swapAudio);
  } catch (_) { swapAudio(); return; }
  pingAudio();
}

function swapAudio() {
  const now = performance.now();
  if (now - lastSwap < 800) return;
  lastSwap = now;
  const wasPlaying = playing;
  /* remember where the music was before the old context goes away */
  if (wasPlaying && ac) {
    try { pos = Math.max(0, Math.min(loopLen() - 0.001, ac.currentTime - passStart)); } catch (_) {}
  }
  playing = false;
  clearTimeout(timer);
  timer = null;
  cancelAnimationFrame(rafId);
  rafId = null;
  dropAudio();
  if (!buildAudio()) return;
  askAudio();
  if (wasPlaying) playMusic();   /* a fresh context has a fresh clock: start over from pos */
}

function watchAudio() {
  clearTimeout(swapTimer);
  swapTimer = setTimeout(() => {
    if (ac && ac.state !== 'running') swapAudio();
  }, 300);
}

/* called on every return to the app and on every touch; only a touch may
   create the context, because that is the only time iOS lets sound start */
function wakeAudio(fromGesture) {
  if (!ac) {
    if (!fromGesture) return null;
    buildAudio();
  }
  if (!ac) return null;
  const now = performance.now();
  if (now - lastWake < 80) return ac;
  lastWake = now;
  askAudio();
  watchAudio();
  return ac;
}

function ensureAudio() { return wakeAudio(true); }

function blip(freq = 880, dur = 0.09, type = 'square', vol = 0.14) {
  if (!ensureAudio() || !ac || !master) return;
  const t = ac.currentTime;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.03);
}

/* =====================================================================
   PLAYERS
   ===================================================================== */
const PLAYERS = [
  {
    nick: 'Doran', real: '최현준', id: 'Doran',
    riotId: '어리고싶다#KR1',
    opgg: 'https://op.gg/lol/summoners/kr/%EC%96%B4%EB%A6%AC%EA%B3%A0%EC%8B%B6%EB%8B%A4-KR1',
    names: ['도란', '최현준'],
    bday: '2000.07.22', pos: '탑', posEn: 'TOP',
    debut: '2019.07.20', debutNote: '2019 LCK 서머 데뷔',
    big: 'assets/big_doran.png?v=45', chip: 'assets/roster_doran.png?v=45',
    quotes: [
      '오늘도 탑처럼 든든하게 버텨줘',
      '천천히 가도 괜찮아, 네 페이스대로',
      '무거운 하루도 네 힘으론 가벼워',
      '한 걸음씩 쌓이면 다 이뤄질 거야',
      '네가 있는 자리가 제일 믿음직해',
      '지칠 땐 잠깐 쉬어가도 괜찮아',
      '오늘 하루도 네 편이 되어줄게',
      '단단한 마음으로 좋은 일 맞이해',
      '네 자리를 지켜주는 행운이 왔어',
      '포기하지 않는 너를 응원해',
      '조용히 잘 해내는 너, 멋져',
      '오늘은 네가 원하는 대로 풀릴 거야',
      '망설이던 일, 오늘은 해봐도 좋아',
      '너의 하루가 튼튼하게 채워지길',
    ],
  },
  {
    nick: 'Kanavi', real: '서진혁', id: 'Kanavi',
    riotId: 'vinaka#KR1',
    opgg: 'https://op.gg/lol/summoners/kr/vinaka-KR1',
    names: ['카나비', '서진혁'],
    bday: '2000.11.02', pos: '정글', posEn: 'JGL',
    debut: '2019.06.09', debutNote: '2019 LPL 서머 데뷔',
    big: 'assets/big_kanavi.png?v=45', chip: 'assets/roster_kanavi.png?v=45',
    quotes: [
      '정글처럼 넓은 마음으로 힘내',
      '네가 가는 곳마다 길이 열릴 거야',
      '먼저 웃으면 좋은 일이 따라와',
      '기회는 네가 준비된 순간 찾아와',
      '빠르게 말고, 정확하게 가자',
      '숨어 있던 행운을 네가 찾아냈어',
      '오늘 하루, 네 감이 잘 맞을 거야',
      '누구보다 용감한 하루 보내',
      '네 선택을 믿어, 다 잘 될 거야',
      '작은 것도 놓치지 않는 네가 좋아',
      '한 번의 기회를 잡는 건 네 몫이야',
      '오늘은 운도 실력처럼 따라와',
      '숲을 보는 마음으로 하루를 시작해',
      '네가 움직이면 행운도 따라 움직여',
    ],
  },
  {
    nick: 'ShowMaker', real: '허수', id: 'ShowMaker',
    riotId: 'DK ShowMaker#KR1',
    opgg: 'https://op.gg/lol/summoners/kr/DK%20ShowMaker-KR1',
    names: ['쇼메이커', '허수'],
    bday: '2000.07.22', pos: '미드', posEn: 'MID',
    debut: '2017.11.22', debutNote: '2017 케스파컵 데뷔',
    big: 'assets/big_showmaker.png?v=45', chip: 'assets/roster_showmaker.png?v=45',
    quotes: [
      '한가운데서 오늘도 빛나줘',
      '무대 위에서처럼 당당하게!',
      '네 재능이 오늘 더 빛날 거야',
      '가운데를 지키는 네가 자랑스러워',
      '집중하는 너의 하루를 응원해',
      '오늘은 네가 주인공이야',
      '멋진 한 판, 멋진 하루가 될 거야',
      '네가 웃으면 분위기가 밝아져',
      '어제보다 더 빛나는 오늘 되길',
      '너만의 색으로 오늘을 채워봐',
      '중요한 순간엔 네가 해낼 거야',
      '반짝이는 아이디어가 떠오를 거야',
      '네 하루엔 좋은 장면만 가득하길',
      '오늘도 너답게, 멋지게!',
    ],
  },
  {
    nick: 'Smash', real: '신금재', id: 'Smash',
    riotId: 'DK Smash#KR7',
    opgg: 'https://op.gg/lol/summoners/kr/DK%20Smash-KR7',
    names: ['스매쉬', '신금재'],
    bday: '2006.07.20', pos: '원딜', posEn: 'BOT',
    debut: '2025.01.24', debutNote: '2025 LCK컵 1군 데뷔',
    big: 'assets/big_smash.png?v=45', chip: 'assets/roster_smash.png?v=45',
    quotes: [
      '너의 한 발이 오늘을 바꿀 거야',
      '젊음이 최고의 무기야, 힘내!',
      '과감하게 가면 좋은 일이 와',
      '네 템포대로 즐겁게 해봐',
      '한 방에 뒤집는 하루가 될 거야',
      '씩씩한 너에게 행운이 붙었어',
      '오늘은 네가 다 이기는 날이야',
      '패기 넘치는 하루 보내!',
      '실수해도 괜찮아, 다시 하면 돼',
      '네 도전을 언제나 응원할게',
      '빠르게 달려도 네 속도면 충분해',
      '오늘은 자신 있게 나가봐!',
      '에너지 가득한 하루가 열릴 거야',
      '너의 그 열정이 행운을 데려와',
    ],
  },
  {
    nick: 'Delight', real: '유환중', id: 'Delight',
    riotId: '죽각딜#KR02',
    opgg: 'https://op.gg/lol/summoners/kr/%EC%A3%BD%EA%B0%81%EB%94%9C-KR02',
    names: ['딜라이트', '유환중'],
    bday: '2002.09.12', pos: '서포터', posEn: 'SPT',
    debut: '2020.12.22', debutNote: '2020 케스파컵 데뷔',
    big: 'assets/big_delight.png?v=45', chip: 'assets/roster_delight.png?v=45',
    quotes: [
      '기분 좋은 일만 가득하길!',
      '네 곁엔 언제나 응원이 있어',
      '누군가의 하루를 밝히는 너, 고마워',
      '오늘도 누군가의 힘이 되어줄 거야',
      '작은 기쁨이 하루를 채울 거야',
      '네가 있어서 다행인 사람이 있어',
      '따뜻한 말 한마디가 행운을 불러',
      '오늘도 다정하게, 그리고 웃으며',
      '네 마음이 편안한 하루 되길',
      '기쁨을 나누면 더 커질 거야',
      '조용히 곁을 지켜주는 네가 멋져',
      '네 하루에도 쉼표가 있길',
      '행복이 네 쪽으로 걸어오고 있어',
      '너를 위한 좋은 소식이 곧 들려올 거야',
    ],
  },
];

const portrait = $('#portrait');
const bigName = $('#big-name');
const cheer = $('#cheer');
const startBtn = $('#start-btn');
const charBtns = $$('.char');
let active = 0;

/* ------------------------------------------------- player names & quotes
   The ★ name ★ under the portrait is ALWAYS the English ID — it never changes.
   Only the quote line under START alternates the player's Korean nickname /
   real name (도란 / 최현준 … 스매쉬 …) with a random cheer & luck line. */
const pickIdx = (n, avoid) => {
  if (n < 1) return 0;
  if (n === 1) return 0;
  let k = Math.floor(Math.random() * n);
  if (k === avoid) k = (k + 1 + Math.floor(Math.random() * (n - 1))) % n;
  return k;
};
const lastPick = PLAYERS.map(() => ({ name: -1, quote: -1 }));
/* what the ★ Dplus Kia ★ window is showing right now — the photocard copies it */
const shown = { i: 0, name: '', quote: '' };

function showPlayer(i, opts) {
  const o = opts || {};
  active = ((i % PLAYERS.length) + PLAYERS.length) % PLAYERS.length;
  const p = PLAYERS[active];
  const last = lastPick[active];

  portrait.src = p.big;
  portrait.alt = p.nick;
  portrait.classList.remove('pop');
  void portrait.offsetWidth;
  portrait.classList.add('pop');

  /* the portrait name: fixed English ID, never Korean */
  bigName.textContent = '★ ' + p.id + ' ★';

  /* a random Korean name from that player's two, never the one just shown */
  if (!o.keepName) last.name = pickIdx(p.names.length, last.name);
  if (last.name < 0) last.name = 0;
  const shownName = p.names[last.name];

  /* a random cheer + luck line for that player, never the one just shown */
  last.quote = pickIdx(p.quotes.length, last.quote);
  shown.i = active;
  shown.name = shownName;
  shown.quote = p.quotes[last.quote];
  cheer.textContent = '';
  const line = document.createElement('span');
  line.className = 'cq';
  const nm = document.createElement('span');
  nm.className = 'cn';
  nm.textContent = shownName;
  line.appendChild(nm);
  line.appendChild(document.createTextNode(' · ' + p.quotes[last.quote]));
  cheer.appendChild(line);
  cheer.classList.remove('flash');
  void cheer.offsetWidth;
  cheer.classList.add('flash');

  charBtns.forEach((b, k) => {
    b.classList.toggle('on', k === active);
    if (k === active && o.hop) {
      b.classList.remove('hop');
      void b.offsetWidth;
      b.classList.add('hop');
      setTimeout(() => b.classList.remove('hop'), 620);
    }
  });
}

/* START jumps to a random player (never the one already showing) */
function randomPlayer() {
  if (PLAYERS.length < 2) return 0;
  let n = active;
  while (n === active) n = Math.floor(Math.random() * PLAYERS.length);
  return n;
}

startBtn.addEventListener('click', () => {
  showPlayer(randomPlayer());
  highlightChar(active);
  burst(startBtn);
  blip(784, 0.08);
  setTimeout(() => blip(1175, 0.1), 85);
});

function highlightChar(i) {
  const b = charBtns[i];
  if (!b) return;
  b.classList.remove('active');
  void b.offsetWidth;
  b.classList.add('active');
  setTimeout(() => b.classList.remove('active'), 1100);
}

/* =====================================================================
   ROSTER + PROFILE CARD
   ===================================================================== */
const BUBS = ['HI!', 'FIGHTING!', '♥', '^^', 'DKSSD', '!'];
const modal = $('#profile-modal');
let lastFocus = null;

function fillCard(i) {
  const p = PLAYERS[i];
  $('#pcard-title').textContent = p.id.toUpperCase();
  $('#pcard-nick').textContent = '★ ' + p.nick + ' ★';
  $('#pcard-pos').textContent = p.pos + ' · ' + p.posEn;
  const img = $('#pcard-img');
  img.src = p.big;
  img.alt = p.nick;
  $('#pcard-real').textContent = p.real;
  const opgg = $('#pcard-opgg');
  opgg.href = p.opgg;
  opgg.setAttribute('aria-label', p.riotId + ' · OP.GG 프로필 새 탭에서 열기');
  $('#pcard-riot').textContent = p.riotId;
  $('#pcard-bday').textContent = p.bday;
  $('#pcard-pos2').textContent = p.pos + ' (' + p.posEn + ')';
  $('#pcard-debut').textContent = p.debut;
  $('#pcard-foot').textContent = 'DPLUS KIA · ' + p.debutNote;
}

function openCard(i) {
  fillCard(i);
  lastFocus = document.activeElement;
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('on'));
  $('#profile-close').focus({ preventScroll: true });
}

function closeCard() {
  if (modal.hidden) return;
  modal.classList.remove('on');
  modal.hidden = true;
  if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (_) {} }
}

charBtns.forEach((btn) => {
  const bub = document.createElement('span');
  bub.className = 'bub';
  bub.setAttribute('aria-hidden', 'true');
  bub.textContent = 'HI!';
  btn.appendChild(bub);

  /* ROSTER only opens that player's card — the ★ Dplus Kia ★ window
     (portrait, ★ English name ★, quote) stays exactly as it is. */
  btn.addEventListener('click', () => {
    const i = Number(btn.dataset.i);

    bub.textContent = BUBS[Math.floor(Math.random() * BUBS.length)];
    bub.classList.remove('on');
    void bub.offsetWidth;
    bub.classList.add('on');
    clearTimeout(btn._bubT);
    btn._bubT = setTimeout(() => bub.classList.remove('on'), 1500);

    blip(660 + i * 90, 0.07, 'square', 0.1);
    setTimeout(() => blip(990 + i * 90, 0.06, 'square', 0.07), 70);
    openCard(i);
  });
});

$('#portrait-btn').addEventListener('click', () => {
  openCard(active);
  blip(880, 0.07, 'square', 0.1);
});
$('#profile-close').addEventListener('click', closeCard);
modal.addEventListener('click', (e) => {
  if (e.target === modal) closeCard();
});

/* =====================================================================
   ★ LUCKY PHOTOCARD ★  —  720×1000 canvas card
   Everything is drawn on whole pixels and the 105×105 portrait lands at
   3× (315×315) with imageSmoothingEnabled = false, so the face stays
   razor sharp in the saved PNG.
   ===================================================================== */
const PC_W = 720;
const PC_H = 1000;
const PAL = {
  paper: '#E2FFFD', body: '#B3E7E5', mid: '#AAD8D6', title: '#71B5B4',
  white: '#EDFFFF', ink: '#1B2E33', deep: '#4E8C8B', soft: '#C9EFED',
  pink: '#D2768F', pinkSoft: '#F4B8CB', green: '#9ADB96', yellow: '#F1D888', red: '#E59393',
};
const F_X = '"Press Start 2P", "Galmuri11", monospace';
const F_K = '"Galmuri11", monospace';

const cardImg = PLAYERS.map((p) => {
  const im = new Image();
  im.src = p.big;
  return im;
});

function imgReady(im) {
  if (im.complete && im.naturalWidth) return Promise.resolve();
  return new Promise((res) => { im.onload = res; im.onerror = res; });
}

function fontsReady() {
  if (!document.fonts || !document.fonts.load) return Promise.resolve();
  return Promise.all([
    document.fonts.load('20px "Press Start 2P"', 'LUCKY PHOTOCARD 0123 ★'),
    document.fonts.load('26px "Galmuri11"', '오늘 하루도 행운이 가득하길 도란 최현준'),
  ]).then(() => document.fonts.ready).catch(() => {});
}

function box(c, col, x, y, w, h) { c.fillStyle = col; c.fillRect(x, y, w, h); }

/* pixel text: alphabetic baseline on a whole pixel keeps the font crisp */
function txt(c, text, font, col, x, cy, align) {
  const size = parseFloat(font) || 16;
  c.font = font;
  c.fillStyle = col;
  c.textAlign = align || 'center';
  c.textBaseline = 'alphabetic';
  c.fillText(text, x, Math.round(cy + size * 0.36));
}

function wrapText(c, text, maxW) {
  const out = [];
  let line = '';
  for (const ch of Array.from(text)) {
    const t = line + ch;
    if (line && c.measureText(t).width > maxW) {
      out.push(line.trim());
      line = ch === ' ' ? '' : ch;
    } else {
      line = t;
    }
  }
  if (line.trim()) out.push(line.trim());
  return out;
}

/* the little pixel heart from the footer, 7×6 blocks */
const HEART = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
function pixelHeart(c, x, y, u, col) {
  c.fillStyle = col;
  HEART.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      if (row[rx] === 'X') c.fillRect(x + rx * u, y + ry * u, u, u);
    }
  });
}

function dateStamp(d) {
  const t = d || new Date();
  return t.getFullYear() + '.' + String(t.getMonth() + 1).padStart(2, '0') + '.' + String(t.getDate()).padStart(2, '0');
}

/* ---------------------------------------------- PX = 3 pixel-grid helpers (v43)
   The whole charm is ONE integer pixel grid: every art block is PX×PX (PX = 3)
   — exactly the pixel size of the 105×105 portrait drawn at 3× (315×315). Every
   helper below takes *grid units* (1 unit = 3 device px) and only ever fills
   whole units, so the clasp, rings, frame, ribbon and hearts stay crisp with a
   single 3px outline — no 1px/2px/4px mixels and no sub-grid arcs. */
const PX = 3;                                   /* one art pixel = 3 device px */
const GU = (n) => Math.round(n) * PX;           /* grid unit → device px */
const STAR7 = [
  '...X...',
  '..XXX..',
  'XXXXXXX',
  '.XXXXX.',
  '..XXX..',
  '.XX.XX.',
  '.X...X.',
];
const PLUS5 = [
  '..X..',
  '..X..',
  'XXXXX',
  '..X..',
  '..X..',
];

function kBox(c, col, x, y, w, h) {
  if (w <= 0 || h <= 0) return;
  c.fillStyle = col;
  c.fillRect(GU(x), GU(y), GU(w), GU(h));
}
/* rounded rect: the corner steps one whole unit per row, and never two — a
   quarter circle read at 3px would jump 2 or 3 units on one row, and that jump
   is what left a 2-dot L-shaped lump in the 45° corner. Clamping the profile so
   each row moves in by at most one unit gives the classic crisp pixel corner:
   a single diagonal dot per row, nothing doubled. */
function kRoundSpans(w, h, r) {
  r = Math.max(0, Math.min(r, Math.floor(Math.min(w, h) / 2)));
  const inset = new Array(h).fill(0);
  for (let j = 0; j < r; j++) {
    const dy = r - j - 0.5;
    const v = Math.max(0, r - Math.round(Math.sqrt(Math.max(0, r * r - dy * dy))));
    inset[j] = v;
    inset[h - 1 - j] = v;
  }
  for (let j = r - 2; j >= 0; j--) inset[j] = Math.min(inset[j], inset[j + 1] + 1);
  for (let j = h - r + 1; j < h; j++) inset[j] = Math.min(inset[j], inset[j - 1] + 1);
  return inset.map((v) => [v, w - v]);
}
/* circle spans, one unit rows, diameter 2r */
function kCircleSpans(r) {
  const out = [];
  for (let j = -r; j < r; j++) {
    const dx = Math.round(Math.sqrt(Math.max(0, r * r - (j + 0.5) * (j + 0.5))));
    out.push([r - dx, r + dx]);
  }
  return out;
}
/* shrink a row-span silhouette by n whole units (proper pixel erosion, so the
   inset follows the outline instead of drifting off it at the corners) */
function kErode(spans, n) {
  let cur = spans.map((s) => [s[0], s[1]]);
  for (let k = 0; k < n; k++) {
    const next = cur.map(() => null);
    for (let j = 1; j < cur.length - 1; j++) {
      const a = cur[j - 1];
      const b = cur[j];
      const d = cur[j + 1];
      if (!a || !b || !d) continue;
      const lo = Math.max(a[0], b[0], d[0]) + 1;
      const hi = Math.min(a[1], b[1], d[1]) - 1;
      if (hi > lo) next[j] = [lo, hi];
    }
    cur = next;
  }
  return cur;
}
/* Paint nested colours from one silhouette, each a single unit further in.
   Eroding the same outline is what keeps a 1-unit border exactly 1 unit wide
   the whole way round — no 2px spots, no spill, no broken corner steps. */
function kLayers(c, spans, x0, y0, cols, from) {
  const st = from || 0;
  const cache = [spans];
  for (let k = 0; k < cols.length; k++) {
    const i = st + k;
    if (!cache[i]) cache[i] = kErode(spans, i);
    const rows = cache[i];
    const col = cols[k];
    for (let j = 0; j < rows.length; j++) {
      const r = rows[j];
      if (!r) continue;
      const w = r[1] - r[0];
      if (w <= 0) continue;
      c.fillStyle = typeof col === 'function' ? col(y0 + j) : col;
      c.fillRect(GU(x0 + r[0]), GU(y0 + j), GU(w), PX);
    }
  }
}
function kRound(c, x, y, w, h, r, col) {
  kLayers(c, kRoundSpans(w, h, r), x, y, [col]);
}
/* stacked colours inside one rounded-rect silhouette: every colour sits exactly
   one unit further in on every row (inset + k, rows k … h-1-k). Eroding the
   silhouette instead waits for the row above to catch up, which leaves the ink
   two dots wide wherever the corner steps — the fat corner. */
function kInsetLayers(c, spans, x0, y0, cols) {
  const h = spans.length;
  for (let k = 0; k < cols.length; k++) {
    for (let j = k; j < h - k; j++) {
      const s = spans[j];
      if (!s) continue;
      const lo = s[0] + k, hi = s[1] - k;
      if (hi <= lo) continue;
      c.fillStyle = cols[k];
      c.fillRect(GU(x0 + lo), GU(y0 + j), GU(hi - lo), PX);
    }
  }
}
/* ink exactly one unit thick: a cell is outline only when one of its four
   neighbours is outside the silhouette. Painting ink as "silhouette minus an
   eroded copy" fattens the rim wherever the edge steps in by two or more, and
   that is what made the clasp and the jump ring look heavy and lopsided — this
   keeps every rim a single crisp 3px dot, left and right alike. */
function kEdge(c, spans, x0, y0, col) {
  const h = spans.length;
  const hit = (j, x) => !!(spans[j] && x >= spans[j][0] && x < spans[j][1]);
  for (let j = 0; j < h; j++) {
    const b = spans[j];
    if (!b) continue;
    for (let x = b[0]; x < b[1]; x++) {
      if (!hit(j, x - 1) || !hit(j, x + 1) || !hit(j - 1, x) || !hit(j + 1, x))
        kBox(c, col, x0 + x, y0 + j, 1, 1);
    }
  }
}
/* the silhouette grown by exactly one unit */
function kDilate(spans) {
  const h = spans.length, out = [];
  for (let j = 0; j < h; j++) {
    let lo = null, hi = null;
    for (const k of [j - 1, j, j + 1]) {
      const s = spans[k];
      if (!s) continue;
      lo = lo === null ? s[0] : Math.min(lo, s[0]);
      hi = hi === null ? s[1] : Math.max(hi, s[1]);
    }
    out.push(lo === null ? null : [lo - 1, hi + 1]);
  }
  return out;
}
/* one flat step of a metal ramp — light comes from the upper-left, so t = +1 on
   the lit shoulder and −1 on the shadowed one. Each step is a whole 3px dot, so
   the curve keeps its pixel-art edge instead of a smooth airbrush. */
const METAL = { hi: '#FFFFFF', lit: '#EDFFFF', mid: '#C9EFED', deep: '#B3E7E5', sh: '#71B5B4', sh2: '#4E8C8B' };
const METAL_SOFT = { hi: '#EDFFFF', lit: '#C9EFED', mid: '#C9EFED', deep: '#B3E7E5', sh: '#71B5B4', sh2: '#71B5B4' };
function kMetalTone(t, tones) {
  if (t > 0.86) return tones.hi;
  if (t > 0.55) return tones.lit;
  if (t > 0.25) return tones.mid;
  if (t > 0.00) return tones.deep;
  if (t > -0.30) return tones.sh;
  return tones.sh2;
}
/* Paint a metal body (a plate or a ring band) with the ramp: outer spans, minus
   an optional hole, coloured by direction from the centre. Never paints the ink
   rim — kEdge does that afterwards, one dot thick. */
function kMetalFill(c, outer, x0, y0, hole, hx, hy, cx, cy, rx, ry, tones, yFrom, yTo) {
  const lo_y = yFrom === undefined ? -1e9 : yFrom;
  const hi_y = yTo === undefined ? 1e9 : yTo;
  for (let j = 0; j < outer.length; j++) {
    const s = outer[j];
    if (!s) continue;
    const y = y0 + j;
    if (y < lo_y || y > hi_y) continue;
    let segs = [[s[0], s[1]]];
    if (hole) {
      const hj = y - hy;
      const hrow = hj >= 0 && hj < hole.length ? hole[hj] : null;
      if (hrow) {
        const a = hrow[0] + hx - x0, b = hrow[1] + hx - x0;
        segs = [[s[0], Math.min(a, s[1])], [Math.max(b, s[0]), s[1]]];
      }
    }
    for (const [a, b] of segs) {
      for (let x = a; x < b; x++) {
        const nx = (x0 + x + 0.5 - cx) / rx;
        const ny = (y + 0.5 - cy) / ry;
        kBox(c, kMetalTone(-(nx + ny) * 0.7071, tones), x0 + x, y, 1, 1);
      }
    }
  }
}
/* metal ring: the band is shaded with the ramp (bright upper-left shoulder,
   teal shadow on the lower-right and along the inner curve), then the hole and
   a single-dot ink rim. Every part is one grid unit, so nothing bulges. */
function kRing(c, cx, cy, rOut, rIn, tones, hole) {
  const x0 = cx - rOut;
  const y0 = cy - rOut;
  const spans = kCircleSpans(rOut);
  const holeAt = Math.max(1, rOut - rIn - 1);
  const holeSp = kErode(spans, holeAt);
  kMetalFill(c, spans, x0, y0, holeSp, x0, y0, cx, cy, rOut, rOut, tones);
  kLayers(c, spans, x0, y0, [hole], holeAt);    /* the hole shows through */
  kEdge(c, spans, x0, y0, PAL.ink);            /* one-dot rim, drawn last */
}
/* ribbon band with V-notched ends (a notch of 0 leaves that end square) */
function kRibbon(c, xL, xR, y, h, notchL, notchR, body, light, shade) {
  const cut = (j, n) => (n ? Math.round(n * (1 - Math.abs(2 * j - (h - 1)) / (h - 1))) : 0);
  for (let j = 0; j < h; j++) {
    const a = xL + cut(j, notchL);
    const b = xR - cut(j, notchR);
    kBox(c, PAL.ink, a, y + j, b - a, 1);
  }
  for (let j = 1; j < h - 1; j++) {
    const a = xL + cut(j, notchL) + 1;
    const b = xR - cut(j, notchR) - 1;
    const col = j === 1 ? light : (j === h - 2 ? shade : body);
    kBox(c, col, a, y + j, b - a, 1);
  }
}
/* a tiny sprite: every 'X' is one grid unit */
function kSprite(c, rows, x, y, col, shade) {
  rows.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      const ch = row[rx];
      if (ch === '.') continue;
      kBox(c, ch === 'o' && shade ? shade : col, x + rx, y + ry, 1, 1);
    }
  });
}

function drawPhotocard(p, im, korName, quote) {
  const cv = document.createElement('canvas');
  cv.width = PC_W;
  cv.height = PC_H;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;

  /* ---- mint paper with a fine dot grid ---- */
  box(c, PAL.paper, 0, 0, PC_W, PC_H);
  c.fillStyle = '#CFEFEE';
  for (let y = 10; y < PC_H; y += 20) {
    for (let x = 10; x < PC_W; x += 20) c.fillRect(x, y, 2, 2);
  }

  /* ---- retro OS window: shadow, then ink → white → mid rings ---- */
  box(c, 'rgba(27,46,51,0.10)', 36, 36, 672, 952);
  box(c, PAL.ink, 24, 24, 672, 952);
  box(c, PAL.white, 32, 32, 656, 936);
  box(c, PAL.mid, 40, 40, 640, 920);
  box(c, PAL.body, 48, 48, 624, 904);

  /* ---- title bar ---- */
  box(c, PAL.ink, 68, 72, 584, 96);
  box(c, PAL.title, 72, 76, 576, 88);
  box(c, '#8ACBC9', 72, 156, 576, 8);
  txt(c, '★ LUCKY PHOTOCARD ★', '20px ' + F_X, PAL.ink, 88, 120, 'left');

  /* three window dots, right aligned */
  [PAL.green, PAL.yellow, PAL.red].forEach((col, i) => {
    const x = 554 + i * 30;
    box(c, PAL.ink, x, 109, 22, 22);
    box(c, PAL.body, x + 4, 113, 14, 14);
    box(c, col, x + 8, 117, 6, 6);
  });

  /* ---- portrait frame: 358² = 22 + 315 + 21, so the face sits on 3× ---- */
  box(c, PAL.ink, 181, 196, 358, 358);
  box(c, PAL.white, 187, 202, 346, 346);
  box(c, PAL.mid, 195, 210, 330, 330);
  box(c, PAL.soft, 203, 218, 315, 315);
  if (im && im.naturalWidth) c.drawImage(im, 203, 218, 315, 315);

  /* ---- ★ ENGLISH ID ★ ---- */
  txt(c, '★ ' + p.id + ' ★', '36px ' + F_X, PAL.ink, 360, 600);

  /* ---- Korean name ---- */
  const kor = korName && korName !== p.real ? korName + ' · ' + p.real : p.real;
  txt(c, kor, '30px ' + F_K, PAL.pink, 360, 646);

  /* ---- today's cheer / luck quote in a white pixel box ---- */
  box(c, PAL.ink, 72, 690, 576, 100);
  box(c, PAL.mid, 76, 694, 568, 92);
  box(c, PAL.white, 82, 700, 556, 80);
  const qFont = '26px ' + F_K;
  c.font = qFont;
  let lines = wrapText(c, quote, 508);
  let qFont2 = qFont;
  if (lines.length > 2) {
    qFont2 = '22px ' + F_K;
    c.font = qFont2;
    lines = wrapText(c, quote, 508);
  }
  lines = lines.slice(0, 2);
  const lh = lines.length > 1 ? 34 : 0;
  const qMid = 740 - (lines.length - 1) * (lh / 2);
  lines.forEach((ln, i) => {
    txt(c, ln, qFont2, PAL.ink, 360, qMid + i * lh);
  });

  /* ---- perforated edge, like a real photocard ---- */
  c.fillStyle = PAL.mid;
  for (let x = 96; x <= 618; x += 16) c.fillRect(x, 806, 6, 4);

  /* ---- date · team · made for ---- */
  txt(c, dateStamp(), '20px ' + F_X, PAL.ink, 360, 838);
  txt(c, 'DKSSD · DPLUS KIA', '14px ' + F_X, PAL.deep, 360, 876);

  const madeFont = '12px ' + F_X;
  c.font = madeFont;
  const wA = c.measureText('made with').width;
  const wB = c.measureText('for @K.hyooo_').width;
  const hU = 3;
  const gap = 8;
  const total = wA + gap + 7 * hU + gap + wB;
  const mx = Math.round((PC_W - total) / 2);
  txt(c, 'made with', madeFont, PAL.deep, mx, 910, 'left');
  pixelHeart(c, mx + wA + gap, 910 - 9, hU, PAL.pinkSoft);
  txt(c, 'for @K.hyooo_', madeFont, PAL.deep, mx + wA + gap + 7 * hU + gap, 910, 'left');

  return cv;
}

/* ---------------------------------------------------- modal + save/share */
const photoModal = $('#photo-modal');
const photoImg = $('#photo-img');
const photoSave = $('#photo-save');
const photoShare = $('#photo-share');
let photoBlob = null;
let photoFile = 'DKSSD_LUCKY.png';
let photoFocus = null;
let photoBusy = false;

function canSharePhoto(b) {
  try {
    if (!navigator.canShare || !window.File) return false;
    return navigator.canShare({ files: [new File([b], photoFile, { type: 'image/png' })] });
  } catch (_) { return false; }
}

function openPhoto() {
  if (photoBusy) return;
  photoBusy = true;
  const p = PLAYERS[shown.i];
  const korName = shown.name || p.names[0];
  const quote = shown.quote || p.quotes[0];
  photoFocus = document.activeElement;

  Promise.all([fontsReady(), imgReady(cardImg[shown.i])]).then(() => {
    const cv = drawPhotocard(p, cardImg[shown.i], korName, quote);
    photoFile = 'DKSSD_LUCKY_' + p.id + '_' + dateStamp() + '.png';
    photoBlob = null;
    photoShare.hidden = true;

    cv.toBlob((b) => {
      photoBlob = b;
      photoShare.hidden = !canSharePhoto(b);
    }, 'image/png');

    photoImg.src = cv.toDataURL('image/png');
    photoImg.alt = '오늘의 럭키 포토카드 — ' + p.id;

    photoModal.hidden = false;
    requestAnimationFrame(() => photoModal.classList.add('on'));
    try { $('#photo-close').focus({ preventScroll: true }); } catch (_) {}
    photoBusy = false;

    blip(988, 0.07, 'square', 0.08);
    setTimeout(() => blip(1319, 0.09, 'square', 0.07), 80);
  });
}

function closePhoto() {
  if (photoModal.hidden) return;
  photoModal.classList.remove('on');
  photoModal.hidden = true;
  if (photoFocus && photoFocus.focus) { try { photoFocus.focus({ preventScroll: true }); } catch (_) {} }
}

$('#photo-close').addEventListener('click', closePhoto);
photoModal.addEventListener('click', (e) => {
  if (e.target === photoModal) closePhoto();
});

photoSave.addEventListener('click', () => {
  if (!photoBlob) return;
  const url = URL.createObjectURL(photoBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = photoFile;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  blip(1046, 0.06, 'square', 0.09);
});

photoShare.addEventListener('click', () => {
  if (!photoBlob) return;
  try {
    const file = new File([photoBlob], photoFile, { type: 'image/png' });
    navigator.share({ files: [file], title: '★ LUCKY PHOTOCARD ★', text: 'DKSSD 오늘의 럭키 포토카드' }).catch(() => {});
  } catch (_) { /* no share sheet — the save button still works */ }
});

/* =====================================================================
   ★ LUCKY CHARM ★  —  인형뽑기 · 행운 부적 포카 (720×1000 canvas)
   The claw machine icon rolls one fresh card every time: a random player,
   a luck index, a lucky item, a lucky colour and a luck line. Everything
   is drawn on whole pixels, and the 105×105 portrait lands at 3× (315×315)
   with imageSmoothingEnabled = false, so the saved PNG stays razor sharp.
   ===================================================================== */
const CHARM_ITEMS = [
  '민트 키링', '네잎클로버', '딸기우유', '아이스 아메리카노', '별 스티커', '민트 마카롱',
  '포켓 쉐이커', '이어폰', '복숭아 젤리', '구름 쿠션', '리본 머리핀', '행운의 동전',
  '진주 머리핀', '하트 스티커',
];
const CHARM_COLORS = [
  { name: '민트', hex: '#B3E7E5' },
  { name: '파스텔 핑크', hex: '#F4B8CB' },
  { name: '스카이 블루', hex: '#BFE3F5' },
  { name: '레몬 옐로우', hex: '#F1D888' },
  { name: '크림 화이트', hex: '#EDFFFF' },
];
/* three luck tiers — the line and the gauge colour both follow the index */
const CHARM_HIGH = [                                     /* 75 ~ 100% */
  '오늘은 민트색 행운이 네 곁에 머물러',
  '작은 용기가 큰 기쁨을 데려올 거야',
  '네가 웃는 순간 행운도 같이 웃어',
  '오늘 하루, 좋은 일이 콕콕 박혀 있을 거야',
  '따뜻한 마음이 오늘의 행운을 불러왔어',
  '한 번 더 웃으면 기쁨도 두 배가 될 거야',
  '지금 네 곁에 작은 기적이 숨어 있어',
  '민트향처럼 산뜻한 하루가 펼쳐질 거야',
  '네 걸음마다 네잎클로버가 피어날 거야',
  '오늘의 너에게 복이 콕, 찾아갈 거야',
  '마음먹은 일이 술술 풀리는 하루야',
  '행운이 네 주머니에 쏙 들어왔어',
  '별 스티커처럼 반짝이는 하루 보내',
  '좋은 사람과 좋은 일이 널 찾아갈 거야',
];
const CHARM_MID = [                                      /* 40 ~ 74% */
  '무난하고 평온한 하루가 될 거야',
  '서두르지 않아도 네 페이스면 충분해',
  '따뜻한 차 한 잔 마시면 딱 좋을 날이야',
  '평범한 오늘 속에 작은 기쁨이 숨어 있어',
  '특별한 일 없이도 충분히 괜찮은 하루야',
  '음악 한 곡 들으면 마음이 놓일 거야',
  '오늘은 평소처럼만 해도 잘하고 있어',
  '무리하지 않는 하루가 더 오래 남아',
  '잠깐 쉬어 가도 오늘은 늦지 않아',
  '소소하게 웃을 일 하나쯤은 생길 거야',
];
const CHARM_LOW = [                                      /* 1 ~ 39% */
  '오늘은 발밑 조심! 계단 천천히 걷자',
  '새끼발가락 모서리 주의보 발령 중!',
  '충동구매 주의보! 결제 전 한 번만 더 보기',
  '뜨거운 거 호호 불어 먹기! 입천장 조심해',
  '소지품 확인 필수! 놓고 내리지 않게 조심',
  '배터리 방전 주의! 보조배터리 꼭 챙기기',
  '말실수 조심! 한 템포 쉬고 말하기',
  '밤늦게 야식 유혹이 찾아올지도 몰라...',
  '오늘은 무리하지 말고 일찍 쉬는 날로 하자',
  '실수해도 괜찮아, 액땜은 내가 대신 할게',
  '우산이나 겉옷 한 번 더 챙겨 나가자',
  '오늘따라 지각 주의! 5분만 일찍 출발하기',
];
const CHARM_TIERS = { high: CHARM_HIGH, mid: CHARM_MID, low: CHARM_LOW };
const charmTier = (pct) => (pct >= 75 ? 'high' : (pct >= 40 ? 'mid' : 'low'));
/* the short lucky title printed on the keyring's ribbon banner */
const CHARM_TITLE = {
  high: ['행운만땅', '승리요정', '인기폭발', '티켓성공', '꿀잠보장', '무적멘탈', '오늘대박', '기적소환'],
  mid:  ['무난무난', '순항중', '잔잔행운', '소소행복', '반짝반짝', '평온주의'],
  low:  ['주의요망', '액땜완료'],
};
const charmLast = { p: -1, item: -1, color: -1, line: { high: -1, mid: -1, low: -1 },
                    title: { high: -1, mid: -1, low: -1 } };
let charmPick = null;

function rollCharm() {
  charmLast.p = pickIdx(PLAYERS.length, charmLast.p);
  charmLast.item = pickIdx(CHARM_ITEMS.length, charmLast.item);
  charmLast.color = pickIdx(CHARM_COLORS.length, charmLast.color);
  const pct = 1 + Math.floor(Math.random() * 100);   /* 1 ~ 100 */
  const tier = charmTier(pct);
  const pool = CHARM_TIERS[tier];
  charmLast.line[tier] = pickIdx(pool.length, charmLast.line[tier]);
  const titles = CHARM_TITLE[tier];
  charmLast.title[tier] = pickIdx(titles.length, charmLast.title[tier]);
  const col = CHARM_COLORS[charmLast.color];
  charmPick = {
    i: charmLast.p,
    id: PLAYERS[charmLast.p].id,
    pct: pct,
    tier: tier,
    item: CHARM_ITEMS[charmLast.item],
    color: col.name,
    hex: col.hex,
    msg: pool[charmLast.line[tier]],
    title: titles[charmLast.title[tier]],
  };
  return charmPick;
}

function drawCharm(p, im, k) {
  const cv = document.createElement('canvas');
  cv.width = PC_W;
  cv.height = PC_H;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;

  const INK = PAL.ink;            /* #1B2E33 — the single 3px outline colour */
  const PAPER = '#E2FFFD';
  const DOT = '#AAD8D6';
  const MINT = '#71B5B4';
  const MINT_L = '#B3E7E5';
  const MINT_XL = '#EDFFFF';
  const MINT_D = '#4E8C8B';
  const TEAL = '#C9EFED';
  const GOLD = '#F1D888';
  const HOLE = '#CFEDEC';
  const LOW = '#E59393';

  const lowLuck = k.pct < 40;
  const tier = k.tier || charmTier(k.pct);
  const titlePool = CHARM_TITLE[tier] || CHARM_TITLE.mid;
  const title = k.title || titlePool[0];

  /* ---- paper #E2FFFD with a #AAD8D6 dot grid (one dot = one grid unit) ---- */
  c.fillStyle = PAPER;
  c.fillRect(0, 0, PC_W, PC_H);
  for (let y = 4; y < 333; y += 8)
    for (let x = 4; x < 240; x += 8) kBox(c, DOT, x, y, 1, 1);

  /* ======================= acrylic body (drawn first) ==================== */
  kInsetLayers(c, kRoundSpans(202, 296, 9), 19, 34, [INK, MINT, MINT_L, TEAL, MINT_XL]);

  /* ---- tab hole punched just under the top rim ---- */
  const tabSp = kRoundSpans(16, 11, 5);
  kLayers(c, tabSp, 112, 46, [DOT]);
  kEdge(c, tabSp, 112, 46, INK);
  kBox(c, MINT_D, 114, 47, 12, 1);             /* hole's inner top shadow */

  /* ============================ jump ring =============================== */
  kRing(c, 120, 40, 11, 6, METAL, (y) => (y < 34 ? PAPER : MINT_XL));

  /* ========================= swivel clasp =============================== */
  /* The eye is one piece of machined metal: a ramp-shaded plate with the hole
     cut out of it, then a single-dot ink rim all the way round. */
  const eyeSp = kRoundSpans(26, 22, 10);
  const holeSp = kRoundSpans(14, 10, 5);
  kMetalFill(c, eyeSp, 107, 2, holeSp, 113, 8, 120, 13, 13, 11, METAL);
  kLayers(c, holeSp, 113, 8, [PAPER]);          /* paper shows through */
  kEdge(c, holeSp, 113, 8, INK);                /* hole rim, one dot */
  kEdge(c, eyeSp, 107, 2, INK);                 /* eye rim, one dot */
  /* one dot of catch-light where the plate turns away — the metal twinkle */
  kBox(c, '#FFFFFF', 126, 7, 1, 1);

  /* neck of the swivel — a lit left edge, a mid body, a shadowed right edge */
  kBox(c, INK, 116, 21, 1, 11);
  kBox(c, INK, 123, 21, 1, 11);
  kBox(c, INK, 116, 31, 8, 1);
  kBox(c, '#FFFFFF', 117, 21, 1, 10);
  kBox(c, MINT_XL, 118, 21, 2, 10);
  kBox(c, TEAL, 120, 21, 1, 10);
  kBox(c, MINT_L, 121, 21, 1, 10);
  kBox(c, MINT, 122, 21, 1, 10);
  /* the clasp sits in front of the loop, so it drops one dot of shadow on it */
  kBox(c, MINT_D, 117, 32, 6, 1);

  /* ---- + ★ ♥ ★ + sparkles (pure grid sprites, no font glyphs) ---- */
  let sx = 92;
  const spY = 64;
  kSprite(c, PLUS5, sx, spY + 1, MINT); sx += 11;
  kSprite(c, STAR7, sx, spY, GOLD); sx += 13;
  kSprite(c, HEART, sx, spY + 1, MINT_D); sx += 13;
  kSprite(c, STAR7, sx, spY, GOLD); sx += 13;
  kSprite(c, PLUS5, sx, spY + 1, MINT);

  /* ---- ribbon banner (tails tucked behind, V-notched ends) ---- */
  kRibbon(c, 12, 50, 82, 22, 6, 0, MINT, MINT_L, MINT_D);
  kRibbon(c, 190, 228, 82, 22, 0, 6, MINT, MINT_L, MINT_D);
  kRibbon(c, 38, 202, 80, 26, 0, 0, MINT_L, '#F7FFFE', MINT);
  txt(c, title, '34px ' + F_K, INK, GU(120), GU(93));

  /* ---- inner cutout window: silver frame showing the paper behind ---- */
  kInsetLayers(c, kRoundSpans(156, 124, 7), 42, 110, [INK, TEAL, MINT_XL, PAPER]);
  for (let y = 114; y < 231; y += 8)
    for (let x = 52; x < 195; x += 8) kBox(c, DOT, x, y, 1, 1);
  kBox(c, '#C4E8E7', 45, 113, 150, 1);         /* inner shadow so it reads as a hole */
  kBox(c, '#D4EEED', 45, 114, 1, 116);

  /* tiny silver ring the character hangs from */
  kRing(c, 120, 117, 5, 3, METAL_SOFT, PAPER);

  /* the crisp 3× pixel character — its pixels are exactly PX (3px) */
  if (im && im.naturalWidth) c.drawImage(im, GU(67), GU(120), GU(105), GU(105));
  kBox(c, 'rgba(27,46,51,0.10)', 90, 227, 60, 1);

  /* ★ ENGLISH ID ★ */
  let idFont = '30px ' + F_X;
  c.font = idFont;
  if (c.measureText('★ ' + p.id + ' ★').width > 480) idFont = '22px ' + F_X;
  txt(c, '★ ' + p.id + ' ★', idFont, INK, GU(120), GU(243));

  /* ========================= lower amulet panel ========================= */
  /* 172×66 panel with real inner padding: every label and the gauge now sit six
     units in from the border instead of hugging it (v44 had them three off). */
  kInsetLayers(c, kRoundSpans(172, 66, 6), 34, 250, [INK, '#FFFFFF']);
  kBox(c, TEAL, 37, 253, 166, 1);
  kBox(c, TEAL, 37, 313, 166, 1);

  /* luck index + pixel gauge */
  txt(c, '행운 지수', '20px ' + F_K, MINT_D, GU(40), GU(262), 'left');
  if (lowLuck) {
    kBox(c, INK, 75, 257, 21, 9);
    kBox(c, LOW, 76, 258, 19, 7);
    txt(c, '주의', '14px ' + F_K, '#FFFFFF', GU(75) + 31, GU(257) + 13);
  }
  txt(c, k.pct + '%', '20px ' + F_X, lowLuck ? LOW : INK, GU(200), GU(262), 'right');
  kBox(c, INK, 41, 268, 158, 8);
  kBox(c, '#FFFFFF', 42, 269, 156, 6);
  const fillU = Math.round(156 * k.pct / 100);
  kBox(c, lowLuck ? MINT_D : MINT, 42, 269, fillU, 6);
  for (let u = 0; u < 156; u += 12) {
    kBox(c, u < fillU ? '#EAFBFA' : '#DCEFED', 42 + u, 269, 1, 6);
  }

  /* lucky item */
  txt(c, 'LUCKY ITEM', '10px ' + F_X, MINT_D, GU(40), GU(282), 'left');
  txt(c, k.item, '20px ' + F_K, INK, GU(200), GU(282), 'right');

  /* lucky colour (+ a real colour chip) */
  txt(c, 'LUCKY COLOR', '10px ' + F_X, MINT_D, GU(40), GU(290), 'left');
  const colFont = '20px ' + F_K;
  c.font = colFont;
  const cw = Math.round(c.measureText(k.color).width);
  const chipU = 200 - Math.ceil(cw / 3) - 8;
  kBox(c, INK, chipU, 287, 6, 6);
  kBox(c, k.hex, chipU + 1, 288, 4, 4);
  txt(c, k.color, colFont, INK, GU(200), GU(290), 'right');

  /* dashed divider */
  for (let x = 40; x < 201; x += 5) kBox(c, MINT_L, x, 294, 3, 1);

  /* luck / caution quote — keep it on one line when it can be, so the
     wrap never leaves a single lonely 글자 on the second line */
  const qTry = [[18, 378], [17, 414], [16, 420], [15, 420]];
  let qFont = '18px ' + F_K;
  let lines = [k.msg];
  for (const [size, maxW] of qTry) {
    qFont = size + 'px ' + F_K;
    c.font = qFont;
    const ls = wrapText(c, k.msg, maxW);
    lines = ls.slice(0, 2);
    if (ls.length <= 1) break;
    if (ls.length === 2 && Math.min(ls[0].length, ls[1].length) >= 6) break;
  }
  const lh = 22;
  const qMid = lines.length > 1 ? 892 : 904;
  lines.forEach((ln, i) => txt(c, ln, qFont, INK, GU(120), qMid + i * lh));

  /* cute mint pixel hearts in the panel's bottom corners */
  kSprite(c, HEART, 40, 305, MINT, MINT_D);
  kSprite(c, HEART, 193, 305, MINT, MINT_D);

  /* ---- date · DKSSD ---- */
  txt(c, dateStamp() + ' · DKSSD', '13px ' + F_X, MINT_D, GU(120), GU(324));

  return cv;
}

/* ---------------------------------------------------- modal + save/share */
const gachaModal = $('#gacha-modal');
const gachaImg = $('#gacha-img');
const gachaRoll = $('#gacha-roll');
const gachaSave = $('#gacha-save');
const gachaShare = $('#gacha-share');
let charmBlob = null;
let charmFile = 'DKSSD_LUCKY_CHARM.png';
let charmFocus = null;

function canShareCharm(b) {
  try {
    if (!navigator.canShare || !window.File) return false;
    return navigator.canShare({ files: [new File([b], charmFile, { type: 'image/png' })] });
  } catch (_) { return false; }
}

function paintCharm() {
  const k = charmPick;
  const p = PLAYERS[k.i];
  return Promise.all([fontsReady(), imgReady(cardImg[k.i])]).then(() => {
    const cv = drawCharm(p, cardImg[k.i], k);
    charmFile = 'DKSSD_CHARM_' + p.id + '_' + dateStamp() + '.png';
    charmBlob = null;
    gachaShare.hidden = true;
    cv.toBlob((b) => {
      charmBlob = b;
      gachaShare.hidden = !canShareCharm(b);
    }, 'image/png');
    gachaImg.src = cv.toDataURL('image/png');
    gachaImg.alt = '오늘의 럭키 부적 키링 — ' + (k.title || '') + ' · ' + p.id + ' · 행운 지수 ' + k.pct + '%';
  });
}

function openGacha() {
  rollCharm();
  charmFocus = document.activeElement;
  paintCharm().then(() => {
    gachaModal.hidden = false;
    requestAnimationFrame(() => gachaModal.classList.add('on'));
    try { $('#gacha-close').focus({ preventScroll: true }); } catch (_) {}
    blip(988, 0.07, 'square', 0.08);
    setTimeout(() => blip(1319, 0.09, 'square', 0.07), 80);
  });
}

function closeGacha() {
  if (gachaModal.hidden) return;
  gachaModal.classList.remove('on');
  gachaModal.hidden = true;
  if (charmFocus && charmFocus.focus) { try { charmFocus.focus({ preventScroll: true }); } catch (_) {} }
}

$('#btn-gacha').addEventListener('click', () => {
  burst($('#btn-gacha'));
  openGacha();
});
$('#sm-gacha').addEventListener('click', () => {
  closeSM();
  openGacha();
});
$('#gacha-close').addEventListener('click', closeGacha);
gachaModal.addEventListener('click', (e) => {
  if (e.target === gachaModal) closeGacha();
});

/* 🎲 다시 뽑기 — a brand new card, drawn right away */
gachaRoll.addEventListener('click', () => {
  rollCharm();
  paintCharm();
  burst(gachaRoll);
  blip(784, 0.06, 'square', 0.08);
  setTimeout(() => blip(1175, 0.07, 'square', 0.06), 70);
});

gachaSave.addEventListener('click', () => {
  if (!charmBlob) return;
  const url = URL.createObjectURL(charmBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = charmFile;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  blip(1046, 0.06, 'square', 0.09);
});

gachaShare.addEventListener('click', () => {
  if (!charmBlob) return;
  try {
    const file = new File([charmBlob], charmFile, { type: 'image/png' });
    navigator.share({ files: [file], title: '★ LUCKY CHARM ★', text: 'DKSSD 오늘의 럭키 부적 포카' }).catch(() => {});
  } catch (_) { /* no share sheet — the save button still works */ }
});

/* =====================================================================
   GUESTBOOK (CHAT)
   ===================================================================== */
const GB_KEY = 'khyooo-guestbook-v3';
const NAME_KEY = 'khyooo-guestbook-name';
const OLD_KEYS = ['khyooo-guestbook-v2', 'khyooo-chat-v1'];
const SEED = [
  { n: 'DK', t: 'DKSSD FIGHTING !', ts: null, me: false },
];
const msgsBox = $('#msgs');
const form = $('#chat-form');
const nameInput = $('#name-input');
const textInput = $('#chat-input');
const validBook = (arr) => Array.isArray(arr) && arr.length && arr.every((m) => m && typeof m.t === 'string');

let messages = loadBook();

function loadBook() {
  try {
    const raw = JSON.parse(localStorage.getItem(GB_KEY));
    if (validBook(raw)) return raw;
  } catch (_) {}

  /* older keys: keep only what people actually wrote (the old 3 default
     bubbles had no timestamp), then put the single DK seed on top */
  for (const key of OLD_KEYS) {
    try {
      const old = JSON.parse(localStorage.getItem(key));
      if (!validBook(old)) continue;
      const mine = old
        .filter((m) => typeof m.ts === 'number')
        .map((m) => ({ n: m.n || '', t: m.t, ts: m.ts, me: true }));
      const book = SEED.concat(mine).slice(-60);
      try { localStorage.setItem(GB_KEY, JSON.stringify(book)); } catch (_) {}
      return book;
    } catch (_) {}
  }
  return SEED.slice();
}

function saveBook() {
  try { localStorage.setItem(GB_KEY, JSON.stringify(messages.slice(-60))); } catch (_) {}
}

function timeText(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function bubbleEl(m) {
  const el = document.createElement('div');
  el.className = 'msg ' + (m.me ? 'out' : 'in');

  const who = document.createElement('p');
  who.className = 'who';
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = m.n || (m.me ? '나' : '친구');
  const at = document.createElement('span');
  at.className = 'at';
  at.textContent = timeText(m.ts);
  who.appendChild(nm);
  if (at.textContent) who.appendChild(at);

  const txt = document.createElement('p');
  txt.className = 'txt';
  txt.textContent = m.t;

  el.appendChild(who);
  el.appendChild(txt);
  return el;
}

function renderBook(animateLast) {
  msgsBox.innerHTML = '';
  messages.forEach((m, i) => {
    const el = bubbleEl(m);
    if (animateLast && i === messages.length - 1) el.classList.add('new');
    msgsBox.appendChild(el);
  });
  $('#gb-count').textContent = '응원 ' + messages.length;
  msgsBox.scrollTop = msgsBox.scrollHeight;
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = textInput.value.trim();
  if (!text) { textInput.focus({ preventScroll: true }); return; }
  const name = nameInput.value.trim().slice(0, 10);
  messages.push({ n: name, t: text.slice(0, 80), ts: Date.now(), me: true });
  try { localStorage.setItem(NAME_KEY, name); } catch (_) {}
  saveBook();
  renderBook(true);
  textInput.value = '';
  blip(1046, 0.06, 'square', 0.09);
});

try {
  const savedName = localStorage.getItem(NAME_KEY);
  if (savedName) nameInput.value = savedName;
} catch (_) {}

renderBook(false);

/* ----------------------------------------------------- little sparkle */
const CONFETTI = ['#71B5B4', '#B3E7E5', '#AAD8D6', '#EDFFFF', '#F4B8CB', '#9ADB96'];
function burst(el) {
  if (reduceMotion) return;
  const r = el.getBoundingClientRect();
  for (let i = 0; i < 16; i++) {
    const s = document.createElement('span');
    s.className = 'confetti';
    s.style.background = CONFETTI[i % CONFETTI.length];
    s.style.left = r.left + r.width / 2 + 'px';
    s.style.top = r.top + r.height / 2 + 'px';
    document.body.appendChild(s);
    const ang = (Math.PI * 2 * i) / 16 + Math.random() * 0.5;
    const dist = 38 + Math.random() * 74;
    const x = Math.cos(ang) * dist;
    const y = Math.sin(ang) * dist - 26;
    const anim = s.animate(
      [
        { transform: 'translate(0,0)', opacity: 1 },
        { transform: `translate(${x}px,${y + 66}px)`, opacity: 0 },
      ],
      { duration: 680 + Math.random() * 420, easing: 'cubic-bezier(.2,.7,.4,1)' }
    );
    anim.onfinish = () => s.remove();
  }
}

/* =====================================================================
   MUSIC
   ===================================================================== */
const N = {
  C2: 65.41, D2: 73.42, E2: 82.41, F2: 87.31, G2: 98.0, A2: 110.0, B2: 123.47,
  C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.0, A3: 220.0, B3: 246.94,
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, C6: 1046.5,
};

const TRACKS = [
  {
    name: 'MINT DREAM',
    bpm: 84,
    mel: ['C5', 'E5', 'G5', 'E5', 'D5', 'E5', 'A4', null, 'C5', 'E5', 'A5', 'G5', 'E5', 'D5', 'C5', null],
    bass: ['C3', null, 'G3', null, 'A2', null, 'E3', null, 'F2', null, 'C3', null, 'G2', null, 'G3', null],
  },
  {
    name: 'DORAN STEP',
    bpm: 112,
    mel: ['G4', 'A4', 'C5', 'A4', 'G4', 'E4', 'D4', 'E4', 'G4', 'A4', 'C5', 'D5', 'E5', 'D5', 'C5', null],
    bass: ['C3', 'C3', 'G2', 'G2', 'A2', 'A2', 'E2', 'E2', 'F2', 'F2', 'C3', 'C3', 'G2', 'G2', 'G2', null],
  },
  {
    name: 'STARLIGHT',
    bpm: 68,
    mel: ['E5', null, 'G5', null, 'A5', null, 'G5', null, 'E5', null, 'D5', null, 'C5', null, null, null],
    bass: ['C3', null, null, null, 'A2', null, null, null, 'F2', null, null, null, 'G2', null, null, null],
  },
];

const pfill = $('#pfill');
const tname = $('#tname');
const tnum = $('#tnum');
const playBtn = $('#btn-play');
const playImg = $('#play-img');
const PLAY_ICON = 'assets/icon_play.png?v=45';
const PAUSE_ICON = 'assets/icon_pause.png?v=45';
/* repeat: three 21×21 images, no badge, no box */
const REPEAT_ICON = {
  1: 'assets/icon_repeat_all.png?v=45',
  2: 'assets/icon_repeat_one.png?v=45',
  0: 'assets/icon_repeat_off.png?v=45',
};
/* shuffle / prev / next: OFF and a dedicated *_on.png for ON & pressed */
const SHUFFLE_ICON = { off: 'assets/icon_shuffle.png?v=45', on: 'assets/icon_shuffle_on.png?v=45' };
const PREV_ICON    = { off: 'assets/icon_prev.png?v=45',    on: 'assets/icon_prev_on.png?v=45' };
const NEXT_ICON    = { off: 'assets/icon_next.png?v=45',    on: 'assets/icon_next_on.png?v=45' };
const noteBtn = $('#note-btn');
const repeatBtn = $('#btn-repeat');
const repImg = $('#rep-img');
const shuffleBtn = $('#btn-shuffle');
const prevBtn = $('#btn-prev');
const nextBtn = $('#btn-next');
const shufImg = $('#shuf-img');
const prevImg = $('#prev-img');
const nextImg = $('#next-img');
const tbName = $('#tb-name');
const eq = $('#eq');

/* preload the swapped icons so the first click never waits */
[PLAY_ICON, PAUSE_ICON, REPEAT_ICON[0], REPEAT_ICON[1], REPEAT_ICON[2],
 SHUFFLE_ICON.off, SHUFFLE_ICON.on,
 PREV_ICON.off, PREV_ICON.on,
 NEXT_ICON.off, NEXT_ICON.on].forEach((src) => {
  const im = new Image();
  im.src = src;
});

let ti = 0;
let playing = false;
let pos = 0;            // seconds inside the current pass
let passStart = 0;      // AudioContext time the current pass began
let nextTime = 0;
let stepIdx = 0;
let timer = null;
let rafId = null;
let repeatMode = 1;     // 1 = all, 2 = one, 0 = off
let shuffleOn = false;

const stepDur = () => 60 / TRACKS[ti].bpm / 2;          // one eighth note
const loopLen = () => TRACKS[ti].mel.length * stepDur();

function tone(freq, at, dur, type, vol) {
  if (!ac || !master) return;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(0.06, dur * 0.95));
  o.connect(g).connect(master);
  o.start(at);
  o.stop(at + dur + 0.04);
}

/* the end of one pass through the current track */
function advancePass() {
  const len = loopLen();
  if (repeatMode === 2) {             // 한 곡 반복
    passStart += len;
    stepIdx = 0;
    return true;
  }
  if (repeatMode === 1) {             // 전체 반복
    passStart += len;
    ti = shuffleOn ? randomOther(ti) : (ti + 1) % TRACKS.length;
    stepIdx = 0;
    uiMusic();
    return true;
  }
  if (ti < TRACKS.length - 1) {       // 반복 없음: 다음 곡으로
    passStart += len;
    ti += 1;
    stepIdx = 0;
    uiMusic();
    return true;
  }
  stopMusic();
  return false;
}

function schedule() {
  timer = null;
  if (!playing || !ac) return;

  /* after the app was away the timer may have slept: jump to "now"
     instead of replaying the whole gap as one burst */
  if (nextTime < ac.currentTime - 0.3) {
    const sd = stepDur();
    const len = TRACKS[ti].mel.length;
    let s = Math.round((ac.currentTime - passStart) / sd);
    s = ((s % len) + len) % len;
    stepIdx = s;
    passStart = ac.currentTime - s * sd;
    nextTime = ac.currentTime + 0.02;
  }

  let guard = 0;
  while (nextTime < ac.currentTime + 0.2 && guard++ < 96) {
    const t = TRACKS[ti];
    if (stepIdx >= t.mel.length) {
      if (!advancePass()) return;
      continue;
    }
    const sd = stepDur();
    const m = t.mel[stepIdx];
    const b = t.bass[stepIdx];
    if (m) tone(N[m], nextTime, sd * 0.92, 'square', 0.12);
    if (b) tone(N[b], nextTime, sd * 1.7, 'triangle', 0.2);
    nextTime += sd;
    stepIdx++;
  }
  timer = setTimeout(schedule, 55);
}

function kickMusic() {
  if (!playing) return;
  clearTimeout(timer);
  timer = null;
  schedule();
  startFrame();
}

function frame() {
  if (!playing || !ac) { rafId = null; return; }
  const len = loopLen();
  let p = (ac.currentTime - passStart) / len;
  if (!isFinite(p)) p = 0;
  p = Math.max(0, Math.min(1, p));
  pfill.style.width = (p * 100).toFixed(1) + '%';
  rafId = requestAnimationFrame(frame);
}

function startFrame() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(frame);
}

function uiMusic() {
  playBtn.setAttribute('aria-pressed', String(playing));
  playBtn.setAttribute('aria-label', playing ? '일시정지' : '재생');
  if (playImg) {
    const src = playing ? PAUSE_ICON : PLAY_ICON;
    if (playImg.getAttribute('src') !== src) playImg.setAttribute('src', src);
  }
  noteBtn.classList.toggle('on', playing);
  eq.classList.toggle('on', playing);
  if (!playing) {
    const len = loopLen();
    pfill.style.width = ((pos / len) * 100).toFixed(1) + '%';
  }
  tname.textContent = TRACKS[ti].name;
  tnum.textContent = String(ti + 1).padStart(2, '0') + '/0' + TRACKS.length;
  tbName.textContent = TRACKS[ti].name;
}

function playMusic() {
  if (playing) return;
  if (!ensureAudio() || !ac) return;
  playing = true;
  passStart = ac.currentTime - pos;
  nextTime = ac.currentTime + 0.06;
  stepIdx = Math.floor(pos / stepDur()) % TRACKS[ti].mel.length;
  schedule();
  startFrame();
  uiMusic();
}

function pauseMusic() {
  if (!playing) return;
  playing = false;
  if (ac) pos = Math.max(0, Math.min(loopLen() - 0.001, ac.currentTime - passStart));
  clearTimeout(timer);
  timer = null;
  cancelAnimationFrame(rafId);
  rafId = null;
  uiMusic();
}

function stopMusic() {
  const wasPlaying = playing;
  playing = false;
  clearTimeout(timer);
  timer = null;
  cancelAnimationFrame(rafId);
  rafId = null;
  pos = 0;
  if (wasPlaying) uiMusic();
  pfill.style.width = '0%';
}

function toggleMusic() {
  if (playing) pauseMusic();
  else playMusic();
}

function setTrack(i, keepPlaying) {
  const wasPlaying = keepPlaying === undefined ? playing : keepPlaying;
  pauseMusic();
  ti = (i + TRACKS.length) % TRACKS.length;
  pos = 0;
  stepIdx = 0;
  pfill.style.width = '0%';
  uiMusic();
  if (wasPlaying) playMusic();
}

const REPEAT_LABEL = { 0: '반복 없음', 1: '전체 반복', 2: '한 곡 반복' };
function uiRepeat() {
  repeatBtn.dataset.mode = String(repeatMode);
  repeatBtn.setAttribute('aria-pressed', String(repeatMode !== 0));
  repeatBtn.setAttribute('aria-label', '반복재생: ' + REPEAT_LABEL[repeatMode]);
  repeatBtn.title = REPEAT_LABEL[repeatMode];
  const src = REPEAT_ICON[repeatMode];
  if (repImg && repImg.getAttribute('src') !== src) repImg.setAttribute('src', src);
}

function randomOther(i) {
  let n = i;
  if (TRACKS.length < 2) return n;
  while (n === i) n = Math.floor(Math.random() * TRACKS.length);
  return n;
}

function uiShuffle() {
  if (shufImg) shufImg.src = shuffleOn ? SHUFFLE_ICON.on : SHUFFLE_ICON.off;
  shuffleBtn.setAttribute('aria-pressed', String(shuffleOn));
  shuffleBtn.setAttribute('aria-label', shuffleOn ? '셔플 켬' : '셔플 끔');
  shuffleBtn.title = shuffleOn ? '셔플 켬' : '셔플 끔';
}

/* prev / next: hold shows *_on.png while pressed, and a quick tap keeps it
   on for at least 180ms so the press is visible, then back to *.png */
const PRESS_MS = 180;
function pressSwap(btn, img, pair) {
  if (!btn || !img) return;
  let downAt = 0, held = false, timer = null;
  const showOn = () => {
    held = true;
    downAt = performance.now();
    clearTimeout(timer); timer = null;
    if (img.getAttribute('src') !== pair.on) img.src = pair.on;
  };
  const showOff = () => {
    if (!held) return;
    held = false;
    clearTimeout(timer); timer = null;
    const rest = PRESS_MS - (performance.now() - downAt);
    if (rest > 0) timer = setTimeout(() => { timer = null; img.src = pair.off; }, rest);
    else img.src = pair.off;
  };
  btn.addEventListener('pointerdown', showOn);
  btn.addEventListener('pointerup', showOff);
  btn.addEventListener('pointercancel', showOff);
  btn.addEventListener('pointerleave', showOff);
  btn.addEventListener('blur', showOff);
  // keyboard activation (Enter / Space) fires a click with detail 0
  btn.addEventListener('click', (e) => { if (e.detail === 0) { showOn(); showOff(); } });
}
pressSwap(prevBtn, prevImg, PREV_ICON);
pressSwap(nextBtn, nextImg, NEXT_ICON);

playBtn.addEventListener('click', toggleMusic);
noteBtn.addEventListener('click', toggleMusic);
$('#tb-now').addEventListener('click', toggleMusic);
$('#btn-next').addEventListener('click', () => setTrack(ti + 1, playing));
$('#btn-prev').addEventListener('click', () => setTrack(ti - 1, playing));
shuffleBtn.addEventListener('click', () => {
  shuffleOn = !shuffleOn;
  uiShuffle();
  if (shuffleOn) setTrack(randomOther(ti), playing);
  blip(shuffleOn ? 988 : 660, 0.06, 'square', 0.08);
});
repeatBtn.addEventListener('click', () => {
  repeatMode = repeatMode === 1 ? 2 : repeatMode === 2 ? 0 : 1;
  uiRepeat();
  blip(repeatMode === 0 ? 620 : 988, 0.06, 'square', 0.08);
});

uiMusic();
uiRepeat();
uiShuffle();

/* =====================================================================
   COMING BACK FROM ANOTHER APP
   ===================================================================== */
function onReturn() {
  wakeAudio(false);
  if (playing) kickMusic();
}

function bindReturnHandlers() {
  const gesture = () => { wakeAudio(true); if (playing) kickMusic(); };
  try {
    document.addEventListener('pointerdown', gesture, { capture: true, passive: true });
    document.addEventListener('touchstart', gesture, { capture: true, passive: true });
    document.addEventListener('click', gesture, { capture: true, passive: true });
  } catch (_) {
    document.addEventListener('pointerdown', gesture, true);
    document.addEventListener('touchstart', gesture, true);
    document.addEventListener('click', gesture, true);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) onReturn();
  });
  window.addEventListener('pageshow', onReturn);
  window.addEventListener('focus', onReturn);
}
bindReturnHandlers();

/* =====================================================================
   GALLERY / START MENU
   ===================================================================== */
const gallery = $('#win-gallery');
function openGallery() {
  gallery.hidden = false;
  focusWin(gallery);
  if (!mqDesktop.matches) {
    gallery.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  }
}
$('#open-folder').addEventListener('click', openGallery);
$('#close-gallery').addEventListener('click', () => { gallery.hidden = true; });

const sm = $('#startmenu');
const smBtn = $('#tb-start');
function closeSM() {
  sm.hidden = true;
  smBtn.setAttribute('aria-expanded', 'false');
}
smBtn.addEventListener('click', () => {
  const open = sm.hidden;
  sm.hidden = !open;
  smBtn.setAttribute('aria-expanded', String(open));
  blip(523, 0.05, 'square', 0.07);
});
document.addEventListener('click', (e) => {
  if (!sm.hidden && !sm.contains(e.target) && !smBtn.contains(e.target)) closeSM();
});
$$('#startmenu [data-win]').forEach((b) => {
  b.addEventListener('click', () => {
    const w = document.getElementById(b.dataset.win);
    closeSM();
    if (w.id === 'win-gallery') { openGallery(); return; }
    w.hidden = false;
    focusWin(w);
    if (!mqDesktop.matches) w.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  });
});
$('#sm-reset').addEventListener('click', () => {
  if (!confirm('방명록을 모두 지울까요? 되돌릴 수 없어.')) return;
  messages = SEED.slice();
  saveBook();
  renderBook(true);
  closeSM();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!gmModal.hidden) closeGame();
    else if (!gachaModal.hidden) closeGacha();
    else if (!ddayModal.hidden) closeDday();
    else if (!photoModal.hidden) closePhoto();
    else if (!modal.hidden) closeCard();
    else if (!sm.hidden) closeSM();
    else if (!gallery.hidden && mqDesktop.matches) gallery.hidden = true;
  }
});

/* =====================================================================
   ★ D-DAY ★  —  birthdays & debut anniversaries
   Opened from the taskbar D-DAY button or the Start Menu. Every count is
   measured on the Asia/Seoul calendar date, so D-DAY / D-1 flip at Korean
   midnight wherever the app is opened.
   ===================================================================== */
const ddayModal = $('#dday-modal');
const btnDday = $('#btn-dday');
const ddTabs = { bday: $('#dd-tab-bday'), debut: $('#dd-tab-debut') };
const ddPanels = { bday: $('#dd-panel-bday'), debut: $('#dd-panel-debut') };
const ddRowBox = { bday: $('#dd-bday-rows'), debut: $('#dd-debut-rows') };
const ddFoot = $('#dd-foot');
const pad2 = (n) => String(n).padStart(2, '0');
const ddNum = (n) => n.toLocaleString('en-US');

let ddToday = ddSeoulToday();
let ddayBackFocus = null;

/* today's date in Seoul, as a UTC midnight stamp so day maths is exact */
function ddSeoulToday() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const get = (t) => Number((parts.find((p) => p.type === t) || {}).value);
    const y = get('year'); const m = get('month'); const d = get('day');
    if (y && m && d) return Date.UTC(y, m - 1, d);
  } catch (_) { /* very old browser: fall back to the local date */ }
  const n = new Date();
  return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
}

const ddParse = (s) => {
  const p = s.split('.').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]);
};
const ddStamp = (ms) => {
  const d = new Date(ms);
  return d.getUTCFullYear() + '.' + pad2(d.getUTCMonth() + 1) + '.' + pad2(d.getUTCDate());
};
const ddDays = (ms) => Math.round((ms - ddToday) / 86400000);
const ddLabel = (n) => (n === 0 ? 'D-DAY' : n > 0 ? 'D-' + ddNum(n) : 'D+' + ddNum(-n));

/* the next time this month/day comes around; today itself counts */
function ddNextMmdd(ms) {
  const d = new Date(ms);
  const y = new Date(ddToday).getUTCFullYear();
  let next = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
  if (next < ddToday) next = Date.UTC(y + 1, d.getUTCMonth(), d.getUTCDate());
  return next;
}

/* 5 birthdays, nearest first (a same-day pair keeps the roster order) */
function ddBirthdayItems() {
  return PLAYERS.map((p, i) => {
    const ms = ddNextMmdd(ddParse(p.bday));
    return { p: p, i: i, ms: ms, diff: ddDays(ms) };
  }).sort((a, b) => (a.diff - b.diff) || (a.i - b.i));
}

/* 5 debut dates: the next N-th anniversary, plus the days since debut */
function ddDebutItems() {
  return PLAYERS.map((p, i) => {
    const born = ddParse(p.debut);
    const ms = ddNextMmdd(born);
    return {
      p: p, i: i, ms: ms, diff: ddDays(ms),
      years: new Date(ms).getUTCFullYear() - new Date(born).getUTCFullYear(),
      since: -ddDays(born),
    };
  }).sort((a, b) => (a.diff - b.diff) || (a.i - b.i));
}

function ddRowNode(o) {
  const row = document.createElement('div');
  row.className = 'ddr' + (o.today ? ' today' : '');

  const av = document.createElement('div');
  av.className = 'ddr-av';
  const im = document.createElement('img');
  im.src = o.p.chip; im.alt = ''; im.width = 28; im.height = 28;
  im.loading = 'lazy'; im.decoding = 'async';
  av.appendChild(im);

  const tx = document.createElement('div');
  tx.className = 'ddr-tx';
  const nm = document.createElement('p');
  nm.className = 'ddr-nm';
  nm.textContent = o.p.id;
  const sb = document.createElement('p');
  sb.className = 'ddr-sb';
  sb.textContent = o.sub;
  tx.appendChild(nm);
  tx.appendChild(sb);

  const cnt = document.createElement('div');
  cnt.className = 'ddr-cnt';
  const badge = document.createElement('span');
  badge.className = 'ddr-badge' + (o.today ? ' today' : '');
  badge.textContent = o.badge;
  cnt.appendChild(badge);
  if (o.plus) {
    const plus = document.createElement('span');
    plus.className = 'ddr-plus';
    plus.textContent = o.plus;
    cnt.appendChild(plus);
  }

  row.appendChild(av);
  row.appendChild(tx);
  row.appendChild(cnt);
  return row;
}

function ddRender() {
  ddToday = ddSeoulToday();

  ddRowBox.bday.textContent = '';
  ddBirthdayItems().forEach((it) => {
    const parts = it.p.bday.split('.');
    ddRowBox.bday.appendChild(ddRowNode({
      p: it.p,
      sub: parts[1] + '.' + parts[2] + ' · ' + (it.diff === 0 ? '오늘 생일!' : '생일'),
      badge: ddLabel(it.diff),
      today: it.diff === 0,
    }));
  });

  ddRowBox.debut.textContent = '';
  ddDebutItems().forEach((it) => {
    ddRowBox.debut.appendChild(ddRowNode({
      p: it.p,
      sub: it.p.debut + ' · ' + it.years + '주년',
      badge: ddLabel(it.diff),
      plus: 'D+' + ddNum(it.since) + '일',
      today: it.diff === 0,
    }));
  });

  ddFoot.textContent = ddStamp(ddToday) + ' 기준 · Asia/Seoul';
}

/* ---- tabs ---- */
function ddSetTab(key) {
  Object.keys(ddTabs).forEach((k) => {
    const on = k === key;
    ddTabs[k].classList.toggle('on', on);
    ddTabs[k].setAttribute('aria-selected', String(on));
    ddTabs[k].tabIndex = on ? 0 : -1;
    ddPanels[k].hidden = !on;
  });
}
Object.keys(ddTabs).forEach((k) => {
  ddTabs[k].addEventListener('click', () => {
    ddSetTab(k);
    blip(k === 'bday' ? 988 : 784, 0.05, 'square', 0.06);
  });
});
$('.dd-tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const keys = Object.keys(ddTabs);
  const now = keys.findIndex((k) => ddTabs[k].classList.contains('on'));
  const next = keys[(now + (e.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length];
  ddSetTab(next);
  ddTabs[next].focus({ preventScroll: true });
});

/* ---- open / close (taskbar toggle · × · Esc · backdrop) ---- */
function openDday() {
  if (!gmModal.hidden) closeGame();
  ddRender();
  ddayBackFocus = document.activeElement;
  ddayModal.hidden = false;
  requestAnimationFrame(() => ddayModal.classList.add('on'));
  btnDday.setAttribute('aria-pressed', 'true');
  try { $('#dday-close').focus({ preventScroll: true }); } catch (_) {}
  blip(740, 0.05, 'square', 0.07);
}

function closeDday() {
  if (ddayModal.hidden) return;
  ddayModal.classList.remove('on');
  ddayModal.hidden = true;
  btnDday.setAttribute('aria-pressed', 'false');
  const back = ddayBackFocus;
  ddayBackFocus = null;
  if (back && back.focus && back !== document.body) {
    try { back.focus({ preventScroll: true }); } catch (_) {}
  }
}

btnDday.addEventListener('click', () => {
  if (ddayModal.hidden) openDday(); else closeDday();
});
$('#sm-dday').addEventListener('click', () => {
  closeSM();
  openDday();
});
$('#dday-close').addEventListener('click', closeDday);
ddayModal.addEventListener('click', (e) => {
  if (e.target === ddayModal) closeDday();
});
/* the taskbar stays above the backdrop so D-DAY works as a real toggle;
   START keeps the menu visible by putting the modal away first */
$('#tb-start').addEventListener('click', () => {
  if (!ddayModal.hidden) closeDday();
  if (!gmModal.hidden) closeGame();
});

/* a new day may have begun while the app was in the background */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { ddToday = ddSeoulToday(); if (!ddayModal.hidden) ddRender(); }
});

ddSetTab('bday');
ddRender();

showPlayer(0);

/* =====================================================================
   ★ GAME ★  —  ★ CATCH THE STAR ★
   A 30-second 8-bit catch game on a 320×340 pixel canvas. The character
   is the roster sprite of whichever player is riding the ★ Dplus Kia ★
   window; the player drags / arrows the hero under falling pixel items.
   ===================================================================== */
const gmModal = $('#game-modal');
const gmBtn = $('#btn-game');
const gmCanvas = $('#gm-canvas');
const gctx = gmCanvas.getContext('2d');
const GM_W = 320, GM_H = 340, GM_GROUND = 302, GM_SECONDS = 30;
const GM_BEST_KEY = 'khyooo-game-best-v1';
const GM_EDGE = 36;               /* how far the hero may walk to either wall */
const GM_SPRITE = 70;             /* roster_{id}.png at its native 70×70 */
const GM_CATCH_W = 33;            /* half width of the catch zone */
const GM_CATCH_TOP = 96;          /* catch zone height above the turf */
const gmPickBox = $('#gm-pick');
const gmScoreEl = $('#gm-score');
const gmTimeEl = $('#gm-time');
const gmBestEl = $('#gm-best');
const gmSoundEl = $('#gm-sound');
const gmStartOv = $('#gm-start-ov');
const gmEndOv = $('#gm-end-ov');
const gmFinalEl = $('#gm-final-num');
const gmNewBestEl = $('#gm-newbest');
const gmQuoteEl = $('#gm-quote');

const gm = {
  open: false, state: 'ready', muted: false,
  score: 0, best: 0, timeLeft: GM_SECONDS,
  player: 0, dir: 1, x: GM_W / 2, pointerX: GM_W / 2,
  drag: false, axis: 0, keys: { l: false, r: false },
  moveT: 0, pop: 0, dizzy: 0, flash: 0,
  items: [], pops: [], spawn: 0, elapsed: 0, boot: 0,
  raf: 0, last: 0, paused: false,
};
let gmBackFocus = null;
let gmWasNewBest = false;   /* the record card's NEW BEST! sticker follows this run */
let gmEndQuote = '';        /* the same line the game-over overlay shows */

try {
  const saved = Number(localStorage.getItem(GM_BEST_KEY));
  if (isFinite(saved) && saved > 0) gm.best = Math.floor(saved);
} catch (_) { /* private mode: the best just lives for this visit */ }

/* ------------------------------------------------ pixel sprite patterns */
const GM_PAT = {
  star: {
    s: 2, pal: { x: '#F2CE58', o: '#FFF7D6' },
    rows: [
      '....xx....',
      '....xx....',
      '...xxxx...',
      'xxxxxxxxxx',
      '.oxxxxxxx.',
      '..xxxxxx..',
      '..xxxxxx..',
      '.xxx..xxx.',
      '.xx....xx.',
      'xx......xx',
    ],
  },
  heart: {
    s: 2, pal: { x: '#F4B8CB', o: '#FFE9F0' },
    rows: [
      '..xx..xx..',
      '.oxxxxxxx.',
      'xxxxxxxxxx',
      'xxxxxxxxxx',
      'xxxxxxxxxx',
      '.xxxxxxxx.',
      '..xxxxxx..',
      '...xxxx...',
      '....xx....',
    ],
  },
  clover: {
    s: 2, pal: { x: '#7FC98F', o: '#E6FFEE', s: '#3E8F5C' },
    rows: [
      '..xx..xx..',
      '.oxxx.xxxx',
      '.xxxx.xxxx',
      'xxxxxxxxxx',
      'xxxxxxxxxx',
      '.xxx..xxx.',
      '..xx..xx..',
      '....ss....',
      '....ss....',
    ],
  },
  bomb: {
    s: 2, pal: { x: '#1B2E33', o: '#5E7B80' },
    rows: [
      '...xxxx...',
      '.xxxxxxxx.',
      '.oxxxxxxx.',
      'xxxxxxxxxx',
      'xxxxxxxxxx',
      'xxxxxxxxxx',
      'xxxxxxxxxx',
      '.xxxxxxxx.',
      '.xxxxxxxx.',
      '...xxxx...',
    ],
  },
};
Object.keys(GM_PAT).forEach((k) => {
  const p = GM_PAT[k];
  p.w = p.rows[0].length;
  p.h = p.rows.length;
});

/* ------------------------------------------------------- player sprites
   The roster PNGs are 70×70 — drawn at exactly 70 on the canvas, so every
   sprite pixel lands on one canvas pixel with no resampling at all. */
const gmPickImgs = [];

/* ------------------------------------------------------- character picker */
PLAYERS.forEach((p, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'gm-chip';
  b.dataset.i = String(i);
  b.setAttribute('aria-label', p.id + ' 캐릭터로 플레이');
  b.setAttribute('aria-pressed', 'false');
  b.title = p.id;
  const im = document.createElement('img');
  im.src = p.chip;
  im.alt = '';
  im.width = 36;
  im.height = 36;
  im.loading = 'lazy';
  im.decoding = 'async';
  b.appendChild(im);
  b.addEventListener('click', () => {
    if (gm.player === i) return;
    gmSetPlayer(i, true);
  });
  gmPickBox.appendChild(b);
  gmPickImgs.push(im);
});

function gmSetPlayer(i, audible) {
  gm.player = i;
  $$('.gm-chip', gmPickBox).forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  if (gm.state === 'ready') gmDraw();
  if (audible) gmTone(784, 0.05, 'square', 0.06);
}

/* ------------------------------------------------------------------ HUD */
function gmHud() {
  gmScoreEl.textContent = String(gm.score);
  gmTimeEl.textContent = String(Math.max(0, Math.ceil(gm.timeLeft)));
  gmBestEl.textContent = String(gm.best);
  $('#gm-tstat').classList.toggle('low', gm.state === 'play' && gm.timeLeft <= 5.01);
}

/* ------------------------------------------------------------------ sfx */
function gmTone(freq, dur, type, vol, delay) {
  if (gm.muted) return;
  const run = () => { if (!gm.muted) blip(freq, dur, type || 'square', vol || 0.07); };
  if (delay) setTimeout(run, delay); else run();
}
const GM_CATCH_NOTES = {
  star: [[988, 0.05], [1319, 0.06]],
  heart: [[1175, 0.05], [1568, 0.07]],
  clover: [[1319, 0.05], [1568, 0.05], [2093, 0.08]],
};
function gmCatchSfx(kind) {
  (GM_CATCH_NOTES[kind] || GM_CATCH_NOTES.star).forEach((n, i) => gmTone(n[0], n[1], 'square', 0.07, i * 45));
}
function gmBombSfx() {
  gmTone(124, 0.16, 'sawtooth', 0.10);
  gmTone(88, 0.22, 'sawtooth', 0.09, 70);
}
function gmStartSfx() {
  gmTone(659, 0.06, 'square', 0.08);
  gmTone(988, 0.08, 'square', 0.08, 80);
}
function gmEndSfx() {
  [523, 659, 784, 1046].forEach((f, i) => gmTone(f, 0.12, 'square', 0.08, i * 115));
  gmTone(1319, 0.24, 'square', 0.07, 500);
}

/* ---------------------------------------------------------------- scene */
const GM_SKY_STARS = [
  { x: 24, y: 26, s: 2 }, { x: 66, y: 44, s: 2 }, { x: 118, y: 20, s: 3 },
  { x: 162, y: 58, s: 2 }, { x: 214, y: 34, s: 2 }, { x: 268, y: 62, s: 3 },
  { x: 292, y: 22, s: 2 }, { x: 44, y: 96, s: 2 }, { x: 186, y: 104, s: 2 },
  { x: 246, y: 118, s: 2 }, { x: 96, y: 128, s: 2 }, { x: 300, y: 104, s: 2 },
];
const GM_CLOUDS = [
  { x: 18, y: 62, v: 5, s: 3 }, { x: 150, y: 128, v: 3.4, s: 2 }, { x: 246, y: 86, v: 4.2, s: 2 },
];
const GM_TUFTS = [8, 42, 78, 116, 154, 192, 228, 262, 296];

function gmCloud(c, x, y, s) {
  c.fillStyle = 'rgba(237,255,255,.92)';
  c.fillRect(x, y + s * 2, s * 8, s * 2);
  c.fillRect(x + s * 2, y + s, s * 4, s * 2);
  c.fillRect(x + s * 4, y, s * 2, s * 2);
  c.fillStyle = 'rgba(179,231,229,.5)';
  c.fillRect(x, y + s * 4, s * 8, s);
}

function gmDrawSky(c) {
  /* six thin bands instead of a smooth gradient — a pixel sky */
  const bands = ['#E2FFFD', '#D9FAF8', '#D0F5F3', '#C7F0EE', '#BEECEA', '#B3E7E5'];
  const cuts = [0, 62, 112, 162, 214, 260, GM_GROUND];
  bands.forEach((col, i) => {
    c.fillStyle = col;
    c.fillRect(0, cuts[i], GM_W, cuts[i + 1] - cuts[i]);
  });

  const t = gm.elapsed + gm.boot;
  GM_SKY_STARS.forEach((st, i) => {
    const a = 0.28 + 0.5 * Math.abs(Math.sin(t * 1.5 + i * 0.9));
    c.fillStyle = 'rgba(113,181,180,' + a.toFixed(2) + ')';
    c.fillRect(st.x, st.y, st.s, st.s);
  });
  GM_CLOUDS.forEach((cl) => {
    let x = (cl.x + t * cl.v) % (GM_W + 80);
    if (x < -80) x += GM_W + 80;
    gmCloud(c, Math.round(x - 40), cl.y, cl.s);
  });

  /* mint turf */
  c.fillStyle = '#71B5B4';
  c.fillRect(0, GM_GROUND, GM_W, GM_H - GM_GROUND);
  c.fillStyle = '#1B2E33';
  c.fillRect(0, GM_GROUND, GM_W, 2);
  c.fillStyle = '#4E8C8B';
  c.fillRect(0, GM_H - 9, GM_W, 9);
  c.fillStyle = '#3F7C7B';
  GM_TUFTS.forEach((x, i) => c.fillRect(x, GM_GROUND + 5 + (i % 2) * 4, 6, 2));
  c.fillRect(0, GM_GROUND + 14, GM_W, 1);
}

function gmSprite() {
  const chip = gmPickImgs[gm.player];
  if (chip && chip.complete && chip.naturalWidth) return chip;
  return null;
}

function gmDrawPlayer(c) {
  const wave = gm.pop > 0 ? Math.sin((1 - gm.pop) * Math.PI) : 0;
  const bounce = gm.moveT > 0 ? Math.abs(Math.sin(gm.moveT * 14)) * 2.6 : 0;
  const lift = Math.round(bounce + wave * 7);
  const tilt = gm.moveT > 0 ? Math.sin(gm.moveT * 12) * 6 * Math.PI / 180 : 0;
  const px = Math.round(gm.x);

  /* pixel shadow, tightening as the hero lifts off */
  const sw = Math.max(10, 22 - Math.round(lift * 0.9));
  c.fillStyle = 'rgba(27,46,51,.17)';
  c.fillRect(px - sw, GM_GROUND - 1, sw * 2, 3);
  c.fillRect(px - sw + 6, GM_GROUND - 3, (sw - 6) * 2, 2);

  const size = GM_SPRITE + Math.round(wave * 3) * 4;
  const im = gmSprite();
  c.save();
  c.translate(px, GM_GROUND - lift);
  c.rotate(tilt * gm.dir);
  c.scale(gm.dir, 1);
  if (im) {
    c.drawImage(im, -size / 2, -size, size, size);
  } else {
    c.fillStyle = '#71B5B4';
    c.fillRect(-size / 2, -size, size, size);
    c.fillStyle = '#1B2E33';
    c.fillRect(-7, -size + 14, 3, 3);
    c.fillRect(4, -size + 14, 3, 3);
  }
  c.restore();

  /* dizzy stars after a bomb */
  if (gm.dizzy > 0) {
    const a = Math.min(1, gm.dizzy * 2.2);
    for (let i = 0; i < 3; i++) {
      const ang = gm.elapsed * 6 + i * 2.1;
      const sx = Math.round(px + Math.cos(ang) * 17);
      const sy = Math.round(GM_GROUND - GM_SPRITE - 12 + Math.sin(ang) * 6);
      c.fillStyle = 'rgba(242,206,88,' + a.toFixed(2) + ')';
      c.fillRect(sx - 2, sy, 5, 2);
      c.fillRect(sx, sy - 2, 2, 5);
    }
  }
}

function gmDrawItem(c, it) {
  const pat = GM_PAT[it.kind];
  const w = pat.w * pat.s, h = pat.h * pat.s;
  const x = Math.round(it.x - w / 2 + Math.sin(it.ph) * 2);
  const y = Math.round(it.y - h / 2);
  for (let r = 0; r < pat.rows.length; r++) {
    const row = pat.rows[r];
    for (let q = 0; q < row.length; q++) {
      const ch = row.charAt(q);
      if (ch === '.') continue;
      const col = pat.pal[ch];
      if (!col) continue;
      c.fillStyle = col;
      c.fillRect(x + q * pat.s, y + r * pat.s, pat.s, pat.s);
    }
  }
  if (it.kind === 'bomb') {
    c.fillStyle = '#8A6B4B';
    c.fillRect(x + w - 7, y - 6, 2, 5);
    c.fillRect(x + w - 5, y - 8, 2, 3);
    c.fillStyle = '#F2CE58';
    c.fillRect(x + w - 4, y - 11, 3, 3);
    c.fillStyle = '#FFF7D6';
    c.fillRect(x + w - 4, y - 10, 1, 1);
  }
}

function gmDrawTexts(c) {
  if (!gm.pops.length) return;
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.font = '10px "Press Start 2P", monospace';
  gm.pops.forEach((p) => {
    const k = Math.min(1, p.t / p.life);
    const y = Math.round(p.y - k * 28);
    const a = k > 0.68 ? (1 - k) / 0.32 : 1;
    c.globalAlpha = Math.max(0, Math.min(1, a));
    c.fillStyle = '#1B2E33';
    c.fillText(p.text, Math.round(p.x) + 2, y + 2);
    c.fillStyle = p.color;
    c.fillText(p.text, Math.round(p.x), y);
  });
  c.restore();
  c.globalAlpha = 1;
}

function gmDraw() {
  const c = gctx;
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, GM_W, GM_H);
  gmDrawSky(c);
  gm.items.forEach((it) => gmDrawItem(c, it));
  gmDrawPlayer(c);
  gmDrawTexts(c);
  if (gm.flash > 0) {
    c.fillStyle = 'rgba(194,85,122,' + (0.34 * Math.min(1, gm.flash * 2)).toFixed(3) + ')';
    c.fillRect(0, 0, GM_W, GM_H);
  }
}

/* ------------------------------------------------------------- the items */
const GM_SCORE = { star: 10, heart: 30, clover: 50, bomb: -20 };
const GM_LABEL = {
  star: { text: '+10 ★', color: '#C79B12' },
  heart: { text: '+30 ♥', color: '#D2768F' },
  clover: { text: '+50 🍀', color: '#2F8F55' },
  bomb: { text: '-20 💣', color: '#1B2E33' },
};

function gmNewItem() {
  const r = Math.random();
  let kind = 'star';
  if (r > 0.52) kind = r > 0.74 ? (r > 0.90 ? 'clover' : 'bomb') : 'heart';
  const pat = GM_PAT[kind];
  const span = GM_W - 36 - pat.w * pat.s;
  const prog = 1 - gm.timeLeft / GM_SECONDS;
  return {
    kind: kind,
    x: 18 + pat.w * pat.s / 2 + Math.random() * span,
    y: -18,
    vy: 56 + Math.random() * 34 + prog * 46,
    ph: Math.random() * Math.PI * 2,
  };
}

function gmCatch(it) {
  const pts = GM_SCORE[it.kind];
  gm.score = Math.max(0, gm.score + pts);
  const lab = GM_LABEL[it.kind];
  gm.pops.push({ text: lab.text, color: lab.color, x: it.x, y: GM_GROUND - 62, t: 0, life: 0.85 });
  if (it.kind === 'bomb') {
    gm.dizzy = 0.7;
    gm.flash = 0.5;
    gmBombSfx();
  } else {
    gm.pop = 1;
    gmCatchSfx(it.kind);
  }
  gmHud();
}

/* ---------------------------------------------------------------- update */
function gmUpdate(dt) {
  gm.elapsed += dt;
  gm.timeLeft -= dt;
  gm.pop = Math.max(0, gm.pop - dt * 3.4);
  gm.dizzy = Math.max(0, gm.dizzy - dt);
  gm.flash = Math.max(0, gm.flash - dt * 2.2);
  gm.pops = gm.pops.filter((p) => { p.t += dt; return p.t < p.life; });

  if (gm.timeLeft <= 0) {
    gm.timeLeft = 0;
    gmHud();
    gmEnd();
    return;
  }

  /* movement: pointer drag wins, then the hold buttons, then the keyboard */
  const speed = 215;
  let target = gm.x;
  if (gm.drag) target = gm.pointerX;
  else if (gm.axis) target = gm.x + gm.axis * speed * dt;
  else if (gm.keys.l !== gm.keys.r) target = gm.x + (gm.keys.l ? -speed : speed) * dt;

  let step = gm.drag ? (target - gm.x) * Math.min(1, dt * 26) : target - gm.x;
  if (Math.abs(step) > 0.25) {
    gm.x += step;
    gm.moveT += dt;
    gm.dir = step < 0 ? -1 : 1;
  } else {
    gm.moveT = Math.max(0, gm.moveT - dt * 3);
  }
  gm.x = Math.max(GM_EDGE, Math.min(GM_W - GM_EDGE, gm.x));

  /* spawn & fall */
  gm.spawn -= dt;
  if (gm.spawn <= 0) {
    gm.items.push(gmNewItem());
    const prog = 1 - gm.timeLeft / GM_SECONDS;
    gm.spawn = 0.92 - prog * 0.44 + Math.random() * 0.22;
  }
  const keep = [];
  gm.items.forEach((it) => {
    it.y += it.vy * dt;
    it.ph += dt * 2.2;
    const inX = Math.abs(it.x - gm.x) < GM_CATCH_W;
    const inY = it.y > GM_GROUND - GM_CATCH_TOP && it.y < GM_GROUND - 2;
    if (inX && inY) { gmCatch(it); return; }
    if (it.y <= GM_GROUND + 16) keep.push(it);
  });
  gm.items = keep;

  /* HUD — cheap string writes only when the second actually turns */
  const sec = Math.max(0, Math.ceil(gm.timeLeft));
  if (String(sec) !== gmTimeEl.textContent) {
    gmTimeEl.textContent = String(sec);
    $('#gm-tstat').classList.toggle('low', gm.timeLeft <= 5.01);
  }
  if (String(gm.score) !== gmScoreEl.textContent) gmScoreEl.textContent = String(gm.score);
}

/* ----------------------------------------------------------------- loop */
function gmLoop(ts) {
  gm.raf = 0;
  if (gm.state !== 'play' || gmModal.hidden) return;
  const dt = Math.min(0.05, Math.max(0, (ts - gm.last) / 1000));
  gm.last = ts;
  gmUpdate(dt);
  gmDraw();
  if (gm.state === 'play' && !gmModal.hidden) gm.raf = requestAnimationFrame(gmLoop);
}

/* ------------------------------------------------------------ start/end */
function gmStart() {
  gm.state = 'play';
  gm.score = 0;
  gmWasNewBest = false;
  gmEndQuote = '';
  gm.timeLeft = GM_SECONDS;
  gm.items = [];
  gm.pops = [];
  gm.spawn = 0.55;
  gm.elapsed = 0;
  gm.pop = 0;
  gm.dizzy = 0;
  gm.flash = 0;
  gm.moveT = 0;
  gm.drag = false;
  gm.axis = 0;
  gm.keys.l = false;
  gm.keys.r = false;
  gm.x = GM_W / 2;
  gm.dir = 1;
  gm.paused = false;
  gmStartOv.hidden = true;
  gmEndOv.hidden = true;
  gmHud();
  gmStartSfx();
  if (gm.raf) cancelAnimationFrame(gm.raf);
  gm.last = performance.now();
  gm.raf = requestAnimationFrame(gmLoop);
}

function gmEnd() {
  gm.state = 'over';
  if (gm.raf) cancelAnimationFrame(gm.raf);
  gm.raf = 0;
  gm.drag = false;
  gm.axis = 0;
  const isBest = gm.score > gm.best;
  if (isBest) {
    gm.best = gm.score;
    try { localStorage.setItem(GM_BEST_KEY, String(gm.best)); } catch (_) { /* ignore */ }
  }
  gmFinalEl.textContent = String(gm.score);
  gmNewBestEl.hidden = !isBest;
  gmWasNewBest = isBest;
  const quotes = PLAYERS[gm.player].quotes;
  gmEndQuote = quotes[Math.floor(Math.random() * quotes.length)];
  gmQuoteEl.textContent = gmEndQuote;
  gmEndOv.hidden = false;
  gmHud();
  gmDraw();
  gmEndSfx();
}

/* ---------------------------------------------------------- open / close */
function openGame() {
  if (!ddayModal.hidden) closeDday();
  gmBackFocus = document.activeElement;
  gm.state = 'ready';
  gm.score = 0;
  gm.timeLeft = GM_SECONDS;
  gm.items = [];
  gm.pops = [];
  gm.spawn = 0;
  gm.elapsed = 0;
  gm.boot = 0;
  gm.pop = 0;
  gm.dizzy = 0;
  gm.flash = 0;
  gm.moveT = 0;
  gm.drag = false;
  gm.axis = 0;
  gm.x = GM_W / 2;
  gm.dir = 1;
  gmStartOv.hidden = false;
  gmEndOv.hidden = true;
  gmSetPlayer(active, false);
  gmHud();
  gmModal.hidden = false;
  gm.open = true;
  requestAnimationFrame(() => gmModal.classList.add('on'));
  gmBtn.setAttribute('aria-pressed', 'true');
  gmDraw();
  try { $('#gm-start').focus({ preventScroll: true }); } catch (_) {}
  gmTone(740, 0.05, 'square', 0.07);
}

function closeGame() {
  if (gmModal.hidden) return;
  if (!bragModal.hidden) closeBrag();
  gm.state = 'ready';
  if (gm.raf) cancelAnimationFrame(gm.raf);
  gm.raf = 0;
  gm.paused = false;
  gm.drag = false;
  gm.axis = 0;
  gm.items = [];
  gm.pops = [];
  gmModal.classList.remove('on');
  gmModal.hidden = true;
  gm.open = false;
  gmBtn.setAttribute('aria-pressed', 'false');
  if (!gmEndOv.hidden) gmEndOv.hidden = true;
  if (gmStartOv.hidden) gmStartOv.hidden = false;
  const back = gmBackFocus;
  gmBackFocus = null;
  if (back && back.focus && back !== document.body) {
    try { back.focus({ preventScroll: true }); } catch (_) {}
  }
}

/* ------------------------------------------------------------- controls */
function gmPointX(e) {
  const r = gmCanvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / (r.width || 1)) * GM_W;
  return Math.max(GM_EDGE, Math.min(GM_W - GM_EDGE, x));
}

gmCanvas.addEventListener('pointerdown', (e) => {
  if (gm.state !== 'play') return;
  gm.drag = true;
  gm.pointerX = gmPointX(e);
  try { gmCanvas.setPointerCapture(e.pointerId); } catch (_) {}
  e.preventDefault();
});
gmCanvas.addEventListener('pointermove', (e) => {
  if (!gm.drag || gm.state !== 'play') return;
  gm.pointerX = gmPointX(e);
  e.preventDefault();
});
['pointerup', 'pointercancel'].forEach((t) => {
  gmCanvas.addEventListener(t, () => { gm.drag = false; });
});

function gmHold(el, axis) {
  const on = (e) => {
    if (gm.state !== 'play') return;
    gm.axis = axis;
    el.classList.add('on');
    if (e.cancelable) e.preventDefault();
  };
  const off = () => {
    el.classList.remove('on');
    if (gm.axis === axis) gm.axis = 0;
  };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
gmHold($('#gm-left'), -1);
gmHold($('#gm-right'), 1);

/* iOS: a drag across the board or a long press on ◀ ▶ must never start a text
   selection or pop the copy / lookup callout over the game. (The arrows read
   pointer events, so cancelling the touch default does not cost them a tap.) */
[gmCanvas, $('.gm-ctrl'), $('#gm-left'), $('#gm-right')].forEach((el) => {
  if (!el) return;
  el.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
});

document.addEventListener('keydown', (e) => {
  if (gmModal.hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
    gm.keys.l = true;
    e.preventDefault();
  } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
    gm.keys.r = true;
    e.preventDefault();
  }
});
document.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') gm.keys.l = false;
  if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') gm.keys.r = false;
});
window.addEventListener('blur', () => { gm.keys.l = false; gm.keys.r = false; gm.axis = 0; });

/* a phone call or another app must not eat the 30 seconds */
document.addEventListener('visibilitychange', () => {
  if (gmModal.hidden || gm.state !== 'play') return;
  if (document.hidden) {
    gm.paused = true;
    gm.drag = false;
    gm.axis = 0;
    if (gm.raf) cancelAnimationFrame(gm.raf);
    gm.raf = 0;
  } else if (gm.paused) {
    gm.paused = false;
    gm.last = performance.now();
    gm.raf = requestAnimationFrame(gmLoop);
  }
});

/* ------------------------------------------------------ sound button art
   A two-tone pixel speaker instead of the 3D system emoji: horn in the OS ink
   #1B2E33, waves in the deep teal. Drawn on a 20×16 grid of 1 CSS px steps, so
   every step stays a square pixel on a retina phone. */
function gmHornRects() {
  const r = [[1, 6, 6, 4]];                        /* horn body, box on the left */
  for (let i = 0; i < 6; i++) {
    r.push([11 - i, 1 + i, 1 + i, 1]);             /* upper flare, mouth face at x11 */
    r.push([6 + i, 9 + i, 6 - i, 1]);              /* lower flare */
  }
  r.push([6, 7, 6, 2]);                            /* straight middle rows y7·y8 */
  return r;
}
const GM_SND_WAVES = [
  [15, 4, 1, 1], [16, 5, 1, 6], [15, 11, 1, 1],    /* inner wave */
  [18, 2, 1, 1], [19, 3, 1, 8], [18, 12, 1, 1],    /* outer wave */
];
const GM_SND_CROSS = (() => {
  const r = [];
  for (let i = 0; i < 7; i++) {
    r.push([14 + i, 5 + i, 1, 1]);
    r.push([18 - i, 5 + i, 1, 1]);
  }
  return r;
})();
function gmRectsPath(rects) {
  return rects.map((r) => 'M' + r[0] + ' ' + r[1] + 'h' + r[2] + 'v' + r[3] + 'h-' + r[2] + 'z').join('');
}
function gmSoundSVG(muted) {
  return '<svg viewBox="0 0 20 16" width="20" height="16" aria-hidden="true" focusable="false">'
    + '<path fill="#1B2E33" d="' + gmRectsPath(gmHornRects()) + '"/>'
    + '<path fill="#2F6F6E" d="' + gmRectsPath(muted ? GM_SND_CROSS : GM_SND_WAVES) + '"/>'
    + '</svg>';
}
gmSoundEl.innerHTML = gmSoundSVG(gm.muted);

gmSoundEl.addEventListener('click', () => {
  gm.muted = !gm.muted;
  gmSoundEl.setAttribute('aria-pressed', String(!gm.muted));
  gmSoundEl.innerHTML = gmSoundSVG(gm.muted);
  gmSoundEl.title = gm.muted ? '소리 꺼짐' : '소리 켜짐';
  gmSoundEl.setAttribute('aria-label', gm.muted ? '소리 켜기' : '소리 끄기');
  if (!gm.muted) gmTone(1046, 0.05, 'square', 0.07);
});

$('#gm-start').addEventListener('click', gmStart);
$('#gm-again').addEventListener('click', gmStart);

/* =====================================================================
   ★ GAME RECORD CARD ★  —  📸 자랑하기 (720×1000 canvas)
   Same mint retro OS window as the lucky photocard: the 105×105 portrait
   lands at exactly 3× (315×315) with imageSmoothingEnabled = false, so the
   saved PNG stays razor sharp on a retina phone.
   ===================================================================== */
const GM_RANKS = [
  { min: 700, title: '★ STAR LEGEND ★' },
  { min: 500, title: '★ STAR MASTER ★' },
  { min: 300, title: '★ STAR CHALLENGER ★' },
  { min: -Infinity, title: '★ STAR ROOKIE ★' },
];
function gmRank(score) {
  for (let i = 0; i < GM_RANKS.length; i++) if (score >= GM_RANKS[i].min) return GM_RANKS[i].title;
  return GM_RANKS[GM_RANKS.length - 1].title;
}

/* the card's date is always the Seoul date, whatever the phone's clock zone */
function seoulStamp() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const get = (t) => (parts.find((p) => p.type === t) || {}).value;
    const y = get('year'); const m = get('month'); const d = get('day');
    if (y && m && d) return y + '.' + m + '.' + d;
  } catch (_) { /* very old browser: fall back to the local date */ }
  return dateStamp();
}

function drawGameCard(p, im, score, best, isNewBest, quote) {
  const cv = document.createElement('canvas');
  cv.width = PC_W;
  cv.height = PC_H;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;

  /* ---- mint paper with a fine dot grid ---- */
  box(c, PAL.paper, 0, 0, PC_W, PC_H);
  c.fillStyle = '#CFEFEE';
  for (let y = 10; y < PC_H; y += 20) {
    for (let x = 10; x < PC_W; x += 20) c.fillRect(x, y, 2, 2);
  }

  /* ---- retro OS window: shadow, then ink → white → mid rings ---- */
  box(c, 'rgba(27,46,51,0.10)', 36, 36, 672, 952);
  box(c, PAL.ink, 24, 24, 672, 952);
  box(c, PAL.white, 32, 32, 656, 936);
  box(c, PAL.mid, 40, 40, 640, 920);
  box(c, PAL.body, 48, 48, 624, 904);

  /* ---- title bar ---- */
  box(c, PAL.ink, 68, 72, 584, 84);
  box(c, PAL.title, 72, 76, 576, 76);
  box(c, '#8ACBC9', 72, 152, 576, 8);
  /* no window buttons on the card's own title bar — just the centred title */
  txt(c, '★ CATCH THE STAR ★', '20px ' + F_X, PAL.ink, 360, 112);

  /* ---- RECORD CARD strip ---- */
  txt(c, 'RECORD CARD', '12px ' + F_X, PAL.deep, 360, 178);

  /* ---- portrait frame: 358² = 22 + 315 + 21, so the face sits on 3× ---- */
  box(c, PAL.ink, 181, 196, 358, 358);
  box(c, PAL.white, 187, 202, 346, 346);
  box(c, PAL.mid, 195, 210, 330, 330);
  box(c, PAL.soft, 203, 218, 315, 315);
  if (im && im.naturalWidth) c.drawImage(im, 203, 218, 315, 315);

  /* ---- ★ ENGLISH ID ★ ---- */
  txt(c, '★ ' + p.id + ' ★', '32px ' + F_X, PAL.ink, 360, 580);

  /* ---- giant SCORE panel + BEST stack ---- */
  box(c, PAL.ink, 72, 612, 576, 142);
  box(c, PAL.white, 78, 618, 564, 130);
  txt(c, 'SCORE', '11px ' + F_X, PAL.deep, 94, 644, 'left');
  txt(c, 'BEST', '9px ' + F_X, PAL.deep, 606, 644, 'right');
  txt(c, String(best), '18px ' + F_X, PAL.deep, 606, 674, 'right');
  txt(c, String(score), '58px ' + F_X, PAL.ink, 360, 710);

  /* ---- NEW BEST! pink sticker on the panel's corner ---- */
  if (isNewBest) {
    box(c, PAL.ink, 452, 596, 196, 36);
    box(c, PAL.pinkSoft, 456, 600, 188, 28);
    txt(c, '★ NEW BEST! ★', '9px ' + F_X, PAL.ink, 550, 615);
  }

  /* ---- rank plate ---- */
  box(c, PAL.ink, 72, 768, 576, 44);
  box(c, PAL.white, 78, 774, 564, 32);
  txt(c, gmRank(score), '16px ' + F_X, PAL.pink, 360, 791);

  /* ---- character quote ---- */
  box(c, PAL.ink, 72, 822, 576, 84);
  box(c, PAL.mid, 76, 826, 568, 76);
  box(c, PAL.white, 82, 832, 556, 64);
  const line = quote || (p.quotes && p.quotes[0]) || '';
  let qFont = '20px ' + F_K;
  c.font = qFont;
  let lines = wrapText(c, line, 500);
  if (lines.length > 2) {
    qFont = '17px ' + F_K;
    c.font = qFont;
    lines = wrapText(c, line, 500);
  }
  lines = lines.slice(0, 2);
  const lh = 26;
  const qMid = 864 - (lines.length - 1) * (lh / 2);
  lines.forEach((ln, i) => txt(c, ln, qFont, PAL.ink, 360, qMid + i * lh));

  /* ---- date · footer ---- */
  txt(c, seoulStamp(), '14px ' + F_X, PAL.ink, 360, 926);
  txt(c, 'DKSSD · MINT OS 1.1', '11px ' + F_X, PAL.deep, 360, 946);

  return cv;
}

/* ---------------------------------------------------- preview + save/share */
const bragModal = $('#brag-modal');
const bragImg = $('#brag-img');
const bragSave = $('#brag-save');
const bragShare = $('#brag-share');
const bragBtn = $('#gm-brag');
let bragBlob = null;
let bragFile = 'DKSSD_GAME.png';
let bragFocus = null;
let bragBusy = false;

function canShareBrag(b) {
  try {
    if (!navigator.canShare || !window.File) return false;
    return navigator.canShare({ files: [new File([b], bragFile, { type: 'image/png' })] });
  } catch (_) { return false; }
}

function openBrag() {
  if (bragBusy || gm.state !== 'over') return;
  bragBusy = true;
  const p = PLAYERS[gm.player];
  const quote = gmEndQuote || (p.quotes && p.quotes[0]) || '';
  bragFocus = document.activeElement;

  Promise.all([fontsReady(), imgReady(cardImg[gm.player])]).then(() => {
    const cv = drawGameCard(p, cardImg[gm.player], gm.score, gm.best, gmWasNewBest, quote);
    bragFile = 'DKSSD_GAME_' + p.id + '_' + seoulStamp() + '.png';
    bragBlob = null;
    bragShare.hidden = true;

    cv.toBlob((b) => {
      bragBlob = b;
      bragShare.hidden = !canShareBrag(b);
    }, 'image/png');

    bragImg.src = cv.toDataURL('image/png');
    bragImg.alt = '게임 기록 자랑 카드 — ' + p.id + ' ' + gm.score + '점';

    bragModal.hidden = false;
    requestAnimationFrame(() => bragModal.classList.add('on'));
    try { $('#brag-close').focus({ preventScroll: true }); } catch (_) {}
    bragBusy = false;

    blip(988, 0.07, 'square', 0.08);
    setTimeout(() => blip(1319, 0.09, 'square', 0.07), 80);
  });
}

function closeBrag() {
  if (bragModal.hidden) return;
  bragModal.classList.remove('on');
  bragModal.hidden = true;
  const back = bragFocus;
  bragFocus = null;
  if (back && back.focus) { try { back.focus({ preventScroll: true }); } catch (_) {} }
}

bragBtn.addEventListener('click', openBrag);
$('#brag-close').addEventListener('click', closeBrag);
bragModal.addEventListener('click', (e) => {
  if (e.target === bragModal) closeBrag();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !bragModal.hidden) closeBrag();
});

bragSave.addEventListener('click', () => {
  if (!bragBlob) return;
  const url = URL.createObjectURL(bragBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = bragFile;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  blip(1046, 0.06, 'square', 0.09);
});

bragShare.addEventListener('click', () => {
  if (!bragBlob) return;
  try {
    const file = new File([bragBlob], bragFile, { type: 'image/png' });
    navigator.share({ files: [file], title: '★ CATCH THE STAR ★', text: '내 게임 기록 ' + gm.score + '점! ' + gmRank(gm.score) }).catch(() => {});
  } catch (_) { /* no share sheet — the save button still works */ }
});
$('#sm-game').addEventListener('click', () => {
  closeSM();
  openGame();
});
gmBtn.addEventListener('click', () => {
  if (gmModal.hidden) openGame(); else closeGame();
});
$('#game-close').addEventListener('click', closeGame);
gmModal.addEventListener('click', (e) => {
  if (e.target === gmModal) closeGame();
});

/* idle frame behind the ready overlay */
gmHud();
gmSetPlayer(active, false);
gmDraw();
