// The plant's picture (Streak garden): plain shapes from the streak, so every single day of watering changes the
// drawing. Pure: no page, no randomness, no clock. The page turns the shapes into SVG elements.
//
// Canvas 240 x 240, soil line at y = 196. A shape is { tag, attrs }; attrs are numbers and words made here only.

const SOIL = 196;
export const LEAVES = 14;
export const FLOWERS = 9;

const round = (n) => Math.round(n * 10) / 10;

/** What is on the plant at a streak: { leaves, buds, flowers, fruit, tree }. */
export function partsOf(streak) {
  const s = Math.max(0, Math.floor(streak));
  const tree = s >= 100;
  return {
    leaves: s < 3 ? 0 : Math.min(LEAVES, s - 1),
    buds: s < 16 || tree ? 0 : Math.min(FLOWERS, Math.floor((s - 14) / 2)) - (s < 30 ? 0 : Math.min(FLOWERS, Math.floor((s - 24) / 6))),
    flowers: s < 30 || tree ? 0 : Math.min(FLOWERS, Math.floor((s - 24) / 6)),
    fruit: tree ? Math.min(12, 1 + Math.floor((s - 100) / 10)) : 0,
    tree,
  };
}

/** What the next watering brings, in plain words. */
export function tomorrow(streak) {
  const a = partsOf(streak);
  const b = partsOf(streak + 1);
  if (b.tree && !a.tree) return 'your plant becomes a tree';
  if (b.fruit > a.fruit) return 'a new fruit on your tree';
  if (b.flowers > a.flowers) return a.flowers ? 'another flower opens' : 'the first flower opens';
  if (b.buds > a.buds) return 'a new flower bud';
  if (b.leaves > a.leaves) return a.leaves ? `leaf number ${b.leaves}` : 'the first leaves';
  if (streak === 1) return 'the shoot pushes up';
  return 'a little taller';
}

const leaf = (x, y, size, side, fill) => ({
  tag: 'path',
  attrs: {
    d: `M ${round(x)} ${round(y)} q ${round(side * size * 0.5)} ${round(-size * 0.75)} ${round(side * size)} ${round(-size * 0.35)} q ${round(-side * size * 0.35)} ${round(size * 0.6)} ${round(-side * size)} ${round(size * 0.35)} z`,
    fill,
  },
});

function flower(x, y, r, colour) {
  const petals = [0, 72, 144, 216, 288].map((a) => {
    const t = ((a - 90) * Math.PI) / 180;
    return { tag: 'circle', attrs: { cx: round(x + Math.cos(t) * r), cy: round(y + Math.sin(t) * r), r: round(r * 0.72), fill: colour } };
  });
  return [...petals, { tag: 'circle', attrs: { cx: round(x), cy: round(y), r: round(r * 0.6), fill: '#ffd34d' } }];
}

/** The plant's shapes for a streak. wilted: drooping and brown. */
export function plantShapes(streak, { wilted = false } = {}) {
  const s = Math.max(0, Math.floor(streak));
  if (s === 0 && !wilted) return [];
  const p = partsOf(wilted ? 8 : s);
  const green = wilted ? '#9a7b4f' : '#3f9b4b';
  const dark = wilted ? '#7a6040' : '#2f7a3a';
  const out = [];
  if (p.tree) {
    out.push({ tag: 'path', attrs: { d: `M 110 ${SOIL} q 6 -40 2 -78 l 16 0 q -4 38 4 78 z`, fill: '#8a5a34' } });
    for (const [x, y, r] of [[84, 104, 32], [156, 104, 32], [120, 76, 42], [98, 72, 26], [144, 70, 28], [120, 114, 34]]) {
      out.push({ tag: 'circle', attrs: { cx: x, cy: y, r, fill: y > 100 ? dark : green } });
    }
    const spots = [[84, 100], [152, 96], [118, 62], [104, 88], [140, 72], [122, 112], [70, 112], [168, 112], [96, 60], [136, 98], [150, 56], [112, 40]];
    for (const [x, y] of spots.slice(0, p.fruit)) out.push({ tag: 'circle', attrs: { cx: x, cy: y, r: 6, fill: '#e4572e' } });
    return out;
  }
  if (s === 1 && !wilted) {
    out.push({ tag: 'path', attrs: { d: `M 120 ${SOIL} q -2 -8 4 -12`, fill: 'none', stroke: green, 'stroke-width': 5, 'stroke-linecap': 'round' } });
    return out;
  }
  const height = wilted ? 78 : 14 + 116 * (1 - Math.exp(-s / 16)) + s / 10; // never quite stops growing
  const top = SOIL - height;
  const lean = wilted ? 46 : 0;
  out.push({ tag: 'path', attrs: { d: `M 120 ${SOIL} q ${wilted ? 0 : -8} ${round(-height * 0.6)} ${lean} ${round(-height + (wilted ? 26 : 0))}`, fill: 'none', stroke: dark, 'stroke-width': round(5 + Math.min(4, s / 10)), 'stroke-linecap': 'round' } });
  for (let i = 0; i < p.leaves; i += 1) {
    const up = (i + 1) / (p.leaves + 0.4);
    const side = i % 2 ? 1 : -1;
    const y = SOIL - height * up * (wilted ? 0.6 : 1);
    out.push(leaf(120 + (wilted ? lean * up * 0.5 : -4 * Math.sin(Math.PI * up)), y, round((30 - 12 * up) * Math.min(1, 0.55 + height / 200)), side, i % 3 === 0 ? dark : green));
  }
  if (s === 2) out.push(leaf(120, top + 4, 12, 1, green), leaf(120, top + 4, 12, -1, dark));
  const heads = [[120, top - 8], [92, top + 22], [150, top + 18], [78, top + 52], [164, top + 50], [104, top + 4], [138, top + 2], [96, top + 78], [146, top + 80]];
  const colours = ['#e85d9e', '#f4a100', '#7b5be0'];
  for (let i = 0; i < p.flowers + p.buds; i += 1) {
    const [x, y] = heads[i];
    if (i < p.flowers) out.push(...flower(x, y, 8, colours[i % 3]));
    else out.push({ tag: 'circle', attrs: { cx: x, cy: y, r: 5, fill: colours[i % 3] } });
  }
  return out;
}
