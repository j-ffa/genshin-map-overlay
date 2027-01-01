// Which build is this? `npm run dist` writes src/build-info.json (tools/write-build-info.js) with the commit the installer is
// built from: the short ID the CI artifact's file name ends in (GenshinMapOverlay-Setup-<version>-<commit>). Run from source
// (npm start) there is no such file, so the commit comes from git if it can, and the build is marked as "from source".
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FILE = path.join(__dirname, 'build-info.json');
const COMMIT = /^[0-9a-f]{7,40}$/;

function gitCommit(cwd) {
  try {
    const run = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const commit = run('rev-parse', '--short', 'HEAD');
    return COMMIT.test(commit) ? { commit, dirty: run('status', '--porcelain') !== '' } : null;
  } catch {
    return null;
  }
}

// version: app.getVersion(); packaged: app.isPackaged. Options (file, git) are for the test.
function load({ version, packaged, file = FILE, git = () => gitCommit(path.join(__dirname, '..')) }) {
  let found = null;
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (json && COMMIT.test(json.commit)) found = { commit: json.commit, dirty: json.dirty === true };
  } catch {
    // no file: run from source, or built without the npm script
  }
  // Only a run from source may ask git; an installed app has no repository next to it
  if (!found && !packaged) found = git();
  return { version, commit: found ? found.commit : null, dirty: found ? found.dirty : false, source: !packaged };
}

// "Version 1.1.5-fork.1 · Build 6cbf67f", from source with "(from source)" behind it. tr: the UI's text function.
function label(info, tr) {
  const parts = [tr('build.version', { version: info.version })];
  if (info.commit) parts.push(tr('build.id', { id: info.commit + (info.dirty ? '-dirty' : '') }));
  return parts.join(' · ') + (info.source ? ` (${tr('build.source')})` : '');
}

module.exports = { load, label, gitCommit };
