/**
 * Interactive, per-turn combat. Wraps a GridEncounter and steps through initiative: on a PC's
 * turn it exposes the legal choices (attack / cast / move / dodge / dash / disengage / end turn),
 * `act()` resolves one, and `endTurn()` advances — auto-running monster turns and downed-PC
 * death saves until it is a conscious PC's turn again or combat ends.
 *
 * The old `runAutoEncounter` remains for headless tests and the "auto-resolve" convenience.
 *
 * @module game/combat/CombatSession
 */

import { Character } from '../../engine/character';
import { parseNotation, rollDamage, rollNotation } from '../../engine/dice';
import { TUNING } from '../config/tuning';
import type { GridEncounter, GridSlot } from './GridEncounter';
import { Monster, type AttackProfile } from './Monster';
import { CombatLog, type CombatEvent } from './events';
import {
  resolveBreathWeapon,
  resolveMonsterAttack,
  resolvePcAttack,
  sizeUpPcAttack,
} from './resolveAttack';
import { ReactionResolver, makeReactionHooks, type ReactionHooks } from './reactions';
import { aoePlacement, resolveSpell, spellHitChance, spellSaveDC, targetSave } from './resolveSpell';
import { fallDice, resolveFall, resolveHazard } from './resolveHazard';
import { applyCondition, healTarget } from './spellDamage';
import { resolveDeathSaveTurn } from './deathSaves';
import {
  chebyshev,
  chebyshevFeet,
  ckey,
  pathCostFt,
  templateSquares,
  type Coord,
  type Template,
} from './grid';
import { halfCoverAt, heightAt, isWallAt } from './battlefield';
import { burstCells, planSpecial, repeatSaves, resolveSaveEffect, type SpecialPlan } from './resolveSpecial';
import { consumeFromParty } from '../loot/consumables';
import { MAGIC_ITEMS } from '../loot/magicItems';
import { resolveWeapons, resolveUnarmedStrike, weaponRange } from './weapons';
import type { Spellbook } from './spellbook';
import { diceForCast, type SpellEffect } from '../../data/spellParser';
import { featureState } from '../progression/classFeatures';

/**
 * One square the acting PC can move to this turn, enriched for the tactical overlay: the shortest
 * `path` to it (first entry is the PC's current square), its running `costFt` (difficult terrain
 * counts double), whether that shortest path `provokes` an opportunity attack, and `provokeSteps`
 * — the indices into `path` where a provoke happens, so the UI can tint the hovered route
 * step-by-step. The UI renders from these without calling the combat engine.
 */
export interface ReachableSquare {
  pos: Coord;
  costFt: number;
  path: Coord[];
  provokes: boolean;
  provokeSteps: number[];
}

/** `bonus` marks a choice that spends the turn's bonus action and leaves the action alone. */
export type CombatChoice = { bonus?: boolean } & (
  | {
      kind: 'attack';
      targetId: string;
      /** Which weapon this swing uses — lets a bow-carrier pick ranged over their melee weapon. */
      weaponName: string;
      ranged: boolean;
      label: string;
      preview?: string;
      /** Percent chance to land, as things stand. */
      hitPct?: number;
      /** Paladin Divine Smite: the slot level to spend if this swing lands. The slot is only
       *  expended on a confirmed hit (see resolveAttack.ts), so choosing this and missing costs
       *  nothing. */
      smiteSlotLevel?: number;
    }
  | {
      kind: 'cast';
      spellSlug: string;
      slotLevel: number;
      targetIds: string[];
      label: string;
      /** 'support' = heal/buff (ally-facing); 'attack' = damage/save (enemy-facing). */
      castKind: 'support' | 'attack';
      /** Short "2d10 fire" / "1d8 healing" hint for the UI; absent for a no-dice spell. */
      preview?: string;
      /** Percent chance a spell attack lands on its one target. Absent when nothing is rolled to hit. */
      hitPct?: number;
      /** For a templated (area) spell: the picked square — blast centre for a sphere/cube, aim
       *  point for a cone/line. Absent for single/multi-target casts. */
      origin?: Coord;
      /** Every square the area template covers, for a grid preview. Templated casts only. */
      zone?: Coord[];
    }
  /** Offered once when the actor still has movement; the UI turns `reachable` into clickable
   *  squares and dispatches the chosen square back as a `moveTo`. Each entry carries what the
   *  tactical overlay needs to draw the route before it is committed — see {@link ReachableSquare}. */
  | { kind: 'move'; label: string; reachable: ReachableSquare[]; feetLeft: number }
  /** The resolved move: walk `path` (its last square is `dest`). Synthesised by the UI or `suggest`. */
  | { kind: 'moveTo'; dest: Coord; path: Coord[]; label: string }
  | { kind: 'dodge'; label: string }
  | { kind: 'dash'; label: string }
  | { kind: 'disengage'; label: string }
  | { kind: 'rage'; label: string }
  | { kind: 'secondWind'; label: string }
  | { kind: 'breathWeapon'; aim: Coord; label: string; zone?: Coord[] }
  | { kind: 'healKit'; targetId: string; label: string }
  | { kind: 'bardicInspiration'; targetId: string; label: string }
  | { kind: 'divineSpark'; targetId: string; heal: boolean; label: string }
  | { kind: 'flurryOfBlows'; targetId: string; label: string }
  /** Fighter: take the action again this turn. */
  | { kind: 'actionSurge'; label: string }
  /** Drink (or pour into an adjacent ally) a healing potion from anyone's pack. */
  | { kind: 'potion'; targetId: string; itemName: string; label: string; preview?: string }
  /** Replaces one attack: a failed save moves the target 5 ft away or knocks it prone. */
  | { kind: 'shove'; targetId: string; push: boolean; label: string; preview?: string }
  /** Heirloom: trade squares with an adjacent ally, free. */
  | { kind: 'reposition'; targetId: string; label: string }
  /** Heirloom: get back a level 1 slot, a Focus Point or a Rage. */
  | { kind: 'battery'; label: string }
  | { kind: 'endTurn'; label: string }
);

/**
 * A read-only preview of what a monster would do if its turn came right now — the same
 * lowest-HP-first targeting `runMonsterTurn` uses, without resolving anything. Recomputed live
 * off the current board, so it tracks reality as the party's HP/position changes turn to turn
 * (the same "recompute after every action" approximation Slay the Spire's intent icons use).
 */
export interface MonsterIntent {
  monsterId: string;
  /** Predicted target, or null if the monster has no usable attack action at all. */
  targetId: string | null;
  /** How many attacks it will make (multiattack), 0 if it has no attack action. */
  attacks: number;
  /** Predicted total damage range across all its attacks this turn. */
  dmgLo: number;
  dmgHi: number;
  ranged: boolean;
  /** True if it will move before it attacks: to get in range, or to `highGround`. */
  willMove: boolean;
  /** The move is a climb to shoot from above, not an advance. */
  highGround?: boolean;
  /** The save-based action it will take instead of (or, when `free`, before) attacking. */
  special?: {
    name: string;
    zone: Coord[];
    targetIds: string[];
    ability: string;
    dc: number;
    condition?: string;
    free: boolean;
  };
  /** A recharging area attack that is ready but has no worthwhile target yet. */
  charged?: string;
}

/** Result of a live AoE aim query (see {@link CombatSession.aoePreview}). */
export interface AimPreview {
  /** Whether the resolver's checks pass (range for a placed blast; line of sight). */
  legal: boolean;
  reason?: string;
  /** Squares the template covers from the aim point, clamped to the board. */
  zone: Coord[];
  /** Ids of every combatant (enemy or ally) the zone currently catches. */
  caughtIds: string[];
}

export interface TurnState {
  actorId: string;
  isPC: boolean;
  round: number;
  /** The action for the turn has been spent (attack / cast / dodge / dash / disengage). */
  hasActed: boolean;
  /** Weapon attacks still available this turn (1 + Extra Attack). */
  attacksLeft: number;
  /** Feet of movement left this turn. */
  feetLeft: number;
  dodging: boolean;
  /** Sneak Attack already applied this turn. */
  sneakUsed: boolean;
  /** The Attack action specifically (not just any action) has been taken this turn -- gates
   *  Flurry of Blows, which is offered after attacking, not after any other action. */
  tookAttackAction: boolean;
  /** Flurry of Blows already used this turn. */
  flurryUsed: boolean;
  /** The bonus action has been spent. */
  bonusUsed: boolean;
  /** A spell slot has been spent this turn; only cantrips remain castable. */
  slotCast: boolean;
  /** Action Surge already used this turn. */
  surged: boolean;
}

/** Heirlooms with a limited number of uses per run. */
export type HeirloomCharge = 'gambit' | 'reposition' | 'battery' | 'fate';
export type HeirloomCharges = Record<HeirloomCharge, number>;

export interface CombatOptions {
  spellbook?: Spellbook;
  /** Blessing-driven start-of-combat effects applied once to every living PC. */
  startOfCombat?: {
    /** Temp HP granted per character level (e.g. Dawn's Succor grants `level`). */
    tempHpPerLevel?: number;
    /** Grants Heroic Inspiration (one free reroll) — Fortune's Favor. */
    freeRerolls?: number;
  };
  /** Equipped-item combat auras (see game/loot/magicItems aura* fields). Recomputed from the
   * party's gear each fight — never serialized. */
  aura?: {
    /** Each conscious PC mends this at the start of every round (Everburning Censer). */
    regenPerRound?: number;
    /** +this to every PC's attack rolls during round 1 (Banner of the Vanguard). */
    attackBonusRound1?: number;
  };
  /** Shrine of the Fallen: the first N PCs to drop this fight auto-stabilize instead of rolling
   * death saves. `autoStabilizeUsed()` reports how many were spent. */
  autoStabilizeCharges?: number;
  /** Active budget-exempt reaction auras from blessings/items (e.g. 'lightning-retaliation'). */
  reactionAuras?: string[];
  /** Heirloom ids carried this run (see `game/meta/heirlooms`). */
  heirlooms?: string[];
  /** Shared with the run and mutated in place, so a use here is spent for the whole run. */
  charges?: HeirloomCharges;
}

/** Synthetic trait carrying a party aura's round-1 attack bonus; stripped once round 2 opens. */
const VANGUARD_TRAIT = 'Vanguard';

export class CombatSession {
  readonly enc: GridEncounter;
  readonly log = new CombatLog();
  private book?: Spellbook;
  private turn: TurnState;
  private dodgers = new Set<string>();
  private stabilized = new Set<string>();
  /** Per-round reaction budget: creature slot id → its one reaction is spent until its next turn. */
  private reactionSpent = new Set<string>();
  private reactions!: ReactionResolver;
  private hooks!: ReactionHooks;
  /** PC name → the round in which they last rolled a death save, so each rolls at most once per round. */
  private deathSaveRound = new Map<string, number>();
  private lastRound = 0;
  private aura?: CombatOptions['aura'];
  private autoStabilizeLeft = 0;
  private autoStabilizeSpent = 0;
  private pcRangedOrSpell = false;
  /** Combatants currently Poisoned by a noxious-gas hazard — cleared when they leave the gas. */
  private gasPoisoned = new Set<string>();
  /** Out-of-turn actions the boss has left before its next turn. */
  private legendaryLeft = 0;
  private enraged = false;
  private heirlooms: ReadonlySet<string>;
  private charges: HeirloomCharges;
  /** Quick-Draw Belt: this fight's free potion is still in it. */
  private freePotion: boolean;
  /** Volatile elites that have already gone off. */
  private burst = new Set<string>();

  /** How many Shrine-of-the-Fallen charges this fight consumed. */
  autoStabilizeUsed(): number {
    return this.autoStabilizeSpent;
  }

  /** True if any PC cast a spell, used a breath weapon, or made a ranged attack —
   * i.e. the party did not fight in melee only. Read by an Oath Stone "melee only" oath. */
  pcUsedRangedOrSpell(): boolean {
    return this.pcRangedOrSpell;
  }

