// Questliste einlesen (Datei des Quest-Scanners) und auf die Marker der Karte abbilden. Reine Logik ohne Electron:
// parseQuestFile prüft die Datei, plan rechnet aus, welche Marker dazu passen, idsFor liefert die zu markierenden Ids.
// Dateiformat „genshin-quest-list“ Version 1: siehe docs/quest-list-format.md. Zuordnung Marker → Quest: quest-links.json.
const FORMAT = 'genshin-quest-list';
const VERSION = 1;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_QUESTS = 5000;
const REGIONS = ['mondstadt', 'liyue', 'inazuma', 'sumeru', 'fontaine', 'natlan', 'nod-krai', 'snezhnaya'];
const STATUSES = ['done', 'open', 'unknown'];

// Namen vergleichbar machen: Groß-/Kleinschreibung, Akzente, Satzzeichen und Leerzeichen spielen keine Rolle
function normalize(name) {
  return String(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function count(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

// → { ok: true, quests, regions, meta, skipped } oder { ok: false, error, detail? }
//   error: size | json | format | version | empty
function parseQuestFile(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_BYTES) return { ok: false, error: 'size' };
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: 'json' };
  }
  if (!data || typeof data !== 'object' || data.format !== FORMAT || !Array.isArray(data.quests)) {
    return { ok: false, error: 'format' };
  }
  if (!Number.isInteger(data.version) || data.version < 1) return { ok: false, error: 'format' };
  if (data.version > VERSION) return { ok: false, error: 'version', detail: data.version };
  if (data.quests.length > MAX_QUESTS) return { ok: false, error: 'size' };

  const quests = [];
  let skipped = 0;
  for (const entry of data.quests) {
    if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || !entry.name.trim()) {
      skipped++;
      continue;
    }
    const region = typeof entry.region === 'string' ? entry.region.trim().toLowerCase() : '';
    quests.push({
      name: entry.name.trim(),
      region: REGIONS.includes(region) ? region : '',
      status: STATUSES.includes(entry.status) ? entry.status : 'unknown',
      id: typeof entry.id === 'string' ? entry.id.trim() : '',
    });
  }
  if (!quests.length) return { ok: false, error: 'empty' };

  // Zählung aus dem Kopf der Spiel-Listen („23/25“). Ein Gebiet kann mehrere Listen haben (Natlans Stämme) und
  // mehrfach vorkommen: dann werden die Zahlen je Gebiet addiert
  const regions = [];
  for (const item of Array.isArray(data.regions) ? data.regions : []) {
    if (!item || typeof item !== 'object') continue;
    const region = typeof item.region === 'string' ? item.region.trim().toLowerCase() : '';
    const done = count(item.done);
    if (!REGIONS.includes(region) || done === null) continue;
    const total = count(item.total);
    const known = regions.find((r) => r.region === region);
    if (known) {
      known.done += done;
      known.total = known.total !== null && total !== null ? known.total + total : null;
    } else {
      regions.push({ region, done, total });
    }
  }

  const text1 = (value) => (typeof value === 'string' ? value.slice(0, 80) : '');
  const tool = data.tool && typeof data.tool === 'object' ? { name: text1(data.tool.name), version: text1(data.tool.version) } : null;
  return { ok: true, quests, regions, meta: { tool, source: text1(data.source), scannedAt: text1(data.scannedAt) }, skipped };
}

const indexes = new WeakMap();

// Nachschlagetabellen zu quest-links.json (einmal je Datei)
function indexOf(links) {
  if (indexes.has(links)) return indexes.get(links);
  const byRegionName = new Map();
  const byName = new Map();
  for (const [slug, quest] of Object.entries(links.quests)) {
    const key = normalize(quest.name);
    byRegionName.set(`${quest.region}|${key}`, slug);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(slug);
  }
  const index = { byRegionName, byName };
  indexes.set(links, index);
  return index;
}

// Eintrag der Datei → Quest-Id aus quest-links.json, 'ambiguous' (Name in mehreren Gebieten, Gebiet fehlt) oder null
function resolve(entry, links) {
  if (entry.id && links.quests[entry.id]) return entry.id;
  const index = indexOf(links);
  const key = normalize(entry.name);
  if (entry.region) return index.byRegionName.get(`${entry.region}|${key}`) || null;
  const slugs = index.byName.get(key);
  if (!slugs) return null;
  return slugs.length === 1 ? slugs[0] : 'ambiguous';
}

