/**
 * Rolls a death save for a downed PC on its turn and logs the outcome (revive / success /
 * failure / stabilize / dead). Shared by {@link module:game/combat/CombatSession}.
 *
 * @module game/combat/deathSaves
 */

import { Character } from '../../engine/character';
import type { GridEncounter } from './GridEncounter';
import type { CombatLog } from './events';

export function resolveDeathSaveTurn(
  enc: GridEncounter,
  pcId: string,
  log: CombatLog,
  stabilized: Set<string>,
): void {
  const pc = enc.slot(pcId)!.ref as Character;
  if (pc.isDead() || !pc.isUnconscious() || stabilized.has(pc.name)) return;
  const { roll } = pc.rollDeathSave();
  if (pc.hp > 0) {
    log.push({
      kind: 'death-save',
      who: pc.name,
      natural: roll.chosen,
      result: 'revive',
      successes: pc.deathSaveSuccesses,
      failures: pc.deathSaveFailures,
    });
    return;
  }
  const success = roll.chosen >= 10 && !roll.isCriticalMiss;
  log.push({
    kind: 'death-save',
    who: pc.name,
    natural: roll.chosen,
    result: success ? 'success' : 'failure',
    successes: pc.deathSaveSuccesses,
    failures: pc.deathSaveFailures,
  });
  if (pc.deathSaveFailures >= 3) {
    log.push({ kind: 'dead', who: pc.name });
  } else if (pc.deathSaveSuccesses >= 3) {
    stabilized.add(pc.name);
    log.push({ kind: 'stabilized', who: pc.name });
  }
}
