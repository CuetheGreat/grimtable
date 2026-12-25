/**
 * The reaction subsystem: a per-creature "one reaction per round" budget, a set of typed trigger
 * windows the attack resolver emits into, and a {@link ReactionResolver} that finds eligible
 * reactors and applies their effect. v1 is policy-only — every reaction decides via a heuristic
 * ({@link ReactionKind.decide}); there is no human prompt.
 *
 * Reaction kinds register themselves into a module-level registry (see U6/U7). The resolver is
 * owned by {@link module:game/combat/CombatSession} and fed a {@link ReactionHooks} bundle that
 * threads into `resolveAttack.ts` on the same channel as `log`.
 *
 * @module game/combat/reactions
 */

import { chebyshevFeet, type Coord } from './grid';
import type { CombatLog } from './events';
import type { GridEncounter, GridSlot } from './GridEncounter';
import type { Spellbook } from './spellbook';
import { Monster } from './Monster';
import { Character } from '../../engine/character';
import { rollDie } from '../../engine/dice';
import { featureState } from '../progression/classFeatures';
import { GIANT_BOONS } from '../progression/speciesTraits';

// --- Policy knobs (U8 formalises these) --------------------------------------------------------

/** Feet between two combatants' anchor squares, or the height between them if that is more. */
const apartFt = (enc: GridEncounter, a: GridSlot, b: GridSlot): number =>
  Math.max(chebyshevFeet(a.pos, b.pos), enc.heightFeetBetween(a.id, b.id));

/**
 * The single knob for every policy-only `decide` heuristic. U10 tunes these against the balance
 * sim; nothing else in the reaction kinds hardcodes a threshold.
 */
export const REACTION_POLICY = {
  /** Fire a damage-reducer / Shield when the hit would leave the target at or below this
   *  fraction of max HP (or drop it). */
  wouldDownFraction: 0.35,
  /** Also fire a damage-reducer for a single hit at or above this fraction of max HP. */
  bigHitFraction: 0.25,
  /** Shield: only cast when the caster is already at or below this fraction of max HP. */
  shieldWhenBelowFraction: 0.35,
  /** Hellish Rebuke: only cast when at or below this fraction of max HP ("bloodied"). */
  rebukeWhenBelowFraction: 0.5,
  /** Cutting Words: spend a die when the hit beats AC by at most this much (a die might flip it). */
  cuttingWordsMaxMargin: 6,
};

/** The `giantBoon` kind on a Goliath's `Giant Ancestry: <name>` trait, or undefined. */
function giantBoonKind(ref: unknown): (typeof GIANT_BOONS)[string] | undefined {
  if (!(ref instanceof Character)) return undefined;
  const t = ref.traits.find((x) => x.name.startsWith('Giant Ancestry: '))?.name ?? '';
  const name = t.slice('Giant Ancestry: '.length);
  return GIANT_BOONS[name];
}

/** Would `incoming` damage drop `ref` or leave it very low? */
function isDangerousHit(ref: { hp: number; maxHP?: number }, incoming: number): boolean {
  const max = ref.maxHP ?? ref.hp;
  if (incoming >= ref.hp) return true;
  if (max <= 0) return false;
  return (
    ref.hp - incoming <= max * REACTION_POLICY.wouldDownFraction ||
    incoming >= max * REACTION_POLICY.bigHitFraction
  );
}

// --- Triggers -------------------------------------------------------------------------------

export type ReactionTrigger =
  | { kind: 'move-provokes'; moverId: string; provokerId: string; fromSq: Coord; toSq: Coord }
  | { kind: 'attack-declared'; attackerId: string; defenderId: string; profileName: string }
  | {
      kind: 'attack-hit';
      attackerId: string;
      defenderId: string;
      natural: number;
      total: number;
      targetAC: number;
    }
  | { kind: 'damage-pending'; sourceId: string; targetId: string; amount: number; damageType: string }
  | { kind: 'damage-taken'; sourceId: string; targetId: string; amount: number; damageType: string };

export type ReactionTriggerKind = ReactionTrigger['kind'];

// --- Outcomes ----------------------------------------------------------------------------------

/**
 * What a fired reaction does to the in-flight attack. The trigger site merges the outcomes it
 * gets back and applies them: `acBonus`/`attackMode`/`rollDelta` cause one re-evaluation of the
 * triggering attack (R9); `negateHit` short-circuits to the miss path; `damageAmount` replaces
 * the pending damage; `retaliation` is queued by the session and resolved after the current
 * attack unwinds (never recursively).
 */
