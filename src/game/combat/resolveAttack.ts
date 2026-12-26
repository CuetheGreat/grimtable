/**
 * Resolves a single weapon attack — PC->target or monster->target — under the grid range rules
 * and RAW to-hit/crit. Damage on a hit is applied to the live Character/Monster; a hit on a
 * downed PC costs two death-save failures instead. Emits one structured attack event (plus any
 * downed / defeated / death-save events).
 *
 * @module game/combat/resolveAttack
 */

import { Character, type Condition } from '../../engine/character';
import { rollD20, rollDamage, rollDie, rollNotation, parseNotation } from '../../engine/dice';
import type { GridEncounter } from './GridEncounter';
import { templateSquares, type Coord } from './grid';
import { Monster, type AttackProfile } from './Monster';
import type { CombatEvent, CombatLog } from './events';
import type { ReactionHooks } from './reactions';
import { resolvePrimaryWeapon, weaponRange, type ResolvedWeapon } from './weapons';
import { featureState } from '../progression/classFeatures';
import { DRACONIC_ANCESTORS } from '../progression/speciesTraits';
import { TUNING } from '../config/tuning';
import { targetSave } from './resolveSpell';
import { applyCondition, concentrationCheckOnDamage } from './spellDamage';

/** Appends a signed modifier to a dice notation: withMod("1d8", 3) -> "1d8+3", (…, 0) -> "1d8". */
export function withMod(dice: string, mod: number): string {
  if (mod === 0) return dice;
  return `${dice}${mod > 0 ? '+' : ''}${mod}`;
}

type AdvState = { advantage?: boolean; disadvantage?: boolean };

function combatantConditions(ref: Character | Monster): Condition[] {
  return ref.conditions;
}

/** TARGET_CONDITION_EFFECTS is private in character.ts; this mirrors the attacker-facing subset. */
function targetAdvDis(conds: Condition[], withinMelee: boolean): AdvState & { autoCrit: boolean } {
  let advantage = false;
  let disadvantage = false;
  let autoCrit = false;
  for (const c of conds) {
    switch (c.name) {
      case 'Prone':
        if (withinMelee) advantage = true;
        else disadvantage = true;
        break;
      case 'Blinded':
      case 'Restrained':
      case 'Petrified':
      case 'Stunned':
        advantage = true;
        break;
      case 'Paralyzed':
      case 'Unconscious':
        advantage = true;
        if (withinMelee) autoCrit = true;
        break;
      case 'Invisible':
        disadvantage = true;
        break;
    }
  }
  return { advantage, disadvantage, autoCrit };
}

function selfAdvDis(conds: Condition[]): AdvState {
  let advantage = false;
  let disadvantage = false;
  for (const c of conds) {
    if (c.name === 'Invisible') advantage = true;
    if (
      c.name === 'Poisoned' ||
      c.name === 'Frightened' ||
      c.name === 'Prone' ||
      c.name === 'Restrained' ||
      c.name === 'Blinded'
    )
      disadvantage = true;
  }
  return { advantage, disadvantage };
}

function mergeAdvDis(...states: AdvState[]): { advantage: boolean; disadvantage: boolean } {
  const advantage = states.some((s) => s.advantage);
  const disadvantage = states.some((s) => s.disadvantage);
  return { advantage, disadvantage };
}

/**
 * Advantage / disadvantage on a spell attack roll (Fire Bolt, Guiding Bolt, …). Uses the same
 * inputs a weapon attack does: the target's conditions (Prone/Blinded/Restrained/…), the
 * caster's conditions (Poisoned/Blinded/…), and casting with a hostile creature in melee reach
 * (RAW: a ranged attack roll — spell attacks included — is at disadvantage while an enemy is
 * within 5 ft). Exported for `resolveSpell.ts`, which previously rolled these flat.
 */
