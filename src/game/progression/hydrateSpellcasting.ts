/**
 * Fills in a Character's spellcasting state after it's built: spell-slot maximums from the class
 * table for its level, plus a default known-cantrip / prepared-spell list drawn from the SRD
 * spell manifest. Real per-level spell selection is a UI concern (LevelUpModal / prepare screen);
 * this gives a headless-playable default and a starting point the UI can trim.
 *
 * @module game/progression/hydrateSpellcasting
 */

import type { Character } from '../../engine/character';
import { listSpells2024 } from '../../data/srdSource';
import { slotsForClassLevel } from './spellSlots';

/** Set slots + a default spell list on `character` in place. No-op for a non-caster. */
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
  character.cantripsKnown = classSpells
    .filter((s) => s.level === 0)
    .map((s) => s.slug)
    .slice(0, 6);
  character.spellsPrepared = classSpells
    .filter((s) => s.level >= 1 && s.level <= Math.max(1, highestSlot))
    .map((s) => s.slug);
}
