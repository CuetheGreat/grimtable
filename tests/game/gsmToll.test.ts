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

/** GSM whose entrance has an elite-guarded edge into a `forge` room (plus a plain sibling). */
async function tollFixture(seed: string) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 200 });
  for (const m of party.members) {
    for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = 22;
    m.maxHP = 400;
    m.hp = 400;
  }
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const entrance = map.rooms[map.entranceId];
  const targetId = entrance.exits[0];
  map.rooms[targetId].kind = 'forge' as never;
  entrance.guardedExits = [targetId];
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId, entranceId: map.entranceId };
}

describe('GameStateManager — elite toll (§9.2)', () => {
  test('moving onto a guarded edge stops at the toll without clearing or advancing', async () => {
    const { gsm, map, targetId, entranceId } = await tollFixture('toll-enter');
    const res = await gsm.execute({ type: 'move', roomId: targetId });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().phase).toBe('toll');
    expect(gsm.snapshot().currentRoomId).toBe(entranceId);
    expect(map.rooms[entranceId].state).not.toBe('cleared');
    const t = gsm.snapshot().toll;
    expect(t).not.toBeNull();
    expect(t!.kind).toBe('forge');
    expect(t!.roomId).toBe(targetId);
    expect(JSON.parse(JSON.stringify(t))).toEqual(t);
    expect(gsm.availableActions().map((a) => a.type).sort()).toEqual(['guardedMove', 'tollLeave']);
  });

  test('paying the toll fights the elite, opens the branch, and marks it done', async () => {
    const { gsm, map, targetId, entranceId } = await tollFixture('toll-pay');
    await gsm.execute({ type: 'move', roomId: targetId });
    const emberBefore = gsm.snapshot().emberstone;

    let res = await gsm.execute({ type: 'guardedMove', roomId: targetId });
    let guard = 0;
    while (gsm.snapshot().phase === 'combat' && guard++ < 40) {
      res = await gsm.execute({ type: 'resolveCombat' });
    }
    expect(gsm.snapshot().phase).not.toBe('game_over');
    expect(gsm.snapshot().currentRoomId).toBe(targetId);
    expect(map.rooms[entranceId].state).toBe('cleared');
    expect(gsm.snapshot().emberstone).toBeGreaterThan(emberBefore);
    expect(res.notes!.join(' ')).toMatch(/way is open/i);

    // A second approach across the now-cleared edge is not blocked. Route back is impossible
    // (forward-only), so instead assert the guarded flag no longer prompts: re-entering move()
    // for the same target from a fresh GSM state isn't testable here — the edge stays flagged
    // on the map but `tollTarget` handling covered the pass-through. The source room being
    // cleared is the durable proof the party got through.
  });

  test('backing off returns to exploration at the prior room with the safe route intact', async () => {
    const { gsm, map, targetId, entranceId } = await tollFixture('toll-leave');
    await gsm.execute({ type: 'move', roomId: targetId });
    const res = await gsm.execute({ type: 'tollLeave' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().currentRoomId).toBe(entranceId);
    expect(map.rooms[entranceId].state).not.toBe('cleared');
    // the other entrance exits are still offered as plain moves
    const moves = gsm.availableActions().filter((a) => a.type === 'move');
    expect(moves.length).toBeGreaterThan(0);
  });

  test('a guarded edge is not a saveable phase', async () => {
    const { gsm, targetId } = await tollFixture('toll-save');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.snapshot().phase).toBe('toll');
    expect(gsm.canSave()).toBe(false);
  });
});
