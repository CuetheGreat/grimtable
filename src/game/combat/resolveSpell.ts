/**
 * Casts a parsed spell in combat: spends the slot, rolls the spell attack or forces the target
 * save, applies damage / healing / conditions across the affected targets, and sets concentration.
 *
 * @module game/combat/resolveSpell
 */

import { Character } from '../../engine/character';
import { rollD20, rollDamage, rollDie } from '../../engine/dice';
import { proficiencyBonusForLevel } from '../../engine/character';
import type { GridEncounter } from './GridEncounter';
import { Monster } from './Monster';
import type { CombatLog } from './events';
import { diceForCast, targetCountForCast, type SpellEffect } from '../../data/spellParser';
import { casterTier, spellcastingAbility } from '../progression/spellSlots';
import { applyCondition, dealDamage, healTarget } from './spellDamage';
import { chanceToHit, spellAttackAdvDis } from './resolveAttack';
import { templateSquares, within, type Coord, type Template } from './grid';

export interface CastOptions {
  /** Slot level to cast at. Ignored for a cantrip. */
  slotLevel: number;
  /** Target combatant ids (PCs by name, monsters by instance label). First is the primary target. */
  targetIds: string[];
  /** For a templated (area) spell: the square the caster picked — the blast centre for a
   *  sphere/cube, or the aim point for a cone/line (which always originate at the caster). When
   *  omitted the caster's own square is used. Ignored for single/multi-target spells. */
  origin?: Coord;
}

export interface CastResult {
  cast: boolean;
  reason?: string;
}

/** Spell conditions the target may save against again at the end of each of its turns. */
const REPEAT_SAVE_CONDITIONS = new Set([
  'Frightened',
  'Incapacitated',
  'Paralyzed',
  'Unconscious',
  'Slowed',
  'Weakened',
]);

function spellMod(caster: Character): number {
  const classAbility = spellcastingAbility(caster.characterClass ?? '', caster.subclass);
  // A character who casts via a feat or a species lineage rather than a class (Magic Initiate on a
  // Fighter, an Elf's lineage spells) uses the ability chosen for it at creation.
  const isClassCaster = casterTier(caster.characterClass ?? '', caster.subclass) !== 'none';
  const traitAbility = caster.traits.find((t) => t.spellcastingAbility)?.spellcastingAbility;
  return caster.abilityModifier(!isClassCaster && traitAbility ? traitAbility : classAbility);
}

function spellAttackBonus(caster: Character): number {
  return (
    spellMod(caster) + (caster.proficiencyBonus || proficiencyBonusForLevel(caster.level ?? 1))
  );
}

/** Exported for CombatSession.ts's Divine Spark (Cleric Channel Divinity). */
export function spellSaveDC(caster: Character): number {
  return (
    8 + spellMod(caster) + (caster.proficiencyBonus || proficiencyBonusForLevel(caster.level ?? 1))
  );
}

function targetAC(ref: Character | Monster): number {
  return ref instanceof Character ? ref.effectiveAC() : ref.ac;
}

/** A spell attack's roll, settled before the die is thrown. */
function sizeUpSpell(enc: GridEncounter, casterId: string, targetId: string) {
  const above = enc.highGroundBonus(casterId, targetId);
  return {
    above,
    modifier: spellAttackBonus(enc.slot(casterId)!.ref as Character) + above,
    advDis: spellAttackAdvDis(enc, casterId, targetId),
  };
}

/** Percent chance a spell attack lands as things stand, to show before it is cast. */
export function spellHitChance(enc: GridEncounter, casterId: string, targetId: string): number {
  const { modifier, advDis } = sizeUpSpell(enc, casterId, targetId);
  return chanceToHit(modifier, targetAC(enc.slot(targetId)!.ref), advDis);
}

