// Regenerates public/srd2024/index.json from the bundled Open5e JSON.
// The 2024 SRD data ships no manifest; the async loader (src/data/srdSource.ts) needs one so it
// can resolve a fuzzy name without listing a directory at runtime.
//   node scripts/build-srd-index.mjs
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';

const ROOT = 'public/srd2024';

/** Categories whose index entries are just {slug, name}. */
const PLAIN = ['classes', 'subclasses', 'species', 'backgrounds', 'feats', 'armor', 'weapons'];

function filesIn(cat) {
  const dir = `${ROOT}/${cat}`;
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json');
}

function readCategory(cat) {
  const dir = `${ROOT}/${cat}`;
  return filesIn(cat)
    .map((f) => ({ slug: f.slice(0, -5), data: JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) }))
    .map(({ slug, data }) => ({ slug, name: data.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const index = {};
for (const cat of PLAIN) index[cat] = readCategory(cat);

// Spells carry level + class list so the spellbook UI can filter without fetching 339 files.
const spellDir = `${ROOT}/spells`;
index.spells = filesIn('spells')
  .map((f) => ({ slug: f.slice(0, -5), data: JSON.parse(readFileSync(`${spellDir}/${f}`, 'utf8')) }))
  .map(({ slug, data }) => ({
    slug,
    name: data.name,
    level: data.level,
    classes: (data.classes ?? []).map((c) => c.name),
  }))
  .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));

writeFileSync(`${ROOT}/index.json`, JSON.stringify(index));
const counts = Object.entries(index)
  .map(([k, v]) => `${k}:${v.length}`)
  .join(' ');
console.log(`Wrote ${ROOT}/index.json (${statSync(`${ROOT}/index.json`).size} bytes) — ${counts}`);