  constructor(enc: GridEncounter, opts: CombatOptions = {}) {
    this.enc = enc;
    this.book = opts.spellbook;
    this.aura = opts.aura;
    this.heirlooms = new Set(opts.heirlooms ?? []);
    this.charges = opts.charges ?? { gambit: 0, reposition: 0, battery: 0, fate: 0 };
    this.freePotion = this.heirlooms.has('quick-draw');
    this.autoStabilizeLeft = opts.autoStabilizeCharges ?? 0;
    this.reactions = new ReactionResolver({
      enc: this.enc,
      log: this.log,
      reactionSpent: this.reactionSpent,
      book: this.book,
      activeAuras: new Set(opts.reactionAuras ?? []),
    });
    this.hooks = makeReactionHooks(this.reactions);
    this.legendaryLeft = this.legendaryBudget();
    this.turn = this.beginTurn(enc.currentActorName());
    this.log.push({ kind: 'round', round: enc.round });
    this.log.push({ kind: 'turn', actor: this.turn.actorId, pos: enc.posOf(this.turn.actorId) });
    this.applyStartOfCombat(opts.startOfCombat);
    this.applyAuraStart();
    this.resolveStartOfTurnHazard();
    // If the encounter opens on a monster (or a downed PC), fast-forward to the first live PC turn.
    this.advanceThroughNonPlayers();
  }

  /** Blessing hook: apply once-per-combat boons to every living PC before the first turn. */
  private applyStartOfCombat(soc: CombatOptions['startOfCombat']): void {
    if (!soc) return;
    for (const pc of this.enc.party.members) {
      if (pc.hp <= 0 || pc.isDead()) continue;
      if (soc.tempHpPerLevel) {
        pc.addTempHP((pc.level ?? 1) * soc.tempHpPerLevel, { source: 'Blessing' });
      }
      if (soc.freeRerolls) pc.grantInspiration();
    }
  }

  /** Party-aura round-1 buff: a synthetic +hit trait, stripped when round 2 opens (see `advanceOne`). */
  private applyAuraStart(): void {
    const n = this.aura?.attackBonusRound1 ?? 0;
    if (n <= 0) return;
    for (const pc of this.enc.party.members) {
      if (pc.hp <= 0 || pc.isDead()) continue;
      if (!pc.traits.some((t) => t.name === VANGUARD_TRAIT)) {
        pc.addTrait({ name: VANGUARD_TRAIT, source: 'feat', attackBonus: n });
      }
    }
  }

  private stripVanguard(): void {
    for (const pc of this.enc.party.members) {
      if (pc.traits.some((t) => t.name === VANGUARD_TRAIT)) pc.removeTrait(VANGUARD_TRAIT);
    }
  }

  /* -- queries -- */

  isOver(): boolean {
    return this.enc.outcome() !== 'ongoing';
  }

  outcome(): 'ongoing' | 'party-victory' | 'party-defeat' {
    return this.enc.outcome();
  }

  turnState(): TurnState {
    return { ...this.turn };
  }

  xpEarned(): number {
    return this.enc.xpEarned();
  }

  /** Legal choices for the current PC. Empty when it's not a PC's decision (combat over / mid-monster). */
  choices(): CombatChoice[] {
    if (this.isOver() || !this.turn.isPC) return [];
    const pc = this.enc.slot(this.turn.actorId)!.ref as Character;
    if (pc.isUnconscious() || pc.isDead() || pc.isIncapacitated())
      return [{ kind: 'endTurn', label: 'End turn' }];

    const out: CombatChoice[] = [];
    const actorId = this.turn.actorId;
    const enemies = this.enc.enemiesOf(actorId);
    const canReach = (id: string, rangeFeet: number) => this.enc.canReach(actorId, id, rangeFeet);

    // Weapon attacks: available for the first attack (uses the action) and any Extra Attacks.
    // `attacksLeft` is authoritative — any action that spends the Action (cast / dodge / dash /
    // disengage / breath / heal-kit) zeroes it, so a post-spell weapon swing is no longer offered.
    const canAttack = this.turn.attacksLeft > 0;
    if (canAttack) {
      const { melee, ranged } = resolveWeapons(pc);
      const extraLeft = this.turn.hasActed ? this.turn.attacksLeft : this.turn.attacksLeft - 1;
      const suffix = extraLeft > 0 ? ` [+${extraLeft}]` : '';
      const smiteSlot =
        pc.characterClass === 'Paladin' &&
        featureState(pc).divineSmite &&
        !this.turn.bonusUsed &&
        !this.turn.slotCast
          ? pc.lowestAvailableSlot(1)
          : 0;
      for (const weapon of ranged ? [melee, ranged] : [melee]) {
        const [, longRange] = weaponRange(weapon.stats);
        const isRanged = !!weapon.stats.ranged;
        for (const e of enemies) {
          if (canReach(e.id, longRange)) {
            const { hitPct, damageDice } = sizeUpPcAttack(this.enc, actorId, e.id, weapon, {
              ...this.dodgeMod(e.id),
              ...this.heirloomAttackBonus(actorId, e.id, isRanged),
            });
            const preview = `${damageDice} ${weapon.stats.type}`;
            out.push({
              kind: 'attack',
              targetId: e.id,
              weaponName: weapon.stats.name,
              ranged: isRanged,
              label: `Attack ${e.id} (${weapon.stats.name})${suffix}`,
              preview,
              hitPct,
            });
            // Divine Smite: melee only, and only when a slot is available. A separate choice
            // (not an automatic rider) since it spends a scarce resource the player may want
            // to save for an actual spell.
            if (!isRanged && smiteSlot > 0) {
              out.push({
                kind: 'attack',
                targetId: e.id,
                weaponName: weapon.stats.name,
                ranged: isRanged,
                label: `Attack ${e.id} (${weapon.stats.name}, Smite)${suffix}`,
                preview,
              hitPct,
                smiteSlotLevel: smiteSlot,
              });
            }
          }
        }
      }
    }

    if (canAttack) {
      for (const e of this.enc.adjacentEnemies(actorId)) out.push(...this.shoveChoices(e.id));
    }

    if (!this.turn.bonusUsed) {
      const rage = pc.getResource('Rage');
      if (
        pc.characterClass === 'Barbarian' &&
        !pc.hasCondition('Raging') &&
        (rage?.current ?? 0) > 0
      ) {
        out.push({ kind: 'rage', bonus: true, label: 'Rage' });
      }
      const sw = pc.getResource('Second Wind');
      if (pc.characterClass === 'Fighter' && (sw?.current ?? 0) > 0) {
        out.push({ kind: 'secondWind', bonus: true, label: 'Second Wind (heal)' });
      }
      // Bard Bardic Inspiration: grant a die to any other conscious ally in reach.
      const inspiration = pc.getResource('Bardic Inspiration');
      if (pc.characterClass === 'Bard' && (inspiration?.current ?? 0) > 0) {
        for (const m of this.enc.party.members) {
          if (m.name === pc.name || m.isDead() || m.isUnconscious()) continue;
          if (!canReach(m.name, 60)) continue;
          out.push({
            kind: 'bardicInspiration',
            bonus: true,
            targetId: m.name,
            label: `Bardic Inspiration → ${m.name}`,
          });
        }
      }
      // Rogue Cunning Action / Monk Step of the Wind.
      if (['Rogue', 'Monk'].includes(pc.characterClass ?? '') && (pc.level ?? 1) >= 2) {
        out.push({ kind: 'dash', bonus: true, label: 'Dash (bonus)' });
        if (this.enc.adjacentEnemies(actorId).length > 0) {
          out.push({ kind: 'disengage', bonus: true, label: 'Disengage (bonus)' });
        }
      }
      if (this.charges.battery > 0 && this.batteryTarget(pc)) {
        out.push({
          kind: 'battery',
          bonus: true,
          label: `Arcane Battery (${this.batteryTarget(pc)})`,
        });
      }
    }
    if (!this.turn.bonusUsed || this.freePotion) out.push(...this.potionChoices(pc));
    if (this.charges.reposition > 0) {
      for (const a of this.enc.alliesOf(actorId)) {
        if (!(a.ref instanceof Character) || !this.enc.isAdjacent(actorId, a.id)) continue;
        out.push({ kind: 'reposition', targetId: a.id, label: `Swap places with ${a.id}` });
      }
    }

    const surge = pc.getResource('Action Surge');
    if (this.turn.hasActed && !this.turn.surged && (surge?.current ?? 0) > 0) {
      out.push({ kind: 'actionSurge', label: 'Action Surge (act again)' });
    }

    if (!this.turn.hasActed) {
      const breath = pc.getResource('Breath Weapon');
      const breathTargets = enemies.filter((e) => canReach(e.id, 15));
      if ((breath?.current ?? 0) > 0 && breathTargets.length > 0) {
        // Default the cone at the nearest reachable enemy; the board lets the player re-aim.
        const aimAt = [...breathTargets].sort(
          (a, b) =>
            chebyshev(this.enc.posOf(actorId), a.pos) - chebyshev(this.enc.posOf(actorId), b.pos),
        )[0];
        const zone = templateSquares(
          { shape: 'cone', lengthFt: 15 },
          this.enc.posOf(actorId),
          aimAt.pos,
          {
            width: this.enc.battlefield.width,
            height: this.enc.battlefield.height,
          },
        );
        out.push({ kind: 'breathWeapon', aim: aimAt.pos, zone, label: 'Breath Weapon' });
      }
      // Healer feat: expend a Healer's Kit use to patch a hurt or downed ally in reach.
      const kit = pc.getResource("Healer's Kit");
      if ((kit?.current ?? 0) > 0) {
        for (const m of this.enc.party.members) {
          if (m.isDead()) continue;
          if (m.hp >= m.maxHP && !m.isUnconscious()) continue;
          if (m.name !== pc.name && !canReach(m.name, 5)) continue;
          out.push({ kind: 'healKit', targetId: m.name, label: `Healer's Kit → ${m.name}` });
        }
      }
      // Cleric Channel Divinity: Divine Spark, heal an ally or damage an enemy in reach.
      // Explicit class check -- Paladin shares the same "Channel Divinity" resource name, and
      // Divine Sense (Paladin's own base-class option) has no combat action here.
      const channelDivinity = pc.getResource('Channel Divinity');
      if (pc.characterClass === 'Cleric' && (channelDivinity?.current ?? 0) > 0) {
        for (const m of this.enc.party.members) {
          if (m.isDead()) continue;
          if (m.hp >= m.maxHP && !m.isUnconscious()) continue;
          if (!canReach(m.name, 30)) continue;
          out.push({
            kind: 'divineSpark',
            targetId: m.name,
            heal: true,
            label: `Divine Spark (heal) → ${m.name}`,
          });
        }
        for (const e of enemies) {
          if (!canReach(e.id, 30)) continue;
          out.push({
            kind: 'divineSpark',
            targetId: e.id,
            heal: false,
            label: `Divine Spark (damage) → ${e.id}`,
          });
        }
      }
      out.push({ kind: 'dodge', label: 'Dodge' });
      out.push({ kind: 'dash', label: 'Dash (double move)' });
      if (this.enc.adjacentEnemies(actorId).length > 0) {
        out.push({ kind: 'disengage', label: 'Disengage' });
      }
    }

    // Spells: `castChoices` checks each one's casting time against what is left of the turn.
    out.push(...this.castChoices(pc, enemies));

    // Monk Flurry of Blows: offered *after* the Attack action specifically (not gated by
    // hasActed generally -- a Monk who cast a spell or Dodged instead never gets it), once per
    // turn, while a Focus Point remains. One choice per reachable enemy, same fan-out shape as
    // a plain attack.
    const focusPoints = pc.getResource('Focus Points');
    if (
      pc.characterClass === 'Monk' &&
      this.turn.tookAttackAction &&
      !this.turn.flurryUsed &&
      !this.turn.bonusUsed &&
      (focusPoints?.current ?? 0) > 0
    ) {
      for (const e of enemies) {
        if (!canReach(e.id, 5)) continue;
        out.push({ kind: 'flurryOfBlows', bonus: true, targetId: e.id, label: `Flurry of Blows → ${e.id}` });
      }
    }

    if (this.turn.feetLeft > 0) {
      const disengaged = this.dodgers.has(`disengage:${actorId}`);
      const threatCellsOf = (eid: string) => this.threatCellsOf(eid);
      const reachable: ReachableSquare[] = [
        ...this.enc.reachableSquares(actorId, this.turn.feetLeft).values(),
      ].map((r) => {
        // `provokeSteps` holds indices into `path` (path[0] is the start square, so a provoking
        // step's index is `i + 1`), letting the UI tint the hovered route cell-by-cell directly.
        const steps = this.enc.provokedAlong(actorId, r.path, { disengaged, threatCellsOf });
        const provokeSteps = steps
          .map((s, i) => (s.provokedBy.length > 0 ? i + 1 : -1))
          .filter((i) => i >= 0);
        return {
          pos: r.pos,
          costFt: r.costFt,
          path: r.path,
          provokes: provokeSteps.length > 0,
          provokeSteps,
        };
      });
      if (reachable.length > 0) {
        out.push({ kind: 'move', label: 'Move', reachable, feetLeft: this.turn.feetLeft });
      }
    }

    out.push({ kind: 'endTurn', label: 'End turn' });
    return out;
  }

