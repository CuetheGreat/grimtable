import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { PANTHEON, godById, pickGod, buildGodTrial, angeredBy } from '../../src/game/rooms/pantheon';
import { BLESSINGS } from '../../src/game/rooms/blessings';
import { resolveSkillChallenge, type ChallengeResult } from '../../src/game/rooms/skillCheck';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});
beforeEach(() => {
  resetRNG();
  resetDiceRng();
});

const CHOICES: PartyMemberChoice[] = [
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, armor: 'Scale Mail', shield: true, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function makeParty(seed = 'pantheon') {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

describe('PANTHEON', () => {
  test('has 6 gods with unique ids', () => {
    expect(PANTHEON).toHaveLength(6);
    expect(new Set(PANTHEON.map((g) => g.id)).size).toBe(6);
  });

  test('each god offers 3 blessings that all resolve in BLESSINGS', () => {
    for (const g of PANTHEON) {
      expect(g.pool).toHaveLength(3);
      for (const id of g.pool) expect(BLESSINGS[id]).toBeDefined();
      // Every blessing in BLESSINGS keyed to this god appears in the pool.
      const ownedByGod = Object.values(BLESSINGS).filter((b) => b.god === g.id).map((b) => b.id);
      expect([...ownedByGod].sort()).toEqual([...g.pool].sort());
    }
  });

  test('every trial has 5 obstacles with a resolvable ability/skill', () => {
    for (const g of PANTHEON) {
      expect(g.obstacles).toHaveLength(5);
      for (const o of g.obstacles) expect(o.ability ?? o.skill).toBeTruthy();
    }
  });
});

describe('pickGod', () => {
  test('is deterministic for a fixed seed', () => {
    expect(pickGod('run:r3:god', 1).id).toBe(pickGod('run:r3:god', 1).id);
  });
  test('reaches every god over a seed sweep', () => {
    const seen = new Set(Array.from({ length: 120 }, (_, i) => pickGod(`s${i}:god`, 2).id));
    expect(seen.size).toBe(6);
  });
});

describe('buildGodTrial', () => {
  test('produces a valid resolveSkillChallenge input', async () => {
    const trial = buildGodTrial(godById('warlord'), 5, 0);
    expect(trial.successesNeeded).toBe(3);
    expect(trial.failuresAllowed).toBe(3);
    expect(trial.obstacles).toHaveLength(5);
    const result = resolveSkillChallenge(await makeParty(), trial, 'trial-seed');
    expect(['full', 'partial', 'zero']).toContain(result.outcome);
  });

  test('stamps dcDelta onto every obstacle and the resolved DC reflects it', async () => {
    const eased = buildGodTrial(godById('keeper-of-doors'), 8, -2);
    for (const o of eased.obstacles) expect(o.dcDelta).toBe(-2);
    const plain = resolveSkillChallenge(
      await makeParty(),
      buildGodTrial(godById('keeper-of-doors'), 8, 0),
      'dc',
    );
    const lower = resolveSkillChallenge(await makeParty(), eased, 'dc');
    // First step is the same obstacle; the eased DC is exactly 2 lower and never below 5.
    expect(lower.steps[0].dc).toBe(plain.steps[0].dc - 2);
    expect(lower.steps[0].dc).toBeGreaterThanOrEqual(5);
  });
});

describe('angeredBy', () => {
  const mk = (
    outcome: ChallengeResult['outcome'],
    critMisses: number,
  ): ChallengeResult => ({
    successes: outcome === 'full' ? 3 : outcome === 'partial' ? 1 : 0,
    failures: outcome === 'zero' ? 4 : 1,
    successesNeeded: 3,
    failuresAllowed: 3,
    outcome,
    steps: Array.from({ length: 4 }, (_, i) => ({
      who: 'Bram',
      ability: 'str' as const,
      proficient: false,
      dc: 12,
      success: false,
      roll: {
        rolls: [1],
        chosen: 1,
        modifier: 0,
        total: 1,
        mode: 'normal' as const,
        isCriticalHit: false,
        isCriticalMiss: i < critMisses,
      },
    })),
  });

  test('true only on a zero outcome with at least two natural-1s', () => {
    expect(angeredBy(mk('zero', 2))).toBe(true);
    expect(angeredBy(mk('zero', 1))).toBe(false);
    expect(angeredBy(mk('partial', 3))).toBe(false);
    expect(angeredBy(mk('full', 3))).toBe(false);
  });
});
