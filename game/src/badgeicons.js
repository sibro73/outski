// Hand-drawn badge icons (instead of emoji, which look different on every system): a hexagon medal whose frame shows
// the tier (grey = locked, bronze, silver, gold with sparkles) and a glyph per badge. Returns SVG markup.
const FRAME = [
  ['#8794a3', '#5d6977'], // locked
  ['#f3b27a', '#a85a26'], // bronze
  ['#f4f8fc', '#8d9cad'], // silver
  ['#ffe680', '#c98a0c'], // gold
];
const NAVY = '#14263d';
function STAR(cx, cy, R, r) {
  let d = '';
  for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, q = k % 2 ? r : R; d += `${k ? 'L' : 'M'}${(cx + q * Math.cos(a)).toFixed(1)} ${(cy + q * Math.sin(a)).toFixed(1)}`; }
  return d + 'Z';
}
const GLYPH = {
  // crossed skis
  rider: `<g transform="translate(32 31) rotate(-28)"><path fill="#fff" d="M-2.7 14V-11Q-2.7-15.5 0-17Q2.7-15.5 2.7-11V14Z"/><rect x="-3.4" y="1" width="6.8" height="3.4" rx="1" fill="${NAVY}"/></g>
    <g transform="translate(32 31) rotate(28)"><path fill="#ff5a4e" d="M-2.7 14V-11Q-2.7-15.5 0-17Q2.7-15.5 2.7-11V14Z"/><rect x="-3.4" y="1" width="6.8" height="3.4" rx="1" fill="${NAVY}"/></g>`,
  // calendar with a tick
  regular: `<rect x="20" y="20" width="24" height="23" rx="3" fill="#fff"/><path d="M20 27V23Q20 20 23 20H41Q44 20 44 23V27Z" fill="#ff5a4e"/>
    <rect x="24.5" y="16.5" width="3" height="6.5" rx="1.5" fill="#cfe0f0"/><rect x="36.5" y="16.5" width="3" height="6.5" rx="1.5" fill="#cfe0f0"/>
    <path d="M25.5 35.2l4.2 4.2L38.8 30.6" fill="none" stroke="${NAVY}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`,
  // flame
  streak: `<path fill="#ff7a1f" d="M32 14C34 21 42.5 25 42.5 34.5C42.5 40.5 37.8 45.5 32 45.5C26.2 45.5 21.5 41 21.5 35C21.5 29 25.5 27 27 21.5C29 24.5 30 27 30 29.5C31.4 25 31 19 32 14Z"/>
    <path fill="#ffd23f" d="M32 27.5C34.2 31.5 37.4 34 37.4 38.2C37.4 41.4 35 43.6 32 43.6C29 43.6 26.6 41.4 26.6 38.6C26.6 35.4 29.8 33 32 27.5Z"/>`,
  // a loop with an arrow around a rider
  flipper: `<path d="M32 19.5A11.5 11.5 0 1 1 21 34.6" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>
    <path fill="#fff" d="M27.2 32.6L15.6 36.4L19 26.6Z"/><circle cx="32" cy="27.5" r="3" fill="#4ad7ff"/><path d="M27.5 37.5L32 31.5L36.5 37.5" fill="none" stroke="#4ad7ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
  // mountains with a snow cap
  longhaul: `<path fill="#7fb2e5" d="M30 43L39.5 25L50 43Z"/><path fill="#cfe4f7" d="M14 43L27 20L40 43Z"/>
    <path fill="#fff" d="M27 20L30.9 26.9L28.8 25.7L27 27.8L25.1 25.8L23.1 26.9Z"/><path fill="#fff" d="M39.5 25L42.3 30.3L40.6 29.4L39.4 30.8L37.9 29.5L36.7 30.3Z"/>`,
  // checkered flag
  racer: `<rect x="19" y="15.5" width="2.8" height="31" rx="1.4" fill="#fff"/><rect x="21.8" y="17" width="22" height="15" fill="#fff"/>
    <path fill="${NAVY}" d="M21.8 17h5.5v5h-5.5zM32.8 17h5.5v5h-5.5zM27.3 22h5.5v5h-5.5zM38.3 22h5.5v5h-5.5zM21.8 27h5.5v5h-5.5zM32.8 27h5.5v5h-5.5z"/>`,
  // trophy
  champion: `<path d="M23.5 20H19.5C19.5 26.5 21.5 29 25 29M40.5 20H44.5C44.5 26.5 42.5 29 39 29" fill="none" stroke="#ffd24a" stroke-width="2.6" stroke-linecap="round"/>
    <path fill="#ffd24a" d="M22.5 16.5H41.5V25C41.5 31 37.5 35.5 32 35.5C26.5 35.5 22.5 31 22.5 25Z"/><rect x="29.8" y="35" width="4.4" height="5" fill="#e0a81c"/>
    <rect x="24.5" y="40" width="15" height="4.5" rx="1.2" fill="#e0a81c"/><rect x="26" y="19" width="2.6" height="9" rx="1.3" fill="#fff" opacity=".7"/>`,
  // two riders
  crew: `<circle cx="38.5" cy="23.5" r="4.6" fill="#7fb2e5"/><path fill="#7fb2e5" d="M30 42C30 34 33.6 30.5 38.5 30.5C43.4 30.5 47 34 47 42Z"/>
    <circle cx="27" cy="25.5" r="5.2" fill="#fff"/><path fill="#fff" d="M17 44C17 35.5 21 32 27 32C33 32 37 35.5 37 44Z"/>`,
  // scroll with a seal
  quester: `<rect x="21" y="18.5" width="22" height="25" fill="#f6e7c1"/><rect x="18" y="15.5" width="28" height="5.5" rx="2.75" fill="#e2c98f"/>
    <rect x="18" y="41" width="28" height="5.5" rx="2.75" fill="#e2c98f"/>
    <path d="M25 26H39M25 30.5H39M25 35H33" stroke="#8a6a32" stroke-width="2" stroke-linecap="round"/><circle cx="38" cy="36.5" r="3.4" fill="#ff5a4e"/>`,
  // star (season pass)
  season: `<path fill="#ffd24a" d="${STAR(32, 31.5, 14, 6)}"/><path fill="#fff" opacity=".55" d="M32 17.5L34.2 25.6L28.6 26.6Z"/>`,
};
const HEX = r => [-90, -30, 30, 90, 150, 210].map(a => `${(32 + r * Math.cos(a * Math.PI / 180)).toFixed(1)},${(31 + r * Math.sin(a * Math.PI / 180)).toFixed(1)}`).join(' ');
const OUTER = HEX(28.5), INNER = HEX(23);
const SPARK = (x, y, s) => `<path fill="#fff6c8" d="M${x} ${y - s}Q${x + s * .18} ${y - s * .18} ${x + s} ${y}Q${x + s * .18} ${y + s * .18} ${x} ${y + s}Q${x - s * .18} ${y + s * .18} ${x - s} ${y}Q${x - s * .18} ${y - s * .18} ${x} ${y - s}Z"/>`;
let uid = 0;

export function badgeIcon(id, tier) {
  const [hi, lo] = FRAME[Math.max(0, Math.min(3, tier | 0))], g = 'bdg' + (++uid);
  return `<svg viewBox="0 0 64 64" aria-hidden="true" class="bdg">
    <defs><linearGradient id="${g}f" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="${hi}"/><stop offset="1" stop-color="${lo}"/></linearGradient>
    <linearGradient id="${g}i" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#25507c"/><stop offset="1" stop-color="#102338"/></linearGradient></defs>
    <polygon points="${OUTER}" fill="url(#${g}f)" stroke="${lo}" stroke-width="1.2" stroke-linejoin="round"/>
    <polygon points="${INNER}" fill="url(#${g}i)" stroke="rgba(0,0,0,.25)" stroke-width="1" stroke-linejoin="round"/>
    ${GLYPH[id] || ''}
    ${tier >= 3 ? SPARK(53, 9, 5) + SPARK(9.5, 50, 3.5) : ''}
  </svg>`;
}
