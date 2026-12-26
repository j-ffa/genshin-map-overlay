// Erzeugt src/data/layers.json: Zusatzkarten (Enkanomiya, Schlund, …) und Stockwerk-Bilder der Quelle.
//   node tools/import-layers.js            lädt die Seiten der Quelle, schreibt layers.json
//   node tools/import-layers.js page.html  liest eine gespeicherte Startseite (Zusatzkarten und ihre Stockwerke werden dann nicht geladen)
// Die Kartenliste steckt als JSON im HTML der Quelle (kein eigener Endpunkt). Die Stockwerke von Teyvat stehen auf der Startseite,
// die der Zusatzkarten (Temple of Space, Frost Moon, Ancient Sacred Mountain, Sea of Bygone Eras) nur auf der Seite der jeweiligen Karte.
// Das Ergebnis wird eingecheckt, zur Laufzeit holt die App nur Kacheln und Bilder.
// Bei neuer Kartenversion oder neuen Stockwerken neu erzeugen.
const fs = require('fs');
const path = require('path');

const SOURCE = 'https://genshin-impact-map.appsample.com/';
const OUT = path.join(__dirname, '..', 'src', 'data', 'layers.json');
const TEYVAT_MID = 2;

// Anzeigenamen der Zusatzkarten (Eigennamen, in beiden Sprachen gleich)
const NAMES = {
  enkanomiya: 'Enkanomiya',
  chasm: 'The Chasm: Underground Mines',
  'sea-of-bygone-eras': 'Sea of Bygone Eras',
  ancient_sacred_mountain: 'Ancient Sacred Mountain',
  temple_of_space: 'Temple of Space',
  frost_moon: 'Frost Moon',
};

// Pfad der Seite jeder Zusatzkarte (Schlüssel mit Unterstrichen oder Bindestrichen, wie die Quelle sie verlinkt)
const PAGES = {
  enkanomiya: 'enkanomiya',
  chasm: 'chasm',
  'sea-of-bygone-eras': 'sea-of-bygone-eras',
  ancient_sacred_mountain: 'ancient_sacred_mountain',
  temple_of_space: 'temple_of_space',
  frost_moon: 'frost_moon',
};

// Vom Anfang eines JSON-Arrays bis zur passenden schließenden Klammer (Zeichenketten beachten)
function sliceArray(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error('Kartenliste nicht abgeschlossen');
}

function extractMaps(html) {
  // Next.js legt die Daten als Zeichenkette mit \" ab
  const text = html.replace(/\\"/g, '"');
  const at = text.indexOf('"key":"teyvat"');
  if (at < 0) throw new Error('Kartenliste nicht gefunden (Seitenaufbau geändert?)');
  const start = text.lastIndexOf('[{"id"', at);
  return JSON.parse(sliceArray(text, start));
}

function convert(maps, mapOverlays = {}) {
  const round = (v) => Math.round(v * 1e6) / 1e6;
  const out = { version: 1, generatedAt: new Date().toISOString().slice(0, 10), maps: [], overlays: [] };
  const overlay = (o, map) => ({
    id: o.id,
    group: o.groupId,
    name: o.name,
    // Stockwerk einer Zusatzkarte: Schlüssel der Karte (ohne: Teyvat)
    ...(map ? { map } : {}),
    url: o.url,
    west: round(o.bounds.west),
    south: round(o.bounds.south),
    east: round(o.bounds.east),
    north: round(o.bounds.north),
  });
  const extra = [];
  for (const m of maps) {
    if (m.id === TEYVAT_MID) {
      for (const o of m.overlays || []) out.overlays.push(overlay(o, null));
      continue;
    }
    for (const o of mapOverlays[m.key] || []) extra.push(overlay(o, m.key));
    const tiles = m.tiles || {};
    const entry = {
      key: m.key,
      mid: m.id,
      name: NAMES[m.key] || m.key,
      url: tiles.urlTemplate,
      minZoom: tiles.minZoom,
      maxZoom: tiles.maxZoom,
    };
    // Ohne tileBounds: Mitte, ±halfTiles Kacheln bei der Stufe extent.zoom
    if (tiles.tileBounds && typeof tiles.tileBounds === 'object') entry.tileBounds = tiles.tileBounds;
    else if (tiles.extent) entry.extent = tiles.extent;
    out.maps.push(entry);
  }
  // Teyvat zuerst, dann die Stockwerke der Zusatzkarten (in Kartenreihenfolge): so behalten die Ebenen von Teyvat ihre Nummern
  out.overlays.sort((a, b) => a.id - b.id);
  const order = new Map(out.maps.map((m, i) => [m.key, i]));
  extra.sort((a, b) => order.get(a.map) - order.get(b.map) || a.id - b.id);
  out.overlays.push(...extra);
  return out;
}

// Stockwerke einer Zusatzkarte: stehen nur auf deren eigener Seite (auf der Startseite ist die Liste leer)
async function fetchMapOverlays(maps) {
  const out = {};
  for (const m of maps) {
    if (m.id === TEYVAT_MID) continue;
    const res = await fetch(`${SOURCE}${PAGES[m.key] || m.key}/`);
    if (!res.ok) throw new Error(`Seite von ${m.key}: HTTP ${res.status}`);
    const own = extractMaps(await res.text()).find((x) => x.key === m.key);
    out[m.key] = (own && own.overlays) || [];
  }
  return out;
}

(async () => {
  const file = process.argv[2];
  const html = file ? fs.readFileSync(file, 'utf8') : await (await fetch(SOURCE)).text();
  const maps = extractMaps(html);
  const layers = convert(maps, file ? {} : await fetchMapOverlays(maps));
  for (const m of layers.maps) if (!m.url || !m.maxZoom) throw new Error(`Karte ${m.key}: Kachel-URL fehlt`);
  fs.writeFileSync(OUT, `${JSON.stringify(layers, null, 1)}\n`);
  const onMaps = layers.overlays.filter((o) => o.map).length;
  console.log(`${layers.maps.length} Zusatzkarten, ${layers.overlays.length} Stockwerk-Bilder (davon ${onMaps} auf Zusatzkarten) → ${OUT}`);
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
