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
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, armor: 'Scale Mail', shield: true, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function altarFixture(seed = 'altar') {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 200 });
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = 'bloodAltar' as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

describe('GameStateManager — Blood Altar', () => {
  test('entering opens the altar phase with a serializable view; save is allowed', async () => {
    const { gsm, targetId } = await altarFixture('altar-enter');
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('bloodAltar');
    expect(snap.bloodAltar).not.toBeNull();
    expect(snap.bloodAltar!.hpCostPct).toBe(TUNING.BLOOD_ALTAR.BASE_HP_PCT);
    expect(JSON.parse(JSON.stringify(snap.bloodAltar))).toEqual(snap.bloodAltar);
    expect(gsm.canSave()).toBe(true);
  });

  test('a pull docks HP from every living PC, grants an item, and raises the next cost', async () => {
    const { gsm, party, targetId } = await altarFixture('altar-pull');
    await gsm.execute({ type: 'move', roomId: targetId });
    const hpBefore = party.members.map((m) => m.hp);
    const bagBefore = party.members.reduce((n, m) => n + m.inventory.length, 0);
    const res = await gsm.execute({ type: 'altarPull' });
    expect(res.ok).toBe(true);
    expect(party.members.every((m, i) => m.hp < hpBefore[i])).toBe(true);
    expect(party.members.reduce((n, m) => n + m.inventory.length, 0)).toBe(bagBefore + 1);
    expect(gsm.snapshot().bloodAltar!.pulls).toBe(1);
    expect(gsm.snapshot().bloodAltar!.hpCostPct).toBe(
      TUNING.BLOOD_ALTAR.BASE_HP_PCT + TUNING.BLOOD_ALTAR.STEP_HP_PCT,
    );
  });

  test('a second pull escalates the cost further', async () => {
    const { gsm, targetId } = await altarFixture('altar-x2');
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'altarPull' });
    await gsm.execute({ type: 'altarPull' });
    expect(gsm.snapshot().bloodAltar!.pulls).toBe(2);
    expect(gsm.snapshot().bloodAltar!.hpCostPct).toBe(
      TUNING.BLOOD_ALTAR.BASE_HP_PCT + 2 * TUNING.BLOOD_ALTAR.STEP_HP_PCT,
    );
  });

  test('a party at 1 HP each cannot pull — only Leave is offered', async () => {
    const { gsm, party, targetId } = await altarFixture('altar-broke');
    await gsm.execute({ type: 'move', roomId: targetId }); // (level-up on floor advance heals)
    for (const m of party.members) m.hp = 1;
    expect(gsm.snapshot().bloodAltar!.canAfford).toBe(false);
    expect(gsm.availableActions().every((a) => a.type === 'leaveAltar')).toBe(true);
  });

  test('leaveAltar returns to exploration', async () => {
    const { gsm, targetId } = await altarFixture('altar-leave');
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'leaveAltar' });
    expect(gsm.snapshot().phase).toBe('exploration');
  });

  test('serialize/restore round-trips the pull count', async () => {
    const { gsm, targetId } = await altarFixture('altar-save');
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'altarPull' });
    await gsm.execute({ type: 'altarPull' });
    const save = gsm.serialize();
    expect(save.run.bloodAltarPulls).toBe(2);
    const restored = GameStateManager.restore(save);
    expect(restored.snapshot().phase).toBe('bloodAltar');
    expect(restored.snapshot().bloodAltar!.pulls).toBe(2);
  });
});
