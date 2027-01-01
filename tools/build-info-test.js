// src/build-info.js: where the commit comes from (build-info.json for an installed app, git only for a run from source) and
// how the version line reads in both languages. Also the script that writes the file.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const BuildInfo = require('../src/build-info');
const I18n = require('../src/shared/i18n');

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log(`ok - ${name}`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-info-'));
const write = (name, content) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
};
const noGit = () => assert.fail('an installed app must not ask git');
const tr = (lang) => (key, params) => I18n.t(lang, key, params);

test('installed: the commit comes from build-info.json', () => {
  const file = write('ok.json', '{"commit":"6cbf67f","dirty":false}');
  const info = BuildInfo.load({ version: '1.1.5-fork.1', packaged: true, file, git: noGit });
  assert.deepStrictEqual(info, { version: '1.1.5-fork.1', commit: '6cbf67f', dirty: false, source: false });
  assert.strictEqual(BuildInfo.label(info, tr('en')), 'Version 1.1.5-fork.1 · Build 6cbf67f');
  assert.strictEqual(BuildInfo.label(info, tr('de')), 'Version 1.1.5-fork.1 · Build 6cbf67f');
});

test('installed without a usable file: version only, git is not asked', () => {
  for (const content of [null, 'not json', '{"commit":"../../etc"}', '{"commit":null}', '[]']) {
    const file = content === null ? path.join(dir, 'missing.json') : write('bad.json', content);
    const info = BuildInfo.load({ version: '1.1.5-fork.1', packaged: true, file, git: noGit });
    assert.strictEqual(info.commit, null, String(content));
    assert.strictEqual(BuildInfo.label(info, tr('en')), 'Version 1.1.5-fork.1');
  }
});

test('from source: git gives the commit, the label says so', () => {
  const file = path.join(dir, 'missing.json');
  const info = BuildInfo.load({ version: '1.1.5-fork.1', packaged: false, file, git: () => ({ commit: 'abc1234', dirty: true }) });
  assert.strictEqual(BuildInfo.label(info, tr('en')), 'Version 1.1.5-fork.1 · Build abc1234-dirty (from source)');
  assert.strictEqual(BuildInfo.label(info, tr('de')), 'Version 1.1.5-fork.1 · Build abc1234-dirty (Quellcode)');
});

test('from source without git (a zip download): version and "from source"', () => {
  const info = BuildInfo.load({ version: '1.1.5-fork.1', packaged: false, file: path.join(dir, 'missing.json'), git: () => null });
  assert.strictEqual(BuildInfo.label(info, tr('en')), 'Version 1.1.5-fork.1 (from source)');
});

test('a file beside a run from source wins over git (a local installer build)', () => {
  const file = write('ok.json', '{"commit":"6cbf67f"}');
  const info = BuildInfo.load({ version: '1', packaged: false, file, git: noGit });
  assert.strictEqual(info.commit, '6cbf67f');
});

test('write-build-info.js writes the commit of a git checkout and clears the file without one', () => {
  // A copy of the two files in a scratch checkout, so the real src/build-info.json is not touched
  const repo = path.join(dir, 'repo');
  for (const f of ['src/build-info.js', 'tools/write-build-info.js']) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', f), path.join(repo, f));
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'pipe' });
  const script = path.join(repo, 'tools', 'write-build-info.js');
  const out = path.join(repo, 'src', 'build-info.json');
  // Not a GitHub runner: no CI override, and no git repository yet
  const env = { ...process.env, GITHUB_ACTIONS: '', GITHUB_SHA: '' };
  fs.writeFileSync(out, '{"commit":"deadbee"}');
  // GIT_CEILING_DIRECTORIES keeps git from finding the checkout this test lives in
  const isolated = { ...env, GIT_CEILING_DIRECTORIES: dir };
  execFileSync('node', [script], { env: isolated, stdio: 'pipe' });
  assert(!fs.existsSync(out), 'a stale file must go when the commit is unknown');

  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
  const head = git('rev-parse', '--short', 'HEAD').toString().trim();
  execFileSync('node', [script], { env: isolated, stdio: 'pipe' });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { commit: head, dirty: false });
  // A tracked file changed: modified
  fs.appendFileSync(path.join(repo, 'src', 'build-info.js'), '// local change\n');
  execFileSync('node', [script], { env: isolated, stdio: 'pipe' });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { commit: head, dirty: true });
  fs.appendFileSync(path.join(repo, 'src', 'build-info.js'), '// and another\n');
  execFileSync('node', [script], { env: { ...isolated, GITHUB_ACTIONS: 'true' }, stdio: 'pipe' });
  // On a GitHub runner the checkout counts as clean, whatever its line endings say
  assert.strictEqual(JSON.parse(fs.readFileSync(out, 'utf8')).dirty, false);
});

test('both languages have the three texts', () => {
  for (const lang of ['en', 'de']) {
    for (const key of ['build.version', 'build.id', 'build.source']) {
      assert.notStrictEqual(I18n.t(lang, key, { version: 'V', id: 'I' }), key, `${lang} ${key}`);
    }
  }
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`${count} tests passed`);
