/**
 * Reaction subsystem regression suite (R26). Seeded dice throughout — memory:
 * fresh-dice-seeded-world.
 *
 * Covers: the resolver's budget/eligibility/decide contract; the per-round reaction budget on
 * CombatSession; the attack-resolver trigger hooks; the wired reactions — opportunity attack
 * (AE1), Protection (F4), Uncanny Dodge (AE5), Cutting Words, Stone's Endurance, Storm's
 * Thunder, Shield (AE2), Hellish Rebuke (AE4), the lightning aura (AE7); the incapacity gate
 * (AE6); the policy knob and runToEnd (F5).
 *
 * @module tests/game/reactions
 */
import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { enableSeededDice, disableSeededDice } from '../helpers/seededDice';
import { levelParty, scenario } from '../helpers/combatScenario';
import { createParty } from '../../src/game/progression/createParty';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { srdFinders } from '../../src/data/srdFinders';
import {
  ReactionResolver,
  makeReactionHooks,
  registerReaction,
  registerBuiltinReactions,
  REACTION_POLICY,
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

// --- Feature reactions (U6) -----------------------------------------------------------------

describe('feature reactions', () => {
  test('Covers F4. Protection imposes disadvantage on an attack against a nearby ally', async () => {
    const choices = [
      { name: 'Ward', species: 'Human', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A', fightingStyle: 'protection' as const, shield: true },
      { name: 'Ally', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
    ];
    const party = await createParty(
      choices,
      choices.map((c, i) => rollAndAssignAbilityScores('prot', i, 0, { name: c.class, saving_throws: [] }).scores),
      srdFinders,
    );
    const { session, enc } = await scenario({
      seed: 'prot',
      party,
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 6, y: 5 } }],
      partyAt: { Ward: { x: 4, y: 5 }, Ally: { x: 5, y: 5 } },
    });
    // Ensure Ward is actually holding a shield (Protection requires one).
    const ward = enc.slot('Ward')!.ref as Character;
    if (!ward.inventory.some((i) => i.equipped && i.slot === 'shield')) {
      ward.inventory.push({ name: 'Shield', equipped: true, slot: 'shield', acBonus: 2 });
    }
    // Step turns until the goblin has attacked Ally (or the fight ends).
    let guard = 0;
    while (
      !session.isOver() &&
      guard++ < 30 &&
      !session.log.ofKind('attack').some((e) => e.target === 'Ally')
    ) {
      session.endTurn();
    }
    const atk = session.log.ofKind('attack').find((e) => e.target === 'Ally');
    const react = session.log.ofKind('reaction').find((e) => e.reaction === 'protection');
    expect(atk).toBeTruthy();
    expect(react).toBeTruthy();
    expect(atk?.mode).toBe('disadvantage');
  });

  test('Covers AE5. Uncanny Dodge halves one instance of damage; a second is full', async () => {
    const { enc } = await scenario({
      seed: 'udodge',
      level: 5,
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Sable: { x: 4, y: 5 } }, // Sable = Elf Rogue, level 5 ⇒ uncannyDodge
    });
    const hooks = makeReactionHooks(
      new ReactionResolver({ enc, log: new CombatLog(), reactionSpent: new Set<string>() }),
    );
    // A fat forced hit: 20 damage pending.
    const reduced = hooks.onDamagePending({
      kind: 'damage-pending',
      sourceId: 'Goblin 1',
      targetId: 'Sable',
      amount: 20,
      damageType: 'slashing',
    });
    expect(reduced).toEqual([{ kind: 'damageAmount', amount: 10 }]);
    // Second instance same round — reaction spent, no reduction.
    const again = hooks.onDamagePending({
      kind: 'damage-pending',
      sourceId: 'Goblin 1',
      targetId: 'Sable',
      amount: 20,
      damageType: 'slashing',
    });
    expect(again).toEqual([]);
  });
});

// --- Spell + blessing reactions (U7) --------------------------------------------------------