export function spellAttackAdvDis(
  enc: GridEncounter,
  casterId: string,
  targetId: string,
): { advantage: boolean; disadvantage: boolean } {
  const casterSlot = enc.slot(casterId);
  const targetSlot = enc.slot(targetId);
  if (!casterSlot || !targetSlot) return { advantage: false, disadvantage: false };
  const withinMelee = enc.isAdjacent(casterId, targetId);
  const casterInMelee = enc.adjacentEnemies(casterId).length > 0;
  return mergeAdvDis(
    selfAdvDis(casterSlot.ref.conditions),
    targetAdvDis(targetSlot.ref.conditions, withinMelee),
    casterInMelee ? { disadvantage: true } : {},
  );
}

interface AttackShape {
  attackerName: string;
  weapon: string;
  toHit: number;
  damageDice: string;
  damageType: string;
  ranged: boolean;
  /** `[normal, long]` reach in feet — the range gate and long-range disadvantage use these. */
  rangeFeet: [number, number];
  attackerConds: Condition[];
  /** Lowest natural d20 that crits (20 normally; 19/18 for a Champion). */
  critRange?: number;
  /** Extra damage dice added on a hit and doubled on a crit (e.g. Sneak Attack "3d6"). */
  bonusDamageDice?: string;
  /** Extra dice of other damage types, each resisted on its own ("plus 2d6 fire"). */
  extraDamage?: Array<{ dice: string; type: string }>;
  /** Final damage is multiplied by this (monster attacks use TUNING.MONSTER_DAMAGE_SCALE). */
  damageScale?: number;
  /** Savage Attacker: roll the weapon's damage dice twice on a hit and keep the higher total. */
  savageAttacker?: boolean;
  /** Goliath Giant Ancestry rider, spent from "Giant's Might" on a damaging hit. */
  giantBoon?: 'fire' | 'frost' | 'hill';
  /** Paladin Divine Smite: the slot level to expend if this attack lands. The slot is only
   *  spent inside the hit branch below, so a miss never costs anything. */
  smiteSlotLevel?: number;
  /** Great Weapon Fighting: reroll individual 1s/2s on the weapon damage dice, keeping the
   *  new roll. An automatic rider (not a CombatChoice) -- see the P2 plan's KTD5. */
  greatWeaponFighting?: boolean;
  /** The weapon's die size (from parseNotation), needed to reroll individual dice at the
   *  correct size for greatWeaponFighting. */
  weaponDieSides?: number;
}

/** Everything about an attack roll that is settled before the die: what `runAttack` rolls with,
 * and what `pcHitChance` tells the player beforehand. */
function sizeUp(
  enc: GridEncounter,
  attackerId: string,
  targetId: string,
  shape: Pick<AttackShape, 'ranged' | 'rangeFeet' | 'attackerConds'>,
  extra?: AdvState,
) {
  const target = enc.slot(targetId)!.ref;
  const withinMelee = enc.isAdjacent(attackerId, targetId);
  const rangedInMelee = shape.ranged && enc.adjacentEnemies(attackerId).length > 0;
  // Beyond normal range (but within long range) is at disadvantage.
  const longShot = enc.feetBetween(attackerId, targetId) > shape.rangeFeet[0];
  const tgt = targetAdvDis(combatantConditions(target), withinMelee);
  const adv = mergeAdvDis(
    selfAdvDis(shape.attackerConds),
    tgt,
    extra ?? {},
    rangedInMelee ? { disadvantage: true } : {},
    longShot ? { disadvantage: true } : {},
  );
  let targetAC = target instanceof Character ? target.effectiveAC() : (target as Monster).ac;
  // Board obstacles between the attacker and a non-adjacent target raise the AC the attack faces.
  const cover = withinMelee ? 'none' : enc.coverBetween(attackerId, targetId);
  if (cover === 'half') targetAC += 2;
  else if (cover === 'three-quarters') targetAC += 5;
  const above = enc.highGroundBonus(attackerId, targetId);
  return { adv, withinMelee, autoCrit: tgt.autoCrit, targetAC, cover, above };
}

