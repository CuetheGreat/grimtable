/**
 * Applies one environmental-hazard effect to a combatant that entered a hazard square or started
 * its turn in one. Damage / saves / conditions route through the shared `dealDamage` /
 * `applyCondition` / `targetSave` helpers so resistance, immunity, concentration, and
 * downed/defeated logging all behave the same as spell and weapon effects. The "Poisoned until
 * leaving" sweep for noxious gas is owned by {@link CombatSession}, not here.
 *
 * @module game/combat/resolveHazard
 */

import { rollDamage } from '../../engine/dice';
import type { GridEncounter } from './GridEncounter';
import type { CombatLog } from './events';
import { HAZARDS, type HazardKind, type HazardZone } from './hazards';
import { applyCondition, dealDamage } from './spellDamage';
import { targetSave } from './resolveSpell';

export type HazardPhase = 'onEnter' | 'onTurnStart';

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

/** Resolve `zone`'s effect on `actorId` for `phase`. No-op when the hazard has no effect for that phase. */
export function resolveHazard(
  enc: GridEncounter,
  actorId: string,
  zone: HazardZone,
  phase: HazardPhase,
  log: CombatLog,
): void {
  const spec = HAZARDS[zone.kind];
  if (phase === 'onEnter' && !spec.onEnter) return;
  if (phase === 'onTurnStart' && !spec.onTurnStart) return;

  const slot = enc.slot(actorId);
  if (!slot || enc.isDown(slot)) return;

  const type = DAMAGE_TYPE[zone.kind];
  const dice = spec.damageByAct?.[zone.act - 1];

  if (spec.save) {
    const dc = spec.save.dcByAct[zone.act - 1];
    const save = targetSave(slot.ref, spec.save.ability, dc, spec.save.onFail);
    if (save.success) {
      log.push({
        kind: 'save',
        who: slot.ref.name,
        ability: spec.save.ability,
        dc,
        natural: save.natural,
        total: save.total,
        success: true,
        effect: `${LABEL[zone.kind]} (resisted)`,
      });
      return;
    }
    const dmg = dice ? rollHazardDamage(dice) : 0;
    log.push({
      kind: 'save',
      who: slot.ref.name,
      ability: spec.save.ability,
      dc,
      natural: save.natural,
      total: save.total,
      success: false,
      effect: dmg
        ? `${LABEL[zone.kind]} (${spec.save.onFail}, ${dmg} ${type})`
        : `${LABEL[zone.kind]} (${spec.save.onFail})`,
    });
    applyCondition(enc, actorId, spec.save.onFail, log);
    if (dmg) dealDamage(enc, actorId, dmg, log, type);
    return;
  }

  if (dice) {
    const dmg = rollHazardDamage(dice);
    log.push({
      kind: 'save',
      who: slot.ref.name,
      ability: '-',
      dc: 0,
      natural: 0,
      total: dmg,
      success: false,
      effect: `${LABEL[zone.kind]} (${dmg} ${type})`,
    });
    dealDamage(enc, actorId, dmg, log, type);
  }
}