  /**
   * Per standing enemy, every square it could reach and strike next turn at **full walk speed** —
   * the theoretical danger zone (XCOM's red zone), not the narrower set its current 0-budget AI
   * would actually reach. The union of two envelopes, whichever the enemy's profiles support:
   *
   * - **melee** (`attackProfiles().some(p => !p.ranged)`): the walk-speed reachable set plus the
   *   current footprint, each dilated by melee reach in squares ({@link threatCellsOf}).
   * - **ranged** (`attackProfiles().some(p => p.ranged)`): every square within the longest ranged
   *   `rangeFeet[1]` of the nearest footprint cell with an unobstructed line — no movement ring.
   *
   * Walls and off-board squares are excluded. An incapacitated / down enemy and a profile-less
   * stat block contribute an empty set. `combatView()` flattens each `Coord` to `y * width + x`.
   */
  threatEnvelopes(): Array<{ id: string; squares: Coord[] }> {
    const bf = this.enc.battlefield;
    const out: Array<{ id: string; squares: Coord[] }> = [];

    for (const mon of this.enc.monsters) {
      if (mon.isDown() || mon.hasCondition('Stunned') || mon.hasCondition('Paralyzed')) continue;
      const id = mon.name;
      const profiles = mon.attackProfiles();
      if (profiles.length === 0) {
        out.push({ id, squares: [] });
        continue;
      }
      const footprint = this.enc.cellsOf(id);
      if (footprint.length === 0) {
        // A standing enemy with no cells (unplaced / shoved off-board) has no envelope; guard
        // before the Math.min(...[]) / Math.max(...[]) in the range-box math below.
        out.push({ id, squares: [] });
        continue;
      }
      const nearestFootprint = (c: Coord): [Coord, number] => {
        let best = footprint[0];
        let bestD = Infinity;
        for (const fc of footprint) {
          const d = chebyshev(fc, c);
          if (d < bestD) {
            bestD = d;
            best = fc;
          }
        }
        return [best, bestD];
      };

      const seen = new Set<string>();
      const squares: Coord[] = [];
      const add = (c: Coord) => {
        // `isWallAt` reads out-of-bounds as a wall, so it also bounds-checks.
        if (isWallAt(bf, c)) return;
        const k = ckey(c);
        if (seen.has(k)) return;
        seen.add(k);
        squares.push(c);
      };

      // Melee: walk-speed reach + footprint, dilated by threatCellsOf.
      if (profiles.some((p) => !p.ranged)) {
        const reach = this.threatCellsOf(id);
        const reachableNow = this.enc.reachableSquares(id, this.enc.moveBudgetFt(id));
        const anchors: Array<{ at: Coord; ground: number }> = [
          ...footprint.map((at) => ({ at, ground: this.enc.groundOf(id) })),
          ...[...reachableNow.values()].map((r) => ({
            at: r.pos,
            ground: this.enc.groundAt(r.pos, mon.footprint),
          })),
        ];
        for (const { at, ground } of anchors) {
          for (let dy = -reach; dy <= reach; dy++) {
            for (let dx = -reach; dx <= reach; dx++) {
              const c = { x: at.x + dx, y: at.y + dy };
              if (this.enc.heightGap(ground, mon.footprint, heightAt(bf, c), 1) <= reach) add(c);
            }
          }
        }
      }

      // Ranged: LoS-limited range footprint from the nearest footprint cell, no movement ring.
      // The scan is bounded to the range box around the footprint — cells outside it always fail
      // the `d * 5 > maxRangeFt` guard anyway.
      const ranged = profiles.filter((p) => p.ranged);
      if (ranged.length > 0) {
        const maxRangeFt = Math.max(...ranged.map((p) => p.rangeFeet[1]));
        const r = Math.ceil(maxRangeFt / 5);
        const fxs = footprint.map((c) => c.x);
        const fys = footprint.map((c) => c.y);
        const x0 = Math.max(0, Math.min(...fxs) - r);
        const x1 = Math.min(bf.width - 1, Math.max(...fxs) + r);
        const y0 = Math.max(0, Math.min(...fys) - r);
        const y1 = Math.min(bf.height - 1, Math.max(...fys) + r);
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const [fc, d] = nearestFootprint({ x, y });
            if (d * 5 > maxRangeFt) continue;
            if (!this.enc.sees(id, fc, { x, y })) continue;
            add({ x, y });
          }
        }
      }

