/**
 * Reaction subsystem regression suite. Seeded dice throughout (memory: fresh-dice-seeded-world).
 *
 * Covers the U1–U3 slice: the resolver's budget/eligibility/decide contract, the per-round
 * reaction budget on CombatSession, and the opportunity attack folded into that budget (AE1).
 *
 * @module tests/game/reactions
 */
import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { enableSeededDice, disableSeededDice } from '../helpers/seededDice';
import { scenario } from '../helpers/combatScenario';
import {
  ReactionResolver,
  registerReaction,
  registerBuiltinReactions,
  __resetReactions,
  type ReactionKind,
  type ReactionTrigger,
} from '../../src/game/combat/reactions';
import type { ReactionHooks, ReactionOutcome } from '../../src/game/combat/reactions';
import { resolveMonsterAttack, resolvePcAttack } from '../../src/game/combat/resolveAttack';
import { CombatLog } from '../../src/game/combat/events';
import { Character } from '../../src/engine/character';
import type { GridEncounter } from '../../src/game/combat/GridEncounter';

/** A hooks bundle that returns fixed outcomes for named windows — targeted wiring tests that
 *  don't depend on the real ReactionKind registry (those land in U6/U7). */
function stubHooks(over: Partial<Record<keyof ReactionHooks, ReactionOutcome[]>>): ReactionHooks {
  const at = (k: keyof ReactionHooks) => over[k] ?? [];
  return {
    onAttackDeclared: () => at('onAttackDeclared'),
    onAttackHit: () => at('onAttackHit'),
    onDamagePending: () => at('onDamagePending'),
    onDamageTaken: () => at('onDamageTaken'),
  };
}

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});
beforeEach(() => {
  enableSeededDice('reactions');
});
afterEach(() => {
  disableSeededDice();
});

// --- Resolver contract (stub kinds) -------------------------------------------------------------

describe('ReactionResolver contract', () => {
  let calls: string[];
  const move: ReactionTrigger = {
    kind: 'move-provokes',
    moverId: 'M',
    provokerId: 'P',
    fromSq: { x: 0, y: 0 },
    toSq: { x: 1, y: 0 },
  };
  // A one-combatant fake encounter — the resolver only calls allCombatantIds() + passes ctx through.
  const fakeEnc = { allCombatantIds: () => ['P'] } as unknown as GridEncounter;

  const stub = (over: Partial<ReactionKind> & { id: string }): ReactionKind => ({
    budgetExempt: false,
    eligible: () => true,
    decide: () => true,
    apply: () => null,
    ...over,
  });

  beforeEach(() => {
    calls = [];
    __resetReactions();
  });
  afterEach(() => {
    __resetReactions();
    registerBuiltinReactions();
  });

  const resolver = (spent: Set<string>) =>
    new ReactionResolver({ enc: fakeEnc, log: new CombatLog(), reactionSpent: spent });

  test('empty registry returns no outcomes', () => {
    expect(resolver(new Set()).resolve(move)).toEqual([]);
  });

  test('an ineligible kind is never asked to decide or apply', () => {
    registerReaction(
      stub({
        id: 's',
        eligible: () => {
          calls.push('eligible');
          return false;
        },
        decide: () => {
          calls.push('decide');
          return true;
        },
      }),
    );
    resolver(new Set()).resolve(move);
    expect(calls).toEqual(['eligible']);
  });

  test('a non-exempt kind is skipped without deciding when the reactor already reacted', () => {
    registerReaction(
      stub({
        id: 's',
        decide: () => {
          calls.push('decide');
          return true;
        },
      }),
    );
    resolver(new Set(['P'])).resolve(move);
    expect(calls).toEqual([]);
  });

  test('a budget-exempt kind fires even when the reactor already reacted', () => {
    registerReaction(stub({ id: 'aura', budgetExempt: true, apply: () => ({ kind: 'negateHit' }) }));
    const spent = new Set(['P']);
    const out = resolver(spent).resolve(move);
    expect(out).toEqual([{ kind: 'negateHit' }]);
    expect(spent.has('P')).toBe(true); // unchanged — exempt kinds don't spend
  });

  test('decide=false yields no outcome and does not spend the budget', () => {
    registerReaction(stub({ id: 's', decide: () => false, apply: () => ({ kind: 'negateHit' }) }));
    const spent = new Set<string>();
    expect(resolver(spent).resolve(move)).toEqual([]);
    expect(spent.size).toBe(0);
  });

  test('decide=true spends the budget and returns the outcome', () => {
    registerReaction(stub({ id: 's', apply: () => ({ kind: 'acBonus', amount: 5 }) }));
    const spent = new Set<string>();
    expect(resolver(spent).resolve(move)).toEqual([{ kind: 'acBonus', amount: 5 }]);
    expect(spent.has('P')).toBe(true);
  });

  test('at most one reaction fires per reactor per trigger', () => {
    registerReaction(stub({ id: 'a', apply: () => ({ kind: 'negateHit' }) }));
    registerReaction(stub({ id: 'b', apply: () => ({ kind: 'acBonus', amount: 5 }) }));
    expect(resolver(new Set()).resolve(move)).toEqual([{ kind: 'negateHit' }]);
  });
});

