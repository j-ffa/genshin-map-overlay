// Writes src/shared/themes.css from the palette table below: one run of
//   node tools/gen-themes.js
// after any change to a colour. The test (npm run test:themes) fails while the file is out of date.
//
// What a theme is: colours only. Shapes, spacing and the ring's waves are the same in every theme.
// The app's stylesheets (overlay.css, profiles.css, gameclosed.css) use only the variables this file defines.
const fs = require('fs');
const path = require('path');

// id order = order in the picker; the first one is the default
const THEMES = [
  {
    id: 'rose', // today's look
    panel: ['74, 42, 74', '46, 26, 52', 0.96], window: ['#4a2a4a', '#2e1a34'], scrim: '46, 22, 48',
    accent: '#ff9fc6', hover: '#ffd0e3', onAccent: '#3a1a35', glow: '255, 214, 232', mark: '#ffd0e3',
    text: '#fff3f7', ink: '240, 234, 255', ring: '255, 88, 154', ringEdge: '92, 18, 60', backdrop: '24, 10, 28',
  },
  {
    id: 'graphite', // neutral dark
    panel: ['52, 55, 62', '30, 32, 38', 0.96], window: ['#34373e', '#1e2026'], scrim: '26, 28, 33',
    accent: '#c3d2f2', hover: '#ffffff', onAccent: '#1b1f2b', glow: '228, 236, 255', mark: '#e4ecff',
    text: '#f3f5fa', ink: '230, 233, 241', ring: '118, 158, 245', ringEdge: '10, 18, 60', backdrop: '10, 12, 16',
  },
  {
    id: 'lagoon', // teal and cyan
    panel: ['16, 66, 76', '7, 38, 47', 0.96], window: ['#10424c', '#07262f'], scrim: '6, 34, 42',
    accent: '#45dccd', hover: '#a8f5ee', onAccent: '#05302f', glow: '168, 245, 238', mark: '#a8f5ee',
    text: '#effffe', ink: '227, 247, 246', ring: '30, 214, 200', ringEdge: '0, 60, 64', backdrop: '2, 20, 26',
  },
  {
    id: 'amethyst', // purple
    panel: ['60, 44, 110', '36, 26, 70', 0.96], window: ['#3c2c6e', '#241a46'], scrim: '32, 20, 64',
    accent: '#b69cff', hover: '#dccfff', onAccent: '#22104d', glow: '220, 208, 255', mark: '#dccfff',
    text: '#f6f1ff', ink: '236, 230, 255', ring: '146, 104, 255', ringEdge: '40, 16, 100', backdrop: '16, 8, 36',
  },
  {
    id: 'ember', // orange on brown; warnings are yellow so they do not read as the accent
    panel: ['78, 44, 36', '44, 24, 22', 0.96], window: ['#4e2c24', '#2c1816'], scrim: '42, 22, 18',
    accent: '#ffb066', hover: '#ffd9ad', onAccent: '#40200a', glow: '255, 216, 170', mark: '#ffd9ad',
    text: '#fff4ea', ink: '247, 233, 221', ring: '255, 132, 48', ringEdge: '100, 34, 0', backdrop: '22, 10, 8',
    warn: '#f7d56a', danger: '#ff7a66',
  },
];

const rgbOf = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};
const hexOf = (rgb) => '#' + rgb.split(',').map((v) => Number(v).toString(16).padStart(2, '0')).join('');
const enc = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}")`;

