// Regenerates public/srd/monsters/index.json from the per-monster stat blocks.
// Run after adding/removing monster files:  node scripts/build-monster-index.mjs
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';

const dir = 'public/srd/monsters';
const index = [];
for (const file of readdirSync(dir)) {
  if (!file.endsWith('.json') || file === 'index.json') continue;
  const m = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
  index.push({
    slug: file.slice(0, -5),
    name: m.name,
    cr: m.challenge_rating ?? 0,
    type: m.type || 'monstrosity',
    xp: m.xp ?? 0,
  });
}
index.sort((a, b) => a.cr - b.cr || a.name.localeCompare(b.name));
writeFileSync(`${dir}/index.json`, JSON.stringify(index));
console.log(`Wrote ${index.length} entries (${statSync(`${dir}/index.json`).size} bytes).`);