/** Percent chance an attack roll lands: a natural 1 never does, `critRange` and up always. */
export function chanceToHit(
  toHit: number,
  ac: number,
  { advantage, disadvantage }: AdvState = {},
  critRange = 20,
): number {
  const once = (21 - Math.max(2, Math.min(critRange, ac - toHit))) / 20;
  if (!!advantage === !!disadvantage) return Math.round(once * 100);
  return Math.round((advantage ? 1 - (1 - once) ** 2 : once ** 2) * 100);
}

function runAttack(
  enc: GridEncounter,
  attackerId: string,
  targetId: string,
  shape: AttackShape,
  log: CombatLog,
  extra?: AdvState,
  hooks?: ReactionHooks,
): CombatEvent {
  const attackerSlot = enc.slot(attackerId)!;
  const targetSlot = enc.slot(targetId)!;
  const [, longRange] = shape.rangeFeet;

  // Range/reach gating: past the weapon's long range, or with no line of sight, is an auto-miss.
  if (!enc.canReach(attackerId, targetId, longRange)) {
    const ev: CombatEvent = {
      kind: 'attack',
      attacker: shape.attackerName,
      target: targetSlot.id,
      weapon: shape.weapon,
      natural: 0,
      total: 0,
      targetAC: 0,
      outcome: 'miss',
      damage: 0,
      damageType: shape.damageType,
      mode: 'normal',
    };
    log.push(ev);
    return ev;
  }
  const sized = sizeUp(enc, attackerId, targetId, shape, extra);
  const { withinMelee, autoCrit, cover, above } = sized;
  // Reaction window: attack-declared — Fighting Style: Protection imposes disadvantage here.
  let reactionAdv: AdvState = {};
  if (hooks) {
    for (const o of hooks.onAttackDeclared({
      kind: 'attack-declared',
      attackerId,
      defenderId: targetId,
      profileName: shape.weapon,
    })) {
      if (o.kind === 'attackMode') {
        reactionAdv = o.mode === 'disadvantage' ? { disadvantage: true } : { advantage: true };
      }
    }
  }
  const { advantage, disadvantage } = mergeAdvDis(sized.adv, reactionAdv);
  let { targetAC } = sized;
  const critRange = shape.critRange ?? 20;
  const wouldHit = (r: {
    chosen: number;
    isCriticalMiss: boolean;
    isCriticalHit: boolean;
    total: number;
  }) =>
    r.chosen >= critRange
      ? !r.isCriticalMiss
      : r.isCriticalHit || (!r.isCriticalMiss && r.total >= targetAC);
  const toHit = shape.toHit + above;
  let roll = rollD20({ modifier: toHit, advantage, disadvantage });
  // Halfling Luck / Heroic Inspiration: PC attacker rerolls a natural 1 or a miss.
  if (attackerSlot.ref instanceof Character) {
    roll = attackerSlot.ref.applyLuck(roll, { failed: !wouldHit(roll) });
  }
  const rolledCrit = roll.chosen >= critRange && !roll.isCriticalMiss;
  let isCrit = rolledCrit || (autoCrit && withinMelee && !roll.isCriticalMiss);
  let hit = rolledCrit || roll.isCriticalHit || (!roll.isCriticalMiss && roll.total >= targetAC);

  // Reaction window: attack-hit — Shield (+5 AC / negate the hit), Cutting Words (-die to the
  // roll). One re-evaluation of hit/crit against the adjusted numbers (R9), guarded so a
  // reaction can never re-trigger this window.
  if (hooks && hit) {
    let recompute = false;
    let effTotal = roll.total;
    for (const o of hooks.onAttackHit({
      kind: 'attack-hit',
      attackerId,
      defenderId: targetId,
      natural: roll.chosen,
      total: roll.total,
      targetAC,
    })) {
      if (o.kind === 'negateHit') {
        hit = false;
        isCrit = false;
        recompute = false;
        break;
      }
      if (o.kind === 'acBonus') {
        targetAC += o.amount;
        recompute = true;
      } else if (o.kind === 'rollDelta') {
        effTotal -= Math.max(0, rollNotation(o.dice).total);
        recompute = true;
      }
    }
    if (recompute) {
      // A natural crit still lands; Shield/Cutting Words only turn an ordinary hit into a miss.
      isCrit = rolledCrit || (autoCrit && withinMelee && !roll.isCriticalMiss);
      hit = rolledCrit || roll.isCriticalHit || (!roll.isCriticalMiss && effTotal >= targetAC);
    }
  }

  let damage = 0;
  /** Where in the log the blow landed, once it has. */
  let landed: number | undefined;
  let outcome: 'hit' | 'miss' | 'crit' | 'critical-miss';
  if (roll.isCriticalMiss) outcome = 'critical-miss';
  else if (!hit) outcome = 'miss';
  else outcome = isCrit ? 'crit' : 'hit';

  if (hit) {
    // A hit on a downed PC spends death-save failures instead of dealing damage: two within
    // melee reach (an automatic crit / coup de grace), one from range. Pre-fix a ranged hit
    // on a 0-HP PC fell through to takeDamage and did nothing at all.
    if (targetSlot.ref instanceof Character && targetSlot.ref.isUnconscious()) {
      const c = targetSlot.ref;
      landed = log.events.length;
      c.deathSaveFailures = Math.min(c.deathSaveFailures + (withinMelee ? 2 : 1), 3);
      log.push({
        kind: 'death-save',
        who: c.name,
        natural: 0,
        result: 'failure',
        successes: c.deathSaveSuccesses,
        failures: c.deathSaveFailures,
      });
      if (c.deathSaveFailures >= 3) log.push({ kind: 'dead', who: c.name });
    } else {
      const dmgRoll = rollDamage(shape.damageDice, isCrit);
      // Great Weapon Fighting: reroll each individual 1 or 2, keeping the new roll even if
      // it's also a 1 or 2 (unlike Savage Attacker's roll-twice-keep-higher below, this
      // mutates the dice actually rolled, not a second independent roll).
      if (shape.greatWeaponFighting && shape.weaponDieSides) {
        for (let i = 0; i < dmgRoll.rolls.length; i++) {
          if (dmgRoll.rolls[i] <= 2) dmgRoll.rolls[i] = rollDie(shape.weaponDieSides);
        }
        dmgRoll.total =
          dmgRoll.rolls.reduce((sum, r) => sum + r, 0) + dmgRoll.modifier + dmgRoll.flatBonus;
      }
      damage = Math.max(0, dmgRoll.total);
      if (shape.savageAttacker) {
        // Roll the weapon dice a second time and keep the better total. Approximated as
        // once per attack rather than strictly once per turn.
        damage = Math.max(damage, Math.max(0, rollDamage(shape.damageDice, isCrit).total));
      }
      if (shape.bonusDamageDice) {
        damage += Math.max(0, rollDamage(shape.bonusDamageDice, isCrit).total);
      }
      // Goliath Giant Ancestry rider: fires on a damaging hit while "Giant's Might" has a charge.
      if (shape.giantBoon && damage > 0 && attackerSlot.ref instanceof Character) {
        if (attackerSlot.ref.useResource("Giant's Might")) {
          if (shape.giantBoon === 'fire') damage += Math.max(0, rollDamage('1d10').total);
          else if (shape.giantBoon === 'frost') damage += Math.max(0, rollDamage('1d6').total);
          else if (shape.giantBoon === 'hill') {
            // Route through applyCondition so a Prone-immune target (e.g. an ooze) is respected.
            applyCondition(enc, targetId, 'Prone', log);
          }
        }
      }
      if (shape.damageScale !== undefined) {
        damage = Math.max(1, Math.round(damage * shape.damageScale));
      }
      if (targetSlot.ref instanceof Character) {
        // Barbarian Rage: resistance to bludgeoning/piercing/slashing.
        if (
          targetSlot.ref.hasCondition('Raging') &&
          ['bludgeoning', 'piercing', 'slashing'].includes(shape.damageType)
        ) {
          damage = Math.floor(damage / 2);
        }
        // Species / feat damage resistance (Dwarven Resilience, Fiendish Legacy, …).
        if (targetSlot.ref.resistsDamageType(shape.damageType)) {
          damage = Math.floor(damage / 2);
        }
        for (const x of shape.extraDamage ?? []) {
          const extra = Math.round(rollDamage(x.dice, isCrit).total * (shape.damageScale ?? 1));
          damage += targetSlot.ref.resistsDamageType(x.type) ? Math.floor(extra / 2) : extra;
        }
        // Reaction window: damage-pending — Uncanny Dodge / Stone's Endurance may reduce it.
        if (hooks) {
          for (const o of hooks.onDamagePending({
            kind: 'damage-pending',
            sourceId: attackerId,
            targetId,
            amount: damage,
            damageType: shape.damageType,
          })) {
            if (o.kind === 'damageAmount') damage = Math.max(0, Math.floor(o.amount));
          }
        }
        const before = targetSlot.ref.hp;
        landed = log.events.length;
        targetSlot.ref.takeDamage(damage);
        // Weapon damage triggers a concentration check just like spell damage does.
        concentrationCheckOnDamage(targetSlot.ref, damage, log);
        if (before > 0 && targetSlot.ref.hp === 0) {
          log.push({ kind: 'downed', who: targetSlot.ref.name });
          // Massive damage (overkill >= HP max) is instant death — no death saves to roll.
          if (targetSlot.ref.isDead()) log.push({ kind: 'dead', who: targetSlot.ref.name });
        }
        // Reaction window: damage-taken — Hellish Rebuke / Storm's Thunder / retaliation auras.
        // Retaliation packets are queued on the resolver; the session drains them after the
        // triggering attack fully unwinds (never recursively here).
        if (hooks && damage > 0) {
          hooks.onDamageTaken({
            kind: 'damage-taken',
            sourceId: attackerId,
            targetId,
            amount: damage,
            damageType: shape.damageType,
          });
        }
      } else {
        const mon = targetSlot.ref as Monster;
        // Honour the monster's damage resistance / immunity / vulnerability (parsed from the
        // stat block but, before this, never applied).
        damage = Math.floor(damage * mon.damageMultiplier(shape.damageType));
        landed = log.events.length;
        mon.takeDamage(damage, shape.damageType);
        if (mon.isDown()) log.push({ kind: 'defeated', who: mon.name, xp: mon.xp });
      }
      // Paladin Divine Smite: expend a spell slot on a confirmed hit for bonus radiant damage.
      // Slot consumption lives here (not before the roll) so a chosen-but-missed Smite costs
      // nothing -- SRD timing is "when you hit", decided after the attack roll.
      if (
        shape.smiteSlotLevel &&
        attackerSlot.ref instanceof Character &&
        attackerSlot.ref.expendSlot(shape.smiteSlotLevel)
      ) {
        const targetType =
          targetSlot.ref instanceof Monster ? targetSlot.ref.block.type?.toLowerCase() : undefined;
        const dice = smiteDiceCount(shape.smiteSlotLevel, targetType);
        const smiteDamage = Math.max(0, rollDamage(`${dice}d8`, isCrit).total);
        damage += smiteDamage;
        if (targetSlot.ref instanceof Character) targetSlot.ref.takeDamage(smiteDamage);
        else {
          const mon = targetSlot.ref as Monster;
          const standing = !mon.isDown();
          mon.takeDamage(smiteDamage);
          if (standing && mon.isDown()) log.push({ kind: 'defeated', who: mon.name, xp: mon.xp });
        }
        // No separate log entry: the smite dice are already folded into `damage` above, so the
        // 'attack' event pushed below reports the combined total. A standalone entry would need
        // to misuse the 'save' event shape (no real DC/roll exists for a smite), which renders
        // as a malformed line in the UI log.
      }
      // Monk Stunning Strike: a melee hit can spend 1 Focus Point to force a CON save or stun.
      // Lives here (not caller-supplied like sneakDice) so it fires from both the interactive
      // CombatSession and the auto-resolve turnLoop, which calls resolvePcAttack with no opts.
      if (
        !shape.ranged &&
        attackerSlot.ref instanceof Character &&
        attackerSlot.ref.characterClass === 'Monk' &&
        featureState(attackerSlot.ref).stunningStrike &&
        !(targetSlot.ref instanceof Character && targetSlot.ref.isUnconscious()) &&
        !(targetSlot.ref instanceof Monster && targetSlot.ref.isDown()) &&
        attackerSlot.ref.useResource('Focus Points')
      ) {
        const dc = 8 + attackerSlot.ref.proficiencyBonus + attackerSlot.ref.abilityModifier('wis');
        const save = targetSave(targetSlot.ref, 'con', dc);
        if (!save.success) {
          log.push({
            kind: 'save',
            who: targetSlot.ref.name,
            ability: 'con',
            dc,
            natural: save.natural,
            total: save.total,
            success: false,
            effect: 'Stunning Strike',
          });
          // applyCondition honours a monster's condition immunities (Stunned-immune
          // constructs/undead) and emits its own applied / immune `condition` event.
          applyCondition(enc, targetId, 'Stunned', log, { roundsRemaining: 1 });
        } else {
          log.push({
            kind: 'save',
            who: targetSlot.ref.name,
            ability: 'con',
            dc,
            natural: save.natural,
            total: save.total,
            success: true,
            effect: 'Stunning Strike (resisted)',
          });
        }
      }
    }
  }

  const ev: CombatEvent = {
    kind: 'attack',
    attacker: shape.attackerName,
    target: targetSlot.id,
    weapon: shape.weapon,
    natural: roll.chosen,
    total: roll.total,
    targetAC,
    outcome,
    damage,
    damageType: shape.damageType,
    mode: roll.mode,
    ...(cover === 'none' ? {} : { cover }),
    ...(above ? { highGround: true } : {}),
  };
  // The blow comes before what it caused, so the log (and the 3D board) tell it in order.
  log.events.splice(landed ?? log.events.length, 0, ev);
  return ev;
}

