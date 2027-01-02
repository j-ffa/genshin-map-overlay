// Colour themes hang together: the list in shared/themes.js, the palette table in tools/gen-themes.js, the generated
// shared/themes.css, the picker in the overlay's index.html and the names in shared/i18n.js, and no stylesheet uses a
// colour variable that no theme defines.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const Themes = require('../src/shared/themes');
const I18n = require('../src/shared/i18n');
const { THEMES, build } = require('./gen-themes');
// Windows checks files out with CRLF line endings; the generator writes LF
const read = (...parts) => fs.readFileSync(path.join(SRC, ...parts), 'utf8').replace(/\r\n/g, '\n');

// 1. themes.css is what the generator writes
const css = read('shared', 'themes.css');
assert.strictEqual(css, build(), 'src/shared/themes.css is out of date: run node tools/gen-themes.js');

// 2. same themes, same order, in the list and in the palette table; unknown ids fall back to the default
assert.deepStrictEqual(THEMES.map((t) => t.id), Themes.IDS, 'tools/gen-themes.js and src/shared/themes.js list different themes');
assert.strictEqual(Themes.DEFAULT, 'rose');
for (const odd of [undefined, null, '', 'nope', 42, {}, 'ROSE']) assert.strictEqual(Themes.resolve(odd), 'rose', `resolve(${JSON.stringify(odd)})`);
for (const id of Themes.IDS) assert.strictEqual(Themes.resolve(id), id);

// 3. every theme has its block, with the same variables, and the colours written twice agree
const blocks = new Map();
for (const m of css.matchAll(/(?:^|\n)((?::root,\n)?\[data-theme="([a-z]+)"\]) \{\n([\s\S]*?)\n\}/g)) blocks.set(m[2], m[3]);
assert.deepStrictEqual([...blocks.keys()], Themes.IDS, 'themes.css has other theme blocks than themes.js lists');
const decl = (body) => Object.fromEntries([...body.matchAll(/^\s*(--[a-z-]+): ([^;]+(?:;[^\n]*?)?);?$/gm)].map((m) => [m[1], m[2].replace(/;$/, '')]));
const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};
const required = ['--panel-bg', '--bg', '--window-bg', '--scrim', '--accent', '--accent-rgb', '--accent-hover', '--on-accent', '--glow-rgb', '--mark', '--mark-rgb',
  '--text', '--text-rgb', '--ink-rgb', '--ring', '--ring-edge', '--backdrop', '--icon-search', '--icon-tick', '--icon-dash', '--icon-thumb'];
for (const [id, body] of blocks) {
  const v = decl(body);
  for (const name of required) assert(v[name], `theme ${id} does not define ${name}`);
  assert.strictEqual(v['--accent-rgb'], hexToRgb(v['--accent']), `${id}: --accent and --accent-rgb differ`);
  assert.strictEqual(v['--mark-rgb'], hexToRgb(v['--mark']), `${id}: --mark and --mark-rgb differ`);
  assert.strictEqual(v['--text-rgb'], hexToRgb(v['--text']), `${id}: --text and --text-rgb differ`);
  assert.strictEqual(v['--window-bg'], Themes.windowColor(id), `${id}: --window-bg differs from windowColor() in themes.js (the window's colour before it has drawn)`);
}

// 4. no stylesheet uses a variable that nothing defines
const sheets = { 'overlay.css': read('overlay', 'overlay.css'), 'profiles.css': read('profiles', 'profiles.css'), 'gameclosed.css': read('gameclosed', 'gameclosed.css') };
const defined = new Set([...css.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]));
for (const text of Object.values(sheets)) for (const m of text.matchAll(/(--[a-z0-9-]+):/g)) defined.add(m[1]);
for (const [name, text] of Object.entries(sheets)) {
  for (const m of text.matchAll(/var\((--[a-z0-9-]+)\s*[,)]/g)) {
    // a variable with a fallback (var(--x, …)) may be undefined on purpose
    const withFallback = text.slice(m.index).startsWith(`var(${m[1]},`);
    assert(withFallback || defined.has(m[1]), `${name} uses ${m[1]}, which nothing defines`);
  }
}

// 5. the picker offers every theme, each with a name in every language
const html = read('overlay', 'index.html');
const picked = [...html.matchAll(/class="theme-tile"[^>]*data-pick="([a-z]+)"/g)].map((m) => m[1]);
assert.deepStrictEqual(picked, Themes.IDS, 'the picker in overlay/index.html does not list the themes in order');
for (const id of Themes.IDS) assert(html.includes(`data-theme="${id}"`), `no swatch for ${id}`);
for (const lang of I18n.LANGUAGES.map((l) => l.code)) {
  assert(I18n.t(lang, 'ui.sectionTheme') !== 'ui.sectionTheme', `${lang}: no title for the theme section`);
  for (const id of Themes.IDS) assert(I18n.t(lang, `ui.theme.${id}`) !== `ui.theme.${id}`, `${lang}: no name for theme ${id}`);
}

// 6. all three windows load the theme sheet and script
for (const dir of ['overlay', 'profiles', 'gameclosed']) {
  const page = read(dir, 'index.html');
  assert(page.includes('../shared/themes.css'), `${dir}/index.html does not load themes.css`);
  assert(page.includes('../shared/themes.js'), `${dir}/index.html does not load themes.js`);
}

console.log(`themes ok: ${Themes.IDS.join(', ')}`);