// Rechnet aus, was der Import bewirken würde, ohne etwas zu ändern.
//   parsed: Ergebnis von parseQuestFile; links: quest-links.json
//   knownIds: Marker-Ids der geladenen Daten (nur diese werden markiert), found: bereits gefundene Ids
// Ein Marker gilt als erledigt, wenn ALLE Quests, die an ihm hängen, erledigt sind.
// „sicher“ = Zuordnung mit Stufe high, „wahrscheinlich“ = alles darunter.
function plan(parsed, links, { knownIds = null, found = null } = {}) {
  const rows = { done: 0, open: 0, unknown: 0, skipped: parsed.skipped || 0 };
  const doneQuests = new Set();
  const notOnMap = [];
  const ambiguous = [];
  const perRegion = new Map();
  const regionOf = (region) => {
    if (!perRegion.has(region)) perRegion.set(region, { region, done: 0 });
    return perRegion.get(region);
  };

  // Ein Titel kann in der Liste mehrfach vorkommen (zwei Zeilen „Treasure Lost, Treasure Found“): jede Zeile zählt für die
  // Gebietszahl, aber erledigt ist die Quest nur, wenn ALLE ihre Zeilen erledigt sind
  const groups = new Map();
  for (const entry of parsed.quests) {
    rows[entry.status]++;
    const slug = resolve(entry, links);
    const key = slug && slug !== 'ambiguous' ? slug : `${entry.region}|${normalize(entry.name)}`;
    if (!groups.has(key)) groups.set(key, { slug, name: entry.name, entries: 0, done: 0 });
    const group = groups.get(key);
    group.entries++;
    if (entry.status === 'done') {
      group.done++;
      const region = entry.region || (slug && slug !== 'ambiguous' ? links.quests[slug].region : '');
      regionOf(region).done++;
    }
  }
  let partial = 0;
  for (const group of groups.values()) {
    if (group.done === 0) continue;
    if (group.done < group.entries) {
      partial++;
      continue;
    }
    if (group.slug === 'ambiguous') ambiguous.push(group.name);
    else if (!group.slug) notOnMap.push(group.name);
    else doneQuests.add(group.slug);
  }

  const sure = [];
  const probable = [];
  let alreadyFound = 0;
  let missingInData = 0;
  let heldBack = 0;
  const hasMarker = new Set();
  for (const [markerId, marker] of Object.entries(links.markers)) {
    const doneCount = marker.q.filter((slug) => doneQuests.has(slug)).length;
    if (!doneCount) continue;
    if (doneCount < marker.q.length) {
      heldBack++;
      continue;
    }
    const id = Number(markerId);
    if (knownIds && !knownIds.has(id)) {
      missingInData++;
      continue;
    }
    for (const slug of marker.q) hasMarker.add(slug);
    if (found && found.has(id)) alreadyFound++;
    else (marker.c === 'high' ? sure : probable).push(id);
  }

  const regions = [];
  for (const item of perRegion.values()) {
    const header = parsed.regions.find((r) => r.region === item.region) || null;
    regions.push({
      region: item.region,
      done: item.done,
      listDone: header ? header.done : null,
      listTotal: header ? header.total : null,
      mismatch: Boolean(header) && header.done !== item.done,
    });
  }
  // Gebiete, die nur im Kopf stehen (alle Zeilen offen), zählen mit
  for (const header of parsed.regions) {
    if (perRegion.has(header.region)) continue;
    regions.push({ region: header.region, done: 0, listDone: header.done, listTotal: header.total, mismatch: header.done !== 0 });
  }
  regions.sort((a, b) => REGIONS.indexOf(a.region) - REGIONS.indexOf(b.region));

  return {
    rows,
    questsMatched: hasMarker.size,
    partial,
    notOnMap,
    ambiguous,
    markers: { sure, probable, alreadyFound, missingInData, heldBack },
    regions,
    meta: parsed.meta,
  };
}

// 'sure' → nur sichere, 'all' → sichere und wahrscheinliche
function idsFor(result, mode) {
  return mode === 'all' ? [...result.markers.sure, ...result.markers.probable] : [...result.markers.sure];
}

// Zahlen für die Rückfrage im Fenster (ohne Namen und Ids)
function summarize(result) {
  const { markers } = result;
  return {
    done: result.rows.done,
    open: result.rows.open,
    questsMatched: result.questsMatched,
    notOnMap: result.notOnMap.length,
    ambiguous: result.ambiguous.length,
    partial: result.partial,
    sure: markers.sure.length,
    probable: markers.probable.length,
    alreadyFound: markers.alreadyFound,
    heldBack: markers.heldBack,
    skipped: result.rows.skipped,
    regions: result.regions,
  };
}

// Ablauf im Profilfenster: Datei prüfen → Rückfrage → markieren → ggf. zurücknehmen.
// Zugriff auf Profile und Markerdaten kommt von außen (deps), damit der Ablauf ohne Electron testbar ist:
//   links: quest-links.json; knownIds(): Set der geladenen Marker-Ids oder null; foundIds(profile): Set oder null (Liste kaputt);
//   change(profile, ids, 'add' | 'remove'): ändert die Fundliste und gibt die tatsächlich geänderten Ids zurück
class ImportSession {
  constructor({ links, knownIds, foundIds, change }) {
    this.links = links;
    this.knownIds = knownIds;
    this.foundIds = foundIds;
    this.change = change;
    this.pending = null;
    this.last = null;
  }

  reset() {
    this.pending = null;
    this.last = null;
  }

  cancel() {
    this.pending = null;
  }

  // → { error, detail? } oder { summary, profile }; merkt sich das Ergebnis bis apply
  prepare(profile, text) {
    this.pending = null;
    const parsed = parseQuestFile(text);
    if (!parsed.ok) return { error: parsed.error, detail: parsed.detail };
    const known = this.knownIds();
    if (!known) return { error: 'data' };
    const current = this.foundIds(profile);
    if (!current) return { error: 'profile' };
    const result = plan(parsed, this.links, { knownIds: known, found: current });
    this.pending = { profile, result };
    return { summary: summarize(result), profile, result };
  }

  // mode 'sure' | 'all' → { profile, added } oder null (nichts vorbereitet)
  apply(mode) {
    if (!this.pending || (mode !== 'sure' && mode !== 'all')) return null;
    const { profile, result } = this.pending;
    this.pending = null;
    const added = this.change(profile, idsFor(result, mode), 'add');
    this.last = { profile, ids: added };
    return { profile, added: added.length };
  }

  // → { profile, removed } oder null; nimmt nur zurück, was der letzte Import markiert hat
  undo() {
    if (!this.last) return null;
    const { profile, ids } = this.last;
    this.last = null;
    const removed = this.change(profile, ids, 'remove');
    return { profile, removed: removed.length };
  }
}

module.exports = { FORMAT, VERSION, MAX_BYTES, REGIONS, normalize, parseQuestFile, resolve, plan, idsFor, summarize, ImportSession };
