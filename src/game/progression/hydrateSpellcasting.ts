/**
 * Fills in a Character's spellcasting state after it's built: spell-slot maximums from the class
 * table for its level, plus a rules-accurate cantrip / prepared-spell loadout drawn from the SRD
 * spell manifest. The counts come from the class's own "Cantrips" / "Prepared Spells" progression
 * table; within those caps, fight-defining spells (a heal, a blast, a reliable nuke) are chosen
 * first so the cap never strands a caster without a combat option.
 *
 * @module game/progression/hydrateSpellcasting
 */

import type { Character } from '../../engine/character';
import { findClass2024, listSpells2024 } from '../../data/srdSource';
import { classFeatureProgressionsAtLevel } from '../../engine/characterBuilder';
import type { Open5eClass } from '../../engine/srdTypes';
import { COMBAT_PRIORITY_SLUGS, SPELL_OVERLAY } from '../../data/spellEffects';
import { slotsForClassLevel } from './spellSlots';

/** Priority spells first, then any combat-resolvable (overlaid) spell, then the utility tail. */
function prepRank(slug: string): number {
  if (COMBAT_PRIORITY_SLUGS.has(slug)) return 0;
  if (SPELL_OVERLAY[slug]) return 1;
  return 2;
}

const byRank = (a: { slug: string; level: number }, b: { slug: string; level: number }) =>
  prepRank(a.slug) - prepRank(b.slug) || a.level - b.level || a.slug.localeCompare(b.slug);

/**
 * Pick `count` spell slugs of exactly `level` from a class's SRD list, fight-defining spells
 * first (same ranking `hydrateSpellcasting` uses). Used by Magic Initiate. Returns fewer than
 * `count` only if the class list is that short.
 */
export async function pickSpells(
  className: string,
  opts: { level: number; count: number; exclude?: readonly string[] },
): Promise<string[]> {
  const skip = new Set(opts.exclude ?? []);
  const spells = await listSpells2024({ className });
  return [...spells.filter((s) => s.level === opts.level && !skip.has(s.slug))]
    .sort(byRank)
    .slice(0, opts.count)
    .map((s) => s.slug);
}

/** Set slots + the cantrip/prepared loadout on `character` in place. No-op for a non-caster. */
export async function hydrateSpellcasting(character: Character): Promise<void> {
  const className = character.characterClass;
  if (!className) return;

  const level = character.level ?? 1;
  const { tier, slotsMax, recharge } = slotsForClassLevel(className, level, character.subclass);
  if (tier === 'none') return;

  character.spellSlotsMax = slotsMax;
  character.spellSlots = [...slotsMax];
  character.spellSlotRecharge = recharge;

  const highestSlot = character.highestSlotLevel();
  const classSpells = await listSpells2024({ className });

  // How many the class actually knows / prepares at this level, from its SRD progression table.
  let cantripCap = 0;
  let preparedCap = 0;
  const classData = await findClass2024<Open5eClass>(className);
  if (classData) {
    const prog = classFeatureProgressionsAtLevel(classData, level);
    cantripCap = parseInt(prog['Cantrips'] ?? '', 10) || 0;
    preparedCap = parseInt(prog['Prepared Spells'] ?? '', 10) || 0;
  }

  const cantrips = [...classSpells.filter((s) => s.level === 0)].sort(byRank);
  // Paladin/Ranger genuinely get no cantrips; otherwise fall back to a sane count if the table is missing.
  const cantripFallback = tier === 'half' ? 0 : Math.min(6, cantrips.length);
  // Keep cantrips from outside the class (Magic Initiate, a lineage, Cross-Class Training): this
  // runs again on every level-up. The class's own picks only ever grow, so the union adds nothing.
  character.cantripsKnown = [
    ...new Set([
      ...cantrips
        .slice(0, cantripCap > 0 ? cantripCap : cantripFallback)
        .map((s) => s.slug),
      ...(character.cantripsKnown ?? []),
    ]),
  ];

  const leveled = [...classSpells]
    .filter((s) => s.level >= 1 && s.level <= Math.max(1, highestSlot))
    .sort(byRank);
  character.spellsPrepared = (preparedCap > 0 ? leveled.slice(0, preparedCap) : leveled).map(
    (s) => s.slug,
  );
}
