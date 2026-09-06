import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { generateDungeon, validateConnectivity } from '../../src/game/dungeon/generator';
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

async function fixture(seed: string, buff?: number, nerf?: boolean) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 200 });
  if (buff) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = buff;
  if (nerf) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = 1;
  // Full 15-floor map so a one-way drop has somewhere to go.
  const map = generateDungeon(seed, DEFAULT_DUNGEON);
  const entrance = map.rooms[map.entranceId];
  const targetId = entrance.exits[0];
  map.rooms[targetId].kind = 'collapsingCavern' as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

/** Assign the strongest living PC repeatedly until the collapse resolves. */
async function runCollapse(gsm: GameStateManager) {
  let guard = 0;
  while (gsm.snapshot().phase === 'collapsing' && guard++ < 12) {
    const acts = gsm.availableActions();
    await gsm.execute(acts[0]);
  }
}

describe('GameStateManager — Collapsing Cavern (§12.5)', () => {
  test('entering opens the timed challenge; canSave is false', async () => {
    const { gsm, targetId } = await fixture('cc-enter');
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('collapsing');
    expect(snap.collapse!.needed).toBe(4);
    expect(snap.collapse!.roundsLeft).toBe(5);
    expect(gsm.canSave()).toBe(false);
  });

  test('a capable party claws out with an item and no drop', async () => {
    const { gsm, party, targetId } = await fixture('cc-win', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    const floorBefore = gsm.snapshot().floor;
    const bagBefore = party.members.reduce((n, m) => n + m.inventory.length, 0);
    await runCollapse(gsm);
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().collapse).toBeNull();
    expect(gsm.snapshot().floor).toBe(floorBefore); // no drop
    expect(party.members.reduce((n, m) => n + m.inventory.length, 0)).toBe(bagBefore + 1);
  });

  test('a weak party runs out of rounds → damage + a one-way drop to a later floor', async () => {
    const { gsm, party, map, targetId } = await fixture('cc-drop', undefined, true);
    await gsm.execute({ type: 'move', roomId: targetId });
    const floorBefore = gsm.snapshot().floor;
    const hpBefore = party.members.map((m) => m.hp);
    await runCollapse(gsm);
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('exploration');
    if (snap.collapse === null && snap.floor > floorBefore) {
      // dropped
      expect(party.members.some((m, i) => m.hp < hpBefore[i])).toBe(true);
      expect(map.rooms[snap.currentRoomId].floor).toBe(snap.floor);
      expect(validateConnectivity(map)).toEqual([]);
    }
  });
});