describe('spell and blessing reactions', () => {
  const withResolver = (enc: GridEncounter) =>
    makeReactionHooks(
      new ReactionResolver({ enc, log: new CombatLog(), reactionSpent: new Set<string>() }),
    );

  test('Covers AE2. Shield negates a marginal hit and spends a slot + the reaction', async () => {
    const { enc } = await scenario({
      seed: 'shield',
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Wren: { x: 4, y: 5 } },
    });
    const wren = enc.slot('Wren')!.ref as Character;
    wren.spellsPrepared = [...wren.spellsPrepared, 'shield'];
    wren.spellSlots = [0, 2, 0];
    wren.hp = 3; // dangerously low ⇒ policy will cast
    const hooks = withResolver(enc);

    // Marginal hit: total beats AC by 2.
    const out = hooks.onAttackHit({
      kind: 'attack-hit',
      attackerId: 'Goblin 1',
      defenderId: 'Wren',
      natural: 12,
      total: wren.effectiveAC() + 2,
      targetAC: wren.effectiveAC(),
    });
    expect(out).toEqual([{ kind: 'acBonus', amount: 5 }]);
    expect(wren.spellSlots[1]).toBe(1); // one 1st-level slot spent
  });

  test('Covers AE6. a downed wizard offers no Shield', async () => {
    const { enc } = await scenario({
      seed: 'shield-down',
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Wren: { x: 4, y: 5 } },
    });
    const wren = enc.slot('Wren')!.ref as Character;
    wren.spellsPrepared = [...wren.spellsPrepared, 'shield'];
    wren.spellSlots = [0, 2, 0];
    wren.hp = 0; // unconscious
    const out = withResolver(enc).onAttackHit({
      kind: 'attack-hit',
      attackerId: 'Goblin 1',
      defenderId: 'Wren',
      natural: 12,
      total: wren.effectiveAC() + 1,
      targetAC: wren.effectiveAC(),
    });
    expect(out).toEqual([]);
  });

  test('Covers AE4. Hellish Rebuke fires after a damaging hit, not a miss', async () => {
    const { enc } = await scenario({
      seed: 'rebuke',
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Wren: { x: 4, y: 5 } },
    });
    const wren = enc.slot('Wren')!.ref as Character;
    wren.spellsPrepared = [...wren.spellsPrepared, 'hellish-rebuke'];
    wren.spellSlots = [0, 2, 0];
    wren.hp = Math.floor(wren.maxHP * 0.4); // bloodied ⇒ policy fires
    const resolver = new ReactionResolver({
      enc,
      log: new CombatLog(),
      reactionSpent: new Set<string>(),
    });
    const hooks = makeReactionHooks(resolver);

    hooks.onDamageTaken({
      kind: 'damage-taken',
      sourceId: 'Goblin 1',
      targetId: 'Wren',
      amount: 4,
      damageType: 'slashing',
    });
    const q = resolver.drainRetaliations();
    expect(q).toEqual([
      {
        reactorId: 'Wren',
        reactionId: 'hellish-rebuke',
        outcome: { kind: 'retaliation', packet: 'damage', targetId: 'Goblin 1', dice: '2d10', damageType: 'fire' },
      },
    ]);
    expect(wren.spellSlots[1]).toBe(1);
  });

  test('Covers AE7. the lightning blessing hits every melee attacker, ignoring the reaction budget', async () => {
    const { enc } = await scenario({
      seed: 'thorn',
      combat: { reactionAuras: ['lightning-retaliation'] },
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Bram: { x: 4, y: 5 } },
    });
    const spent = new Set<string>(['Bram']); // Bram already used a reaction this round
    const resolver = new ReactionResolver({
      enc,
      log: new CombatLog(),
      reactionSpent: spent,
      activeAuras: new Set(['lightning-retaliation']),
    });
    makeReactionHooks(resolver).onDamageTaken({
      kind: 'damage-taken',
      sourceId: 'Goblin 1',
      targetId: 'Bram',
      amount: 5,
      damageType: 'slashing',
    });
    expect(resolver.drainRetaliations()).toEqual([
      {
        reactorId: 'Bram',
        reactionId: 'lightning-retaliation',
        outcome: { kind: 'retaliation', packet: 'damage', targetId: 'Goblin 1', dice: '1d8', damageType: 'lightning' },
      },
    ]);
    expect(spent.has('Bram')).toBe(true); // unchanged — aura reactions don't spend the budget
  });
});

// --- Policy & runToEnd (U8) ---------------------------------------------------------------------