// --- Budget lifecycle on CombatSession --------------------------------------------------------

describe('reaction budget lifecycle', () => {
  test('beginTurn restores only the acting creature’s reaction', async () => {
    const { session } = await scenario({
      monsters: [{ slug: 'goblin', label: 'Goblin 1' }],
    });
    const spent = (session as unknown as { reactionSpent: Set<string> }).reactionSpent;
    // Goblin 1 gets a turn (its beginTurn should clear it); the fake id never does.
    spent.add('Goblin 1');
    spent.add('never-a-real-actor');

    const guard = 30;
    let n = 0;
    while (session.turnState().actorId !== 'Goblin 1' && !session.isOver() && n++ < guard) {
      session.endTurn();
    }
    expect(session.isOver()).toBe(false);
    expect(spent.has('Goblin 1')).toBe(false); // cleared on its turn
    expect(spent.has('never-a-real-actor')).toBe(true); // untouched
  });
});

// --- Attack-resolver hook wiring (U4) --------------------------------------------------------

describe('attack-resolver reaction hooks', () => {
  const gobProfile = (enc: GridEncounter) =>
    (enc.slot('Goblin 1')!.ref as unknown as { attackProfiles(): unknown[] }).attackProfiles()[0] as never;
  // Wren (Wizard, AC 11) so goblins land plenty of ordinary, often-marginal hits. The `seed`
  // must be passed to scenario() — it re-seeds the dice stream itself.
  const oneGoblinOnWren = (seed: string) =>
    scenario({
      seed,
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Wren: { x: 4, y: 5 } },
    });

  test('acBonus +5 flips a marginal hit to a miss and never a solid one', async () => {
    let flipped = 0;
    let keptSolid = 0;
    for (let i = 0; i < 60; i++) {
      const { enc } = await oneGoblinOnWren(`hit-${i}`);
      const baseline = new CombatLog();
      resolveMonsterAttack(enc, 'Goblin 1', 'Wren', gobProfile(enc), baseline);
      const base = baseline.ofKind('attack')[0];
      if (!base || base.outcome !== 'hit') continue; // ordinary hits only (skip crits/misses)

      const { enc: enc2 } = await oneGoblinOnWren(`hit-${i}`);
      const shieldLog = new CombatLog();
      resolveMonsterAttack(enc2, 'Goblin 1', 'Wren', gobProfile(enc2), shieldLog, {
        hooks: stubHooks({ onAttackHit: [{ kind: 'acBonus', amount: 5 }] }),
      });
      const shielded = shieldLog.ofKind('attack')[0];
      const stillHit = shielded.outcome === 'hit' || shielded.outcome === 'crit';
      const beatByFive = base.total >= base.targetAC + 5;
      if (beatByFive) {
        expect(stillHit).toBe(true);
        keptSolid++;
      } else {
        expect(stillHit).toBe(false);
        flipped++;
      }
    }
    expect(flipped).toBeGreaterThan(0);
    expect(keptSolid).toBeGreaterThan(0);
  });

  test('damageAmount from damage-pending replaces the incoming damage', async () => {
    const { enc } = await oneGoblinOnWren('dmg-pending');
    const wren = enc.slot('Wren')!.ref as Character;
    const hpBefore = wren.hp;
    resolveMonsterAttack(enc, 'Goblin 1', 'Wren', gobProfile(enc), new CombatLog(), {
      hooks: stubHooks({ onDamagePending: [{ kind: 'damageAmount', amount: 1 }] }),
    });
    expect([hpBefore, hpBefore - 1]).toContain(wren.hp);
  });

  test('a damage-taken retaliation is queued, not applied inside runAttack', async () => {
    const { enc } = await oneGoblinOnWren('dmg-taken');
    const gob = enc.slot('Goblin 1')!.ref as unknown as { hp: number };
    const before = gob.hp;
    resolveMonsterAttack(enc, 'Goblin 1', 'Wren', gobProfile(enc), new CombatLog(), {
      hooks: stubHooks({
        onDamageTaken: [
          { kind: 'retaliation', packet: 'damage', targetId: 'Goblin 1', dice: '2d10', damageType: 'fire' },
        ],
      }),
    });
    expect(gob.hp).toBe(before); // runAttack never resolves the packet
  });

  test('no hooks bundle ⇒ resolvePcAttack is unchanged', async () => {
    const { enc } = await oneGoblinOnWren('no-hooks');
    const log = new CombatLog();
    resolvePcAttack(enc, "Bram", "Goblin 1", log);
    expect(log.ofKind('attack').length).toBe(1);
    expect(log.ofKind('reaction').length).toBe(0);
  });
});

