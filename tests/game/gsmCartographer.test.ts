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
import { DEFAULT_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';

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
];

async function fixture(seed: string) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 400 });
  const map = generateDungeon(seed, DEFAULT_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = 'cartographer' as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

/** Rooms whose kind the UI would fog for a party on `floor`. */
function foggedIds(map: ReturnType<typeof generateDungeon>, floor: number): string[] {
  return Object.values(map.rooms)
    .filter((r) => r.floor > floor + 1 && !r.revealed && r.state !== 'cleared')
    .map((r) => r.id);
}

describe('GameStateManager — Cartographer + foresight (§9.2 / §12.4)', () => {
  test('rooms 2+ floors out start unrevealed', async () => {
    const { map } = await fixture('carto-fog');
    expect(foggedIds(map, 1).length).toBeGreaterThan(0);
  });

  test('buying a survey flips `revealed` on the next floors and survives serialize/restore', async () => {
    const { gsm, party, map, targetId } = await fixture('carto-buy');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.snapshot().phase).toBe('cartographer');
    const floor = gsm.snapshot().floor;
    const foggedBefore = foggedIds(map, floor).length;
    const goldBefore = party.gold;

    const res = await gsm.execute({ type: 'mapBuy', scope: 'survey' });
    expect(res.ok).toBe(true);
    expect(party.gold).toBe(goldBefore - 200);
    expect(gsm.snapshot().phase).toBe('exploration');
    const foggedAfter = foggedIds(map, floor).length;
    expect(foggedAfter).toBeLessThan(foggedBefore);
    // revealed rooms are within +4 floors
    for (const r of Object.values(map.rooms)) {
      if (r.revealed) expect(r.floor).toBeLessThanOrEqual(floor + 4);
    }

    const restored = GameStateManager.restore(gsm.serialize());
    const stillRevealed = Object.values(restored.map.rooms).filter((r) => r.revealed).length;
    expect(stillRevealed).toBe(Object.values(map.rooms).filter((r) => r.revealed).length);
  });

  test('a Map Fragment reveals the next couple of floors and is consumed', async () => {
    const { gsm, party, map } = await fixture('carto-frag');
    party.members[0].addItem({ name: 'Map Fragment' });
    const floor = gsm.snapshot().floor;
    const foggedBefore = foggedIds(map, floor).length;
    const res = await gsm.execute({ type: 'useConsumable', itemName: 'Map Fragment' });
    expect(res.ok).toBe(true);
    expect(foggedIds(map, floor).length).toBeLessThan(foggedBefore);
    expect(party.members.some((m) => m.inventory.some((i) => i.name === 'Map Fragment'))).toBe(false);
  });

  test('canSave() is true at a cartographer', async () => {
    const { gsm, targetId } = await fixture('carto-save');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.canSave()).toBe(true);
  });
});