describe('reaction policy and the auto-player', () => {
  const shieldCtx = (enc: GridEncounter) => {
    const wren = enc.slot('Wren')!.ref as Character;
    wren.spellsPrepared = [...wren.spellsPrepared, 'shield'];
    wren.spellSlots = [0, 4, 0];
    const hooks = makeReactionHooks(
      new ReactionResolver({ enc, log: new CombatLog(), reactionSpent: new Set<string>() }),
    );
    return { wren, hooks };
  };
  const marginalHit = (wren: Character): Extract<ReactionTrigger, { kind: 'attack-hit' }> => ({
    kind: 'attack-hit',
    attackerId: 'Goblin 1',
    defenderId: 'Wren',
    natural: 12,
    total: wren.effectiveAC() + 2,
    targetAC: wren.effectiveAC(),
  });

  test('REACTION_POLICY.shieldWhenBelowFraction is the single knob for Shield-cast policy', async () => {
    const base = REACTION_POLICY.shieldWhenBelowFraction;
    try {
      // Knob at 0 ⇒ never cast even at 1 HP.
      REACTION_POLICY.shieldWhenBelowFraction = 0;
      const a = await scenario({ seed: 'k0', monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }], partyAt: { Wren: { x: 4, y: 5 } } });
      const { wren: wa, hooks: ha } = shieldCtx(a.enc);
      wa.hp = 1;
      expect(ha.onAttackHit(marginalHit(wa))).toEqual([]);

      // Knob at 1 ⇒ always cast on a marginal hit.
      REACTION_POLICY.shieldWhenBelowFraction = 1;
      const b = await scenario({ seed: 'k1', monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }], partyAt: { Wren: { x: 4, y: 5 } } });
      const { wren: wb, hooks: hb } = shieldCtx(b.enc);
      wb.hp = wb.maxHP;
      expect(hb.onAttackHit(marginalHit(wb))).toEqual([{ kind: 'acBonus', amount: 5 }]);
    } finally {
      REACTION_POLICY.shieldWhenBelowFraction = base;
    }
  });

  test('a monster is never eligible for a PC-only reaction', async () => {
    const { enc } = await scenario({
      seed: 'mono',
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Bram: { x: 4, y: 5 } },
    });
    const resolver = new ReactionResolver({ enc, log: new CombatLog(), reactionSpent: new Set<string>() });
    // Every non-OA registered kind, offered a trigger where the goblin is the "reactor" —
    // none should fire (all check `instanceof Character`).
    resolver.resolve({ kind: 'damage-pending', sourceId: 'Bram', targetId: 'Goblin 1', amount: 30, damageType: 'fire' });
    resolver.resolve({ kind: 'damage-taken', sourceId: 'Bram', targetId: 'Goblin 1', amount: 30, damageType: 'fire' });
    resolver.resolve({ kind: 'attack-hit', attackerId: 'Bram', defenderId: 'Goblin 1', natural: 15, total: 20, targetAC: 15 });
    const monReactions = enc.slot('Goblin 1') && resolver.drainRetaliations();
    expect(monReactions).toEqual([]);
  });

  test('Covers AE6. a stunned bard offers no Cutting Words', async () => {
    const choices = [
      { name: 'Lyric', species: 'Human', class: 'Bard', background: 'Entertainer', skillProficiencies: ['Performance', 'Persuasion', 'Acrobatics'], abilityScoreIncrease: { cha: 2, dex: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
      { name: 'Mate', species: 'Human', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
    ];
    const party = await createParty(
      choices,
      choices.map((c, i) => rollAndAssignAbilityScores('cw', i, 0, { name: c.class, saving_throws: [] }).scores),
      srdFinders,
    );
    await levelParty(party, 3); // Lore + inspiration pool
    const { enc } = await scenario({
      seed: 'cw',
      party,
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Lyric: { x: 4, y: 5 }, Mate: { x: 5, y: 4 } },
    });
    const lyric = enc.slot('Lyric')!.ref as Character;
    lyric.addCondition('Stunned');
    const hooks = makeReactionHooks(
      new ReactionResolver({ enc, log: new CombatLog(), reactionSpent: new Set<string>() }),
    );
    const out = hooks.onAttackHit({
      kind: 'attack-hit',
      attackerId: 'Goblin 1',
      defenderId: 'Mate',
      natural: 15,
      total: 18,
      targetAC: 16,
    });
    expect(out).toEqual([]); // incapacitated ⇒ no reaction
  });

  test('Cutting Words docks an enemy hit but never an ally’s', async () => {
    const choices = [
      {
        name: 'Lyric',
        species: 'Human',
        class: 'Bard',
        background: 'Entertainer',
        skillProficiencies: ['Performance', 'Persuasion', 'Acrobatics'],
        abilityScoreIncrease: { cha: 2, dex: 1 },
        classEquipmentChoice: 'A',
        backgroundEquipmentChoice: 'A',
      },
      {
        name: 'Mate',
        species: 'Human',
        class: 'Fighter',
        background: 'Soldier',
        skillProficiencies: ['Athletics', 'Perception'],
        abilityScoreIncrease: { str: 2, con: 1 },
        classEquipmentChoice: 'A',
        backgroundEquipmentChoice: 'A',
      },
    ];
    const party = await createParty(
      choices,
      choices.map(
        (c, i) =>
          rollAndAssignAbilityScores('cw', i, 0, { name: c.class, saving_throws: [] }).scores,
      ),
      srdFinders,
    );
    await levelParty(party, 3);
    const { enc } = await scenario({
      seed: 'cw',
      party,
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Lyric: { x: 4, y: 5 }, Mate: { x: 5, y: 4 } },
    });
    const lyric = enc.slot('Lyric')!.ref as Character;
    const uses = () => lyric.getResource('Bardic Inspiration')?.current ?? 0;
    const before = uses();
    const hooks = makeReactionHooks(
      new ReactionResolver({ enc, log: new CombatLog(), reactionSpent: new Set<string>() }),
    );
    const hit = { kind: 'attack-hit' as const, natural: 15, total: 18, targetAC: 16 };

    expect(hooks.onAttackHit({ ...hit, attackerId: 'Mate', defenderId: 'Goblin 1' })).toEqual([]);
    expect(uses()).toBe(before);

    expect(hooks.onAttackHit({ ...hit, attackerId: 'Goblin 1', defenderId: 'Mate' })).toEqual([
      { kind: 'rollDelta', dice: 'd6' },
    ]);
    expect(uses()).toBe(before - 1);
  });

  test('Stone’s Endurance reduces a hit by 1d12 + CON and spends a Giant’s Might charge', async () => {
    const choices = [
      { name: 'Boulder', species: 'Goliath', class: 'Barbarian', background: 'Soldier', skillProficiencies: ['Athletics', 'Intimidation'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A', speciesLineage: "Stone's Endurance" },
      { name: 'Pal', species: 'Human', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
    ];
    const party = await createParty(
      choices,
      choices.map((c, i) => rollAndAssignAbilityScores('se', i, 0, { name: c.class, saving_throws: [] }).scores),
      srdFinders,
    );
    const { enc } = await scenario({
      seed: 'se',
      party,
      monsters: [{ slug: 'goblin', label: 'Goblin 1', at: { x: 5, y: 5 } }],
      partyAt: { Boulder: { x: 4, y: 5 }, Pal: { x: 5, y: 4 } },
    });
    const boulder = enc.slot('Boulder')!.ref as Character;
    boulder.hp = Math.floor(boulder.maxHP * 0.3); // dangerous ⇒ policy fires
    const mightBefore = boulder.getResource("Giant's Might")?.current ?? 0;
    expect(mightBefore).toBeGreaterThan(0);
    const hooks = makeReactionHooks(
      new ReactionResolver({ enc, log: new CombatLog(), reactionSpent: new Set<string>() }),
    );
    const out = hooks.onDamagePending({
      kind: 'damage-pending',
      sourceId: 'Goblin 1',
      targetId: 'Boulder',
      amount: 18,
      damageType: 'slashing',
    });
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('damageAmount');
    if (out[0].kind === 'damageAmount') expect(out[0].amount).toBeLessThan(18);
    expect(boulder.getResource("Giant's Might")?.current).toBe(mightBefore - 1);
  });

  test('Covers F5. runToEnd resolves a fight with reactions active and never stalls', async () => {
    const { session } = await scenario({
      seed: 'f5',
      level: 5,
      combat: { reactionAuras: ['lightning-retaliation'] },
      monsters: [
        { slug: 'goblin', label: 'Goblin 1' },
        { slug: 'goblin', label: 'Goblin 2' },
        { slug: 'goblin', label: 'Goblin 3' },
      ],
    });
    const reached = session.runToEnd(6000);
    expect(reached).toBe(true);
    expect(session.isOver()).toBe(true);
  });
});