      out.push({ id, squares });
    }
    return out;
  }

  /** Live intent preview for every monster still standing — see {@link MonsterIntent}. */
  intents(): MonsterIntent[] {
    const out: MonsterIntent[] = [];
    for (const mon of this.enc.monsters) {
      if (mon.isDown() || mon.isIncapacitated()) continue;
      const monId = mon.name;
      const enemies = this.enc.enemiesOf(monId);
      if (enemies.length === 0) continue;
      const action = planSpecial(this.enc, monId, false);
      const plan = action ?? planSpecial(this.enc, monId, true);
      const special = plan && {
        name: plan.special.name,
        zone: plan.zone,
        targetIds: plan.targetIds,
        ability: plan.special.ability,
        dc: plan.special.dc,
        condition: plan.special.condition,
        free: plan.special.free,
      };
      if (action) {
        const { lo, hi } = diceRange(action.special.dice ?? '');
        const scale = TUNING.MONSTER_SPECIAL_SCALE * mon.damageMult;
        out.push({
          monsterId: monId,
          targetId: action.targetIds[0],
          attacks: 1,
          dmgLo: Math.round(lo * scale),
          dmgHi: Math.round(hi * scale),
          ranged: true,
          willMove: false,
          special: special!,
        });
        continue;
      }
      const charged = mon.specials.find(
        (s) => s.rechargeOn && s.template && mon.specialReady(s),
      )?.name;

      const profiles = mon.attackProfiles();
      if (profiles.length === 0) {
        out.push({
          monsterId: monId,
          targetId: null,
          attacks: 0,
          dmgLo: 0,
          dmgHi: 0,
          ranged: false,
          willMove: false,
          charged,
        });
        continue;
      }

      const climb = this.highGroundMove(mon, monId);
      const inRange = climb?.target ?? this.monsterTarget(mon, monId);
      const willMove = !!climb || !inRange;
      const target = inRange ?? [...enemies].sort((a, b) => a.ref.hp - b.ref.hp)[0];
      const ranged = !this.enc.isAdjacent(monId, target.id);
      const attacks = mon.multiattackCount();
      const swings = Array.from({ length: attacks }, (_, i) => mon.profileFor(i, ranged)!);
      const dice = swings.flatMap((p) => [p.damageDice, ...p.extraDamage.map((x) => x.dice)]);
      const scale = TUNING.MONSTER_DAMAGE_SCALE * mon.damageMult;
      const total = (end: 'lo' | 'hi') =>
        Math.round(dice.reduce((n, d) => n + diceRange(d)[end], 0) * scale);
      out.push({
        monsterId: monId,
        targetId: target.id,
        attacks,
        dmgLo: total('lo'),
        dmgHi: total('hi'),
        ranged: swings[0].ranged,
        willMove,
        highGround: !!climb,
        special: special ?? undefined,
        charged,
      });
    }
    return out;
  }

  private castChoices(
    pc: Character,
    enemies: ReturnType<GridEncounter['enemiesOf']>,
  ): CombatChoice[] {
    if (!this.book) return [];
    const out: CombatChoice[] = [];
    const actorId = this.turn.actorId;
    const known = [...new Set([...pc.cantripsKnown, ...pc.spellsPrepared])];
    const allies = this.enc.alliesOf(actorId);

    for (const slug of known) {
      const eff = this.book.get(slug);
      if (!eff) continue;
      // Non-combat "utility long tail" spells have no resolvable effect here — hide them.
      if (eff.kind === 'narrative') continue;
      if (eff.bonusAction ? this.turn.bonusUsed : this.turn.hasActed) continue;
      if (!eff.isCantrip && this.turn.slotCast) continue;
      const slot = eff.isCantrip ? 0 : pc.lowestAvailableSlot(eff.level);
      if (!eff.isCantrip && slot === 0) continue;

      const castKind: 'support' | 'attack' =
        eff.kind === 'heal' || eff.kind === 'buff' ? 'support' : 'attack';
      const canReach = (id: string) => this.enc.canReach(actorId, id, eff.range);

      const dice = diceForCast(eff, slot, pc.level ?? 1);
      const preview =
        eff.kind === 'heal' && dice
          ? `${dice} healing`
          : dice && eff.damageTypes[0]
            ? `${dice} ${eff.damageTypes[0]}`
            : dice || eff.condition?.toLowerCase() || undefined;
      const saved =
        eff.kind.startsWith('save-') && eff.saveAbility
          ? `${eff.saveAbility.toUpperCase()} save, DC ${spellSaveDC(pc)}`
          : undefined;

      if (eff.kind === 'heal') {
        // Healing can target a downed ally (to revive) — use the full party, not just the
        // conscious allies that alliesOf() returns.
        for (const m of this.enc.party.members) {
          if (m.isDead()) continue;
          if (m.hp >= m.maxHP && !m.isUnconscious()) continue;
          if (!canReach(m.name)) continue;
          out.push({
            kind: 'cast',
            bonus: eff.bonusAction,
            spellSlug: slug,
            slotLevel: slot,
            targetIds: [m.name],
            label: `${eff.name} → ${m.name}`,
            castKind,
            preview,
          });
        }
      } else if (eff.kind === 'buff') {
        for (const a of allies) {
          if (!canReach(a.id)) continue;
          out.push({
            kind: 'cast',
            bonus: eff.bonusAction,
            spellSlug: slug,
            slotLevel: slot,
            targetIds: [a.id],
            label: `${eff.name} → ${a.id}`,
            castKind,
            preview,
          });
        }
      } else if (eff.template) {
        // Real AoE geometry. Try each enemy square as a placement (blast centre for a
        // sphere/cube; aim direction for a cone/line, which originate at the caster). Score by
        // net enemies caught minus twice the allies, keep the positive placements, de-dup by the
        // set of creatures hit.
        const tmpl = eff.template;
        // Cone / line / range-0 cube (Thunderwave) emanate from the caster; sphere / placed cube
        // centre on the picked square. `templateSquares` snaps the emanation to an 8-way axis.
        const directional =
          tmpl.shape === 'cone' ||
          tmpl.shape === 'line' ||
          (tmpl.shape === 'cube' && eff.range === 0);
        const casterPos = this.enc.posOf(actorId);
        const bounds = { width: this.enc.battlefield.width, height: this.enc.battlefield.height };
        const alliesById = new Set(allies.map((a) => a.id));
        const seen = new Set<string>();
        // Footprint-aware, to match `resolveSpell`: a Large+ creature is a legal placement /
        // is caught when *any* of its occupied cells qualifies, not just its anchor square.
        const inTemplate = (id: string, squares: Set<string>) =>
          this.enc.cellsOf(id).some((c) => squares.has(`${c.x},${c.y}`));
        const placements = directional
          ? enemies
          : enemies.filter((e) => this.enc.canReach(actorId, e.id, eff.range));
        for (const spot of placements) {
          const zone = templateSquares(tmpl, directional ? casterPos : spot.pos, spot.pos, bounds);
          const squares = new Set(zone.map((c) => `${c.x},${c.y}`));
          const caught = [...enemies, ...allies].filter((c) => inTemplate(c.id, squares));
          const nEnemies = caught.filter((c) => !alliesById.has(c.id)).length;
          const nAllies = caught.length - nEnemies;
          if (nEnemies === 0) continue;
          const ids = caught.map((c) => c.id);
          const key = `${spot.pos.x},${spot.pos.y}|${[...ids].sort().join(',')}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({
            kind: 'cast',
            bonus: eff.bonusAction,
            spellSlug: slug,
            slotLevel: slot,
            targetIds: ids,
            origin: spot.pos,
            zone,
            label: `${eff.name} → ${nEnemies}${nAllies ? ` (+${nAllies} ally!)` : ''}`,
            castKind,
            preview: [preview, saved].filter(Boolean).join('. ') || undefined,
          });
        }
      } else {
        for (const e of enemies) {
          if (!canReach(e.id)) continue;
          out.push({
            kind: 'cast',
            bonus: eff.bonusAction,
            spellSlug: slug,
            slotLevel: slot,
            targetIds: [e.id],
            label: `${eff.name} → ${e.id}`,
            castKind,
            preview: [preview, saved].filter(Boolean).join('. ') || undefined,
            hitPct:
              eff.kind === 'attack-damage' ? spellHitChance(this.enc, actorId, e.id) : undefined,
          });
        }
      }
    }
    return out;
  }

  private shoveChoices(targetId: string): CombatChoice[] {
    const target = this.enc.slot(targetId)?.ref;
    // A Medium creature can't shove anything more than one size larger.
    if (!(target instanceof Monster) || target.footprint > 2) return [];
    const out: CombatChoice[] = [];
    const dest = this.shoveDest(targetId);
    if (dest) {
      const hazard = this.hazardUnderFootprint(dest, target.footprint);
      const drop = this.enc.groundOf(targetId) - this.enc.groundAt(dest, target.footprint);
      const perils = [
        fallDice(drop) && !this.enc.flies(targetId) && `off a ${drop * 5} ft drop`,
        hazard && `into the ${hazard.kind.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)}`,
      ].filter(Boolean);
      out.push({
        kind: 'shove',
        targetId,
        push: true,
        label: `Shove ${targetId} back`,
        preview: perils.join(', ') || '5 ft',
      });
    }
    if (!target.hasCondition('Prone') && !target.conditionImmunities().includes('prone')) {
      out.push({ kind: 'shove', targetId, push: false, label: `Trip ${targetId}`, preview: 'prone' });
    }
    return out;
  }

  /** Where a 5-ft push from the acting PC would leave `targetId`, or null if anything (a rise included) stops it. */
  private shoveDest(targetId: string): Coord | null {
    const from = this.enc.posOf(this.turn.actorId);
    const cells = this.enc.cellsOf(targetId);
    const near = cells.reduce((a, b) => (chebyshev(b, from) < chebyshev(a, from) ? b : a));
    const dx = Math.sign(near.x - from.x);
    const dy = Math.sign(near.y - from.y);
    const taken = new Set(
      [...this.enc.enemiesOf(targetId), ...this.enc.alliesOf(targetId)].flatMap((s) =>
        this.enc.cellsOf(s.id).map(ckey),
      ),
    );
    const free = cells
      .map((c) => ({ x: c.x + dx, y: c.y + dy }))
      .every((c) => !isWallAt(this.enc.battlefield, c) && !taken.has(ckey(c)));
    const pos = this.enc.posOf(targetId);
    const dest = { x: pos.x + dx, y: pos.y + dy };
    const uphill = this.enc.groundAt(dest, this.enc.footprintOf(targetId)) > this.enc.groundOf(targetId);
    return free && !uphill ? dest : null;
  }

  /** What the Arcane Battery would restore for `pc`, or null when nothing is spent. */
  private batteryTarget(pc: Character): string | null {
    if ((pc.spellSlots[1] ?? 0) < (pc.spellSlotsMax[1] ?? 0)) return 'level 1 slot';
    for (const name of ['Focus Points', 'Rage']) {
      const r = pc.getResource(name);
      if (r && r.current < r.max) return name === 'Rage' ? 'Rage' : 'Focus Point';
    }
    return null;
  }

  /** The weakest healing potion in the party's packs, for the actor or a hurt adjacent ally. */
  private potionChoices(pc: Character): CombatChoice[] {
    const held = new Set(this.enc.party.members.flatMap((m) => m.inventory.map((i) => i.name)));
    const potion = MAGIC_ITEMS.find((m) => m.consumable === 'heal' && held.has(m.name));
    if (!potion) return [];
    return this.enc.party.members
      .filter((m) => !m.isDead() && m.hp < m.maxHP)
      .filter((m) => m.name === pc.name || this.enc.isAdjacent(pc.name, m.name))
      .map((m) => ({
        kind: 'potion',
        bonus: !this.freePotion,
        targetId: m.name,
        itemName: potion.name,
        label: `${potion.name} → ${m.name}`,
        preview: `${potion.potionHeal} healing`,
      }));
  }

  /* -- aim previews (read-only; for the UI's free-aim reticle) -- */

  /**
   * Where a templated spell would land if the active PC aimed it at `aimCell` right now, whether
   * that placement is legal, and which combatants it catches. Never mutates or spends a slot.
   * Returns null when it isn't a PC's turn or `spellSlug` has no area template.
   */
  aoePreview(spellSlug: string, aimCell: Coord): AimPreview | null {
    if (this.isOver() || !this.turn.isPC) return null;
    const eff = this.book?.get(spellSlug);
    if (!eff?.template) return null;
    return this.previewTemplate(eff.template, eff.range, aimCell);
  }

  /** As {@link aoePreview}, for the fixed 15-ft Breath Weapon cone (it has no spellbook entry). */
  breathPreview(aimCell: Coord): AimPreview | null {
    if (this.isOver() || !this.turn.isPC) return null;
    return this.previewTemplate({ shape: 'cone', lengthFt: 15 }, 0, aimCell);
  }

  private previewTemplate(template: Template, rangeFt: number, aimCell: Coord): AimPreview {
    const actorId = this.turn.actorId;
    const place = aoePlacement(this.enc, actorId, template, rangeFt, aimCell);
    const squares = new Set(place.zone.map((c) => `${c.x},${c.y}`));
    const caughtIds = [...this.enc.enemiesOf(actorId), ...this.enc.alliesOf(actorId)]
      .filter((s) => this.enc.cellsOf(s.id).some((c) => squares.has(`${c.x},${c.y}`)))
      .map((s) => s.id);
    return { legal: place.legal, reason: place.reason, zone: place.zone, caughtIds };
  }

  /* -- actions -- */

  /** Resolve one PC choice. Returns the events it produced. */
  act(choice: CombatChoice): CombatEvent[] {
    if (this.isOver() || !this.turn.isPC) return [];
    const before = this.log.events.length;
    const actorId = this.turn.actorId;

    switch (choice.kind) {
      case 'attack': {
        const attacker = this.enc.slot(actorId)!.ref as Character;
        const { melee, ranged } = resolveWeapons(attacker);
        const weapon = ranged && ranged.stats.name === choice.weaponName ? ranged : melee;
        const sneakDice = this.sneakAttackDice(actorId, choice.targetId);
        if (choice.ranged || !this.enc.isAdjacent(actorId, choice.targetId)) {
          this.pcRangedOrSpell = true; // a bow shot or any non-adjacent swing is a ranged attack
        }
        const swing = resolvePcAttack(this.enc, actorId, choice.targetId, this.log, {
          ...this.dodgeMod(choice.targetId),
          sneakDice,
          weapon,
          smiteSlotLevel: choice.smiteSlotLevel,
          ...this.heirloomAttackBonus(actorId, choice.targetId, choice.ranged),
          hooks: this.hooks,
        });
        this.runRetaliations();
        if (sneakDice) this.turn.sneakUsed = true;
        if (
          choice.smiteSlotLevel &&
          swing.kind === 'attack' &&
          (swing.outcome === 'hit' || swing.outcome === 'crit')
        ) {
          this.turn.bonusUsed = true;
          this.turn.slotCast = true;
        }
        this.turn.attacksLeft = Math.max(0, this.turn.attacksLeft - 1);
        this.turn.hasActed = true;
        this.turn.tookAttackAction = true;
        break;
      }
      case 'cast': {
        this.pcRangedOrSpell = true;
        const eff = this.book?.get(choice.spellSlug);
        if (eff) {
          resolveSpell(
            this.enc,
            actorId,
            eff,
            { slotLevel: choice.slotLevel, targetIds: choice.targetIds, origin: choice.origin },
            this.log,
          );
        }
        if (eff && !eff.isCantrip) this.turn.slotCast = true;
        // Casting with the action leaves no weapon attack this turn; a bonus-action spell does.
        this.spend(!!eff?.bonusAction);
        break;
      }
      case 'move':
        // A bare 'move' is a UI affordance (it carries the reachable set); nothing to resolve
        // until the player picks a square and it comes back as 'moveTo'.
        break;
      case 'moveTo': {
        const requested =
          choice.path.length > 1
            ? choice.path
            : (this.enc.pathBetween(actorId, choice.dest) ?? [this.enc.posOf(actorId)]);
        // Clip to what `feetLeft` actually pays for. The UI only offers reachable squares, but a
        // direct `combatChoice` call can hand us a farther `dest`; walking it for free let a PC
        // teleport across the board.
        const cost = this.enc.stepCost(actorId);
        let spent = 0;
        let cut = requested.length;
        for (let i = 1; i < requested.length; i++) {
          spent += cost(requested[i], requested[i - 1]);
          if (spent > this.turn.feetLeft) {
            cut = i;
            break;
          }
        }
        const path = requested.slice(0, cut);
        const disengaged = this.dodgers.has(`disengage:${actorId}`);
        const mv = this.walkMove(actorId, path, disengaged);
        this.turn.feetLeft = Math.max(0, this.turn.feetLeft - pathCostFt(path, cost));
        this.log.push({
          kind: 'move',
          actor: actorId,
          from: mv.from,
          to: mv.to,
          path,
          provokedFrom: mv.provokedBy,
        });
        break;
      }
      case 'dodge':
        this.dodgers.add(actorId);
        this.turn.dodging = true;
        this.turn.hasActed = true;
        this.turn.attacksLeft = 0;
        this.log.push({ kind: 'condition', who: actorId, condition: 'Dodging', applied: true });
        break;
      case 'rage': {
        const pc = this.enc.slot(actorId)!.ref as Character;
        pc.useResource('Rage');
        pc.addCondition('Raging', { roundsRemaining: TUNING.RAGE_ROUNDS });
        this.turn.bonusUsed = true;
        this.log.push({ kind: 'condition', who: actorId, condition: 'Raging', applied: true });
        break;
      }
      case 'secondWind': {
        const pc = this.enc.slot(actorId)!.ref as Character;
        pc.useResource('Second Wind');
        const healed = healTarget(this.enc, actorId, rollDamage('1d10').total + (pc.level ?? 1));
        this.turn.bonusUsed = true;
        this.log.push({
          kind: 'save',
          who: pc.name,
          ability: 'heal',
          dc: 0,
          natural: 0,
          total: healed,
          success: true,
          effect: `Second Wind (+${healed} HP)`,
        });
        break;
      }
      case 'breathWeapon':
        this.pcRangedOrSpell = true;
        resolveBreathWeapon(this.enc, actorId, choice.aim, this.log);
        this.turn.hasActed = true;
        this.turn.attacksLeft = 0;
        break;
      case 'healKit': {
        const medic = this.enc.slot(actorId)!.ref as Character;
        const patient = this.enc.slot(choice.targetId)?.ref;
        if (medic.useResource("Healer's Kit") && patient instanceof Character) {
          // SRD Healer: 1d6 + 4 + the target's Hit Dice (≈ character level here).
          const healed = healTarget(
            this.enc,
            choice.targetId,
            rollDamage('1d6').total + 4 + (patient.level ?? 1),
          );
          this.log.push({
            kind: 'save',
            who: patient.name,
            ability: 'heal',
            dc: 0,
            natural: 0,
            total: healed,
            success: true,
            effect: `Healer's Kit (+${healed} HP)`,
          });
        }
        this.turn.hasActed = true;
        this.turn.attacksLeft = 0;
        break;
      }
      case 'bardicInspiration': {
        const bard = this.enc.slot(actorId)!.ref as Character;
        const target = this.enc.slot(choice.targetId)?.ref;
        // Check the target is valid *before* spending the resource -- a stale choice acted on
        // after its target left the encounter must not burn a limited per-rest use for nothing.
        if (target instanceof Character && bard.useResource('Bardic Inspiration')) {
          const die = featureState(bard).bardicDie ?? 'd6';
          target.grantBardicInspiration(die);
          this.log.push({
            kind: 'condition',
            who: target.name,
            condition: `Inspired (${die})`,
            applied: true,
          });
        }
        this.turn.bonusUsed = true;
        break;
      }
      case 'divineSpark': {
        const cleric = this.enc.slot(actorId)!.ref as Character;
        const target = this.enc.slot(choice.targetId)?.ref;
        if (target && cleric.useResource('Channel Divinity')) {
          const level = cleric.level ?? 1;
          const diceCount = level >= 18 ? 4 : level >= 13 ? 3 : level >= 7 ? 2 : 1;
          const roll = Math.max(
            0,
            rollDamage(`${diceCount}d8`).total + cleric.abilityModifier('wis'),
          );
          if (choice.heal) {
            const healed = target instanceof Character ? healTarget(this.enc, choice.targetId, roll) : 0;
            this.log.push({
              kind: 'save',
              who: target.name,
              ability: 'heal',
              dc: 0,
              natural: 0,
              total: healed,
              success: true,
              effect: `Divine Spark (+${healed} HP)`,
            });
          } else {
            const dc = spellSaveDC(cleric);
            const save = targetSave(target, 'con', dc);
            const dmg = save.success ? Math.floor(roll / 2) : roll;
            if (target instanceof Character) target.takeDamage(dmg);
            else (target as Monster).takeDamage(dmg);
            this.log.push({
              kind: 'save',
              who: target.name,
              ability: 'con',
              dc,
              natural: save.natural,
              total: dmg,
              success: save.success,
              effect: `Divine Spark (${dmg} radiant)`,
            });
            if (target instanceof Monster && target.isDown()) {
              this.log.push({ kind: 'defeated', who: target.name, xp: target.xp });
            }
          }
        }
        this.turn.hasActed = true;
        this.turn.attacksLeft = 0;
        break;
      }
      case 'flurryOfBlows': {
        const monk = this.enc.slot(actorId)!.ref as Character;
        if (monk.useResource('Focus Points')) {
          const unarmed = resolveUnarmedStrike(monk);
          resolvePcAttack(this.enc, actorId, choice.targetId, this.log, { weapon: unarmed, hooks: this.hooks });
          resolvePcAttack(this.enc, actorId, choice.targetId, this.log, { weapon: unarmed, hooks: this.hooks });
          this.runRetaliations();
        }
        this.turn.flurryUsed = true;
        this.turn.bonusUsed = true;
        // Flurry is a bonus action -- it doesn't spend the Action, so hasActed/attacksLeft are
        // left as they were (already spent by the Attack action that unlocked this choice).
        break;
      }
      case 'dash': {
        this.turn.feetLeft += this.pcSpeed(actorId);
        this.spend(!!choice.bonus);
        // Orc Adrenaline Rush: Dashing grants temp HP equal to Proficiency Bonus.
        const dasher = this.enc.slot(actorId)!.ref as Character;
        if (dasher.traits.some((t) => t.name === 'Adrenaline Rush')) {
          const gained = dasher.addTempHP(dasher.proficiencyBonus);
          this.log.push({
            kind: 'save',
            who: dasher.name,
            ability: 'heal',
            dc: 0,
            natural: 0,
            total: gained,
            success: true,
            effect: `Adrenaline Rush (+${dasher.proficiencyBonus} temp HP)`,
          });
        }
        break;
      }
      case 'disengage':
        this.dodgers.add(`disengage:${actorId}`);
        this.spend(!!choice.bonus);
        this.log.push({ kind: 'condition', who: actorId, condition: 'Disengaging', applied: true });
        break;
      case 'actionSurge': {
        const pc = this.enc.slot(actorId)!.ref as Character;
        if (!pc.useResource('Action Surge')) break;
        this.turn.surged = true;
        this.turn.hasActed = false;
        this.turn.attacksLeft += this.attacksPerAction(pc);
        this.log.push({ kind: 'note', who: pc.name, text: 'surges and acts again' });
        break;
      }
      case 'potion': {
        const target = this.enc.slot(choice.targetId)?.ref;
        const dice = MAGIC_ITEMS.find((m) => m.name === choice.itemName)?.potionHeal;
        if (!(target instanceof Character) || !dice) break;
        if (!consumeFromParty(this.enc.party, choice.itemName)) break;
        const healed = healTarget(this.enc, choice.targetId, rollNotation(dice).total);
        if (this.freePotion) this.freePotion = false;
        else this.turn.bonusUsed = true;
        this.log.push({
          kind: 'save',
          who: target.name,
          ability: 'heal',
          dc: 0,
          natural: 0,
          total: healed,
          success: true,
          effect: `${choice.itemName} (+${healed} HP)`,
        });
        break;
      }
      case 'reposition': {
        if (this.charges.reposition <= 0) break;
        this.charges.reposition--;
        const here = this.enc.posOf(actorId);
        this.enc.setPos(actorId, this.enc.posOf(choice.targetId));
        this.enc.setPos(choice.targetId, here);
        this.log.push({ kind: 'note', who: actorId, text: `trades places with ${choice.targetId}` });
        break;
      }
      case 'battery': {
        const pc = this.enc.slot(actorId)!.ref as Character;
        const what = this.batteryTarget(pc);
        if (!what || this.charges.battery <= 0) break;
        this.charges.battery--;
        this.turn.bonusUsed = true;
        if (what === 'level 1 slot') pc.spellSlots[1]++;
        else pc.getResource(what === 'Rage' ? 'Rage' : 'Focus Points')!.current++;
        this.log.push({ kind: 'note', who: pc.name, text: `recovers a ${what}` });
        break;
      }
      case 'shove':
        this.resolveShove(actorId, choice.targetId, choice.push);
        this.turn.attacksLeft = Math.max(0, this.turn.attacksLeft - 1);
        this.turn.hasActed = true;
        this.turn.tookAttackAction = true;
        break;
      case 'endTurn':
        this.endTurn();
        break;
    }
    this.checkMonsterThresholds();
    return this.log.events.slice(before);
  }

  private heirloomAttackBonus(
    actorId: string,
    targetId: string,
    ranged: boolean,
  ): { toHitBonus: number; damageBonus: number } {
    const { x, y } = this.enc.posOf(actorId);
    const besideCover = () =>
      [-1, 0, 1].some((dx) =>
        [-1, 0, 1].some((dy) => halfCoverAt(this.enc.battlefield, { x: x + dx, y: y + dy })),
      );
    const flank = () => !ranged && this.enc.flanked(targetId, actorId);
    return {
      toHitBonus:
        this.heirlooms.has('high-ground') &&
        (besideCover() || this.enc.highGroundBonus(actorId, targetId) > 0)
          ? 1
          : 0,
      damageBonus: this.heirlooms.has('flanking-mastery') && flank() ? 2 : 0,
    };
  }

  /** Spend the bonus action, or the action along with any attacks it had left. */
  private spend(bonus: boolean): void {
    if (bonus) {
      this.turn.bonusUsed = true;
      return;
    }
    this.turn.hasActed = true;
    this.turn.attacksLeft = 0;
  }

  private resolveShove(actorId: string, targetId: string, push: boolean): void {
    const pc = this.enc.slot(actorId)!.ref as Character;
    const target = this.enc.slot(targetId)?.ref;
    if (!(target instanceof Monster)) return;
    const ability = target.saveModifier('str') >= target.saveModifier('dex') ? 'str' : 'dex';
    const dc = 8 + pc.proficiencyBonus + pc.abilityModifier('str');
    const save = targetSave(target, ability, dc);
    this.log.push({
      kind: 'save',
      who: target.name,
      ability,
      dc,
      ...save,
      effect: push ? 'Shove' : 'Trip',
    });
    if (save.success) return;
    if (!push) {
      applyCondition(this.enc, targetId, 'Prone', this.log, { roundsRemaining: 1 });
      return;
    }
    const dest = this.shoveDest(targetId);
    if (!dest) return;
    const path = [this.enc.posOf(targetId), dest];
    // Forced movement provokes nothing, but the ground still bites.
    const mv = this.walkMove(targetId, path, true, true);
    this.log.push({ kind: 'move', actor: targetId, from: mv.from, to: mv.to, path });
  }

  /** End the current PC turn; run monster turns / death saves until the next conscious PC turn. */
  endTurn(): void {
    // Safety net: drain any reaction retaliation the turn's attacks left unresolved so it never
    // rides into the next turn (each attack site drains already; this catches a missed path).
    this.runRetaliations();
    // Clear both keys: `dodge` stores the bare id, `disengage` stores `disengage:<id>`.
    // Missing the second one leaves a PC permanently un-provokable after one Disengage.
    this.dodgers.delete(this.turn.actorId);
    this.dodgers.delete(`disengage:${this.turn.actorId}`);
    // A PC knocked out during their own turn (e.g. by an opportunity attack while moving) still
    // owes this round's death save — handled by `tickDeathSaves`, which also catches a PC
    // dropped on someone else's turn (whom `scanForward` skips entirely).
    this.tickDeathSaves();
    const leaving = this.enc.slot(this.turn.actorId)?.ref;
    if (leaving instanceof Character) {
      // Tick timed conditions at the end of the actor's turn: Rage duration, a stun that
      // began before this turn ("until the end of your next turn"), rounds-based temp HP.
      leaving.tickConditions();
      if (!leaving.isUnconscious()) repeatSaves(this.enc, this.turn.actorId, this.log);
      this.checkMonsterThresholds();
      this.legendaryAction();
    }
    this.advanceOne();
    this.advanceThroughNonPlayers();
  }

  /* -- turn engine -- */

  private beginTurn(actorId: string): TurnState {
    // 5e: you regain your reaction at the start of your turn.
    this.reactionSpent.delete(actorId);
    const slot = this.enc.slot(actorId)!;
    const isPC = slot.ref instanceof Character;
    // Monsters carry no `feetLeft` budget by design: their only movement is the single
    // pre-attack close-in step in `runMonsterTurn`, taken when nothing is already in reach.
    // A monster in reach of one PC deliberately does not reposition to a lower-HP target or
    // spread out of a party AoE — the naive-play balance sim is tuned against this behaviour.
    const stride = this.heirlooms.has('vanguards-stride') && this.enc.round === 1 ? 10 : 0;
    const feet = isPC ? this.pcSpeed(actorId) + stride : 0;
    const attacks = isPC ? this.attacksPerAction(slot.ref as Character) : 0;
    return {
      actorId,
      isPC,
      round: this.enc.round,
      hasActed: false,
      attacksLeft: attacks,
      feetLeft: feet,
      dodging: false,
      sneakUsed: false,
      tookAttackAction: false,
      flurryUsed: false,
      bonusUsed: false,
      slotCast: false,
      surged: false,
    };
  }

  private attacksPerAction(pc: Character): number {
    // Barbarian Path of the Berserker — Frenzy: an extra attack each turn while Raging (a
    // stand-in for the SRD bonus-action attack).
    const frenzy = pc.subclass === 'Path of the Berserker' && pc.hasCondition('Raging');
    return featureState(pc).extraAttacks + 1 + (frenzy ? 1 : 0);
  }

  private advanceOne(): void {
    const slot = this.enc.nextTurn();
    this.turn = this.beginTurn(slot.id);
    if (this.enc.round !== this.lastRound) {
      this.lastRound = this.enc.round;
      this.log.push({ kind: 'round', round: this.enc.round });
      this.onRoundStart(this.enc.round);
    }
    this.log.push({ kind: 'turn', actor: slot.id, pos: slot.pos });
    this.resolveStartOfTurnHazard();
  }

  /** Per-round aura upkeep: strip the round-1 Vanguard buff once round 2 opens, then tick regen. */
  private onRoundStart(round: number): void {
    if (round >= 2) this.stripVanguard();
    const regen = this.aura?.regenPerRound ?? 0;
    if (regen <= 0) return;
    for (const pc of this.enc.party.members) {
      if (pc.hp > 0 && !pc.isDead() && pc.hp < pc.maxHP) pc.heal(regen);
    }
  }

  /** One death save (or an auto-stabilize charge) per round for every downed-but-living PC —
   *  wherever they fell. `Encounter.scanForward` skips `hp <= 0` slots, so a PC dropped on a
   *  monster's turn or by an opportunity attack never lands as the current turn and, without
   *  this, would sit at 0 HP forever instead of dying or stabilising. */
  private tickDeathSaves(): void {
    for (const member of this.enc.party.members) {
      if (!(member instanceof Character)) continue;
      if (member.isDead() || !member.isUnconscious() || this.stabilized.has(member.name)) continue;
      if (this.deathSaveRound.get(member.name) === this.enc.round) continue;
      this.deathSaveRound.set(member.name, this.enc.round);
      if (this.autoStabilizeLeft > 0) {
        this.autoStabilizeLeft -= 1;
        this.autoStabilizeSpent += 1;
        this.stabilized.add(member.name);
        this.log.push({ kind: 'stabilized', who: member.name });
      } else {
        resolveDeathSaveTurn(this.enc, member.name, this.log, this.stabilized);
      }
    }
  }

  /** Resolve monster turns and downed-PC death saves until a conscious PC must decide, or combat ends. */
  private advanceThroughNonPlayers(): void {
    let guard = 0;
    while (!this.isOver() && guard++ < 500) {
      this.tickDeathSaves();
      if (this.isOver()) return;
      const slot = this.enc.slot(this.turn.actorId)!;
      if (slot.ref instanceof Character) {
        const pc = slot.ref;
        if (pc.isDead() || pc.isUnconscious()) {
          this.advanceOne();
          continue;
        }
        // A conscious PC — hand control back.
        return;
      }
      // Monster turn.
      this.runMonsterTurn(slot.ref as Monster, this.turn.actorId);
      this.checkMonsterThresholds();
      this.advanceOne();
    }
  }

  private runMonsterTurn(mon: Monster, monId: string): void {
    if (mon.isDown()) return;
    // Capture incapacitation *before* the tick so a 1-round stun still costs this whole turn,
    // then still count it down (the pre-fix code returned before ticking → permanent stun).
    const wasIncapacitated = mon.isIncapacitated();
    mon.tickConditions();
    if (mon.boss) this.legendaryLeft = this.legendaryBudget();
    const regained = mon.regenerate();
    if (regained > 0) {
      this.log.push({ kind: 'note', who: monId, text: `regenerates ${regained} HP` });
    }
    if (!wasIncapacitated) this.monsterActs(mon, monId);
    if (this.isOver() || mon.isDown()) return;
    repeatSaves(this.enc, monId, this.log);
    // Rolled now rather than at the start of its next turn, so the party sees it coming.
    if (mon.rechargeSpecials()) this.log.push({ kind: 'note', who: monId, text: 'recharges' });
  }

  private monsterActs(mon: Monster, monId: string): void {
    const enemies = this.enc.enemiesOf(monId);
    if (enemies.length === 0) return;
    const opener = planSpecial(this.enc, monId, true);
    if (opener) this.performSpecial(mon, monId, opener);
    let plan = planSpecial(this.enc, monId, false);
    const climb = plan ? null : this.highGroundMove(mon, monId);

    if (climb) {
      const { from, to } = this.walkMove(monId, climb.path, false);
      this.log.push({ kind: 'move', actor: monId, from, to, path: climb.path });
    } else if (!plan && !this.monsterTarget(mon, monId)) {
      // Close on the nearest enemy, as far as this turn's speed allows.
      const myPos = this.enc.posOf(monId);
      const nearest = [...enemies].sort(
        (a, b) => chebyshevFeet(myPos, a.pos) - chebyshevFeet(myPos, b.pos),
      )[0];
      const { path } = this.enc.stepToward(monId, nearest.pos);
      if (path.length > 1) {
        const mv = this.walkMove(monId, path, false);
        this.log.push({
          kind: 'move',
          actor: monId,
          from: mv.from,
          to: mv.to,
          path,
          provokedFrom: mv.provokedBy,
        });
        if (this.isOver() || mon.isDown() || mon.isIncapacitated()) return;
        plan = planSpecial(this.enc, monId, false);
      }
    }
    if (plan) {
      this.performSpecial(mon, monId, plan);
      return;
    }

    const attacks = mon.multiattackCount();
    for (let i = 0; i < attacks; i++) {
      if (this.isOver()) break;
      const target = this.monsterTarget(mon, monId);
      if (!target) break;
      this.monsterStrike(mon, monId, target.id, i);
      this.runRetaliations();
      if (mon.isDown() || mon.isIncapacitated()) break;
    }
  }

  /** Whom it attacks from where it stands: the weakest foe in range and sight. */
  private monsterTarget(mon: Monster, monId: string): GridSlot | undefined {
    return this.enc
      .enemiesOf(monId)
      .filter((e) =>
        mon.attackProfiles().some((p) => this.enc.canReach(monId, e.id, p.rangeFeet[1])),
      )
      .sort((a, b) => a.ref.hp - b.ref.hp)[0];
  }

  /**
   * The climb a monster makes before it shoots, or null to stay put. It goes only if it can shoot
   * someone lower from there this turn, at better odds than from here, without leaving a foe's
   * reach or touching a hazard. Once above its target it stays, so it doesn't wander between
   * perches. Pure: the intent preview reads it too.
   */
  private highGroundMove(mon: Monster, monId: string): { path: Coord[]; target: GridSlot } | null {
    if (!this.enc.battlefield.elevation || !mon.attackProfiles().some((p) => p.ranged)) return null;
    const shot = () => {
      const target = this.monsterTarget(mon, monId);
      const profile = target && this.profileAgainst(mon, monId, target.id, 0);
      if (!target || !profile) return null;
      const above = this.enc.highGroundBonus(monId, target.id);
      const cover = { none: 0, half: 2, 'three-quarters': 5 }[this.enc.coverBetween(monId, target.id)];
      // Disadvantage is worth about -5.
      const hindered =
        this.enc.feetBetween(monId, target.id) > profile.rangeFeet[0] ||
        this.enc.adjacentEnemies(monId).length > 0;
      return { target, ranged: profile.ranged, above, odds: above - cover - (hindered ? 5 : 0) };
    };
    const here = this.enc.posOf(monId);
    const now = shot();
    if (now && (!now.ranged || now.above)) return null;

    const lowest = Math.min(...this.enc.enemiesOf(monId).map((e) => this.enc.groundOf(e.id)));
    const perches = [...this.enc.reachableSquares(monId).values()]
      .filter(
        ({ pos, path }) =>
          this.enc.groundAt(pos, mon.footprint) > lowest &&
          !path.slice(1).some((c) => this.enc.inHarm(monId, c)),
      )
      .flatMap(({ pos, path, costFt }) => {
        this.enc.setPos(monId, pos);
        const s = shot();
        this.enc.setPos(monId, here);
        const better =
          s?.ranged &&
          s.above &&
          (!now || (s.odds > now.odds && s.target.ref.hp <= now.target.ref.hp));
        return better ? [{ path, costFt, target: s.target, odds: s.odds }] : [];
      })
      .sort((a, b) => b.odds - a.odds || a.costFt - b.costFt);
    // shortcut: only the cheapest path to each perch is tried; search for unprovoked paths if
    // monsters are seen ignoring perches they could reach the long way round.
    const threatCellsOf = (eid: string) => this.threatCellsOf(eid);
    return (
      perches.find(({ path }) =>
        this.enc
          .provokedAlong(monId, path, { threatCellsOf })
          .every((s) => s.provokedBy.length === 0),
      ) ?? null
    );
  }

  private performSpecial(mon: Monster, monId: string, plan: SpecialPlan): void {
    mon.useSpecial(plan.special);
    const shape = plan.special.template?.shape;
    this.log.push({
      kind: 'cast',
      caster: monId,
      name: plan.special.name,
      spell: false,
      form: !shape ? 'targets' : shape === 'cone' || shape === 'line' ? shape : 'burst',
      area: shape && { origin: this.enc.posOf(monId), squares: plan.zone },
      targets: plan.targetIds,
      damageType: plan.special.damageType,
    });
    for (const id of plan.targetIds) {
      resolveSaveEffect(this.enc, id, plan.special, plan.special.name, this.log, {
        scale: TUNING.MONSTER_SPECIAL_SCALE * mon.damageMult,
        dodging: this.dodgers.has(id),
      });
    }
  }

  /** The profile for its `i`th swing against `targetId`: melee when it can reach, else ranged. */
  private profileAgainst(mon: Monster, monId: string, targetId: string, i: number): AttackProfile | undefined {
    const melee = mon.profileFor(i, false);
    const inReach =
      this.enc.isAdjacent(monId, targetId) ||
      (!!melee && !melee.ranged && this.enc.canReach(monId, targetId, melee.rangeFeet[0]));
    return mon.profileFor(i, !inReach);
  }

  /** One monster swing with everything that hangs off it: pack tactics, on-hit saves, lifesteal. */
  private monsterStrike(mon: Monster, monId: string, targetId: string, i = 0): void {
    const profile = this.profileAgainst(mon, monId, targetId, i);
    if (!profile) return;
    const packed =
      mon.traits.packTactics &&
      this.enc.alliesOf(monId).some(
        (a) => !a.ref.isIncapacitated() && this.enc.isAdjacent(a.id, targetId),
      );
    const ev = resolveMonsterAttack(this.enc, monId, targetId, profile, this.log, {
      ...this.dodgeMod(targetId),
      advantage: packed,
      hooks: this.hooks,
    });
    if (ev.kind !== 'attack' || (ev.outcome !== 'hit' && ev.outcome !== 'crit')) return;
    if (mon.affix?.lifesteal) mon.heal(Math.floor(ev.damage * mon.affix.lifesteal));
    if (profile.rider) {
      resolveSaveEffect(this.enc, targetId, profile.rider, profile.name, this.log, {
        scale: TUNING.MONSTER_SPECIAL_SCALE * mon.damageMult,
      });
    }
  }

  /* -- bosses and elites -- */

  private legendaryBudget(): number {
    const boss = this.enc.monsters.find((m) => m.boss);
    if (!boss) return 0;
    return TUNING.BOSS.LEGENDARY[boss.block.legendary_actions?.length ? 0 : 1] + (this.enraged ? 1 : 0);
  }

  /** After a PC's turn the boss may act: strike someone in reach, or stalk closer. */
  private legendaryAction(): void {
    const boss = this.enc.monsters.find((m) => m.boss && !m.isDown());
    if (!boss || this.legendaryLeft <= 0 || boss.isIncapacitated() || this.isOver()) return;
    const id = boss.name;
    const foes = this.enc.enemiesOf(id);
    if (foes.length === 0) return;
    const reach = this.threatCellsOf(id) * 5;
    const target = foes
      .filter((f) => this.enc.canReach(id, f.id, reach))
      .sort((a, b) => a.ref.hp - b.ref.hp)[0];
    if (target) {
      this.legendaryLeft--;
      this.log.push({ kind: 'note', who: id, text: 'strikes out of turn' });
      this.monsterStrike(boss, id, target.id);
      this.runRetaliations();
      return;
    }
    const here = this.enc.posOf(id);
    const nearest = foes.sort((a, b) => chebyshev(here, a.pos) - chebyshev(here, b.pos))[0];
    const half = Math.floor(this.enc.moveBudgetFt(id) / 2);
    const { path } = this.enc.stepToward(id, nearest.pos, half);
    // It can wait for its own turn to cross a hazard rather than stop in one now.
    if (path.length < 2 || this.enc.inHarm(id, path[path.length - 1])) return;
    this.legendaryLeft--;
    this.log.push({ kind: 'note', who: id, text: 'stalks closer out of turn' });
    const mv = this.walkMove(id, path, true);
    this.log.push({ kind: 'move', actor: id, from: mv.from, to: mv.to, path });
  }

  /** What sets a foe apart from its plain attacks, in the player's words. */
  foeTraits(mon: Monster): string[] {
    const out: string[] = [];
    if (mon.boss) {
      const n = this.legendaryLeft;
      out.push(
        this.enraged
          ? 'Enraged: acts more often between your turns.'
          : 'Enrages at half its hit points.',
      );
      if (n > 0) out.push(`Can still act ${n === 1 ? 'once' : `${n} times`} before its next turn.`);
    }
    if (mon.affix) out.push(mon.affix.desc);
    if (mon.legendaryResistLeft > 0) {
      out.push(`Can shrug off ${mon.legendaryResistLeft} more failed saves.`);
    }
    if (mon.traits.magicResistance) out.push('Advantage on saves against spells.');
    if (mon.traits.regeneration > 0) out.push(`Regenerates ${mon.traits.regeneration} HP a turn.`);
    if (mon.traits.packTactics) out.push('Advantage when an ally of its stands beside you.');
    return out;
  }

  /** Things that trigger on a monster's HP: the boss's second phase, a Volatile elite's burst. */
  private checkMonsterThresholds(): void {
    // Not `isOver()`: a Volatile elite that dies last still goes off.
    if (this.outcome() === 'party-defeat') return;
    for (const mon of this.enc.monsters) {
      const id = mon.name;
      if (mon.boss && !this.enraged && !mon.isDown() && mon.hp <= mon.maxHp / 2) {
        this.enraged = true;
        this.legendaryLeft++;
        mon.rechargeSpecials(true);
        this.log.push({ kind: 'note', who: id, text: 'is bloodied and enraged. It acts faster now' });
      }
      const radius = mon.affix?.deathBurstFt;
      if (!radius || !mon.isDown() || this.burst.has(id)) continue;
      this.burst.add(id);
      const squares = burstCells(this.enc, id, radius);
      const cells = new Set(squares.map(ckey));
      const caught = [...this.enc.enemiesOf(id), ...this.enc.alliesOf(id)].filter((s) =>
        this.enc.cellsOf(s.id).some((c) => cells.has(ckey(c))),
      );
      this.log.push({
        kind: 'cast',
        caster: id,
        name: 'Death burst',
        spell: false,
        form: 'burst',
        area: { origin: this.enc.posOf(id), squares },
        targets: caught.map((s) => s.id),
        damageType: 'fire',
      });
      const dc = 8 + mon.proficiencyBonus + mon.abilityMod('con');
      const dice = `${2 + Math.floor(mon.cr / 2)}d6`;
      for (const s of caught) {
        const effect = { ability: 'dex' as const, dc, dice, damageType: 'fire', half: true };
        resolveSaveEffect(this.enc, s.id, effect, 'Death burst', this.log, { scale: 1 });
      }
    }
  }

  /**
   * Walk `moverId` along `path`, resolving each entered square's hazard and then its opportunity
   * attacks before stepping to the next — R14's per-square interleave. Halts if a hazard downs
   * the mover or ends combat. Returns the from/landed squares plus the union of all provokers for
   * the `move` log event.
   */
  private walkMove(
    moverId: string,
    path: Coord[],
    disengaged: boolean,
    pushed = false,
  ): { from: Coord; to: Coord; provokedBy: string[] } {
    const provokedBy: string[] = [];
    const startGround = this.enc.groundOf(moverId);
    const isDown = () => {
      const s = this.enc.slot(moverId);
      return !s || this.enc.isDown(s) || s.ref.isIncapacitated();
    };
    const n = this.enc.footprintOf(moverId);
    const mv = this.enc.move(moverId, path, {
      disengaged,
      threatCellsOf: (eid) => this.threatCellsOf(eid),
      onEnterSquare: (sq, provokers) => {
        // Walkers climb down and pay for it in feet; only a push ends in a fall.
        if (pushed) resolveFall(this.enc, moverId, startGround - this.enc.groundOf(moverId), this.log);
        // A Large+ mover steps a whole n×n footprint into `sq`; resolve the first hazard under
        // any of those cells, not just the anchor.
        const zone = this.hazardUnderFootprint(sq, n);
        if (zone) {
          const outcome = resolveHazard(this.enc, moverId, zone, 'onEnter', this.log);
          if (outcome.conditionApplied === 'Poisoned') this.gasPoisoned.add(moverId);
        }
        if (this.isOver() || isDown()) return 'stop';
        provokedBy.push(...provokers);
        this.resolveOpportunity(moverId, provokers, sq);
        if (this.isOver() || isDown()) return 'stop';
      },
    });
    this.sweepStickyHazardConditions();
    return { from: mv.from, to: mv.to, provokedBy };
  }

  /** The first hazard zone under any cell of the n×n footprint anchored at `sq`, or null. */
  private hazardUnderFootprint(sq: Coord, n: number): ReturnType<GridEncounter['hazardAt']> {
    for (let dy = 0; dy < n; dy++) {
      for (let dx = 0; dx < n; dx++) {
        const z = this.enc.hazardAt({ x: sq.x + dx, y: sq.y + dy });
        if (z) return z;
      }
    }
    return null;
  }

  /** Start-of-turn hazard tick for the current actor, then the sticky-condition sweep. */
  private resolveStartOfTurnHazard(): void {
    const id = this.turn.actorId;
    const slot = this.enc.slot(id);
    if (slot && !this.enc.isDown(slot)) {
      for (const c of this.enc.cellsOf(id)) {
        const zone = this.enc.hazardAt(c);
        if (zone) {
          const outcome = resolveHazard(this.enc, id, zone, 'onTurnStart', this.log);
          if (outcome.conditionApplied === 'Poisoned') this.gasPoisoned.add(id);
          break;
        }
      }
    }
    this.sweepStickyHazardConditions();
  }

  /** Clear a gas-sourced Poisoned from any combatant no longer standing in noxious gas ("until leaving"). */
  private sweepStickyHazardConditions(): void {
    if (this.gasPoisoned.size === 0) return;
    for (const id of [...this.gasPoisoned]) {
      const ref = this.enc.slot(id)?.ref;
      if (!ref || !ref.conditions.some((c) => c.name === 'Poisoned')) {
        this.gasPoisoned.delete(id);
        continue;
      }
      const stillOnGas = this.enc.cellsOf(id).some((c) => this.enc.hazardAt(c)?.kind === 'noxiousGas');
      if (!stillOnGas) {
        ref.removeCondition('Poisoned');
        this.gasPoisoned.delete(id);
        this.log.push({ kind: 'condition', who: id, condition: 'Poisoned', applied: false, note: 'left the gas' });
      }
    }
  }

  /**
   * Clear every still-standing gas-sourced Poisoned when the fight ends — the "until leaving"
   * sweep only runs on moves and turn starts, so a combatant that ends combat inside the gas
   * would otherwise carry Poisoned into the next room with nothing to tick it off. Called by
   * `GameStateManager.settleCombatIfOver` before this session is dropped.
   */
  endCombatCleanup(): void {
    for (const id of [...this.gasPoisoned]) {
      const ref = this.enc.slot(id)?.ref;
      if (ref?.conditions.some((c) => c.name === 'Poisoned')) {
        ref.removeCondition('Poisoned');
        this.log.push({ kind: 'condition', who: id, condition: 'Poisoned', applied: false, note: 'the gas clears' });
      }
    }
    this.gasPoisoned.clear();
    // Nothing a fight inflicted that the victim could have saved out of outlives the fight.
    for (const pc of this.enc.party.members) {
      pc.conditions = pc.conditions.filter((c) => !c.save && c.name !== 'Prone');
    }
  }

  /**
   * Each provoker gets one opportunity attack at the fleeing mover — now routed through the
   * reaction budget (R7): a creature that already spent its reaction this round cannot swing.
   * The {@link ReactionResolver} owns eligibility, the budget, and the `reaction` log line; this
   * method executes the swing an `opportunity-attack` outcome asks for.
   */
  private resolveOpportunity(moverId: string, provokers: string[], toSq: Coord): void {
    if (this.dodgers.has(`disengage:${moverId}`)) return;
    const fromSq = this.enc.posOf(moverId);
    for (const pid of provokers) {
      if (this.isOver()) return;
      this.reactions.resolve({ kind: 'move-provokes', moverId, provokerId: pid, fromSq, toSq });
      this.runRetaliations();
      if (this.isOver()) return;
    }
  }

  /**
   * Drain and resolve every queued retaliation packet — an `opportunity-attack` swing, or a
   * `damage-taken` retaliation (Hellish Rebuke / Storm's Thunder / a blessing aura). Called
   * after each attack resolves, so a retaliation never runs recursively inside `runAttack`.
   */
  private runRetaliations(): void {
    let guard = 0;
    while (guard++ < 20) {
      const queue = this.reactions.drainRetaliations();
      if (queue.length === 0) return;
      for (const r of queue) {
        if (this.isOver()) return;
        if (r.outcome.packet === 'attack') {
          this.performOpportunitySwing(r.reactorId, r.outcome.targetId);
        } else {
          this.applyRetaliationDamage(r.reactorId, r.reactionId, r.outcome);
        }
      }
    }
  }

  private performOpportunitySwing(pid: string, moverId: string): void {
    const slot = this.enc.slot(pid);
    if (!slot || this.enc.isDown(slot) || slot.ref.isIncapacitated()) return;
    if (slot.ref instanceof Monster) {
      this.monsterStrike(slot.ref, pid, moverId);
    } else {
      const { melee } = resolveWeapons(slot.ref);
      resolvePcAttack(this.enc, pid, moverId, this.log, { weapon: melee, hooks: this.hooks });
    }
  }

  /** Apply a flat retaliation-damage packet (no attack roll) and log it as an attack line. */
  private applyRetaliationDamage(
    reactorId: string,
    reactionId: string,
    o: { dice?: string; damageType?: string; targetId: string },
  ): void {
    const target = this.enc.slot(o.targetId);
    if (!target || this.enc.isDown(target)) return;
    const dmg = Math.max(0, rollDamage(o.dice ?? '0').total);
    const dealt =
      target.ref instanceof Monster
        ? Math.floor(dmg * target.ref.damageMultiplier(o.damageType ?? ''))
        : dmg;
    if (target.ref instanceof Monster) {
      target.ref.takeDamage(dealt);
      if (target.ref.isDown()) this.log.push({ kind: 'defeated', who: target.ref.name, xp: target.ref.xp });
    } else {
      const before = target.ref.hp;
      target.ref.takeDamage(dealt);
      if (before > 0 && target.ref.hp === 0) this.log.push({ kind: 'downed', who: target.ref.name });
    }
    this.log.push({
      kind: 'attack',
      attacker: reactorId,
      target: o.targetId,
      weapon: reactionId,
      natural: 0,
      total: 0,
      targetAC: 0,
      outcome: 'hit',
      damage: dealt,
      damageType: o.damageType ?? '',
      mode: 'normal',
    });
  }

  /** A dodging target imposes disadvantage on attacks against it. */
  private dodgeMod(targetId: string): { disadvantage?: boolean } {
    return this.dodgers.has(targetId) ? { disadvantage: true } : {};
  }

  /**
   * Rogue Sneak Attack dice for this attack, or undefined. Triggers once per turn when the
   * attacker flanks the target with an ally or the target is Prone/Restrained/Stunned/Paralyzed
   * (a stand-in for "you have advantage").
   */
  private sneakAttackDice(attackerId: string, targetId: string): string | undefined {
    if (this.turn.sneakUsed) return undefined;
    const pc = this.enc.slot(attackerId)?.ref;
    if (!(pc instanceof Character)) return undefined;
    const dice = featureState(pc).sneakAttackDice;
    if (dice <= 0) return undefined;
    const target = this.enc.slot(targetId);
    if (!target) return undefined;
    const flanked = this.enc.flanked(targetId, attackerId);
    const exposed = target.ref.conditions.some((c) =>
      ['Prone', 'Restrained', 'Stunned', 'Paralyzed'].includes(c.name),
    );
    return flanked || exposed ? `${dice}d6` : undefined;
  }

  private pcSpeed(id: string): number {
    const ref = this.enc.slot(id)?.ref;
    if (!(ref instanceof Character)) return 30;
    const gear = ref.inventory.reduce((s, i) => s + (i.equipped ? (i.auraSpeedBonus ?? 0) : 0), 0);
    return (ref.effectiveSpeed() ?? 30) + gear;
  }

  /** Opportunity-attack reach in squares: 2 for a Reach melee weapon / a 10-ft melee monster
   *  profile, 1 otherwise. Fed to `GridEncounter.move` / `provokedAlong` so a polearm threatens
   *  the 10-ft ring, and reused by the threat-envelope build (`threatEnvelopes`). */
  threatCellsOf(id: string): number {
    const ref = this.enc.slot(id)?.ref;
    if (ref instanceof Character) {
      return resolveWeapons(ref).melee.stats.reach ? 2 : 1;
    }
    if (ref instanceof Monster) {
      const melee = ref.attackProfiles().filter((p) => !p.ranged);
      const reachFt = Math.max(0, ...melee.map((p) => p.rangeFeet[0]));
      return reachFt >= 10 ? 2 : 1;
    }
    return 1;
  }

  /** Optional: for testing / "auto" fallback — the max damage-dealing dice for a spell at a level. */
  static spellDice(
    effect: SpellEffect,
    slotLevel: number,
    characterLevel: number,
  ): string | undefined {
    return diceForCast(effect, slotLevel, characterLevel);
  }

  /**
   * A simple decision policy for the current PC: emergency heal a bloodied/downed ally, else AoE
   * a cluster, else nuke / attack the lowest-HP reachable enemy, else move toward the fight, else
   * end the turn. Used by "auto-resolve" and as a per-turn suggestion.
   */
  suggest(): CombatChoice {
    const choices = this.choices();
    if (choices.length === 0) return { kind: 'endTurn', label: 'End turn' };
    const pc = this.enc.slot(this.turn.actorId)!.ref as Character;

    const casts = choices.filter(
      (c): c is Extract<CombatChoice, { kind: 'cast' }> => c.kind === 'cast',
    );
    const attacks = choices.filter(
      (c): c is Extract<CombatChoice, { kind: 'attack' }> => c.kind === 'attack',
    );

    // Heal a downed / badly-hurt ally (the full party — a downed ally isn't in alliesOf()).
    const mates = this.enc.party.members.filter((m) => m.name !== this.turn.actorId && !m.isDead());
    const patient = mates
      .filter((a) => a.isUnconscious() || (a.hp > 0 && a.hp < a.maxHP * 0.35))
      .sort((a, b) => a.hp - b.hp)[0];
    if (patient) {
      const heal = casts.find(
        (c) => this.book?.get(c.spellSlug)?.kind === 'heal' && c.targetIds[0] === patient.name,
      );
      if (heal) return heal;
      // Cleric out of heal spells with a *downed* ally in reach: spend Channel Divinity on
      // Divine Spark to get them up. (Not for the merely-bloodied case — the resource is scarce.)
      if (patient.isUnconscious()) {
        const sparkHeal = choices.find(
          (c) => c.kind === 'divineSpark' && c.heal && c.targetId === patient.name,
        );
        if (sparkHeal) return sparkHeal;
      }
    }

    const isCaster = pc.cantripsKnown.length > 0 || pc.spellsPrepared.length > 0;
    const bloodied = pc.hp > 0 && pc.hp < pc.maxHP * TUNING.BLOODIED_FRACTION;
    const myPos = this.enc.posOf(this.turn.actorId);
    const enemyInReach = this.enc.adjacentEnemies(this.turn.actorId).length > 0;
    const moveChoice = choices.find(
      (c): c is Extract<CombatChoice, { kind: 'move' }> => c.kind === 'move',
    );
    /** Synthesise a `moveTo` heading for `dest`, clipped to the turn's *remaining* movement.
     *  Passing `feetLeft` (not full speed) means a step onto difficult terrain the actor can no
     *  longer afford yields no path — `suggest` then ends the turn instead of looping. */
    const moveTowardChoice = (dest: Coord, label: string): CombatChoice | undefined => {
      if (this.turn.feetLeft <= 0) return undefined;
      const { path, end } = this.enc.stepToward(this.turn.actorId, dest, this.turn.feetLeft);
      if (path.length < 2) return undefined;
      return { kind: 'moveTo', dest: end, path, label };
    };

    // Barbarian: rage up front. Fighter: Second Wind when bloodied.
    const rage = choices.find((c) => c.kind === 'rage');
    if (rage) return rage;
    const sw = choices.find((c) => c.kind === 'secondWind');
    if (sw && bloodied) return sw;
    // A potion for whoever is on the floor beside us, then for ourselves.
    const potions = choices.filter((c) => c.kind === 'potion');
    const potion =
      potions.find((c) => this.enc.party.member(c.targetId)?.isUnconscious()) ??
      (bloodied ? potions.find((c) => c.targetId === pc.name) : undefined);
    if (potion) return potion;
    // Bard: open the fight by handing an inspiration die to an ally.
    if (this.enc.round <= 1) {
      const insp = choices.find((c) => c.kind === 'bardicInspiration');
      if (insp) return insp;
    }

    // A caster caught in reach of an enemy backs off to the reachable square farthest from all
    // enemies before doing anything else. Exception: when it is the *last* enemy standing, kiting
    // is futile (it just chases) — stand and fight, or a caster-only party stalls the fight out.
    const loneEnemyInReach = enemyInReach && this.enc.enemiesOf(this.turn.actorId).length === 1;
    if (isCaster && enemyInReach && !loneEnemyInReach && moveChoice && moveChoice.reachable.length > 0) {
      const foes = this.enc.enemiesOf(this.turn.actorId);
      const distToNearestFoe = (sq: Coord) => Math.min(...foes.map((e) => chebyshev(sq, e.pos)));
      const safest = [...moveChoice.reachable].sort(
        (a, b) => distToNearestFoe(b.pos) - distToNearestFoe(a.pos),
      )[0];
      if (safest && distToNearestFoe(safest.pos) > 1) {
        return { kind: 'moveTo', dest: safest.pos, path: safest.path, label: 'Retreat' };
      }
    }

    if (!this.turn.hasActed) {
      // Dragonborn: Breath Weapon replaces the attack when it would catch two or more.
      const breath = choices.find(
        (c): c is Extract<CombatChoice, { kind: 'breathWeapon' }> => c.kind === 'breathWeapon',
      );
      if (
        breath &&
        this.enc
          .enemiesOf(this.turn.actorId)
          .filter((e) => this.enc.canReach(this.turn.actorId, e.id, 15)).length >= 2
      ) {
        return breath;
      }

      // AoE: the templated placement that catches the most creatures without clipping an ally
      // (castChoices only emits placements that catch ≥1 enemy; the label flags ally overlap).
      const aoe = casts
        .filter((c) => {
          const eff = this.book?.get(c.spellSlug);
          return !!eff?.template && c.targetIds.length >= 2 && !c.label.includes('ally!');
        })
        .sort((a, b) => b.targetIds.length - a.targetIds.length)[0];
      if (aoe) return aoe;

      // Single-target leveled nuke.
      const nuke = casts.find((c) => {
        const eff = this.book?.get(c.spellSlug);
        return (
          eff &&
          !eff.isCantrip &&
          (eff.kind === 'attack-damage' || eff.kind === 'auto-damage' || eff.kind === 'save-damage')
        );
      });
      if (nuke) return nuke;

      // A caster with a damage cantrip prefers it over a weak weapon poke.
      if (isCaster) {
        const cantrip = casts.find((c) => this.book?.get(c.spellSlug)?.isCantrip);
        if (cantrip) return cantrip;
      }
    }

    // Weapon attack the lowest-HP reachable enemy — first attack or an Extra Attack. Prefer a
    // melee swing while something is in reach; fall back to the ranged option otherwise.
    if (attacks.length > 0) {
      const preferred = enemyInReach ? attacks.filter((a) => !a.ranged) : attacks;
      const pool = preferred.length ? preferred : attacks;
      const chosen = [...pool].sort(
        (a, b) =>
          (this.enc.slot(a.targetId)?.ref.hp ?? 0) - (this.enc.slot(b.targetId)?.ref.hp ?? 0),
      )[0];
      // Paladin: upgrade to the Smite variant against the same target when the extra radiant
      // likely secures the kill (2-5d8 on top of the weapon hit), or it's the last enemy left.
      const targetHp = this.enc.slot(chosen.targetId)?.ref.hp ?? 0;
      const lastEnemy = this.enc.enemiesOf(this.turn.actorId).length === 1;
      const smite = pool.find((a) => a.targetId === chosen.targetId && a.smiteSlotLevel);
      if (smite && (targetHp <= 14 || lastEnemy)) return smite;
      return chosen;
    }

    // Monk: after the Attack action, spend a spare Focus Point on Flurry of Blows — it's a
    // bonus action, so it never costs the main attack. Keep one point back for Stunning Strike.
    const flurry = choices.find((c) => c.kind === 'flurryOfBlows');
    if (flurry && (pc.getResource('Focus Points')?.current ?? 0) > 1) return flurry;

    // Fighter: the action is spent; surge if there is still something in reach to hit.
    const surge = choices.find((c) => c.kind === 'actionSurge');
    if (surge && enemyInReach) return surge;

    // Non-caster with nothing in reach, or a caster out of everything: try a cantrip anyway.
    if (!this.turn.hasActed) {
      const cantrip = casts.find((c) => this.book?.get(c.spellSlug)?.isCantrip);
      if (cantrip) return cantrip;
    }

    // Close distance toward the nearest enemy.
    if (moveChoice && pc.hp > 0) {
      const foes = this.enc.enemiesOf(this.turn.actorId);
      if (foes.length > 0) {
        const nearest = [...foes].sort(
          (a, b) => chebyshev(myPos, a.pos) - chebyshev(myPos, b.pos),
        )[0];
        const advance = moveTowardChoice(nearest.pos, 'Advance');
        if (advance) return advance;
      }
    }

    // Bloodied with nothing useful to do — take the Dodge rather than stand and be hit.
    if (bloodied && !this.turn.hasActed) {
      const dodge = choices.find((c) => c.kind === 'dodge');
      if (dodge) return dodge;
    }

    return { kind: 'endTurn', label: 'End turn' };
  }

  /**
   * Auto-play to a terminal state using `suggest()` each PC turn. Returns `true` on a real
   * terminal state, `false` if the no-progress breaker tripped (the auto-player is oscillating —
   * e.g. a caster kiting a boss it can't finish — and the caller should treat the fight as
   * unresolved).
   */
  runToEnd(maxSteps = 4000): boolean {
    let steps = 0;
    // No-progress breaker: track the *lowest* total board HP seen. A round that fails to set a
    // new minimum is a non-progress round; STALL_ROUNDS of them in a row and we bail. Keying on
    // "strict new low" rather than "exactly equal" means a fight that only trickles 1-2 chip
    // damage per round while going nowhere still trips it.
    const totalHp = () =>
      [...this.enc.party.members, ...this.enc.monsters].reduce((s, c) => s + Math.max(0, c.hp), 0);
    let bestHp = totalHp();
    let lastRound = this.enc.round;
    let stallRounds = 0;
    const STALL_ROUNDS = 40;
    while (!this.isOver() && steps++ < maxSteps) {
      if (this.enc.round !== lastRound) {
        lastRound = this.enc.round;
        const hp = totalHp();
        if (hp < bestHp) {
          bestHp = hp;
          stallRounds = 0;
        } else if (++stallRounds >= STALL_ROUNDS) {
          return false;
        }
      }
      if (!this.turn.isPC) {
        // advanceThroughNonPlayers already ran in the constructor / after endTurn; safety net:
        this.endTurn();
        continue;
      }
      const choice = this.suggest();
      const posBefore =
        choice.kind === 'moveTo'
          ? `${this.enc.posOf(this.turn.actorId).x},${this.enc.posOf(this.turn.actorId).y}`
          : '';
      this.act(choice);
      if (choice.kind === 'endTurn') continue;
      // A `moveTo` that didn't actually move (budget can't pay for the next square — e.g. it's
      // difficult terrain) would otherwise be re-suggested forever. Stuck ⇒ end the turn.
      if (
        choice.kind === 'moveTo' &&
        `${this.enc.posOf(this.turn.actorId).x},${this.enc.posOf(this.turn.actorId).y}` ===
          posBefore
      ) {
        this.endTurn();
        continue;
      }
      // End the turn once the action is spent AND there's no Extra Attack or worthwhile move left.
      const next = this.suggest();
      if (this.turn.hasActed && next.kind === 'endTurn') this.endTurn();
    }
    return this.isOver();
  }
}

/** Min/max total for a dice notation (e.g. "2d6+3" -> {lo: 5, hi: 15}), without rolling. */
function diceRange(notation: string): { lo: number; hi: number } {
  try {
    const { count, sides, modifier } = parseNotation(notation);
    return { lo: Math.max(0, count + modifier), hi: count * sides + modifier };
  } catch {
    return { lo: 0, hi: 0 };
  }
}
