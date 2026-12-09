// The book's pictures, drawn from simple shapes (our own drawings, no outside art).
// A scene = a background, up to 3 people, up to 3 things, an optional speech bubble, and the
// tool's icon in a badge. All text goes in with textContent, never as HTML.

const NS = 'http://www.w3.org/2000/svg';
const W = 400;
const H = 260;

function el(name, attrs = {}, ...children) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  for (const c of children) if (c) node.append(c);
  return node;
}
const g = (attrs, ...children) => el('g', attrs, ...children);
const rect = (x, y, w, h, fill, extra = {}) => el('rect', { x, y, width: w, height: h, fill, ...extra });
const circle = (cx, cy, r, fill, extra = {}) => el('circle', { cx, cy, r, fill, ...extra });
const path = (d, fill, extra = {}) => el('path', { d, fill, ...extra });
const line = (x1, y1, x2, y2, stroke, width, extra = {}) => el('line', { x1, y1, x2, y2, stroke, 'stroke-width': width, 'stroke-linecap': 'round', ...extra });
function text(x, y, value, extra = {}) {
  const t = el('text', { x, y, 'text-anchor': 'middle', 'font-family': 'system-ui, sans-serif', ...extra });
  t.textContent = value;
  return t;
}

// ---- Backgrounds ----------------------------------------------------------------------------
function sun(x, y) {
  return g({ class: 'spin-slow', 'transform-origin': `${x} ${y}` },
    circle(x, y, 16, '#ffd34d'),
    ...[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
      const r = (a * Math.PI) / 180;
      return line(x + Math.cos(r) * 21, y + Math.sin(r) * 21, x + Math.cos(r) * 28, y + Math.sin(r) * 28, '#ffd34d', 3);
    }));
}
function cloud(x, y) {
  return g({ class: 'drift' }, circle(x, y, 12, '#fff'), circle(x + 14, y - 6, 15, '#fff'), circle(x + 30, y, 12, '#fff'), rect(x, y, 30, 12, '#fff'));
}
function stars() {
  const spots = [[30, 30], [80, 60], [140, 25], [200, 50], [260, 20], [330, 45], [370, 80], [110, 95], [300, 100]];
  return g({}, ...spots.map(([x, y], i) => circle(x, y, i % 3 === 0 ? 2.5 : 1.6, '#fff8c8', { class: `twinkle t${i % 3}` })));
}
function house(x, y, wall, roof, lit) {
  return g({},
    rect(x, y, 50, 40, wall),
    path(`M${x - 6} ${y} L${x + 25} ${y - 24} L${x + 56} ${y} Z`, roof),
    rect(x + 8, y + 10, 12, 12, lit ? '#ffe27a' : '#bfe3ff'),
    rect(x + 30, y + 18, 12, 22, '#8a5a3b'));
}
function awning(y, a, b) {
  const parts = [];
  for (let i = 0; i < 10; i++) {
    parts.push(rect(i * 40, y, 40, 26, i % 2 ? a : b));
    parts.push(circle(i * 40 + 20, y + 26, 20, i % 2 ? a : b));
  }
  return g({}, ...parts);
}
function stall(x, color) {
  const stripes = [0, 1, 2, 3].map((i) => rect(x + i * 20, 120, 20, 18, i % 2 ? '#fff' : color));
  return g({}, rect(x + 4, 138, 4, 60, '#8a5a3b'), rect(x + 72, 138, 4, 60, '#8a5a3b'), ...stripes,
    rect(x, 180, 80, 20, '#c98b54'), circle(x + 18, 176, 6, '#f26b5b'), circle(x + 32, 176, 6, '#ffb347'), circle(x + 46, 176, 6, '#8bd17c'), circle(x + 60, 176, 6, '#f26b5b'));
}