/** Exported for resolveAttack.ts's Stunning Strike save — same save-resolution shape spells use. */
export function targetSave(
  ref: Character | Monster,
  ability: SpellEffect['saveAbility'],
  dc: number,
  condition?: string,
  opts?: { consumeInspiration?: boolean; advantage?: boolean; magic?: boolean },
): {
  natural: number;
  total: number;
  success: boolean;
} {
  if (!ability) return { natural: 0, total: 0, success: false };
  if (ref instanceof Monster) {
    return ref.savingThrow(ability, dc, {
      advantage: opts?.advantage || (opts?.magic && ref.traits.magicResistance),
    });
  }
  const proficient = (ref.savingThrowProficiencies ?? []).includes(ability);
  // Species traits (Fey Ancestry vs Charmed, Dwarven Resilience vs Poisoned, …).
  const advantage =
    !!opts?.advantage || (!!condition && ref.hasSaveAdvantageAgainst(condition));
  // Bard Bardic Inspiration: an unspent die on this character is consumed on their own save —
  // but an *ambient* save (walking into terrain, a hazard tick) should not silently burn a
  // player-held die the way a spell save does.
  const bonus = opts?.consumeInspiration === false ? 0 : ref.consumeBardicInspiration();
  const check = ref.rollAbilityCheck(ability, dc, {
    isSavingThrow: true,
    proficient,
    advantage,
    bonus,
  });
  return { natural: check.roll.chosen, total: check.roll.total, success: check.success };
}

export interface AoePlacement {
  /** Whether the placement passes the checks the resolver would apply (range for a placed
   *  blast; line of sight to the aim cell). Directional spells are always legal. */
  legal: boolean;
  reason?: string;
  /** Point of origin actually used: the caster's square for a directional spell, else `aimCell`. */
  origin: Coord;
  /** Every square the template covers from that origin, clamped to the board. */
  zone: Coord[];
}

/**
 * Where a templated spell lands for a given caster and aim cell, and whether that placement is
 * legal. Cones, lines and a range-0 cube (Thunderwave) emanate from the caster and take `aimCell`
 * only as an 8-way direction; a placed sphere / cube centres on `aimCell`. Shared by
 * {@link resolveSpell} and the UI's live aim preview so both agree on the covered zone.
 */
export function aoePlacement(
  enc: GridEncounter,
  casterId: string,
  template: Template,
  rangeFt: number,
  aimCell: Coord,
): AoePlacement {
  const casterPos = enc.posOf(casterId);
  const directional =
    template.shape === 'cone' ||
    template.shape === 'line' ||
    (template.shape === 'cube' && rangeFt === 0);
  const origin = directional ? casterPos : aimCell;
  const bounds = { width: enc.battlefield.width, height: enc.battlefield.height };
  const zone = templateSquares(template, origin, aimCell, bounds);
  let legal = true;
  let reason: string | undefined;
  if (!directional && rangeFt > 5 && !within(casterPos, aimCell, rangeFt)) {
    legal = false;
    reason = 'blast centre out of range';
  } else if (!directional && !enc.lineOfSightPos(casterPos, aimCell)) {
    legal = false;
    reason = 'no line of sight';
  }
  return { legal, reason, origin, zone };
}

/**
 * Resolve a cast. Returns { cast: false, reason } without side effects if the caster has no slot.
 */
