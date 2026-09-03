/**
 * §12.1 conditional spawns. Some §12 special rooms are only meaningful when the party's *live*
 * state warrants them (a Mercenary Camp with nobody dead, a Gauntlet at 10% HP). The generator
 * has no party, so gating happens lazily: `GameStateManager.move()` checks the predicate when
 * the party commits to a room and, if it fails, collapses the room to a normal `combat`.
 *
 * @module game/dungeon/spawnConditions
 */

import type { Party } from '../party/Party';
import type { RoomKind } from './types';

/** Kinds whose appearance is gated on party state. Every other kind is always allowed. */
const CONDITIONAL: ReadonlySet<RoomKind> = new Set([
  'gauntlet',
  'bloodAltar',
  'stash',
  'cartographer',
  'mercCamp',
]);

/** Gold the party must hold for the "you can afford to spend" rooms to appear. */
const GOLD_GATE = 300;
/** Party average current-HP fraction for the "you can afford to bleed" rooms to appear. */
const HP_GATE = 0.8;

export function isConditionalSpecial(kind: RoomKind): boolean {
  return CONDITIONAL.has(kind);
}

/** Average of each living member's `hp / maxHP` (0 when everyone is dead). */
function avgHpFraction(party: Party): number {
  const living = party.members.filter((m) => !m.isDead());
  if (living.length === 0) return 0;
  return living.reduce((sum, m) => sum + Math.max(0, m.hp) / Math.max(1, m.maxHP), 0) / living.length;
}

/**
 * True if `kind` should keep its identity for this party right now. `false` means
 * `GameStateManager.move()` rewrites the room to `combat`. Non-conditional kinds always return
 * `true`.
 */
export function specialPreconditionMet(kind: RoomKind, party: Party): boolean {
  switch (kind) {
    case 'gauntlet':
    case 'bloodAltar':
      return avgHpFraction(party) >= HP_GATE;
    case 'stash':
    case 'cartographer':
      return party.gold >= GOLD_GATE;
    case 'mercCamp':
      return party.members.some((m) => m.isDead());
    default:
      return true;
  }
}