export const BACKGROUNDS = {
  home: () => g({},
    rect(0, 0, W, H, '#fdf0dc'),
    rect(28, 30, 100, 80, '#ffffff'), rect(34, 36, 88, 68, '#bfe3ff'), sun(96, 60), cloud(42, 78),
    line(78, 36, 78, 104, '#ffffff', 4), line(34, 70, 122, 70, '#ffffff', 4),
    rect(160, 36, 46, 36, '#f6c6a8', { rx: 4 }), path('M168 66 L180 50 L190 60 L198 46 L200 66 Z', '#7cc47a'),
    rect(0, 205, W, 55, '#e8c49a'), rect(0, 203, W, 4, '#d4a676'),
    rect(372, 150, 24, 55, '#c98b54', { rx: 4 }), circle(384, 138, 15, '#69b36a'), circle(375, 128, 10, '#7cc47a'), circle(393, 128, 10, '#5aa35b')),
  bakery: () => g({},
    rect(0, 0, W, H, '#fff4e3'),
    awning(0, '#f26b5b', '#ffffff'),
    rect(220, 64, 160, 8, '#a8693f'), ...[236, 262, 288, 314, 340, 366].map((x) => g({}, circle(x, 56, 10, '#d9934f'), circle(x - 3, 52, 3, '#f3c28d'))),
    rect(220, 104, 160, 8, '#a8693f'), ...[240, 270, 300, 330, 360].map((x, i) => rect(x - 9, 82, 18, 22, i % 2 ? '#f7a8c4' : '#c9a0ff', { rx: 6 })),
    rect(0, 196, W, 64, '#b77746'), rect(0, 190, W, 10, '#d08b55')),
  market: () => g({},
    rect(0, 0, W, H, '#cdeffd'), sun(350, 40), cloud(40, 40), cloud(210, 26),
    rect(0, 198, W, 62, '#bfe3a0'),
    stall(200, '#5b3cc4'), stall(300, '#1fa38a')),
  town: () => g({},
    rect(0, 0, W, H, '#d9f1ff'), sun(40, 40), cloud(120, 30),
    rect(0, 200, W, 60, '#bfe3a0'),
    path('M230 110 L310 70 L390 110 Z', '#c9b8f5'), rect(236, 110, 148, 10, '#e9e2fb'),
    ...[246, 276, 306, 336, 366].map((x) => rect(x, 120, 10, 70, '#f4f0ff')), rect(232, 190, 156, 10, '#e9e2fb'),
    text(310, 104, 'VOTE', { 'font-size': 14, 'font-weight': 700, fill: '#5b3cc4' }),
    house(150, 160, '#ffd6a5', '#e76f51', false)),
  night: () => g({},
    rect(0, 0, W, H, '#1f2756'), stars(),
    circle(58, 44, 22, '#fff3b0'), circle(68, 38, 20, '#1f2756'),
    rect(0, 205, W, 55, '#2f3a72'),
    house(230, 165, '#4b5aa0', '#7d5cc8', true), house(300, 165, '#4b5aa0', '#5b3cc4', true)),
  lab: () => g({},
    rect(0, 0, W, H, '#e6eeff'),
    rect(30, 40, 90, 8, '#a8693f'), ...[36, 50, 62, 78, 92, 104].map((x, i) => rect(x, 14, 10, 26, ['#f26b5b', '#5b3cc4', '#1fa38a', '#ffb347', '#7cc47a', '#c9a0ff'][i], { rx: 2 })),
    rect(140, 30, 70, 50, '#ffffff', { rx: 4 }), path('M148 70 L165 52 L178 62 L200 40', 'none', { stroke: '#1fa38a', 'stroke-width': 3 }),
    rect(0, 196, W, 64, '#b9c6e8'), rect(0, 192, W, 6, '#9aa9d6')),
  chain: () => g({},
    rect(0, 0, W, H, '#ece6ff'), stars(),
    rect(0, 205, W, 55, '#d6ccfb')),
};

// ---- People ---------------------------------------------------------------------------------
export const CAST = {
  sam: { name: 'Sam', skin: '#f1c7a0', hair: '#6b3e26', shirt: '#ff8a3d', apron: true },
  jo: { name: 'Jo', skin: '#8d5a3b', hair: '#1d1d1d', shirt: '#1fa38a', glasses: true },
  ana: { name: 'Ana', skin: '#d9a27c', hair: '#2b1b12', shirt: '#9b6bff', bun: true },
  lee: { name: 'Lee', skin: '#f6d2b5', hair: '#e2b43c', shirt: '#4aa3ff' },
  mia: { name: 'Mia', skin: '#b57b55', hair: '#3a2318', shirt: '#ff6fa0', bun: true },
  kim: { name: 'Kim', skin: '#e9c29b', hair: '#111111', shirt: '#7cc47a', glasses: true },
};

