/**
 * Turn helpers + a simple auto-resolver for headless testing. The auto-resolver drives a fight
 * to a conclusion with basic tactics (attack the reachable enemy with the lowest HP, else close
 * distance); real per-turn decisions belong to the Phase 8 UI. Downed PCs roll death saves
 * automatically on their turn.
 *
 * @module game/combat/turnLoop
 */

import { Character } from '../../engine/character';
import type { BandEncounter } from './BandEncounter';
import { Monster } from './Monster';
import type { CombatLog } from './events';
import { resolveMonsterAttack, resolvePcAttack } from './resolveAttack';

/** Rolls a death save for a downed PC and logs the outcome (revive / stabilize / dead). */
export function resolveDeathSaveTurn(
  enc: BandEncounter,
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

interface Slotish {
  id: string;
  band: 'melee' | 'near' | 'far';
  ref: Character | Monster;
}

function hpOf(ref: Character | Monster): number {
  return ref.hp;
}

/** Pick the lowest-HP enemy of `actorId` that is currently reachable (same band for melee). */
function pickTarget(enc: BandEncounter, actorId: string, ranged: boolean): Slotish | undefined {
  const actorBand = enc.bandOf(actorId);
  let enemies = enc.enemiesOf(actorId) as Slotish[];
  if (!ranged) enemies = enemies.filter((e) => e.band === actorBand && actorBand === 'melee');
  enemies.sort((a, b) => hpOf(a.ref) - hpOf(b.ref));
  return enemies[0];
}

export interface AutoEncounterResult {
  outcome: 'party-victory' | 'party-defeat';
  xpEarned: number;
  rounds: number;
}

/**
 * Runs the fight to a conclusion. Round cap guards against a stalemate; if it's hit the side
 * with more surviving HP fraction is declared the winner.
 */
export function runAutoEncounter(
  enc: BandEncounter,
  log: CombatLog,
  opts?: { maxRounds?: number },
): AutoEncounterResult {
  const maxRounds = opts?.maxRounds ?? 40;
  const stabilized = new Set<string>();
  let lastRound = 0;

  while (enc.outcome() === 'ongoing' && enc.round <= maxRounds) {
    const slot = enc.nextTurn();
    if (enc.round !== lastRound) {
      lastRound = enc.round;
      log.push({ kind: 'round', round: enc.round });
    }
    log.push({ kind: 'turn', actor: slot.id, band: slot.band });

    if (slot.ref instanceof Character) {
      const pc = slot.ref;
      if (pc.isDead()) continue;
      if (pc.isUnconscious()) {
        resolveDeathSaveTurn(enc, slot.id, log, stabilized);
        continue;
      }
      if (pc.isIncapacitated()) continue;

      // Try a melee target; if none, close distance one band, then it'll strike next round.
      let target = pickTarget(enc, slot.id, false);
      if (!target) {
        const anyEnemy = pickTarget(enc, slot.id, true);
        if (anyEnemy && enc.bandOf(slot.id) !== 'melee') {
          const mv = enc.move(slot.id, 'in');
          log.push({ kind: 'move', actor: slot.id, from: mv.from, to: mv.to });
          target = pickTarget(enc, slot.id, false);
        } else if (anyEnemy) {
          // Stuck in melee band but enemies elsewhere: take a ranged poke if possible.
          target = anyEnemy;
        }
      }
      if (target) resolvePcAttack(enc, slot.id, target.id, log);
      continue;
    }

    // Monster turn.
    const mon = slot.ref;
    if (mon.isDown()) continue;
    if (mon.hasCondition('Stunned') || mon.hasCondition('Paralyzed')) continue;
    mon.tickConditions();
    const profiles = mon.attackProfiles();
    if (profiles.length === 0) continue;
    const attacks = mon.multiattackCount();
    for (let i = 0; i < attacks; i++) {
      if (enc.outcome() !== 'ongoing') break;
      const ranged = enc.bandOf(slot.id) !== 'melee';
      const profile =
        profiles.find((p) => p.ranged === ranged) ?? profiles[0];
      const target = pickTarget(enc, slot.id, profile.ranged);
      if (!target) {
        if (enc.bandOf(slot.id) !== 'melee') {
          const mv = enc.move(slot.id, 'in');
          log.push({ kind: 'move', actor: slot.id, from: mv.from, to: mv.to });
        }
        break;
      }
      resolveMonsterAttack(enc, slot.id, target.id, profile, log);
    }
  }

  const outcome = enc.outcome();
  const resolved: 'party-victory' | 'party-defeat' =
    outcome === 'party-defeat' ? 'party-defeat' : 'party-victory';
  const xpEarned = enc.xpEarned();
  log.push({ kind: 'end', outcome: resolved, xpEarned });
  return { outcome: resolved, xpEarned, rounds: enc.round };
}