// Pictures in the stylesheets that carry a theme colour, so they are per theme
const searchIcon = (t) => enc(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill='${hexOf(t.ink)}' d='M10 3a7 7 0 0 1 5.6 11.2l4.6 4.6-1.4 1.4-4.6-4.6A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z'/></svg>`);
const tickIcon = (t) => enc(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M3.5 8.5 6.5 11.5 12.5 4.5' fill='none' stroke='${t.onAccent}' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/></svg>`);
const dashIcon = (t) => enc(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M4 8h8' stroke='${t.onAccent}' stroke-width='2.4' stroke-linecap='round'/></svg>`);
const thumbIcon = (t) => enc(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'><path d='M10 1.5 18.5 10 10 18.5 1.5 10z' fill='#ffffff' stroke='${t.accent}' stroke-width='1.5'/><path d='M10 6.2 13.8 10 10 13.8 6.2 10z' fill='none' stroke='${t.accent}' stroke-width='1.3'/></svg>`);

function block(t, first) {
  const selector = first ? `:root,\n[data-theme="${t.id}"]` : `[data-theme="${t.id}"]`;
  const lines = [
    `--panel-bg: linear-gradient(180deg, rgba(${t.panel[0]}, ${t.panel[2]}), rgba(${t.panel[1]}, ${t.panel[2]}));`,
    `--bg: linear-gradient(180deg, ${t.window[0]}, ${t.window[1]});`,
    `--window-bg: ${t.window[1]};`,
    `--scrim: ${t.scrim};`,
    `--accent: ${t.accent};`,
    `--accent-rgb: ${rgbOf(t.accent)};`,
    `--accent-hover: ${t.hover};`,
    `--on-accent: ${t.onAccent};`,
    `--glow-rgb: ${t.glow};`,
    `--mark: ${t.mark};`,
    `--mark-rgb: ${rgbOf(t.mark)};`,
    `--text: ${t.text};`,
    `--text-rgb: ${rgbOf(t.text)};`,
    `--ink-rgb: ${t.ink};`,
    `--ring: ${t.ring};`,
    `--ring-edge: ${t.ringEdge};`,
    `--backdrop: ${t.backdrop};`,
  ];
  if (t.warn) lines.push(`--warn: ${t.warn};`);
  if (t.danger) lines.push(`--danger: ${t.danger};`);
  lines.push(`--icon-search: ${searchIcon(t)};`);
  lines.push(`--icon-tick: ${tickIcon(t)};`);
  lines.push(`--icon-dash: ${dashIcon(t)};`);
  lines.push(`--icon-thumb: ${thumbIcon(t)};`);
  return `${selector} {\n  ${lines.join('\n  ')}\n}\n`;
}

function build() {
  const head = `/* GENERATED by tools/gen-themes.js from its palette table: change the colours there, then run \`node tools/gen-themes.js\`.
   (npm run test:themes fails while this file is out of date.)

   Colour themes. A theme sets its variables on <html data-theme="...">; the stylesheets of the overlay, the profile window and the
   quit question only use these variables, so they change together. An element with its own data-theme (the tiles in Settings)
   shows that theme's colours whatever the window uses, which is how each tile previews its theme.
   Rosé is the default: it applies when no data-theme is set. */

/* Same in every theme, and the ones worked out from a theme's own colours: declared on every element that can carry a theme,
   so they are computed from that element's palette */
:root,
[data-theme] {
  color-scheme: dark;
  --accent-line: rgba(var(--accent-rgb), 0.45);
  --glow: rgba(var(--glow-rgb), 0.75);
  --ink: rgb(var(--ink-rgb));
  --ink-soft: rgba(var(--ink-rgb), 0.56);
  --muted: rgba(var(--ink-rgb), 0.68);
  --row: rgba(255, 255, 255, 0.075);
  --row-line: rgba(255, 255, 255, 0.1);
  --row-on: rgba(255, 255, 255, 0.1);
  --row-off: rgba(255, 255, 255, 0.035);
  --row-hover: rgba(255, 255, 255, 0.13);
  --ok: #8ccf6c;
  --warn: #f2b27a;
  --danger: #e8735c;
}

/* The palettes. Colours that cannot be worked out in CSS (a hex colour as r, g, b) are written twice, the test checks that they agree */
`;
  return head + THEMES.map((t, i) => block(t, i === 0)).join('\n');
}

module.exports = { THEMES, build };

if (require.main === module) {
  const file = path.join(__dirname, '..', 'src', 'shared', 'themes.css');
  fs.writeFileSync(file, build());
  console.log(`wrote ${path.relative(process.cwd(), file)} (${THEMES.length} themes)`);
}