export type ReactionOutcome =
  | { kind: 'acBonus'; amount: number }
  | { kind: 'negateHit' }
  | { kind: 'rollDelta'; dice: string }
  | { kind: 'damageAmount'; amount: number }
  | { kind: 'attackMode'; mode: 'advantage' | 'disadvantage' }
  | {
      kind: 'retaliation';
      packet: 'attack' | 'damage';
      targetId: string;
      /** For `packet: 'damage'`. */
      dice?: string;
      damageType?: string;
    };

// --- Reaction kinds --------------------------------------------------------------------------

/** Everything a {@link ReactionKind} callback needs to decide and act. */
export interface ReactionContext {
  trigger: ReactionTrigger;
  enc: GridEncounter;
  log: CombatLog;
  book?: Spellbook;
  /** Active budget-exempt reaction auras this fight (e.g. 'lightning-retaliation'). */
  activeAuras: ReadonlySet<string>;
  /** The combatant being offered this reaction. */
  reactorId: string;
}

export interface ReactionKind {
  /** Stable id, surfaced in the `reaction` combat event and used in tests. */
  id: string;
  /**
   * True for item/blessing auras that are not a creature's own reaction — they ignore the
   * per-creature budget (R4) and fire on every qualifying trigger.
   */
  budgetExempt: boolean;
  /** Does this reactor have the feature/spell/resource, is the trigger a match, is it in range,
   *  is the reactor conscious and able to act? Must not mutate state. */
  eligible(ctx: ReactionContext): boolean;
  /** Policy heuristic — should the reaction fire now? Must not mutate state. */
  decide(ctx: ReactionContext): boolean;
  /** Fire the reaction: spend any spell slot / inspiration die here, return the effect (or
   *  null for a no-op). The budget spend is handled by the resolver, not here. */
  apply(ctx: ReactionContext): ReactionOutcome | null;
}

const REGISTRY: ReactionKind[] = [];

/** Register a reaction kind. Called at module load by the kind's own file (U3/U6/U7). */
export function registerReaction(kind: ReactionKind): void {
  if (REGISTRY.some((k) => k.id === kind.id)) {
    throw new Error(`reaction kind "${kind.id}" already registered`);
  }
  REGISTRY.push(kind);
}

/** Test seam: drop all registrations (used by unit tests that install stub kinds). */
export function __resetReactions(): void {
  REGISTRY.length = 0;
}

/** Test seam: the current registry, read-only. */
export function __registeredReactions(): readonly ReactionKind[] {
  return REGISTRY;
}

// --- Resolver ------------------------------------------------------------------------------------

export interface ReactionResolverDeps {
  enc: GridEncounter;
  log: CombatLog;
  /** The session's per-round reaction budget: creature id → reaction already spent this round. */
  reactionSpent: Set<string>;
  book?: Spellbook;
  /** Active budget-exempt reaction auras (blessings/items). */
  activeAuras?: ReadonlySet<string>;
}

/** A `retaliation` outcome plus the creature and kind that produced it, queued for the session
 *  to resolve once the triggering attack has fully unwound (never recursively). */
export interface QueuedRetaliation {
  reactorId: string;
  reactionId: string;
  outcome: Extract<ReactionOutcome, { kind: 'retaliation' }>;
}

/**
 * Given a trigger, walk the registry for every combatant, spend the budget, and apply the
 * reactions that fire. Returns the merged outcomes for the trigger site to honour. At most one
 * reaction fires per eligible reactor per trigger (R10); multiple distinct creatures may each
 * react to the same trigger.
 */
export class ReactionResolver {
  private readonly enc: GridEncounter;
  private readonly log: CombatLog;
  private readonly reactionSpent: Set<string>;
  private readonly book?: Spellbook;
  private readonly activeAuras: ReadonlySet<string>;
  /** Retaliation outcomes waiting for the session to resolve them post-attack. */
  private retaliations: QueuedRetaliation[] = [];

  constructor(deps: ReactionResolverDeps) {
    this.enc = deps.enc;
    this.log = deps.log;
    this.reactionSpent = deps.reactionSpent;
    this.book = deps.book;
    this.activeAuras = deps.activeAuras ?? new Set();
  }

