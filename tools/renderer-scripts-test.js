// Loads the tracker window's scripts the way the window does: as plain <script> files, in the order of src/tracker/index.html,
// in an environment with NO Node globals (no process, require, module). Electron's renderer has none of them
// (sandbox on, nodeIntegration off), so a script that touches one while loading never sets its global, and the app
// later stops with "ReferenceBuilder is not defined" when it first needs to build the map recognition data.
// Node-only tools (match-test, build-layer-ref) can't see this: there `process` and `require` exist.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const TRACKER_DIR = path.join(__dirname, '..', 'src', 'tracker');
const html = fs.readFileSync(path.join(TRACKER_DIR, 'index.html'), 'utf8');

// Every local script of the window; opencv.js needs a real browser, tracker.js needs the window itself
const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((src) => !src.includes('node_modules') && path.basename(src) !== 'tracker.js');
assert(scripts.length > 5, `found only ${scripts.length} scripts in index.html`);

// The globals tracker.js says it expects (its "/* global ... */" line), plus Geo which several scripts need
const trackerSource = fs.readFileSync(path.join(TRACKER_DIR, 'tracker.js'), 'utf8');
const declared = trackerSource.match(/\/\*\s*global\s+([^*]+?)\s*\*\//);
assert(declared, 'tracker.js has no "/* global ... */" line');
const expected = [...new Set([...declared[1].split(',').map((s) => s.trim()).filter(Boolean), 'Geo'])];

// A bare global object, like a browser window without Node
const sandbox = {};
sandbox.self = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const src of scripts) {
  const file = path.join(TRACKER_DIR, src);
  try {
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  } catch (err) {
    assert.fail(`${src} throws while loading in a window without Node globals: ${err.message}`);
  }
}

for (const name of expected) {
  assert.notStrictEqual(typeof sandbox[name], 'undefined', `${name} is not defined after loading the tracker scripts`);
  console.log(`ok - ${name} is defined`);
}
console.log(`${expected.length} globals defined by ${scripts.length} scripts`);
