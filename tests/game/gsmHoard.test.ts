import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import { TUNING } from '../../src/game/config/tuning';
import { DEFAULT_DUNGEON } from '../../src/game/dungeon/config';
import { generateDungeon } from '../../src/game/dungeon/generator';
import type { Hoard } from '../../src/game/rooms/hoard';
import { disableSeededDice, enableSeededDice } from '../helpers/seededDice';
import { installSrdShims, makeParty, removeSrdShims } from '../helpers/simRun';

beforeAll(installSrdShims);
afterAll(removeSrdShims);
afterEach(disableSeededDice);

async function atTreasure(seed: string) {
  enableSeededDice(seed);
  const party = await makeParty(seed);
  for (const m of party.members) m.maxHP = m.hp = 400; // these are about the room, not the fights
  const map = generateDungeon(seed, DEFAULT_DUNGEON);
  const roomId = map.rooms[map.entranceId].exits[0];
  Object.assign(map.rooms[roomId], { kind: 'treasure', lock: undefined, hoard: false });
  map.rooms[map.entranceId].guardedExits = [];
  const gsm = new GameStateManager(party, map, seed);
  await gsm.execute({ type: 'move', roomId });
  // @ts-expect-error — the room as it really is.
  const hoard = gsm.pendingPuzzle!.hoard as Hoard;
  const take = (kind: string, pcName = 'Sable') =>
    gsm.execute({
      type: 'puzzleTry',
      pcName,
      act: 'take',
      square: hoard.loot.find((l) => l.kind === kind && l.prize && !l.gone)!.square,
    });
  return { gsm, party, map, hoard, take };
}

/** Make the next fight's room, whatever the map says, and walk into it. */
async function walkInto(gsm: GameStateManager, kind: 'combat' | 'elite') {
  const { map } = gsm;
  const here = map.rooms[gsm.snapshot().currentRoomId];
  here.guardedExits = [];
  const roomId = here.exits.find((id) => map.rooms[id].floor > here.floor) ?? here.exits[0];
  Object.assign(map.rooms[roomId], { kind, lock: undefined });
  return gsm.execute({ type: 'move', roomId });
}

describe('GameStateManager — treasure rooms', () => {
  test('what is lifted is paid out at once, and leaving empty-handed of the prize costs nothing', async () => {
    const { gsm, party, take } = await atTreasure('hoard-pay');
    const gold = party.gold;
    expect(gsm.snapshot().phase).toBe('puzzle');
    expect(gsm.canSave()).toBe(false);
    const view = gsm.snapshot().puzzle;
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    expect(gsm.availableActions().some((a) => a.type === 'puzzleForce')).toBe(false);
    await take('coins');
    expect(party.gold).toBeGreaterThan(gold);
    await gsm.execute({ type: 'leavePuzzle' });
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().marks).toEqual([]);
  });

  test('waking it is a fight with the sleeper in it, whichever way they turn, and no mark after', async () => {
    for (const type of ['puzzleClaim', 'leavePuzzle'] as const) {
      const { gsm, party, hoard, take } = await atTreasure('hoard-wake');
      await take('prize');
      const worn = party.members.flatMap((m) => m.inventory).length;
      Object.assign(hoard, { stirs: TUNING.HOARD.WAKES - 1, noise: 1e9 });
      await take('coins');
      expect(gsm.snapshot().puzzle!.hoard!.awake).toBe(true);
      expect((await take('coins', 'Bram')).ok).toBe(false);
      await gsm.execute({ type });
      expect(gsm.snapshot().phase).toBe('combat');
      expect(gsm.snapshot().pendingEncounter!.monsters.map((m) => m.block.name)).toContain(
        hoard.sleeper.name,
      );
      for (let k = 0; k < 30 && gsm.snapshot().phase === 'combat'; k++)
        await gsm.execute({ type: 'resolveCombat' });
      expect(gsm.snapshot().phase).toBe('exploration');
      expect(gsm.snapshot().marks).toEqual([]);
      expect(party.members.flatMap((m) => m.inventory).length).toBeGreaterThanOrEqual(worn);
    }
  });

  test('making off with the prize leaves a mark that outlives a save and comes due once', async () => {
    const start = await atTreasure('hoard-mark');
    await start.take('prize');
    await start.gsm.execute({ type: 'leavePuzzle' });
    const gsm = GameStateManager.restore(JSON.parse(JSON.stringify(start.gsm.serialize())));
    const [mark] = gsm.snapshot().marks;
    expect(mark).toMatchObject({ name: start.hoard.sleeper.name, due: start.hoard.due });
    let met = 0;
    for (let k = 0; k < 6; k++) {
      await walkInto(gsm, k % 2 ? 'elite' : 'combat');
      const { floor, pendingEncounter, marks } = gsm.snapshot();
      if (marks.length === 0 && !met) {
        met = floor;
        expect(pendingEncounter!.monsters.map((m) => m.block.index)).toContain(mark.slug);
      }
      for (let j = 0; j < 30 && gsm.snapshot().phase === 'combat'; j++)
        await gsm.execute({ type: 'resolveCombat' });
      if (gsm.snapshot().phase === 'spoils') await gsm.execute({ type: 'spoilsChoose', index: 0 });
      if (gsm.snapshot().phase !== 'exploration') break;
    }
    expect(met).toBe(mark.due);
  });
});
