/**
 * Shared damage/heal/condition application for combat. Handles Character vs Monster targets,
 * emits the right structured events (downed / defeated / death-save), honours monster condition
 * immunities, and runs a concentration check when a concentrating Character takes damage.
 *
 * @module game/combat/spellDamage
 */

import { Character } from '../../engine/character';
import { Monster } from './Monster';
import type { GridEncounter } from './GridEncounter';
import type { CombatLog } from './events';
import { SRD_CONDITION_TO_GAME } from '../../data/conditionMap';

type Ref = Character | Monster;

/** Applies `amount` damage to a target ref, emitting downed/defeated/death-save/concentration events. */
export function dealDamage(
  enc: GridEncounter,
  targetId: string,
  amount: number,
  log: CombatLog,
  damageType?: string,
): void {
  const slot = enc.slot(targetId);
  if (!slot) return;
  const ref = slot.ref as Ref;
  let dmg = Math.max(0, Math.floor(amount));

  if (ref instanceof Character) {
    // Species / feat damage resistance (Dwarven Resilience, Fiendish Legacy, …).
    if (damageType && ref.resistsDamageType(damageType)) dmg = Math.floor(dmg / 2);
    if (ref.isUnconscious()) {
      // A downed PC taking damage loses a death save (two if it was a crit; callers pass the
      // pre-doubled amount so we can't tell — count one here, the melee coup-de-grace path in
      // resolveAttack counts two).
      ref.deathSaveFailures = Math.min(ref.deathSaveFailures + 1, 3);
      log.push({
        kind: 'death-save',
        who: ref.name,
        natural: 0,
        result: 'failure',
        successes: ref.deathSaveSuccesses,
        failures: ref.deathSaveFailures,
      });
      if (ref.deathSaveFailures >= 3) log.push({ kind: 'dead', who: ref.name });
      return;
    }
    const before = ref.hp;
    ref.takeDamage(dmg);
    concentrationCheckOnDamage(ref, dmg, log);
    if (before > 0 && ref.hp === 0) {
      log.push({ kind: 'downed', who: ref.name });
      // Massive damage (overkill >= HP max) is instant death — no death saves to roll.
      if (ref.isDead()) log.push({ kind: 'dead', who: ref.name });
    }
  } else {
    // Monster damage resistance / immunity / vulnerability, symmetric with the PC branch above.
    dmg = Math.floor(dmg * ref.damageMultiplier(damageType));
    ref.takeDamage(dmg);
    if (ref.isDown()) log.push({ kind: 'defeated', who: ref.name, xp: ref.xp });
  }
}

function hasConSaveProf(c: Character): boolean {
  return (c.savingThrowProficiencies ?? []).includes('con');
}

/**
 * A concentrating Character makes a CON save (DC = max(10, floor(damage/2))) whenever they take
 * damage; a failure drops the spell. Shared by spell damage (`dealDamage`) and weapon damage
 * (`resolveAttack.ts`) — before, only the spell path ran this, so a weapon hit never broke it.
 */
export function concentrationCheckOnDamage(ref: Character, dmg: number, log: CombatLog): void {
  if (!ref.isConcentrating() || dmg <= 0) return;
  const dc = Math.max(10, Math.floor(dmg / 2));
  const check = ref.rollAbilityCheck('con', dc, {
    isSavingThrow: true,
    proficient: hasConSaveProf(ref),
  });
  if (!check.success) {
    const spell = ref.concentratingOn!.spell;
    ref.breakConcentration();
    log.push({ kind: 'concentration', who: ref.name, spell, broken: true, dc });
  }
}

/** Heals a target (Character only in practice) and logs nothing structured beyond the caller's event. */
export function healTarget(enc: GridEncounter, targetId: string, amount: number): number {
  const slot = enc.slot(targetId);
  if (!slot) return 0;
  if (slot.ref instanceof Character) return slot.ref.heal(Math.max(0, Math.floor(amount)));
  return slot.ref.heal(Math.max(0, Math.floor(amount)));
}

/**
 * Applies a 5e condition to a target, honouring a monster's condition immunities. Returns whether
 * it was applied and emits a `condition` event.
 */
export function applyCondition(
  enc: GridEncounter,
  targetId: string,
  condition: string,
  log: CombatLog,
  opts?: { roundsRemaining?: number },
): boolean {
  const slot = enc.slot(targetId);
  if (!slot) return false;

  const srdKey = SRD_CONDITION_TO_GAME[condition.toLowerCase()];
  if (slot.ref instanceof Monster) {
    const immune = slot.ref.conditionImmunities();
    if (srdKey && immune.includes(srdKey)) {
      log.push({ kind: 'condition', who: slot.ref.name, condition, applied: false, note: 'immune' });
      return false;
    }
    slot.ref.addCondition(condition, { roundsRemaining: opts?.roundsRemaining });
  } else {
    slot.ref.addCondition(condition, { roundsRemaining: opts?.roundsRemaining });
  }
  log.push({ kind: 'condition', who: slot.ref.name, condition, applied: true });
  return true;
}