export function resolveSpell(
  enc: GridEncounter,
  casterId: string,
  effect: SpellEffect,
  opts: CastOptions,
  log: CombatLog,
): CastResult {
  const casterSlot = enc.slot(casterId);
  if (!casterSlot || !(casterSlot.ref instanceof Character)) {
    return { cast: false, reason: 'no caster' };
  }
  const caster = casterSlot.ref;
  const characterLevel = caster.level ?? 1;
  const slotLevel = effect.isCantrip ? 0 : opts.slotLevel;

  // Resolve the target set first — a templated blast whose centre is out of range must not burn
  // a slot. Single/multi-target spells cap at the spell's upcast-aware target count.
  let targets: string[];
  let area: { origin: Coord; squares: Coord[] } | undefined;
  if (effect.template) {
    const picked = opts.origin ?? enc.posOf(casterId);
    const place = aoePlacement(enc, casterId, effect.template, effect.range, picked);
    // A placed blast whose centre is out of range aborts before a slot is spent. Line-of-sight
    // to the aim cell is reported by `aoePlacement` for the UI preview but is intentionally not
    // gated here — matching prior resolve behaviour (see the combat sim regression guard).
    if (!place.legal && place.reason === 'blast centre out of range') {
      return { cast: false, reason: place.reason };
    }
    // shortcut: a blast fills its squares at every height, fine until boards rise past about 20 ft.
    area = { origin: place.origin, squares: place.zone };
    const hit = new Set(place.zone.map((c) => `${c.x},${c.y}`));
    targets = enc
      .enemiesOf(casterId)
      .concat(enc.alliesOf(casterId))
      .filter((s) => enc.cellsOf(s.id).some((c) => hit.has(`${c.x},${c.y}`)))
      .map((s) => s.id);
  } else {
    // Non-templated multi-target: an ally-facing cluster spell (Mass Healing Word, Bless) hits
    // everyone the caller placed; everything else caps at the spell's upcast-aware target count.
    const cluster = effect.aoe === 'cluster' || effect.aoe === 'band';
    const maxTargets = effect.isCantrip
      ? 1
      : cluster
        ? opts.targetIds.length
        : targetCountForCast(effect, slotLevel || effect.level);
    targets = opts.targetIds.slice(0, Math.max(1, maxTargets));
    // Range + line-of-sight gate for the offensive non-templated branches. The per-target
    // `switch` below only re-checked this in `attack-damage`, so `suggest()` / `runToEnd()` /
    // any direct caller could land Hold Person, a save-damage bolt or Magic Missile through a
    // wall or past range. (`CombatSession.castChoices` pre-filters interactive play; this guards
    // the rest.) Heal / buff branches target allies the caller chose and are left as-is.
    const offensive =
      effect.kind === 'attack-damage' ||
      effect.kind === 'save-damage' ||
      effect.kind === 'save-condition' ||
      effect.kind === 'auto-damage';
    if (offensive) {
      const had = targets.length;
      targets = targets.filter((id) => enc.canReach(casterId, id, effect.range));
      if (had > 0 && targets.length === 0) {
        return { cast: false, reason: 'no target in range / line of sight' };
      }
    }
  }

  if (!effect.isCantrip) {
    if (slotLevel < effect.level) {
      return {
        cast: false,
        reason: `slot level ${slotLevel} is below spell level ${effect.level}`,
      };
    }
    if (!caster.expendSlot(slotLevel)) {
      return { cast: false, reason: `no level-${slotLevel} slot available` };
    }
  }

  const dc = spellSaveDC(caster);
  const dice = diceForCast(effect, slotLevel || effect.level, characterLevel);

  if (effect.kind !== 'attack-damage' && effect.kind !== 'auto-damage') {
    const shape = effect.template?.shape;
    log.push({
      kind: 'cast',
      caster: caster.name,
      name: effect.name,
      spell: true,
      form: !shape ? 'targets' : shape === 'cone' || shape === 'line' ? shape : 'burst',
      area,
      targets,
      damageType: effect.damageTypes[0],
      helpful: effect.kind === 'heal' || effect.kind === 'buff',
    });
  }

  for (const targetId of targets) {
    const tSlot = enc.slot(targetId);
    if (!tSlot) continue;
    const tRef = tSlot.ref;

    switch (effect.kind) {
      case 'attack-damage': {
        const ac = targetAC(tRef);
        // Past the spell's stated range, or with no line of sight, is an automatic miss.
        // CombatSession already filters these out of the cast menu; this guards the
        // auto-resolver and any direct caller.
        if (effect.range > 5 && !enc.canReach(casterId, targetId, effect.range)) {
          log.push({
            kind: 'attack',
            attacker: caster.name,
            target: targetId,
            weapon: effect.name,
            natural: 0,
            total: 0,
            targetAC: ac,
            outcome: 'miss',
            damage: 0,
            damageType: effect.damageTypes[0] ?? 'force',
            mode: 'normal',
          });
          break;
        }
        // Spell attack rolls honour the target's / caster's conditions and casting in melee,
        // exactly as weapon attacks do (previously this roll was always flat).
        const { above, modifier, advDis } = sizeUpSpell(enc, casterId, targetId);
        let roll = rollD20({ modifier, ...advDis });
        roll = caster.applyLuck(roll, {
          failed: !(roll.isCriticalHit || (!roll.isCriticalMiss && roll.total >= ac)),
        });
        const hit = roll.isCriticalHit || (!roll.isCriticalMiss && roll.total >= ac);
        const crit = roll.isCriticalHit;
        let dmg = 0;
        if (hit && dice) {
          dmg = Math.max(0, rollDamage(dice, crit).total);
        }
        log.push({
          kind: 'attack',
          attacker: caster.name,
          target: targetId,
          weapon: effect.name,
          natural: roll.chosen,
          total: roll.total,
          targetAC: targetAC(tRef),
          outcome: roll.isCriticalMiss ? 'critical-miss' : !hit ? 'miss' : crit ? 'crit' : 'hit',
          damage: dmg,
          damageType: effect.damageTypes[0] ?? 'force',
          mode: roll.mode,
          ...(above ? { highGround: true } : {}),
        });
        if (hit && dice) dealDamage(enc, targetId, dmg, log, effect.damageTypes[0]);
        break;
      }
      case 'save-damage': {
        const save = targetSave(tRef, effect.saveAbility, dc, effect.condition, { magic: true });
        let dmg = dice ? Math.max(0, rollDamage(dice, false).total) : 0;
        if (save.success) {
          // Wizard Evoker — Potent Cantrip: a save-for-none cantrip still deals half.
          const halfOnSave =
            effect.onSave === 'half' || (effect.isCantrip && caster.subclass === 'Evoker');
          dmg = halfOnSave ? Math.floor(dmg / 2) : 0;
        }
        log.push({
          kind: 'save',
          who: idOf(tRef, targetId),
          ability: effect.saveAbility ?? '',
          dc,
          natural: save.natural,
          total: save.total,
          success: save.success,
          effect: `${effect.name} (${dmg} ${effect.damageTypes[0] ?? 'damage'})`,
        });
        if (dmg > 0) dealDamage(enc, targetId, dmg, log, effect.damageTypes[0]);
        break;
      }
      case 'auto-damage': {
        // Magic Missile: 3 darts at 1st level, +1 per slot level above; each 1d4+1 force, auto-hit.
        const darts = 3 + Math.max(0, (slotLevel || 1) - 1);
        let total = 0;
        for (let i = 0; i < darts; i++) total += rollDie(4) + 1;
        log.push({
          kind: 'attack',
          attacker: caster.name,
          target: targetId,
          weapon: `${effect.name} (${darts} darts)`,
          natural: 0,
          total: 0,
          targetAC: 0,
          outcome: 'hit',
          damage: total,
          damageType: 'force',
          mode: 'normal',
        });
        dealDamage(enc, targetId, total, log, 'force');
        break;
      }
      case 'save-condition': {
        const save = targetSave(tRef, effect.saveAbility, dc, effect.condition, { magic: true });
        // Legendary Resistance: spent on a failure that would take its turns away.
        if (!save.success && tRef instanceof Monster && tRef.legendaryResistLeft > 0) {
          tRef.legendaryResistLeft--;
          save.success = true;
          log.push({
            kind: 'note',
            who: tRef.name,
            text: `resists by legend (${tRef.legendaryResistLeft} left)`,
          });
        }
        log.push({
          kind: 'save',
          who: idOf(tRef, targetId),
          ability: effect.saveAbility ?? '',
          dc,
          natural: save.natural,
          total: save.total,
          success: save.success,
          effect: effect.condition ?? effect.name,
        });
        if (!save.success && effect.condition) {
          // Holds and fears are shaken off by a later save; riders like Faerie Fire just last.
          const repeats =
            REPEAT_SAVE_CONDITIONS.has(effect.condition) && effect.saveAbility;
          applyCondition(enc, targetId, effect.condition, log, {
            save: repeats ? { ability: repeats, dc } : undefined,
          });
        }
        break;
      }
      case 'heal': {
        if (!dice) break;
        // Cleric Life Domain — Disciple of Life: a spell of level 1+ heals an extra 2 + its level.
        const lifeBonus =
          caster.subclass === 'Life Domain' && !effect.isCantrip
            ? 2 + (slotLevel || effect.level)
            : 0;
        const healed = healTarget(
          enc,
          targetId,
          rollDamage(dice, false).total + spellMod(caster) + lifeBonus,
        );
        log.push({
          kind: 'save',
          who: idOf(tRef, targetId),
          ability: 'heal',
          dc: 0,
          natural: 0,
          total: healed,
          success: true,
          effect: `${effect.name} (+${healed} HP)`,
        });
        break;
      }
      case 'buff': {
        if (effect.condition) applyCondition(enc, targetId, effect.condition, log);
        break;
      }
      case 'narrative':
      default:
        log.push({
          kind: 'condition',
          who: idOf(tRef, targetId),
          condition: effect.name,
          applied: false,
          note: 'narrative',
        });
        break;
    }
  }

  if (effect.concentration) {
    const dropped = caster.startConcentration(effect.name);
    log.push({ kind: 'concentration', who: caster.name, spell: effect.name, broken: false });
    if (dropped && dropped !== effect.name) {
      log.push({ kind: 'concentration', who: caster.name, spell: dropped, broken: true });
    }
  }

  return { cast: true };
}

function idOf(ref: Character | Monster, fallback: string): string {
  return ref instanceof Character ? ref.name : (ref as Monster).name || fallback;
}
