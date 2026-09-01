/**
 * Pre-loads and parses every spell a party has available, so the (synchronous) combat resolver
 * can look effects up by slug without an async fetch mid-fight.
 *
 * @module game/combat/spellbook
 */

import { findSpell2024 } from '../../data/srdSource';
import type { Srd2024Spell } from '../../data/srdTypes';
import { parseSpell, type SpellEffect } from '../../data/spellParser';
import type { Party } from '../party/Party';

export type Spellbook = Map<string, SpellEffect>;

/** Fetch + parse every cantrip and prepared spell across the whole party. Failures are skipped. */
export async function loadSpellbook(party: Party): Promise<Spellbook> {
  const slugs = new Set<string>();
  for (const m of party.members) {
    for (const s of m.cantripsKnown) slugs.add(s);
    for (const s of m.spellsPrepared) slugs.add(s);
  }
  const book: Spellbook = new Map();
  await Promise.all(
    [...slugs].map(async (slug) => {
      try {
        const record = await findSpell2024<Srd2024Spell>(slug);
        book.set(slug, parseSpell(record));
      } catch {
        /* skip unresolved slug */
      }
    }),
  );
  return book;
}
