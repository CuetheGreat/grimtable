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

async function makeParty(seed: string) {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 200 });
}

/** GSM whose entrance leads straight into a `treasure` room locked with an `easy` lock. */
async function gateFixture(seed: string, buff?: number, nerf?: boolean) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const party = await makeParty(seed);
  if (buff) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = buff;
  if (nerf) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = 1;
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = 'treasure' as never;
  map.rooms[targetId].lock = { tier: 'easy' };
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId, entranceId: map.entranceId };
}

describe('GameStateManager — locked doors', () => {
  test('moving into a locked room stops at the gate without clearing or advancing', async () => {
    const { gsm, map, targetId, entranceId } = await gateFixture('gate-enter');
    const res = await gsm.execute({ type: 'move', roomId: targetId });
    expect(res.ok).toBe(true);
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('gate');
    expect(snap.currentRoomId).toBe(entranceId); // party stayed put
    expect(map.rooms[targetId].state).not.toBe('cleared');
    expect(snap.gate).not.toBeNull();
    expect(JSON.parse(JSON.stringify(snap.gate))).toEqual(snap.gate);
    expect(gsm.canSave()).toBe(true);
  });

  test('a strong party opens it and enters the room', async () => {
    const { gsm, targetId } = await gateFixture('gate-force', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    // Force, then pick if needed — a 20-across party clears an easy lock on one of the two.
    let res = await gsm.execute({ type: 'gateUnlock', method: 'force' });
    if (gsm.snapshot().phase === 'gate') res = await gsm.execute({ type: 'gateUnlock', method: 'pick' });
    expect(res.ok).toBe(true);
    const snap = gsm.snapshot();
    expect(snap.currentRoomId).toBe(targetId);
    expect(snap.phase).toBe('puzzle'); // the treasure, and what sleeps on it
    expect((res.notes ?? []).some((n) => /Treasure|gp/.test(n))).toBe(true);
  });

  test('a weak party burns both attempts and the door seals; only Leave remains', async () => {
    // all-1 ability scores vs a hard lock. Seed found offline: this one misses both the Force
    // (Athletics-prof, d20−3) and the Pick (no prof, d20−5) rolls.
    const { gsm, map, targetId } = await gateFixture('gate-seal-0', undefined, true);
    map.rooms[targetId].lock = { tier: 'hard' };
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'gateUnlock', method: 'force' });
    await gsm.execute({ type: 'gateUnlock', method: 'pick' });
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('gate');
    expect(snap.gate!.sealed).toBe(true);
    const acts = gsm.availableActions();
    expect(acts.every((a) => a.type === 'gateLeave')).toBe(true);
    // Back in exploration, the sealed exit is filtered from the move list.
    await gsm.execute({ type: 'gateLeave' });
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(
      gsm.availableActions().some((a) => a.type === 'move' && a.roomId === targetId),
    ).toBe(false);
  });

  test('a Skeleton Key opens even a sealed door and is consumed', async () => {
    const { gsm, party, map, targetId } = await gateFixture('gate-seal-0', undefined, true);
    map.rooms[targetId].lock = { tier: 'hard' };
    party.members[0].addItem({ name: 'Skeleton Key' });
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'gateUnlock', method: 'force' });
    await gsm.execute({ type: 'gateUnlock', method: 'pick' });
    expect(gsm.snapshot().gate!.sealed).toBe(true);
    const res = await gsm.execute({ type: 'gateUnlock', method: 'key' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().currentRoomId).toBe(targetId);
    expect(party.members.some((m) => m.inventory.some((i) => i.name === 'Skeleton Key'))).toBe(false);
  });

  test('gateLeave returns to exploration at the prior room', async () => {
    const { gsm, targetId, entranceId } = await gateFixture('gate-leave');
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'gateLeave' });
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('exploration');
    expect(snap.currentRoomId).toBe(entranceId);
  });

  test("the Keeper's passkey (mods.freeLockOpen) skips the gate entirely", async () => {
    const { gsm, targetId } = await gateFixture('gate-passkey', 20);
    // @ts-expect-error — simulate holding the blessing.
    gsm.mods.freeLockOpen = true;
    const res = await gsm.execute({ type: 'move', roomId: targetId });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().phase).not.toBe('gate');
    expect(gsm.snapshot().currentRoomId).toBe(targetId);
  });

  test('serialize/restore round-trips the gate: pendingGateRoomId + a spent attempt', async () => {
    const { gsm, targetId } = await gateFixture('gate-save', undefined, true);
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'gateUnlock', method: 'force' }); // one attempt spent, still shut
    const save = gsm.serialize();
    expect(save.run.pendingGateRoomId).toBe(targetId);
    expect(save.map.rooms[targetId].lock?.forceTried).toBe(true);

    const restored = GameStateManager.restore(save);
    expect(restored.snapshot().phase).toBe('gate');
    expect(restored.snapshot().gate!.forceTried).toBe(true);
    expect(restored.snapshot().gate!.pickTried).toBe(false);
  });
});
