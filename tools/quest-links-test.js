// Checks the marker-to-quest data file (src/data/quest-links.json) without network access.
//   node tools/quest-links-test.js [path/to/markers_all.json]
// With a decoded copy of the marker feed (cache folder, markers.json) it also checks that every listed marker id exists
// and is a world quest (type o52).
const assert = require('assert');
const fs = require('fs');
const data = require('../src/data/quest-links.json');

const LEVELS = Object.keys(data.confidence);
assert.deepStrictEqual(LEVELS.sort(), ['high', 'low', 'medium'], 'confidence levels');
const SOURCES = new Set(Object.keys(data.source));

let hubs = 0;
const linked = new Set();
const usedQuests = new Set();
for (const [id, m] of Object.entries(data.markers)) {
  assert(/^\d+$/.test(id), `marker id ${id}`);
  assert(Array.isArray(m.q) && m.q.length > 0, `marker ${id}: no quest`);
  assert(LEVELS.includes(m.c), `marker ${id}: confidence ${m.c}`);
  assert(SOURCES.has(m.s), `marker ${id}: source ${m.s}`);
  assert.strictEqual(new Set(m.q).size, m.q.length, `marker ${id}: quest listed twice`);
  if (m.q.length > 1) {
    assert.strictEqual(m.hub, true, `marker ${id}: several quests need hub:true`);
    hubs++;
  }
  for (const q of m.q) {
    assert(data.quests[q], `marker ${id}: quest ${q} is not defined`);
    usedQuests.add(q);
  }
  linked.add(Number(id));
}
for (const [slug, q] of Object.entries(data.quests)) {
  assert(q.name && typeof q.name === 'string', `quest ${slug}: name`);
  assert(slug.startsWith(`${q.region}/`), `quest ${slug}: region ${q.region} does not match the key`);
  assert.strictEqual(typeof q.rep, 'boolean', `quest ${slug}: rep flag`);
  assert(usedQuests.has(slug), `quest ${slug} is defined but no marker uses it`);
}
for (const id of data.unmapped) {
  assert(!linked.has(id), `marker ${id} is both linked and unmapped`);
}
assert.strictEqual(new Set(data.unmapped).size, data.unmapped.length, 'unmapped list has duplicates');

const feedPath = process.argv[2];
if (feedPath) {
  const feed = JSON.parse(fs.readFileSync(feedPath, 'utf8'));
  const cols = feed.data;
  const delta = (feed.encoding && feed.encoding.delta) || [];
  const wq = new Set();
  let run = 0;
  for (let i = 0; i < cols.id.length; i++) {
    run = delta.includes('id') ? run + cols.id[i] : cols.id[i];
    if (cols.type[i] === 'o52' && Number(cols.mid[i]) === 2) wq.add(run);
  }
  for (const id of [...linked, ...data.unmapped]) assert(wq.has(id), `marker ${id} is not a Teyvat world quest in the feed`);
  const missing = [...wq].filter((id) => !linked.has(id) && !data.unmapped.includes(id));
  assert.strictEqual(missing.length, 0, `${missing.length} world quest markers are neither linked nor unmapped, e.g. ${missing.slice(0, 5)}`);
  console.log(`feed check ok: ${wq.size} Teyvat world quest markers all accounted for`);
}

console.log(`quest links ok: ${linked.size} markers linked (${hubs} carry several quests), ${data.unmapped.length} unmapped, ${Object.keys(data.quests).length} quests`);