/**
 * Resolve a PC's primary-weapon attack. Applies Fighting Style (Archery +2 to hit, Dueling +2
 * damage with a one-handed melee weapon), Champion crit range, and an optional Sneak Attack
 * rider (`sneakDice`, e.g. "3d6") when the caller has established the once-per-turn condition.
 */
/**
 * Divine Smite's radiant dice: 2d8 at a 1st-level slot, +1d8 per slot level above 1st (capped
 * at 5d8 from slot scaling), plus a separate +1d8 if the target is a fiend or undead (not
 * subject to the 5d8 cap, per SRD).
 */
export function smiteDiceCount(slotLevel: number, targetType?: string): number {
  let dice = Math.min(2 + (slotLevel - 1), 5);
  if (targetType === 'fiend' || targetType === 'undead') dice += 1;
  return dice;
}

/** The Goliath rider `kind` from a `Giant Ancestry: <boon>` trait, or undefined. */
function giantBoonOf(pc: Character): 'fire' | 'frost' | 'hill' | undefined {
  const name = pc.traits.find((t) => t.name.startsWith('Giant Ancestry: '))?.name ?? '';
  if (name.includes("Fire's Burn")) return 'fire';
  if (name.includes("Frost's Chill")) return 'frost';
  if (name.includes("Hill's Tumble")) return 'hill';
  return undefined;
}

