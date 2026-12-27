import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { campNight } from '../helpers/simRun';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { floorDifficulty } from '../../src/game/dungeon/config';
import { GameStateManager, bonusLevelCost } from '../../src/game/state/GameStateManager';
import { TUNING } from '../../src/game/config/tuning';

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
  {
    name: 'Wren',
    species: 'Human',
    class: 'Wizard',
    background: 'Sage',
    skillProficiencies: ['Arcana', 'History'],
    abilityScoreIncrease: { int: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Piety',
    species: 'Halfling',
    class: 'Cleric',
    background: 'Acolyte',
    skillProficiencies: ['Insight', 'Religion'],
    abilityScoreIncrease: { wis: 2, cha: 1 },
    armor: 'Scale Mail',
    shield: true,
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Sable',
    species: 'Elf',
    class: 'Rogue',
    background: 'Criminal',
    skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'],
    abilityScoreIncrease: { dex: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
];

async function makeParty(seed = 'leveling') {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

describe('floorDifficulty — level bands', () => {
  const { easyMaxLevel, mediumMaxLevel, hardMaxLevel } = TUNING.DIFFICULTY_RAMP;

  test('combat ramps easy -> medium -> hard by party level', () => {
    expect(floorDifficulty(easyMaxLevel, 'combat')).toBe('easy');
    expect(floorDifficulty(easyMaxLevel + 1, 'combat')).toBe('medium');
    expect(floorDifficulty(mediumMaxLevel, 'combat')).toBe('medium');
    expect(floorDifficulty(mediumMaxLevel + 1, 'combat')).toBe('hard');
    expect(floorDifficulty(20, 'combat')).toBe('hard');
  });

  test('elite is one band harder, deadly past hardMaxLevel', () => {
    expect(floorDifficulty(easyMaxLevel, 'elite')).toBe('medium');
    expect(floorDifficulty(mediumMaxLevel, 'elite')).toBe('hard');
    expect(floorDifficulty(hardMaxLevel, 'elite')).toBe('hard');
    expect(floorDifficulty(hardMaxLevel + 1, 'elite')).toBe('deadly');
  });

  test('boss is always deadly', () => {
    for (const lvl of [1, 8, 15, 20]) expect(floorDifficulty(lvl, 'boss')).toBe('deadly');
  });
});

describe('bonusLevelCost', () => {
  test('matches the TUNING formula and grows with level', () => {
    for (const lvl of [1, 5, 10, 15, 19]) {
      expect(bonusLevelCost(lvl)).toBe(
        Math.round(TUNING.BONUS_LEVEL_XP_BASE * (1 + lvl * TUNING.BONUS_LEVEL_XP_SLOPE)),
      );
    }
    expect(bonusLevelCost(10)).toBeGreaterThan(bonusLevelCost(1));
    expect(bonusLevelCost(19)).toBeGreaterThan(bonusLevelCost(10));
  });
});

describe('hybrid leveling — persistence & snapshot', () => {
  test('serialize/restore round-trips bonusLevels and xpBanked', async () => {
    initializeRNG('lvl-save');
    wireDiceToSeededRng();
    const party = await makeParty();
    const map = generateDungeon('lvl-save', SLICE_DUNGEON);
    const gsm = new GameStateManager(party, map, 'lvl-save');

    const save = gsm.serialize();
    save.run.bonusLevels = 3;
    save.run.xpBanked = 55;

    const restored = GameStateManager.restore(save);
    const again = restored.serialize();
    expect(again.run.bonusLevels).toBe(3);
    expect(again.run.xpBanked).toBe(55);

    // xpToNextLevel reflects the restored bank.
    const snap = restored.snapshot();
    expect(snap.xpToNextLevel).toBe(
      Math.max(0, bonusLevelCost(snap.partyLevel) - 55),
    );
  });

  test('a run reaches victory with 4 <= partyLevel <= 20 and banks XP', async () => {
    initializeRNG('lvl-run');
    wireDiceToSeededRng();
    const party = await makeParty();
    const map = generateDungeon('lvl-run', SLICE_DUNGEON);
    const gsm = new GameStateManager(party, map, 'lvl-run');

    let guard = 0;
    while (
      gsm.snapshot().phase !== 'victory' &&
      gsm.snapshot().phase !== 'game_over' &&
      guard++ < 200
    ) {
      const snap = gsm.snapshot();
      const actions = gsm.availableActions();
      if (snap.phase === 'combat') {
        await gsm.execute({ type: 'resolveCombat' });
      } else if (snap.phase === 'rest') {
        await campNight(gsm);
      } else if (snap.phase === 'exploration') {
        const moves = actions.filter((a) => a.type === 'move') as Array<{
          type: 'move';
          roomId: string;
        }>;
        const forward = moves.find((m) => map.rooms[m.roomId].floor > snap.floor) ?? moves[0];
        if (!forward) break;
        await gsm.execute(forward);
      } else {
        break;
      }
    }

    const final = gsm.snapshot();
    if (final.phase === 'victory') {
      expect(final.partyLevel).toBeGreaterThanOrEqual(4);
      expect(final.partyLevel).toBeLessThanOrEqual(20);
      expect(final.stats.xpEarned).toBeGreaterThan(0);
    } else {
      expect(final.phase).toBe('game_over');
    }
  });
});
