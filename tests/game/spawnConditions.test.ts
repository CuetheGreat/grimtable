import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import {
  isConditionalSpecial,
  specialPreconditionMet,
} from '../../src/game/dungeon/spawnConditions';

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

async function fixture(seed: string, kind: string, gold = 50) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold });
  for (const m of party.members) {
    m.maxHP = 300;
    m.hp = 300;
  }
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = kind as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

describe('spawnConditions — predicate table (§12.1)', () => {
  test('only the state-gated kinds are conditional', () => {
    for (const k of ['gauntlet', 'bloodAltar', 'stash', 'cartographer', 'mercCamp'] as const) {
      expect(isConditionalSpecial(k)).toBe(true);
    }
    for (const k of ['combat', 'quietRoom', 'reliquary', 'boundAlly', 'arenaEchoes'] as const) {
      expect(isConditionalSpecial(k)).toBe(false);
    }
  });

  test('gold gate for stash / cartographer', async () => {
    const { party } = await fixture('sc-gold', 'combat', 100);
    expect(specialPreconditionMet('stash', party)).toBe(false);
    party.addGold(500);
    expect(specialPreconditionMet('stash', party)).toBe(true);
    expect(specialPreconditionMet('cartographer', party)).toBe(true);
  });

  test('HP gate for gauntlet / blood altar', async () => {
    const { party } = await fixture('sc-hp', 'combat');
    expect(specialPreconditionMet('gauntlet', party)).toBe(true);
    party.members[0].hp = 10; // one PC badly hurt drags the average under 0.8
    party.members[1].hp = 10;
    expect(specialPreconditionMet('gauntlet', party)).toBe(false);
  });

  test('mercCamp needs a casualty', async () => {
    const { party } = await fixture('sc-merc', 'combat');
    expect(specialPreconditionMet('mercCamp', party)).toBe(false);
    party.members[0].takeDamage(999);
    party.members[0].deathSaveFailures = 3;
    expect(specialPreconditionMet('mercCamp', party)).toBe(true);
  });
});

describe('GameStateManager — lazy suppression on approach (§12.1)', () => {
  test('a Stash the party cannot afford collapses to a fight; funded, it stays', async () => {
    const poor = await fixture('gs-stash-poor', 'stash', 100);
    await poor.gsm.execute({ type: 'move', roomId: poor.targetId });
    expect(poor.gsm.snapshot().phase).not.toBe('stash');
    expect(poor.map.rooms[poor.targetId].kind).toBe('combat');

    const rich = await fixture('gs-stash-rich', 'stash', 500);
    await rich.gsm.execute({ type: 'move', roomId: rich.targetId });
    expect(rich.gsm.snapshot().phase).toBe('stash');
  });

  test('a Mercenary Camp with a whole party collapses to a fight; with a dead PC it stays', async () => {
    const whole = await fixture('gs-merc-whole', 'mercCamp', 400);
    await whole.gsm.execute({ type: 'move', roomId: whole.targetId });
    expect(whole.gsm.snapshot().phase).not.toBe('mercCamp');

    const bereaved = await fixture('gs-merc-dead', 'mercCamp', 400);
    bereaved.party.members[3].takeDamage(999);
    bereaved.party.members[3].deathSaveFailures = 3;
    await bereaved.gsm.execute({ type: 'move', roomId: bereaved.targetId });
    expect(bereaved.gsm.snapshot().phase).toBe('mercCamp');
  });
});
