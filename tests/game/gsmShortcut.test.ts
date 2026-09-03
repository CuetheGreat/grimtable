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
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, armor: 'Scale Mail', shield: true, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function fixture(seed: string) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 200 });
  const map = generateDungeon(seed, DEFAULT_DUNGEON);
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map };
}

describe('GameStateManager — one-way shortcut (§9.2)', () => {
  test('a revealed shortcut offers one drop action per candidate; taking it lands the party there', async () => {
    const { gsm, party, map } = await fixture('sc-drop');
    const here = gsm.snapshot().currentRoomId; // an entrance-floor room, floor 1
    const nextIds = map.floors[1].roomIds.filter((id) => map.rooms[id].kind !== 'boss');
    map.rooms[here].shortcut = nextIds; // hand the current room a shortcut offer

    const drops = gsm.availableActions().filter((a) => a.type === 'shortcutDrop');
    expect(drops.length).toBe(nextIds.length);

    const landId = nextIds[nextIds.length - 1];
    const res = await gsm.execute({ type: 'shortcutDrop', roomId: landId });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().currentRoomId).toBe(landId);
    expect(gsm.snapshot().floor).toBe(2);
    // the whole starting floor is behind you
    for (const id of map.floors[0].roomIds) expect(map.rooms[id].state).toBe('cleared');
    expect(map.rooms[here].state).toBe('cleared');
    // milestone leveling fired on the descent
    expect(gsm.partyLevel()).toBeGreaterThanOrEqual(2);
    // a candidate you didn't pick is not where you are
    expect(gsm.snapshot().currentRoomId).not.toBe(nextIds[0] === landId ? nextIds[1] : nextIds[0]);
    void party;
  });

  test('shortcutDrop to a non-candidate room is rejected', async () => {
    const { gsm, map } = await fixture('sc-reject');
    map.rooms[gsm.snapshot().currentRoomId].shortcut = [map.floors[1].roomIds[0]];
    const res = await gsm.execute({ type: 'shortcutDrop', roomId: 'f9-r99' });
    expect(res.ok).toBe(false);
  });
});