/** A PC's flat numbers with a weapon, before anything that is spent or rolled. */
function pcSwing(pc: Character, weapon: ResolvedWeapon, damageBonus = 0) {
  const { stats } = weapon;
  const feat = featureState(pc);
  const abilityMod = pc.abilityModifier(weapon.ability);
  const archery = stats.ranged && feat.fightingStyle === 'archery' ? 2 : 0;
  const oneHandedMelee = !stats.ranged && !stats.versatile && !stats.twoHanded;
  const dueling = feat.fightingStyle === 'dueling' && oneHandedMelee ? 2 : 0;
  const rage = !stats.ranged && pc.hasCondition('Raging') ? feat.rageDamage : 0;
  return {
    toHit: abilityMod + pc.proficiencyBonus + pc.equipmentAttackBonus() + archery,
    damageDice: withMod(
      weapon.dice,
      abilityMod + pc.equipmentDamageBonus() + dueling + rage + damageBonus,
    ),
  };
}

/** What a swing at `targetId` is worth as things stand, to show before it is chosen.
 * shortcut: leaves out luck, a held Bardic Inspiration die and enemy reactions; add them if the
 * number shown ever drives a decision they would change. */
export function sizeUpPcAttack(
  enc: GridEncounter,
  pcId: string,
  targetId: string,
  weapon: ResolvedWeapon,
  bonus: AdvState & { toHitBonus?: number; damageBonus?: number },
): { hitPct: number; damageDice: string } {
  const pc = enc.slot(pcId)!.ref as Character;
  const { toHit, damageDice } = pcSwing(pc, weapon, bonus.damageBonus);
  const shape = {
    ranged: !!weapon.stats.ranged,
    rangeFeet: weaponRange(weapon.stats),
    attackerConds: pc.conditions,
  };
  const { above, targetAC, adv } = sizeUp(enc, pcId, targetId, shape, bonus);
  const total = toHit + (bonus.toHitBonus ?? 0) + above;
  return { hitPct: chanceToHit(total, targetAC, adv, featureState(pc).critRange), damageDice };
}