  /**
   * Run every registered kind against `trigger` for every combatant. `retaliation` outcomes are
   * queued (drain with {@link drainRetaliations}); all other outcomes are returned for the
   * trigger site to apply to the in-flight attack.
   */
  resolve(trigger: ReactionTrigger): ReactionOutcome[] {
    if (REGISTRY.length === 0) return [];
    const outcomes: ReactionOutcome[] = [];
    for (const reactorId of this.enc.allCombatantIds()) {
      for (const kind of REGISTRY) {
        if (!kind.budgetExempt && this.reactionSpent.has(reactorId)) continue;
        const ctx: ReactionContext = {
          trigger,
          enc: this.enc,
          log: this.log,
          book: this.book,
          activeAuras: this.activeAuras,
          reactorId,
        };
        if (!kind.eligible(ctx)) continue;
        if (!kind.decide(ctx)) continue;
        if (!kind.budgetExempt) this.reactionSpent.add(reactorId);
        const outcome = kind.apply(ctx);
        this.log.push({
          kind: 'reaction',
          who: reactorId,
          reaction: kind.id,
          trigger: trigger.kind,
          ...(outcome ? { detail: describeOutcome(outcome) } : {}),
        });
        if (outcome?.kind === 'retaliation') {
          this.retaliations.push({ reactorId, reactionId: kind.id, outcome });
        } else if (outcome) {
          outcomes.push(outcome);
        }
        // R10: one reaction per reactor per trigger.
        break;
      }
    }
    return outcomes;
  }

  /** Take (and clear) the queued retaliation packets. */
  drainRetaliations(): QueuedRetaliation[] {
    const q = this.retaliations;
    this.retaliations = [];
    return q;
  }
}

function describeOutcome(o: ReactionOutcome): string {
  switch (o.kind) {
    case 'acBonus':
      return `+${o.amount} AC`;
    case 'negateHit':
      return 'negates the hit';
    case 'rollDelta':
      return `-${o.dice} to the roll`;
    case 'damageAmount':
      return `damage → ${o.amount}`;
    case 'attackMode':
      return o.mode;
    case 'retaliation':
      return o.packet === 'damage' ? `${o.dice} ${o.damageType} back` : 'strikes back';
  }
}

// --- Hooks --------------------------------------------------------------------------------------

/**
 * The bundle threaded into `resolvePcAttack` / `resolveMonsterAttack` / `runAttack`. Every method
 * is a plain call into {@link ReactionResolver.resolve} for the matching trigger; when the bundle
 * is absent (a direct resolver caller, or a test helper), no reactions fire.
 */
export interface ReactionHooks {
  onAttackDeclared(t: Extract<ReactionTrigger, { kind: 'attack-declared' }>): ReactionOutcome[];
  onAttackHit(t: Extract<ReactionTrigger, { kind: 'attack-hit' }>): ReactionOutcome[];
  onDamagePending(t: Extract<ReactionTrigger, { kind: 'damage-pending' }>): ReactionOutcome[];
  onDamageTaken(t: Extract<ReactionTrigger, { kind: 'damage-taken' }>): ReactionOutcome[];
}

/** Build a {@link ReactionHooks} bundle backed by a resolver. */
export function makeReactionHooks(resolver: ReactionResolver): ReactionHooks {
  return {
    onAttackDeclared: (t) => resolver.resolve(t),
    onAttackHit: (t) => resolver.resolve(t),
    onDamagePending: (t) => resolver.resolve(t),
    onDamageTaken: (t) => resolver.resolve(t),
  };
}

// --- Built-in reaction kinds ---------------------------------------------------------------------

/**
 * The opportunity attack, folded into the reaction budget. Its `apply` returns a
 * `retaliation: 'attack'` outcome; {@link module:game/combat/CombatSession} executes the actual
 * swing (keeping the attack resolvers out of this module to avoid an import cycle).
 */
const OPPORTUNITY_ATTACK: ReactionKind = {
  id: 'opportunity-attack',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'move-provokes') return false;
    if (ctx.reactorId !== ctx.trigger.provokerId) return false;
    const slot = ctx.enc.slot(ctx.reactorId);
    if (!slot || ctx.enc.isDown(slot) || slot.ref.isIncapacitated()) return false;
    if (slot.ref instanceof Monster) return slot.ref.attackProfiles().length > 0;
    return true; // a PC always has at least an unarmed strike
  },
  decide() {
    return true; // the free swing is always taken while the reaction is available
  },
  apply(ctx) {
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'move-provokes' }>;
    return { kind: 'retaliation', packet: 'attack', targetId: t.moverId };
  },
};

