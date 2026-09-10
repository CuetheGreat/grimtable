import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { Character } from '../../src/engine/character';
import { applyClassFeatures, featureState } from '../../src/game/progression/classFeatures';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { resolveLevelUp } from '../../src/engine/characterBuilder';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { Monster } from '../../src/game/combat/Monster';
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import { CombatSession } from '../../src/game/combat/CombatSession';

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

function bare(cls: string, level: number, subclass?: string): Character {
  const c = new Character({
    name: cls,
    abilityScores: { str: 16, dex: 16, con: 14, int: 10, wis: 12, cha: 10 },
    maxHP: 10 * level,
    ac: 14,
    level,
    characterClass: cls,
    subclass,
  });
  applyClassFeatures(c);
  return c;
}

describe('applyClassFeatures', () => {
  test('Extra Attack progression', () => {
    expect(featureState(bare('Fighter', 4)).extraAttacks).toBe(0);
    expect(featureState(bare('Fighter', 5)).extraAttacks).toBe(1);
    expect(featureState(bare('Fighter', 11)).extraAttacks).toBe(2);
    expect(featureState(bare('Fighter', 20)).extraAttacks).toBe(3);
    expect(featureState(bare('Barbarian', 5)).extraAttacks).toBe(1);
    expect(featureState(bare('Wizard', 20)).extraAttacks).toBe(0);
  });

  test('Rogue Sneak Attack dice scale with level', () => {
    expect(featureState(bare('Rogue', 1)).sneakAttackDice).toBe(1);
    expect(featureState(bare('Rogue', 5)).sneakAttackDice).toBe(3);
    expect(featureState(bare('Rogue', 20)).sneakAttackDice).toBe(10);
  });

  test('Champion improves the crit range at 3 and 15', () => {
    expect(featureState(bare('Fighter', 2)).critRange).toBe(20);
    expect(featureState(bare('Fighter', 3, 'Champion')).critRange).toBe(19);
    expect(featureState(bare('Fighter', 15, 'Champion')).critRange).toBe(18);
  });

  test('the sole SRD subclass is auto-assigned at level 3, not before', () => {
    expect(bare('Fighter', 2).subclass).toBeUndefined();
    expect(bare('Fighter', 3).subclass).toBe('Champion');
    expect(bare('Cleric', 3).subclass).toBe('Life Domain');
    expect(bare('Rogue', 5).subclass).toBe('Thief');
    // ...and the auto-assign reaches the one wired hook without an explicit pick.
    expect(featureState(bare('Fighter', 3)).critRange).toBe(19);
  });

  test('an explicit subclass is never overwritten by the auto-assign', () => {
    const c = bare('Fighter', 5, 'Champion');
    applyClassFeatures(c);
    expect(c.subclass).toBe('Champion');
  });

  // This test checks only that applyClassFeatures computes the right *values* per level -- it
  // is not behavioral coverage for the mechanics themselves. Those live in
  // tests/game/weapons.test.ts (Martial Arts die) and tests/game/combat.test.ts /
  // tests/game/combatSession.test.ts (Stunning Strike, Divine Smite, Bardic Inspiration).
  test('feature-state values are computed correctly per level (data only, not behavioral)', () => {
    expect(featureState(bare('Barbarian', 8)).rageDamage).toBe(2);
    expect(featureState(bare('Barbarian', 16)).rageDamage).toBe(4);
    expect(featureState(bare('Monk', 5)).martialArtsDie).toBe('1d8');
    expect(featureState(bare('Monk', 5)).stunningStrike).toBe(true);
    expect(featureState(bare('Paladin', 2)).divineSmite).toBe(true);
    expect(featureState(bare('Bard', 10)).bardicDie).toBe('d10');
  });

  test('Divine Smite is available from level 1 (SRD 5.2, not the 2014 level-2 gate)', () => {
    expect(featureState(bare('Paladin', 1)).divineSmite).toBe(true);
  });

  test('a default Fighting Style is set and adds a Defense +1 AC trait', () => {
    const f = bare('Fighter', 1);
    expect(featureState(f).fightingStyle).toBe('defense');
    // effectiveAC picks up the trait (14 base + 1).
    expect(f.effectiveAC()).toBe(15);
    // Re-applying doesn't stack the trait.
    applyClassFeatures(f);
    applyClassFeatures(f);
    expect(f.effectiveAC()).toBe(15);
  });

  test('Rogue Uncanny Dodge flag turns on at level 5', () => {
    expect(featureState(bare('Rogue', 4)).uncannyDodge).toBe(false);
    expect(featureState(bare('Rogue', 5)).uncannyDodge).toBe(true);
    expect(featureState(bare('Fighter', 5)).uncannyDodge).toBe(false);
  });

  test('College of Lore bard carries Cutting Words = its Bardic Inspiration die', () => {
    // Subclass auto-assigns at level 3.
    expect(featureState(bare('Bard', 2)).cuttingWords).toBeUndefined();
    expect(featureState(bare('Bard', 3)).cuttingWords).toBe('d6');
    expect(featureState(bare('Bard', 10)).cuttingWords).toBe('d10');
  });

  test('Fighting Style: Protection sets the flag and adds no Defense trait', () => {
    const f = bare('Fighter', 1);
    (f as unknown as { featureState: Record<string, unknown> }).featureState.fightingStyle =
      'protection';
    applyClassFeatures(f);
    expect(featureState(f).fightingStyle).toBe('protection');
    expect(featureState(f).protection).toBe(true);
    expect(f.traits.some((t) => t.name === 'Fighting Style: Defense')).toBe(false);
    // Re-applying preserves the pick.
    applyClassFeatures(f);
    expect(featureState(f).protection).toBe(true);
  });

  test('feature state survives a level-up round-trip', async () => {
    const choices: PartyMemberChoice[] = [
      {
        name: 'Rook',
        species: 'Human',
        class: 'Rogue',
        background: 'Criminal',
        skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'],
        abilityScoreIncrease: { dex: 2, con: 1 },
        classEquipmentChoice: 'A',
        backgroundEquipmentChoice: 'A',
      },
    ];
    const scores = [rollAndAssignAbilityScores('cf', 0, 0, { name: 'Rogue', saving_throws: [] }).scores];
    const party = await createParty(choices, scores, srdFinders);
    const rook = party.members[0];
    expect(featureState(rook).sneakAttackDice).toBe(1);
    await resolveLevelUp(rook, { roll: false }, srdFinders); // -> 2
    await resolveLevelUp(rook, { roll: false }, srdFinders); // -> 3
    applyClassFeatures(rook);
    expect(rook.level).toBe(3);
    expect(featureState(rook).sneakAttackDice).toBe(2);
  });
});