// Where each hand goes, from the shoulders. [left hand, right hand] as [dx, dy] from the body's middle.
export const POSES = {
  stand: [[-28, -48], [28, -48]],
  happy: [[-34, -62], [34, -62]],
  wave: [[-28, -48], [36, -132]],
  cheer: [[-38, -130], [38, -130]],
  phone: [[-28, -48], [10, -80]],
  think: [[-28, -48], [8, -102]],
  point: [[-28, -48], [56, -96]],
};
export const MOODS = ['smile', 'happy', 'wow'];

function person(who, pose, mood, x, y = 228) {
  const p = CAST[who];
  const [lh, rh] = POSES[pose];
  const shoulderL = [x - 16, y - 88];
  const shoulderR = [x + 16, y - 88];
  const parts = [
    rect(x - 16, y - 42, 12, 42, '#3b3f5c', { rx: 5 }), rect(x + 4, y - 42, 12, 42, '#3b3f5c', { rx: 5 }),
    el('ellipse', { cx: x - 10, cy: y, rx: 10, ry: 5, fill: '#2a2a35' }), el('ellipse', { cx: x + 10, cy: y, rx: 10, ry: 5, fill: '#2a2a35' }),
    rect(x - 22, y - 96, 44, 60, p.shirt, { rx: 16 }),
  ];
  if (p.apron) parts.push(rect(x - 14, y - 76, 28, 38, '#ffffff', { rx: 6 }), circle(x, y - 60, 4, '#ff8a3d'));
  for (const [[sx, sy], [dx, dy]] of [[shoulderL, lh], [shoulderR, rh]]) {
    const hx = x + dx;
    const hy = y + dy;
    parts.push(line(sx, sy, hx, hy, p.shirt, 11), circle(hx, hy, 6, p.skin));
  }
  if (pose === 'phone') parts.push(rect(x + 2, y - 98, 18, 28, '#2a2a35', { rx: 3 }), rect(x + 4, y - 95, 14, 20, '#9fe3ff', { rx: 2 }));
  const hy = y - 118;
  parts.push(rect(x - 6, y - 100, 12, 8, p.skin), circle(x, hy, 23, p.skin));
  parts.push(path(`M${x - 24} ${hy + 2} A24 24 0 0 1 ${x + 24} ${hy + 2} Q${x + 10} ${hy - 12} ${x - 24} ${hy + 2} Z`, p.hair));
  if (p.bun) parts.push(circle(x, hy - 26, 9, p.hair));
  parts.push(circle(x - 8, hy + 2, 2.6, '#1d1d1d'), circle(x + 8, hy + 2, 2.6, '#1d1d1d'));
  parts.push(circle(x - 14, hy + 9, 4, '#ff8fa3', { opacity: 0.45 }), circle(x + 14, hy + 9, 4, '#ff8fa3', { opacity: 0.45 }));
  if (p.glasses) parts.push(circle(x - 8, hy + 2, 6, 'none', { stroke: '#1d1d1d', 'stroke-width': 1.6 }), circle(x + 8, hy + 2, 6, 'none', { stroke: '#1d1d1d', 'stroke-width': 1.6 }), line(x - 2, hy + 2, x + 2, hy + 2, '#1d1d1d', 1.6));
  if (mood === 'wow') parts.push(el('ellipse', { cx: x, cy: hy + 12, rx: 4, ry: 5, fill: '#7a2e2e' }));
  else if (mood === 'happy') parts.push(path(`M${x - 8} ${hy + 9} Q${x} ${hy + 20} ${x + 8} ${hy + 9} Z`, '#7a2e2e'));
  else parts.push(path(`M${x - 7} ${hy + 10} Q${x} ${hy + 16} ${x + 7} ${hy + 10}`, 'none', { stroke: '#7a2e2e', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
  return g({ class: 'person' }, ...parts);
}

// ---- Things ---------------------------------------------------------------------------------
function coin(x, y, r = 14, label = 'K', fill = '#ffcf3f') {
  return g({}, circle(x, y, r, fill, { stroke: '#d99a00', 'stroke-width': 2 }), circle(x, y, r - 4, 'none', { stroke: '#e8b100', 'stroke-width': 1.5 }),
    text(x, y + r * 0.38, label, { 'font-size': r, 'font-weight': 800, fill: '#9a6b00' }));
}
function gift(color, ribbon) {
  return g({}, rect(-22, -14, 44, 34, color, { rx: 4 }), rect(-26, -22, 52, 12, color, { rx: 3 }), rect(-4, -22, 8, 42, ribbon),
    path('M0 -22 C-14 -40 -24 -24 0 -22 C14 -40 24 -24 0 -22 Z', ribbon));
}
function server(lights) {
  return g({}, rect(-22, -34, 44, 68, '#3b3f5c', { rx: 6 }),
    ...[-22, -2, 18].map((dy, i) => g({}, rect(-16, dy - 6, 32, 14, '#535a82', { rx: 3 }), circle(-8, dy + 1, 3, lights[i], { class: 'blink' }))));
}

export const PROPS = {
  buns: () => g({}, ...[[-22, 6], [0, 6], [22, 6], [-11, -10], [11, -10]].map(([x, y]) => g({}, circle(x, y, 13, '#d9934f'), circle(x - 4, y - 4, 4, '#f3c28d')))),
  blocks: () => g({}, ...[-48, 0, 48].map((x, i) => g({ class: `float f${i}` },
    rect(x - 18, -18, 36, 36, '#ffffff', { rx: 5, stroke: '#5b3cc4', 'stroke-width': 3 }),
    line(x - 10, -6, x + 10, -6, '#c9b8f5', 3), line(x - 10, 3, x + 10, 3, '#c9b8f5', 3), line(x - 10, 12, x + 4, 12, '#c9b8f5', 3))),
  line(-30, 0, -18, 0, '#5b3cc4', 4), line(18, 0, 30, 0, '#5b3cc4', 4)),
  lock: () => g({}, path('M-14 -6 V-16 A14 14 0 0 1 14 -16 V-6', 'none', { stroke: '#8a8fa8', 'stroke-width': 6 }),
    rect(-22, -8, 44, 36, '#ffcf3f', { rx: 6 }), circle(0, 6, 5, '#9a6b00'), rect(-2, 8, 4, 10, '#9a6b00')),
  coins: () => g({}, coin(-16, 10), coin(14, 14), coin(0, -10)),
  twocoins: () => g({}, coin(-28, 0, 18, 'K'), coin(28, 0, 18, 'E', '#b9c6ff'), path('M-6 -4 h12 v12 h-12 Z', '#ffcf3f'), path('M-4 -4 V-9 A4 4 0 0 1 4 -9 V-4', 'none', { stroke: '#8a8fa8', 'stroke-width': 2 })),
  chart: () => g({}, rect(-34, -26, 68, 52, '#ffffff', { rx: 6, stroke: '#c9b8f5', 'stroke-width': 2 }),
    path('M-26 16 L-12 4 L0 10 L14 -8 L26 -16', 'none', { stroke: '#1fa38a', 'stroke-width': 3.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
  scroll: () => g({}, rect(-24, -30, 48, 60, '#fff8e1', { rx: 4, stroke: '#d9b56c', 'stroke-width': 2 }),
    ...[-18, -8, 2, 12].map((y) => line(-14, y, 14, y, '#d9b56c', 2.5))),
  bolt: () => g({ class: 'float f1' }, circle(0, 0, 28, '#fff3b0'), path('M4 -22 L-12 4 H0 L-6 22 L12 -4 H0 Z', '#ffb000')),
  tag: () => g({}, path('M-30 -14 H18 L32 0 L18 14 H-30 Z', '#c9a0ff'), circle(20, 0, 3, '#fff')),
  book: () => g({}, rect(-28, -22, 28, 44, '#5b3cc4', { rx: 3 }), rect(0, -22, 28, 44, '#7d5cc8', { rx: 3 }), line(-20, -10, -6, -10, '#e9e2fb', 2), line(6, -10, 20, -10, '#e9e2fb', 2), line(-20, -2, -6, -2, '#e9e2fb', 2)),
  magnifier: () => g({ class: 'float f2' }, circle(-6, -6, 16, '#d9f1ff', { stroke: '#3b3f5c', 'stroke-width': 5 }), line(6, 6, 22, 22, '#3b3f5c', 7)),
  shield: () => g({}, path('M0 -30 L24 -20 V2 C24 18 12 26 0 32 C-12 26 -24 18 -24 2 V-20 Z', '#1fa38a'), path('M-10 0 L-2 9 L12 -8', 'none', { stroke: '#fff', 'stroke-width': 4.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
  scale: () => g({}, rect(-2, -26, 4, 50, '#8a5a3b'), rect(-18, 22, 36, 6, '#8a5a3b', { rx: 2 }), line(-30, -20, 30, -20, '#8a5a3b', 4),
    path('M-42 -2 Q-30 10 -18 -2 Z', '#ffcf3f'), path('M18 -2 Q30 10 42 -2 Z', '#ffcf3f'), line(-30, -20, -42, -2, '#8a5a3b', 1.5), line(-30, -20, -18, -2, '#8a5a3b', 1.5), line(30, -20, 18, -2, '#8a5a3b', 1.5), line(30, -20, 42, -2, '#8a5a3b', 1.5)),
  chest: () => g({}, rect(-30, -10, 60, 34, '#a8693f', { rx: 4 }), path('M-30 -10 Q0 -34 30 -10 Z', '#c98b54'), rect(-6, -6, 12, 14, '#ffcf3f', { rx: 2 }), coin(-14, -22, 8), coin(14, -22, 8, 'B', '#f3c28d')),
  rocket: () => g({ class: 'float f0' }, path('M0 -36 C14 -22 14 4 10 18 H-10 C-14 4 -14 -22 0 -36 Z', '#ffffff', { stroke: '#5b3cc4', 'stroke-width': 3 }), circle(0, -10, 6, '#9fe3ff', { stroke: '#5b3cc4', 'stroke-width': 2 }),
    path('M-10 6 L-20 22 L-10 18 Z', '#f26b5b'), path('M10 6 L20 22 L10 18 Z', '#f26b5b'), path('M-6 20 L0 34 L6 20 Z', '#ffb000', { class: 'blink' })),
  clock: () => g({}, circle(0, 0, 24, '#ffffff', { stroke: '#3b3f5c', 'stroke-width': 4 }), line(0, 0, 0, -14, '#3b3f5c', 3), line(0, 0, 10, 4, '#f26b5b', 3)),
  gift: () => gift('#ff6fa0', '#ffcf3f'),
  gift2: () => gift('#4aa3ff', '#ffffff'),
  people: () => g({}, ...[[-24, '#ff6fa0'], [0, '#4aa3ff'], [24, '#7cc47a']].map(([x, c]) => g({}, circle(x, -12, 9, '#e9c29b'), rect(x - 11, -2, 22, 24, c, { rx: 8 })))),
  keys: () => g({}, ...[-26, 0, 26].map((x, i) => g({ class: `float f${i}` }, circle(x, -14, 9, ['#ffcf3f', '#c9a0ff', '#9fe3ff'][i], { stroke: '#3b3f5c', 'stroke-width': 2 }), rect(x - 2, -6, 4, 28, '#3b3f5c'), rect(x, 12, 7, 4, '#3b3f5c')))),
  ballot: () => g({}, rect(-6, -34, 26, 30, '#ffffff', { stroke: '#c9b8f5', 'stroke-width': 2, class: 'float f1' }), rect(-28, -10, 56, 40, '#5b3cc4', { rx: 4 }), rect(-14, -12, 28, 4, '#2a1d6b')),
  ticket: () => g({ transform: 'rotate(-12)' }, path('M-34 -16 H34 V-6 A6 6 0 0 0 34 6 V16 H-34 V6 A6 6 0 0 0 -34 -6 Z', '#ffcf3f'), text(0, 6, 'WIN', { 'font-size': 14, 'font-weight': 800, fill: '#9a6b00' })),
  cake: () => g({}, rect(-30, -4, 60, 26, '#f7a8c4', { rx: 4 }), rect(-22, -24, 44, 20, '#ffffff', { rx: 4 }), rect(-2, -38, 4, 14, '#4aa3ff'), path('M0 -46 Q4 -40 0 -38 Q-4 -40 0 -46 Z', '#ffb000', { class: 'blink' })),
  server: () => server(['#3fbf78', '#3fbf78', '#3fbf78']),
  server2: () => server(['#3fbf78', '#ffb000', '#f26b5b']),
  heart: () => g({ class: 'pulse' }, path('M0 18 C-30 -2 -18 -26 0 -12 C18 -26 30 -2 0 18 Z', '#f26b5b')),
  fire: () => g({ class: 'pulse' }, path('M0 -30 C18 -12 22 6 12 20 C6 28 -6 28 -12 20 C-22 6 -12 -6 -4 -14 C-4 -4 2 -2 0 -30 Z', '#ff7a2f'), path('M0 -4 C8 4 8 14 2 20 C-4 22 -8 16 -6 10 C-4 4 0 2 0 -4 Z', '#ffd34d')),
  bell: () => g({ class: 'ring' }, path('M-20 14 C-16 8 -16 -6 -14 -12 C-10 -24 10 -24 14 -12 C16 -6 16 8 20 14 Z', '#ffcf3f'), circle(0, 18, 5, '#d99a00')),
  mail: () => g({ class: 'float f0' }, rect(-30, -20, 60, 40, '#ffffff', { rx: 4, stroke: '#5b3cc4', 'stroke-width': 3 }), path('M-30 -20 L0 4 L30 -20', 'none', { stroke: '#5b3cc4', 'stroke-width': 3 })),
  laptop: () => g({}, rect(-34, -30, 68, 44, '#3b3f5c', { rx: 4 }), rect(-29, -25, 58, 34, '#9fe3ff'), text(0, -2, '</>', { 'font-size': 14, 'font-weight': 800, fill: '#1d4e7a' }), rect(-42, 14, 84, 7, '#535a82', { rx: 3 })),
  wrench: () => g({ transform: 'rotate(-35)' }, rect(-4, -6, 8, 40, '#8a8fa8', { rx: 3 }), path('M-14 -20 A14 14 0 1 0 14 -20 L6 -20 L6 -10 L-6 -10 L-6 -20 Z', '#8a8fa8')),
  phonebig: () => g({ class: 'float f1' }, rect(-24, -42, 48, 84, '#2a2a35', { rx: 8 }), rect(-19, -34, 38, 62, '#9fe3ff', { rx: 3 }), circle(0, 36, 3, '#535a82'),
    text(0, -4, '👛', { 'font-size': 22 }), rect(-12, 8, 24, 6, '#ffffff', { rx: 3 })),
  // the mystery (Carl, 2026-12-08): the Copycat's paw prints, Grandma's golden recipe, and the Copycat itself
  paws: () => g({}, ...[[-26, 14, -20], [0, -4, 10], [26, 14, -10]].map(([x, y, r]) => g({ transform: `translate(${x} ${y}) rotate(${r})` },
    circle(0, 4, 7, '#8a6d5a'), circle(-7, -5, 3, '#8a6d5a'), circle(0, -8, 3, '#8a6d5a'), circle(7, -5, 3, '#8a6d5a')))),
  recipe: () => g({ class: 'float f1' }, rect(-26, -32, 52, 64, '#ffe27a', { rx: 5, stroke: '#d9a400', 'stroke-width': 3 }),
    path('M0 -24 L4 -15 L13 -14 L6 -8 L8 1 L0 -4 L-8 1 L-6 -8 L-13 -14 L-4 -15 Z', '#ffb000'),
    line(-16, 10, 16, 10, '#d9a400', 3), line(-16, 18, 10, 18, '#d9a400', 3)),
  copycat: () => g({}, path('M-26 -8 L-22 -36 L-6 -20 Z', '#9aa0b4'), path('M26 -8 L22 -36 L6 -20 Z', '#9aa0b4'),
    circle(0, 0, 28, '#9aa0b4'), rect(-26, -12, 52, 14, '#2a2a35', { rx: 7 }), circle(-11, -5, 4, '#7cfc8a'), circle(11, -5, 4, '#7cfc8a'),
    path('M-4 8 L4 8 L0 13 Z', '#ff8fb1'), line(-30, 10, -12, 12, '#3b3f5c', 1.5), line(30, 10, 12, 12, '#3b3f5c', 1.5),
    line(-30, 16, -12, 15, '#3b3f5c', 1.5), line(30, 16, 12, 15, '#3b3f5c', 1.5)),
  check: () => g({ class: 'pulse' }, circle(0, 0, 22, '#3fbf78'), path('M-10 0 L-2 9 L12 -8', 'none', { stroke: '#fff', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
};

// Spots for people (by how many) and things (in order), so pictures never overlap the badge.
const CAST_X = { 1: [130], 2: [110, 205], 3: [80, 160, 240] };
const PROP_SPOTS = [[318, 150], [320, 64], [234, 64]];

// Parse 'sam:wave:happy' into its parts.
export function parseCast(spec) {
  const [who, pose = 'stand', mood = 'smile'] = String(spec).split(':');
  return { who, pose, mood };
}

// Check a scene from chapters.js; returns a list of problems (empty when fine).
export function sceneProblems(scene) {
  const problems = [];
  if (!scene || typeof scene !== 'object') return ['no scene'];
  if (!BACKGROUNDS[scene.bg]) problems.push(`unknown background ${scene.bg}`);
  const cast = scene.cast ?? [];
  if (cast.length < 1 || cast.length > 3) problems.push('1 to 3 people');
  for (const spec of cast) {
    const { who, pose, mood } = parseCast(spec);
    if (!CAST[who]) problems.push(`unknown person ${who}`);
    if (!POSES[pose]) problems.push(`unknown pose ${pose}`);
    if (!MOODS.includes(mood)) problems.push(`unknown mood ${mood}`);
  }
  const props = scene.props ?? [];
  if (props.length > PROP_SPOTS.length) problems.push(`at most ${PROP_SPOTS.length} things`);
  for (const p of props) if (!PROPS[p]) problems.push(`unknown thing ${p}`);
  if (scene.say !== undefined && (typeof scene.say !== 'string' || scene.say.length > 16)) problems.push('say: at most 16 letters');
  return problems;
}

// A plain description of the picture, for screen readers.
export function describeScene(scene) {
  const people = (scene.cast ?? []).map((s) => CAST[parseCast(s).who].name);
  const where = { home: 'at home', bakery: 'in the bakery', market: 'at the market', town: 'at the town hall', night: 'at night', lab: 'at a desk with a laptop', chain: 'next to a chain of notebook pages' }[scene.bg];
  const who = people.length > 1 ? `${people.slice(0, -1).join(', ')} and ${people.at(-1)}` : people[0];
  return `${who} ${where}${scene.say ? `, saying "${scene.say}"` : ''}.`;
}

// Draw the whole picture.
export function drawScene(scene, icon) {
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'scene', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(BACKGROUNDS[scene.bg]());
  (scene.props ?? []).forEach((p, i) => {
    const [x, y] = PROP_SPOTS[i];
    svg.append(g({ transform: `translate(${x} ${y})` }, PROPS[p]()));
  });
  const cast = scene.cast ?? [];
  const xs = CAST_X[cast.length];
  cast.forEach((spec, i) => {
    const { who, pose, mood } = parseCast(spec);
    svg.append(g({ class: `actor a${i}` }, person(who, pose, mood, xs[i])));
  });
  if (scene.say) {
    const x = xs[0] + 16;
    const w = Math.max(60, scene.say.length * 9 + 22);
    svg.append(g({ class: 'bubble' },
      rect(x, 16, w, 34, '#ffffff', { rx: 14, stroke: '#3b3f5c', 'stroke-width': 2 }),
      path(`M${x + 14} 49 L${x + 6} 66 L${x + 26} 49 Z`, '#ffffff', { stroke: '#3b3f5c', 'stroke-width': 2, 'stroke-linejoin': 'round' }),
      rect(x + 12, 46, 16, 4, '#ffffff'),
      text(x + w / 2, 39, scene.say, { 'font-size': 16, 'font-weight': 700, fill: '#1c1c22' })));
  }
  if (icon) {
    svg.append(g({ class: 'badge-icon' }, circle(W - 30, H - 30, 22, '#ffffff', { stroke: '#5b3cc4', 'stroke-width': 3 }), text(W - 30, H - 22, icon, { 'font-size': 22 })));
  }
  return svg;
}