// Fighting Style: Protection — impose disadvantage on an attack against a nearby ally.
const PROTECTION: ReactionKind = {
  id: 'protection',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'attack-declared') return false;
    const { attackerId, defenderId } = ctx.trigger;
    if (ctx.reactorId === defenderId || ctx.reactorId === attackerId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    const ally = ctx.enc.slot(defenderId);
    if (!me || !ally || ctx.enc.isDown(me) || !(me.ref instanceof Character)) return false;
    if (me.ref.isIncapacitated()) return false;
    if (!featureState(me.ref).protection) return false;
    if (!me.ref.inventory.some((i) => i.equipped && i.slot === 'shield')) return false;
    if (me.side !== ally.side) return false; // only defends allies
    return apartFt(ctx.enc, me, ally) <= 5;
  },
  decide: () => true, // costs no resource — always worth it while eligible
  apply: () => ({ kind: 'attackMode', mode: 'disadvantage' }),
};

// Rogue Uncanny Dodge — halve one instance of attack damage the target can see.
const UNCANNY_DODGE: ReactionKind = {
  id: 'uncanny-dodge',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'damage-pending') return false;
    if (ctx.reactorId !== ctx.trigger.targetId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    if (!me || !(me.ref instanceof Character) || ctx.enc.isDown(me)) return false;
    if (!featureState(me.ref).uncannyDodge) return false;
    // "an attack you can see" — approximated as the source being on the board.
    return !!ctx.enc.slot(ctx.trigger.sourceId);
  },
  decide(ctx) {
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'damage-pending' }>;
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    return isDangerousHit(me, t.amount);
  },
  apply(ctx) {
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'damage-pending' }>;
    return { kind: 'damageAmount', amount: Math.floor(t.amount / 2) };
  },
};

// College of Lore — Cutting Words: spend a Bardic Inspiration use to dock an attacker's roll.
const CUTTING_WORDS: ReactionKind = {
  id: 'cutting-words',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'attack-hit') return false;
    if (ctx.reactorId === ctx.trigger.attackerId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    const attacker = ctx.enc.slot(ctx.trigger.attackerId);
    if (!me || !attacker || ctx.enc.isDown(me) || !(me.ref instanceof Character)) return false;
    if (me.ref.isIncapacitated()) return false;
    if (attacker.side === me.side) return false; // never dock an ally's roll
    if (!featureState(me.ref).cuttingWords) return false;
    if ((me.ref.getResource('Bardic Inspiration')?.current ?? 0) <= 0) return false;
    return apartFt(ctx.enc, me, attacker) <= 60;
  },
  decide(ctx) {
    // Worth a die when the hit is solid (beats AC by a few) — it might turn it into a miss.
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'attack-hit' }>;
    return t.total - t.targetAC <= REACTION_POLICY.cuttingWordsMaxMargin;
  },
  apply(ctx) {
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    me.useResource('Bardic Inspiration');
    return { kind: 'rollDelta', dice: featureState(me).cuttingWords ?? 'd6' };
  },
};

// Goliath Giant Ancestry — Stone's Endurance: reduce incoming damage by 1d12 + CON.
const STONES_ENDURANCE: ReactionKind = {
  id: 'stones-endurance',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'damage-pending') return false;
    if (ctx.reactorId !== ctx.trigger.targetId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    if (!me || !(me.ref instanceof Character) || ctx.enc.isDown(me)) return false;
    if (giantBoonKind(me.ref) !== 'stone-endurance') return false;
    return (me.ref.getResource("Giant's Might")?.current ?? 0) > 0;
  },
  decide(ctx) {
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'damage-pending' }>;
    return isDangerousHit(ctx.enc.slot(ctx.reactorId)!.ref as Character, t.amount);
  },
  apply(ctx) {
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'damage-pending' }>;
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    me.useResource("Giant's Might");
    const reduction = rollDie(12) + me.abilityModifier('con');
    return { kind: 'damageAmount', amount: Math.max(0, t.amount - Math.max(0, reduction)) };
  },
};

// Goliath Giant Ancestry — Storm's Thunder: 1d8 thunder to whoever hit you.
const STORMS_THUNDER: ReactionKind = {
  id: 'storms-thunder',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'damage-taken') return false;
    if (ctx.reactorId !== ctx.trigger.targetId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    const attacker = ctx.enc.slot(ctx.trigger.sourceId);
    if (!me || !attacker || !(me.ref instanceof Character) || ctx.enc.isDown(me)) return false;
    if (giantBoonKind(me.ref) !== 'storm-thunder') return false;
    if ((me.ref.getResource("Giant's Might")?.current ?? 0) <= 0) return false;
    return apartFt(ctx.enc, me, attacker) <= 10;
  },
  decide: () => true,
  apply(ctx) {
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    me.useResource("Giant's Might");
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'damage-taken' }>;
    return { kind: 'retaliation', packet: 'damage', targetId: t.sourceId, dice: '1d8', damageType: 'thunder' };
  },
};