describe('features in combat', () => {
  async function fighterVsGoblins(level: number) {
    initializeRNG(`feat-${level}`);
    wireDiceToSeededRng();
    const choices: PartyMemberChoice[] = [
      {
        name: 'Bram',
        species: 'Dwarf',
        class: 'Fighter',
        background: 'Soldier',
        skillProficiencies: ['Athletics', 'Perception'],
        abilityScoreIncrease: { str: 2, con: 1 },
        classEquipmentChoice: 'A',
        backgroundEquipmentChoice: 'A',
      },
    ];
    const scores = [rollAndAssignAbilityScores('feat', 0, 0, { name: 'Fighter', saving_throws: [] }).scores];
    const party = await createParty(choices, scores, srdFinders);
    for (let l = 1; l < level; l++) await resolveLevelUp(party.members[0], { roll: false }, srdFinders);
    applyClassFeatures(party.members[0]);
    const block = (await loadStatBlock('goblin')) as SrdStatBlock;
    const mons = Array.from({ length: 4 }, (_, i) => new Monster(block, { instanceLabel: `Goblin ${i + 1}` }));
    return { party, mons };
  }

  test('a level-5 Fighter can take two weapon attacks on one turn', async () => {
    const { party, mons } = await fighterVsGoblins(5);
    const enc = new GridEncounter({
      party,
      monsters: mons,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: {
        'Goblin 1': { x: 11, y: 7 },
        'Goblin 2': { x: 11, y: 8 },
        'Goblin 3': { x: 9, y: 7 },
        'Goblin 4': { x: 10, y: 8 },
      },
    });
    const s = new CombatSession(enc, {});
    // It's Bram's turn (solo party).
    expect(s.turnState().actorId).toBe('Bram');
    expect(s.turnState().attacksLeft).toBe(2);
    const atk1 = s.choices().find((c) => c.kind === 'attack')!;
    s.act(atk1);
    expect(s.turnState().hasActed).toBe(true);
    expect(s.turnState().attacksLeft).toBe(1);
    // A second attack is still offered.
    expect(s.choices().some((c) => c.kind === 'attack')).toBe(true);
    const atk2 = s.choices().find((c) => c.kind === 'attack')!;
    s.act(atk2);
    expect(s.turnState().attacksLeft).toBe(0);
    expect(s.choices().some((c) => c.kind === 'attack')).toBe(false);
  });
});