export function resolvePcAttack(
  enc: GridEncounter,
  pcId: string,
  targetId: string,
  log: CombatLog,
  opts?: AdvState & {
    sneakDice?: string;
    weapon?: ResolvedWeapon;
    smiteSlotLevel?: number;
    toHitBonus?: number;
    damageBonus?: number;
    hooks?: ReactionHooks;
  },
): CombatEvent {
  const pc = enc.slot(pcId)!.ref as Character;
  const weapon = opts?.weapon ?? resolvePrimaryWeapon(pc);
  const feat = featureState(pc);
  const swing = pcSwing(pc, weapon, opts?.damageBonus);
  // Bard Bardic Inspiration: an unspent die on this attacker is consumed on their own attack
  // roll, whichever character granted it.
  const inspiration = pc.consumeBardicInspiration();
  // Great Weapon Fighting: automatic, no scarce resource -- gated on the build (fighting
  // style) and the weapon actually being wielded two-handed this swing.
  const greatWeaponFighting =
    !weapon.stats.ranged && feat.fightingStyle === 'great-weapon' && weapon.wieldedTwoHanded;

  const toHit = swing.toHit + inspiration + (opts?.toHitBonus ?? 0);

  // Ranger Hunter — Hunter's Prey (Colossus Slayer): +1d8 against a creature already below its
  // HP maximum. Approximated as once per attack (like Savage Attacker), not strictly per turn.
  // A Rogue can't be a Hunter, so this never competes with Sneak Attack for `bonusDamageDice`.
  const targetRef = enc.slot(targetId)?.ref;
  const targetHurt =
    !!targetRef &&
    (targetRef instanceof Character
      ? targetRef.hp < targetRef.maxHP
      : targetRef.hp < (targetRef as Monster).maxHp);
  const hunterPrey = pc.subclass === 'Hunter' && targetHurt ? '1d8' : undefined;

  return runAttack(
    enc,
    pcId,
    targetId,
    {
      attackerName: pc.name,
      weapon: weapon.stats.name,
      toHit,
      damageDice: swing.damageDice,
      damageType: weapon.stats.type,
      ranged: !!weapon.stats.ranged,
      rangeFeet: weaponRange(weapon.stats),
      attackerConds: pc.conditions,
      critRange: feat.critRange,
      bonusDamageDice: opts?.sneakDice ?? hunterPrey,
      savageAttacker: (pc.feats ?? []).includes('Savage Attacker'),
      giantBoon: giantBoonOf(pc),
      smiteSlotLevel: opts?.smiteSlotLevel,
      greatWeaponFighting,
      weaponDieSides: greatWeaponFighting ? parseNotation(weapon.dice).sides : undefined,
    },
    log,
    opts,
    opts?.hooks,
  );
}