/** The lowest spell-slot level >= `min` the character can still spend, or 0 if none. */
function lowestSlot(ref: Character, min = 1): number {
  for (let lvl = min; lvl < ref.spellSlots.length; lvl++) {
    if ((ref.spellSlots[lvl] ?? 0) > 0) return lvl;
  }
  return 0;
}

const knowsSpell = (ref: Character, slug: string) =>
  ref.spellsPrepared.includes(slug) || ref.cantripsKnown.includes(slug);

// Shield (spell) — +5 AC re-compare against the triggering attack; costs a level-1+ slot.
const SHIELD_SPELL: ReactionKind = {
  id: 'shield-spell',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'attack-hit') return false;
    if (ctx.reactorId !== ctx.trigger.defenderId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    if (!me || !(me.ref instanceof Character) || ctx.enc.isDown(me)) return false;
    if (me.ref.isIncapacitated()) return false;
    return knowsSpell(me.ref, 'shield') && lowestSlot(me.ref, 1) > 0;
  },
  decide(ctx) {
    // Only worth a slot when the hit is close (a re-compare with +5 AC can flip it) AND the
    // hit is dangerous.
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'attack-hit' }>;
    if (t.total - t.targetAC > 4) return false; // +5 can't turn this into a miss
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    return me.hp <= me.maxHP * REACTION_POLICY.shieldWhenBelowFraction;
  },
  apply(ctx) {
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    me.expendSlot(lowestSlot(me, 1) || 1);
    return { kind: 'acBonus', amount: 5 };
  },
};

// Hellish Rebuke (spell) — 2d10 fire back at a visible attacker; costs a level-1+ slot.
const HELLISH_REBUKE: ReactionKind = {
  id: 'hellish-rebuke',
  budgetExempt: false,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'damage-taken') return false;
    if (ctx.reactorId !== ctx.trigger.targetId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    const attacker = ctx.enc.slot(ctx.trigger.sourceId);
    if (!me || !attacker || !(me.ref instanceof Character) || ctx.enc.isDown(me)) return false;
    if (me.ref.isIncapacitated()) return false;
    return knowsSpell(me.ref, 'hellish-rebuke') && lowestSlot(me.ref, 1) > 0;
  },
  decide(ctx) {
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    return me.hp <= me.maxHP * REACTION_POLICY.rebukeWhenBelowFraction;
  },
  apply(ctx) {
    const me = ctx.enc.slot(ctx.reactorId)!.ref as Character;
    me.expendSlot(lowestSlot(me, 1) || 1);
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'damage-taken' }>;
    return { kind: 'retaliation', packet: 'damage', targetId: t.sourceId, dice: '2d10', damageType: 'fire' };
  },
};

// The Stormcaller's Thornmantle blessing — 1d8 lightning to a melee attacker. Budget-exempt:
// it is an aura, not the wearer's one reaction.
const LIGHTNING_RETALIATION: ReactionKind = {
  id: 'lightning-retaliation',
  budgetExempt: true,
  eligible(ctx) {
    if (ctx.trigger.kind !== 'damage-taken') return false;
    if (!ctx.activeAuras.has('lightning-retaliation')) return false;
    if (ctx.reactorId !== ctx.trigger.targetId) return false;
    const me = ctx.enc.slot(ctx.reactorId);
    const attacker = ctx.enc.slot(ctx.trigger.sourceId);
    if (!me || !attacker || !(me.ref instanceof Character)) return false;
    return apartFt(ctx.enc, me, attacker) <= 5; // melee attacker only
  },
  decide: () => true,
  apply(ctx) {
    const t = ctx.trigger as Extract<ReactionTrigger, { kind: 'damage-taken' }>;
    return { kind: 'retaliation', packet: 'damage', targetId: t.sourceId, dice: '1d8', damageType: 'lightning' };
  },
};

/**
 * (Re)register every built-in reaction kind. Called once at module load, and by tests that
 * used {@link __resetReactions} to install stub kinds and want the real ones back.
 */
export function registerBuiltinReactions(): void {
  const kinds = [
    OPPORTUNITY_ATTACK,
    PROTECTION,
    UNCANNY_DODGE,
    CUTTING_WORDS,
    STONES_ENDURANCE,
    STORMS_THUNDER,
    SHIELD_SPELL,
    HELLISH_REBUKE,
    LIGHTNING_RETALIATION,
  ];
  for (const k of kinds) {
    if (!REGISTRY.some((r) => r.id === k.id)) REGISTRY.push(k);
  }
}

registerBuiltinReactions();
