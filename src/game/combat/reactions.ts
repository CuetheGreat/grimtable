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

import type { Coord } from './grid';
import type { CombatLog } from './events';
import type { GridEncounter } from './GridEncounter';
import type { Spellbook } from './spellbook';
import { Monster } from './Monster';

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
  /** Retaliation outcomes waiting for the session to resolve them post-attack. */
  private retaliations: QueuedRetaliation[] = [];

  constructor(deps: ReactionResolverDeps) {
    this.enc = deps.enc;
    this.log = deps.log;
    this.reactionSpent = deps.reactionSpent;
    this.book = deps.book;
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

/**
 * (Re)register every built-in reaction kind. Called once at module load, and by tests that
 * used {@link __resetReactions} to install stub kinds and want the real ones back.
 */
export function registerBuiltinReactions(): void {
  for (const k of [OPPORTUNITY_ATTACK]) {
    if (!REGISTRY.some((r) => r.id === k.id)) REGISTRY.push(k);
  }
}

registerBuiltinReactions();
