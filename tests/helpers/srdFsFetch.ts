/**
 * A `fetch` implementation backed by the real bundled SRD files on disk, for tests that want to
 * exercise the loader + parsers against the actual data set the game ships. Pass to
 * `__setSrdFetch` / `__setMonsterFetch`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PUBLIC_DIR = resolve(__dirname, '../../public');

export const srdFsFetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  // Strip any leading origin / base so "srd2024/classes/fighter.json" and
  // "http://localhost/srd/monsters/goblin.json" both resolve under public/.
  const rel = url.replace(/^.*?(srd2024\/|srd\/)/, '$1');
  try {
    const body = readFileSync(resolve(PUBLIC_DIR, rel), 'utf8');
    return new Response(body, { status: 200 });
  } catch {
    return new Response('not found', { status: 404 });
  }
}) as typeof fetch;