/**
 * Dragonborn Breath Weapon: replaces an attack. Every enemy caught in a 15-ft cone aimed at
 * `aim` makes a Dex save vs `8 + CON + PB`; `Nd10` of the Draconic Ancestry damage type
 * (N = 1/2/3/4 at levels 1/5/11/17), halved on a success. Spends one "Breath Weapon" charge.
 * No-op without a charge.
 */
export function resolveBreathWeapon(
  enc: GridEncounter,
  pcId: string,
  aim: Coord,
  log: CombatLog,
): void {
  const pc = enc.slot(pcId)!.ref as Character;
  if (!pc.useResource('Breath Weapon')) return;

  const level = pc.level ?? 1;
  const n = level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
  const dc = 8 + pc.abilityModifier('con') + pc.proficiencyBonus;
  const colour = (
    pc.traits.find((t) => t.name.startsWith('Draconic Ancestry: '))?.name ?? ''
  ).split(': ')[1];
  const type = DRACONIC_ANCESTORS[colour] ?? 'fire';
  const squares = templateSquares({ shape: 'cone', lengthFt: 15 }, enc.posOf(pcId), aim, {
    width: enc.battlefield.width,
    height: enc.battlefield.height,
  });
  const cone = new Set(squares.map((c) => `${c.x},${c.y}`));
  const caught = enc
    .enemiesOf(pcId)
    .filter((e) => enc.cellsOf(e.id).some((c) => cone.has(`${c.x},${c.y}`)));
  log.push({
    kind: 'cast',
    caster: pc.name,
    name: 'Breath Weapon',
    spell: false,
    form: 'cone',
    area: { origin: enc.posOf(pcId), squares },
    targets: caught.map((e) => e.id),
    damageType: type,
  });

  for (const e of caught) {
    const ref = enc.slot(e.id)?.ref;
    if (!(ref instanceof Monster)) continue;
    const save = ref.savingThrow('dex', dc);
    let dmg = Math.max(0, rollDamage(`${n}d10`).total);
    if (save.success) dmg = Math.floor(dmg / 2);
    ref.takeDamage(dmg);
    log.push({
      kind: 'save',
      who: ref.name,
      ability: 'dex',
      dc,
      natural: save.natural,
      total: save.total,
      success: save.success,
      effect: `Breath Weapon (${dmg} ${type})`,
    });
    if (ref.isDown()) log.push({ kind: 'defeated', who: ref.name, xp: ref.xp });
  }
}

/** Resolve one of a monster's attack profiles against a target. */
export function resolveMonsterAttack(
  enc: GridEncounter,
  monId: string,
  targetId: string,
  profile: AttackProfile,
  log: CombatLog,
  opts?: AdvState & { hooks?: ReactionHooks },
): CombatEvent {
  const mon = enc.slot(monId)!.ref as Monster;
  return runAttack(
    enc,
    monId,
    targetId,
    {
      attackerName: mon.name,
      weapon: profile.name,
      toHit: profile.toHit,
      damageDice: profile.damageDice,
      damageType: profile.damageType,
      ranged: profile.ranged,
      rangeFeet: profile.rangeFeet,
      attackerConds: mon.conditions,
      extraDamage: profile.extraDamage,
      damageScale: TUNING.MONSTER_DAMAGE_SCALE * mon.damageMult,
    },
    log,
    opts,
    opts?.hooks,
  );
}