// --- Opportunity attack respects the budget (AE1) -------------------------------------------

describe('opportunity attack budget', () => {
  test('Covers AE1. a creature opportunity-attacks at most once per round', async () => {
    const { session } = await scenario({
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Bram: { x: 4, y: 5 }, Sable: { x: 6, y: 5 }, Wren: { x: 4, y: 7 }, Piety: { x: 6, y: 7 } },
    });
    const resolver = (session as unknown as {
      reactions: {
        resolve(t: ReactionTrigger): unknown[];
        drainRetaliations(): { reactorId: string; outcome: { packet: string; targetId: string } }[];
      };
    }).reactions;
    const spent = (session as unknown as { reactionSpent: Set<string> }).reactionSpent;

    const provoke: ReactionTrigger = {
      kind: 'move-provokes',
      moverId: 'Bram',
      provokerId: 'Goblin 1',
      fromSq: { x: 4, y: 5 },
      toSq: { x: 3, y: 5 },
    };

    // First mover out of reach: the goblin's OA is queued.
    resolver.resolve(provoke);
    expect(resolver.drainRetaliations()).toEqual([
      { reactorId: 'Goblin 1', reactionId: 'opportunity-attack', outcome: { kind: 'retaliation', packet: 'attack', targetId: 'Bram' } },
    ]);
    expect(spent.has('Goblin 1')).toBe(true);

    // Second mover the same round (goblin has not had a turn): no OA — budget spent.
    resolver.resolve({ ...provoke, moverId: 'Sable', fromSq: { x: 6, y: 5 }, toSq: { x: 7, y: 5 } });
    expect(resolver.drainRetaliations()).toEqual([]);

    const oaEvents = session.log
      .ofKind('reaction')
      .filter((e) => e.reaction === 'opportunity-attack');
    expect(oaEvents.length).toBe(1);
  });
});
