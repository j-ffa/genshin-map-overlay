// Runs before `npm run dist` (npm's "predist" hook): writes src/build-info.json with the commit this build is made from,
// so the app can show it (side panel, tray menu). The short ID is the one the CI artifact's name ends in.
const fs = require('fs');
const path = require('path');
const { gitCommit } = require('../src/build-info');

const root = path.join(__dirname, '..');
let found = gitCommit(root);
// A checkout without git (a zip download) on CI still knows its commit
if (!found && /^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA || '')) found = { commit: process.env.GITHUB_SHA.slice(0, 7), dirty: false };

// CI builds a clean checkout by construction; don't let line-ending quirks of the runner's git call it modified
if (found && process.env.GITHUB_ACTIONS) found.dirty = false;

const file = path.join(root, 'src', 'build-info.json');
if (found) {
  fs.writeFileSync(file, JSON.stringify(found) + '\n');
  console.log(`build info: ${found.commit}${found.dirty ? ' (uncommitted changes)' : ''}`);
} else {
  // Stale file from an earlier build would name the wrong commit
  fs.rmSync(file, { force: true });
  console.log('build info: commit unknown (no git), the app shows the version only');
}
