/**
 * The "use an item" flow — the counterpart to `awardItem`. A consumable magic item
 * (`MagicItem.consumable`) is spent in one action for an immediate effect: a rolled heal, a
 * cure, an antitoxin, or (handled by the puzzle path, not here) a bypass token.
 *
 * `applyConsumable` rolls through the shared engine dice source — non-deterministic in normal
 * play, seeded only when a test opts in (`tests/helpers/seededDice.ts`). Nothing here
 * serializes — the party bag round-trips via `Character.toJSON`.
 *
 * @module game/loot/consumables
 */

import { rollNotation } from '../../engine/dice';
import type { Character } from '../../engine/character';
import type { Party } from '../party/Party';
import { MAGIC_ITEMS } from './magicItems';

/** Conditions `consumable: 'cure'` can end, in priority order. */
const CURABLE = ['Paralyzed', 'Poisoned', 'Blinded', 'Frightened', 'Stunned'];

/**
 * Remove one copy of `name` from whichever member holds it. Returns that member, or `null` when
 * nobody has one (never throws — `Character.removeItem` would).
 */
export function consumeFromParty(party: Party, name: string): Character | null {
  const holder = party.members.find((m) => m.inventory.some((i) => i.name === name));
  if (!holder) return null;
  holder.removeItem(name);
  return holder;
}

export interface UseConsumableResult {
  ok: boolean;
  notes: string[];
}

/** Lowest-HP living member, else `null`. */
function neediest(party: Party): Character | null {
  const alive = party.members.filter((m) => m.hp > 0 && !m.isDead());
  if (alive.length === 0) return null;
  return [...alive].sort((a, b) => a.hp / a.maxHP - b.hp / b.maxHP)[0];
}

/**
 * Use the consumable `itemName` held by the party. `opts.pcName` targets a specific member
 * (heal / cure / antitoxin); otherwise the neediest living member is chosen. A `bypass` item is
 * inert here — it is only meaningful at a puzzle obstacle (see GameStateManager.puzzleBypass).
 */
export function applyConsumable(
  party: Party,
  itemName: string,
  opts?: { pcName?: string },
): UseConsumableResult {
  const cat = MAGIC_ITEMS.find((m) => m.name === itemName);
  if (!cat || !cat.consumable) return { ok: false, notes: [`${itemName} isn't something you can use.`] };
  if (cat.consumable === 'bypass') {
    return { ok: false, notes: [`Save the ${itemName} for an obstacle it can clear.`] };
  }
  if (cat.consumable === 'scout') {
    // Handled by the GameStateManager (it owns the map) — inert here.
    return { ok: false, notes: [`Use the ${itemName} from the descent map.`] };
  }

  const held = party.members.some((m) => m.inventory.some((i) => i.name === itemName));
  if (!held) return { ok: false, notes: [`Nobody is carrying a ${itemName}.`] };

  const explicit = opts?.pcName ? (party.member(opts.pcName) ?? null) : null;

  if (cat.consumable === 'heal') {
    const target = explicit ?? neediest(party);
    if (!target) return { ok: false, notes: ['No one is conscious to drink it.'] };
    const rolled = rollNotation(cat.potionHeal ?? '2d4+2').total;
    target.heal(rolled);
    consumeFromParty(party, itemName);
    return { ok: true, notes: [`${target.name} drinks the ${itemName} — +${rolled} HP.`] };
  }

  // 'antitoxin' | 'cure' — end an affliction on the target.
  const pool = cat.consumable === 'antitoxin' ? ['Poisoned'] : CURABLE;
  const target =
    explicit ??
    party.members.find((m) => !m.isDead() && pool.some((c) => m.hasCondition(c))) ??
    neediest(party);
  if (!target) return { ok: false, notes: ['No one to treat.'] };
  const cure = pool.find((c) => target.hasCondition(c));
  if (!cure) {
    return { ok: false, notes: [`${target.name} has nothing the ${itemName} would cure.`] };
  }
  target.removeCondition(cure);
  consumeFromParty(party, itemName);
  return { ok: true, notes: [`The ${itemName} ends ${target.name}'s ${cure} condition.`] };
}
