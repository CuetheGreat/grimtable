/**
 * Applies one environmental-hazard effect to a combatant that entered a hazard square or started
 * its turn in one. Damage / saves / conditions route through the shared `dealDamage` /
 * `applyCondition` / `targetSave` helpers so resistance, immunity, concentration, and
 * downed/defeated logging all behave the same as spell and weapon effects. The "Poisoned until
 * leaving" sweep for noxious gas is owned by {@link CombatSession}, which reads the returned
 * `conditionApplied` to know when the gas actually poisoned the actor.
 *
 * @module game/combat/resolveHazard
 */

import { rollDamage } from '../../engine/dice';
import { TUNING } from '../config/tuning';
import type { GridEncounter } from './GridEncounter';
import type { CombatLog } from './events';
import { HAZARDS, type HazardKind, type HazardZone } from './hazards';
import { applyCondition, dealDamage } from './spellDamage';
import { targetSave } from './resolveSpell';

export type HazardPhase = 'onEnter' | 'onTurnStart';

/** What a single hazard resolution did — the caller uses this to track "Poisoned until leaving". */
export interface HazardOutcome {
  /** The condition this call applied to the actor, if any (a failed save). */
  conditionApplied?: 'Prone' | 'Poisoned';
}

/** Roll a hazard damage entry — a dice notation ("2d6") or a flat integer ("1" for briar). */
const rollHazardDamage = (dice: string): number =>
  /^\d+$/.test(dice) ? parseInt(dice, 10) : Math.max(0, rollDamage(dice).total);

const DAMAGE_TYPE: Record<HazardKind, string> = {
  emberVent: 'fire',
  spikePit: 'piercing',
  briar: 'slashing',
  noxiousGas: 'poison',
};

const LABEL: Record<HazardKind, string> = {
  emberVent: 'Ember Vent',
  spikePit: 'Spike Pit',
  briar: 'Briar',
  noxiousGas: 'Noxious Gas',
};

/**
 * Resolve `zone`'s effect on `actorId` for `phase`. No-op (returns `{}`) when the hazard has no
 * effect for that phase, the actor is gone, or the actor is already down.
 */
export function resolveHazard(
  enc: GridEncounter,
  actorId: string,
  zone: HazardZone,
  phase: HazardPhase,
  log: CombatLog,
): HazardOutcome {
  const spec = HAZARDS[zone.kind];
  if (phase === 'onEnter' && !spec.onEnter) return {};
  if (phase === 'onTurnStart' && !spec.onTurnStart) return {};

  const slot = enc.slot(actorId);
  if (!slot || enc.isDown(slot)) return {};

  const type = DAMAGE_TYPE[zone.kind];
  const dice = spec.damageByAct?.[zone.act - 1];

  if (spec.save) {
    const hzSave = spec.save;
    const onFail = hzSave.onFail;
    const dc = hzSave.dcByAct[zone.act - 1];
    // An ambient terrain save never spends a player-held Bardic Inspiration die.
    const save = targetSave(slot.ref, hzSave.ability, dc, onFail, {
      consumeInspiration: false,
    });
    if (save.success) {
      log.push({
        kind: 'save',
        who: slot.ref.name,
        ability: hzSave.ability,
        dc,
        natural: save.natural,
        total: save.total,
        success: true,
        effect: `${LABEL[zone.kind]} (resisted)`,
      });
      return {};
    }
    const dmg = dice ? rollHazardDamage(dice) : 0;
    log.push({
      kind: 'save',
      who: slot.ref.name,
      ability: hzSave.ability,
      dc,
      natural: save.natural,
      total: save.total,
      success: false,
      effect: dmg
        ? `${LABEL[zone.kind]} (${onFail}, ${dmg} ${type})`
        : `${LABEL[zone.kind]} (${onFail})`,
    });
    // Prone (spike pit) is a one-round knock-down the actor's own tickConditions() stands them
    // back up from; Poisoned (noxious gas) is location-tied — CombatSession sweeps it when the
    // actor leaves the gas, so it takes no timed duration here.
    const condOpts = onFail === 'Prone' ? { roundsRemaining: 1 } : undefined;
    // Only report `conditionApplied` when THIS call is what put the condition on the actor —
    // otherwise the gas sweep would later strip a Poisoned that came from a monster attack.
    const hadIt = slot.ref.conditions.some((c) => c.name === onFail);
    const applied = applyCondition(enc, actorId, onFail, log, condOpts);
    if (dmg) dealDamage(enc, actorId, dmg, log, type);
    return applied && !hadIt ? { conditionApplied: onFail } : {};
  }

  if (dice) {
    const dmg = rollHazardDamage(dice);
    // Emit as an attack-shaped event (the Magic Missile / auto-damage precedent in resolveSpell)
    // rather than misusing the `save` event shape, which renders a malformed log line.
    log.push({
      kind: 'attack',
      attacker: LABEL[zone.kind],
      target: slot.ref.name,
      weapon: LABEL[zone.kind],
      natural: 0,
      total: 0,
      targetAC: 0,
      outcome: 'hit',
      damage: dmg,
      damageType: type,
      mode: 'normal',
    });
    dealDamage(enc, actorId, dmg, log, type);
  }
  return {};
}

/** Dice for being pushed off a drop of `steps` (5 ft each): 1d6 per 10 ft, or null if it's safe. */
export const fallDice = (steps: number): string | null =>
  steps > TUNING.GRID.SAFE_DROP ? `${Math.floor(steps / 2)}d6` : null;

/** `actorId` has just been pushed off a drop of `steps`. It lands hurt and Prone. */
export function resolveFall(
  enc: GridEncounter,
  actorId: string,
  steps: number,
  log: CombatLog,
): void {
  const slot = enc.slot(actorId);
  const dice = fallDice(steps);
  if (!dice || !slot || enc.isDown(slot) || enc.flies(actorId)) return;
  const dmg = rollHazardDamage(dice);
  log.push({
    kind: 'attack',
    attacker: 'Fall',
    target: slot.ref.name,
    weapon: 'Fall',
    natural: 0,
    total: 0,
    targetAC: 0,
    outcome: 'hit',
    damage: dmg,
    damageType: 'bludgeoning',
    mode: 'normal',
  });
  dealDamage(enc, actorId, dmg, log, 'bludgeoning');
  if (!enc.isDown(slot)) applyCondition(enc, actorId, 'Prone', log, { roundsRemaining: 1 });
}
