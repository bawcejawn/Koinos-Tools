import { readFileSync } from 'node:fs';

// The games that are phone apps. `id` is the folder of the game (site/<id>/play/). Never change a `pack` once a signed app file has
// been given out: phones would see a different app. `back` is the colour behind the game while it opens.
// `art` is the icon, drawn for this site on a 512 by 512 square; `ground` fills everything behind it.
const face = (x, y, k, ink = '#35103a') => `<g transform="translate(${x} ${y}) scale(${k})"><circle cx="-34" cy="-8" r="13" fill="${ink}"/><circle cx="34" cy="-8" r="13" fill="${ink}"/>
  <circle cx="-30" cy="-13" r="4.5" fill="#fff"/><circle cx="38" cy="-13" r="4.5" fill="#fff"/><path d="M-22 20q22 26 44 0" fill="none" stroke="${ink}" stroke-width="10" stroke-linecap="round"/></g>`;
const rays = Array.from({ length: 10 }, (_, i) => { const a = (i * 36 - 9) * Math.PI / 180; const b = a + Math.PI / 10; return `M256 256L${(256 + 1500 * Math.cos(a)).toFixed(0)} ${(256 + 1500 * Math.sin(a)).toFixed(0)} ${(256 + 1500 * Math.cos(b)).toFixed(0)} ${(256 + 1500 * Math.sin(b)).toFixed(0)}z`; }).join('');
const picture = (name) => `data:image/png;base64,${readFileSync(new URL(`../art/${name}.png`, import.meta.url)).toString('base64')}`;
const dot = (deg, r, color, size = 13) => `<circle cx="${(256 + r * Math.cos(deg * Math.PI / 180)).toFixed(1)}" cy="${(256 + r * Math.sin(deg * Math.PI / 180)).toFixed(1)}" r="${size}" fill="${color}"/>`;

/** Where the games live. App files hold this address and phones never forget it: change it before the first signed files, not after. */
export const HOME = 'https://koinos-tools.pages.dev/';

export const GAMES = Object.freeze([
  { id: 'dot-domino', name: 'Dot Domino', pack: 'io.github.bawcejawn.dotdomino', back: '#4a1750', line: 'One tap. How many can you pop?',
    ground: '<rect x="-512" y="-512" width="1536" height="1536" fill="#5e2266"/>',
    art: `<circle cx="256" cy="256" r="190" fill="#8fd0ff" fill-opacity=".22" stroke="#8fd0ff" stroke-width="8"/>
      <circle cx="140" cy="148" r="62" fill="#ff8a73"/><circle cx="376" cy="150" r="44" fill="#74e6c4"/><circle cx="384" cy="366" r="56" fill="#8fd0ff"/><circle cx="136" cy="372" r="38" fill="#fff7e6"/>
      <circle cx="256" cy="260" r="112" fill="#ffc928"/>${face(256, 262, 1.25)}` },
  { id: 'think-alike', name: 'Think Alike', pack: 'io.github.bawcejawn.thinkalike', back: '#1d1038', line: 'Do you and your friend pick the same?',
    ground: '<rect x="-512" y="-512" width="1536" height="1536" fill="#ff8f7f"/><path d="M1024-512V1024H-512z" fill="#7fe3d0"/>',
    art: `<circle cx="172" cy="172" r="92" fill="#ffd23e"/>${face(172, 172, 0.95, '#1d1038')}<circle cx="340" cy="340" r="92" fill="#ffd23e"/>${face(340, 340, 0.95, '#1d1038')}
      <circle cx="256" cy="256" r="52" fill="#1d1038"/><text x="256" y="271" text-anchor="middle" font-family="Rubik" font-weight="700" font-size="48" fill="#fff">or</text>` },
  { id: 'copy-my-shot', name: 'Copy My Shot', pack: 'io.github.bawcejawn.copymyshot', back: '#2c5fe0', line: 'Make a trick shot. Can they copy it?',
    ground: '<rect x="-512" y="-512" width="1536" height="1536" fill="#2c5fe0"/><path d="M-512 60h1536v120H-512zM-512 300h1536v120H-512z" fill="#4171e6"/>',
    art: `<path d="M104 118Q150 60 214 128" fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" stroke-dasharray="2 30"/><circle cx="262" cy="178" r="76" fill="#ffd23e" stroke="#14213d" stroke-width="10"/>${face(262, 182, 0.85, '#14213d')}
      <path d="M150 312l38 116h136l38-116M196 312l28 116M256 312v116M316 312l-28 116M166 356h180M180 396h152" fill="none" stroke="#fff" stroke-width="10" stroke-linejoin="round"/>
      <rect x="128" y="288" width="256" height="34" rx="17" fill="#ff4d2e" stroke="#14213d" stroke-width="10"/>` },
  { id: 'gem-minute', name: 'Gem Minute', pack: 'io.github.bawcejawn.gemminute', back: '#ffc21f', line: '60 seconds. Join the gems.',
    ground: `<rect x="-512" y="-512" width="1536" height="1536" fill="#ffc21f"/><path d="${rays}" fill="#ffd45e"/>`,
    art: `<image x="86" y="90" width="340" height="332" href="${picture('gem-minute')}"/>` }, // drawn by the game itself
  { id: 'add-a-beat', name: 'Add a Beat', pack: 'io.github.bawcejawn.addabeat', back: '#1c1650', line: 'Tap your part. Pass the song on.',
    ground: '<rect x="-512" y="-512" width="1536" height="1536" fill="#4438b8"/>',
    art: `<circle cx="256" cy="256" r="198" fill="#1c1650"/><circle cx="256" cy="256" r="168" fill="none" stroke="#5a50a8" stroke-width="5"/><circle cx="256" cy="256" r="130" fill="none" stroke="#5a50a8" stroke-width="5"/>
      ${dot(-60, 168, '#ffc928', 19)}${dot(20, 168, '#ff8a73', 19)}${dot(100, 168, '#74e6c4', 19)}${dot(170, 168, '#ff8fd0', 19)}${dot(-140, 168, '#4fc3ff', 19)}${dot(-15, 130, '#74e6c4', 15)}${dot(60, 130, '#ffc928', 15)}${dot(140, 130, '#ff6b4a', 15)}${dot(-100, 130, '#ff8fd0', 15)}
      <circle cx="256" cy="256" r="96" fill="#fff3e0"/>${face(256, 256, 1.05, '#2a1252')}` },
]);

/** The icon as SVG. `zoom` 1 fills the square; larger leaves room around it for phones that cut icons into circles. */
export function icon(game, { zoom = 1, layer = 'all' } = {}) {
  const side = 512 * zoom;
  const from = 256 - side / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${from} ${from} ${side} ${side}">${layer === 'art' ? '' : game.ground}${layer === 'ground' ? '' : game.art}</svg>`;
}
