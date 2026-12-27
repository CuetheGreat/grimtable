import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import { TUNING } from '../../src/game/config/tuning';
import { DEFAULT_DUNGEON } from '../../src/game/dungeon/config';
import { generateDungeon } from '../../src/game/dungeon/generator';
import {
  CAMP_ACTS,
  KIN_TYPES,
  PLACES,
  buildCamp,
  campRefusal,
  creep,
  eyesAt,
  passWatch,
  placeOf,
  tryCamp,
  type Camp,
  type CampAct,
} from '../../src/game/rooms/camp';
import type { CheckResultView } from '../../src/game/rooms/skillCheck';
import { disableSeededDice, enableSeededDice } from '../helpers/seededDice';
import { campNight, installSrdShims, makeParty, removeSrdShims } from '../helpers/simRun';

const HEROES = ['Bram', 'Sable', 'Orin', 'Wren'];
const roll = (success: boolean) => () =>
  ({ dc: 12, success, roll: { chosen: 10, total: 10 } }) as unknown as CheckResultView;
const camp = (over: Partial<Camp> = {}): Camp => ({
  ...buildCamp('camp', HEROES, true),
  kin: 'beasts',
  stranger: { kind: 'thief', known: false },
  ...over,
});
const attempt = (c: Camp, who: string, act: CampAct, ok = true) =>
  tryCamp(c, who, act, placeOf(act), roll(ok));

describe('The Long Watch — rules', () => {
  test('beasts keep back from a high fire, raiders from a low one, and both come on a steady one', () => {
    for (const [kin, act, near] of [
      ['beasts', 'high', 3],
      ['beasts', 'low', 1],
      ['raiders', 'high', 1],
      ['raiders', 'low', 3],
      ['beasts', 'steady', 2],
      ['raiders', 'steady', 2],
    ] as const) {
      const c = camp({ kin });
      attempt(c, 'Bram', 'watch', false);
      if (act !== 'steady') attempt(c, 'Bram', act);
      passWatch(c);
      expect(c.near).toBe(near);
      expect(c.known).toBe(act !== 'steady'); // how they take it gives them away
    }
  });

  test('a camp with nobody up lets them closer, and so does a racket', () => {
    const quiet = { kin: 'beasts', guarded: true, noisy: false } as const;
    expect(creep(quiet, 1)).toEqual([1, 1]);
    expect(creep({ ...quiet, guarded: false }, 1)).toEqual([2, 2]);
    expect(creep({ ...quiet, noisy: true }, 1)).toEqual([2, 2]);
    expect(creep({ ...quiet, kin: undefined }, 2)).toEqual([0, 2]);
    const c = camp();
    attempt(c, 'Bram', 'gather', false);
    expect(c.noisy).toBe(true);
    passWatch(c);
    expect(c.noisy).toBe(false);
  });

  test('whoever has a job goes without sleep, and an attack is no sleep for anyone', () => {
    const c = camp({ near: 2 });
    attempt(c, 'Bram', 'watch', false);
    expect(passWatch(c).attacked).toBe(false);
    expect(c.slept).toEqual({ Bram: 0, Sable: 1, Orin: 1, Wren: 1 });
    expect(c.busy).toEqual([]);
    expect(passWatch(c)).toMatchObject({ attacked: true, awake: [] });
    expect(c.slept.Sable).toBe(1);
  });

  test('the fire never burns wood that is not there, and work at it has to leave some', () => {
    const c = camp({ logs: 2 });
    expect(campRefusal(c, 'Bram', 'cook', PLACES.cook, HEROES)).toMatch(/wood/);
    attempt(c, 'Bram', 'high');
    attempt(c, 'Bram', 'tale');
    expect([c.logs, c.fire]).toEqual([1, 1]);
    expect(campRefusal(c, 'Sable', 'low', PLACES.tale, HEROES)).toMatch(/working/);
    passWatch(c);
    expect([c.logs, c.fire]).toEqual([0, 0]);
    expect(campRefusal(c, 'Sable', 'steady', PLACES.tale, HEROES)).toMatch(/wood/);
    expect(campRefusal(camp({ fire: 0 }), 'Bram', 'cook', PLACES.cook, HEROES)).toMatch(/too low/);
  });

  test('one job a hero a watch, though anybody up can still see to the fire', () => {
    const c = camp();
    attempt(c, 'Bram', 'read');
    expect(campRefusal(c, 'Bram', 'watch', PLACES.watch, HEROES)).not.toBeNull();
    expect(campRefusal(c, 'Bram', 'high', PLACES.tale, HEROES)).toBeNull();
    expect(campRefusal(c, 'Sable', 'read', PLACES.stranger, HEROES)).not.toBeNull();
    expect(campRefusal(c, 'Sable', 'watch', PLACES.brew, HEROES)).not.toBeNull();
    const plain = camp({ cursed: false, stranger: undefined });
    expect(campRefusal(plain, 'Bram', 'pray', PLACES.pray, HEROES)).not.toBeNull();
    expect(campRefusal(plain, 'Bram', 'read', PLACES.stranger, HEROES)).not.toBeNull();
  });

  test('a stranger keeps the watch, so every hero can sleep', () => {
    const c = camp();
    attempt(c, 'Bram', 'welcome');
    passWatch(c);
    expect(c.near).toBe(2);
    expect(Object.values(c.slept)).toEqual([1, 1, 1, 1]);
    expect(c.alone).toBe(true);
  });

  test('nobody ends up on a thing, on somebody else or among the eyes', () => {
    const c = camp({ logs: 9 });
    for (const [k, act] of (['read', 'tale', 'pray', 'watch'] as const).entries())
      attempt(c, HEROES[k], act);
    const eyes = [1, 2, 3].flatMap(eyesAt);
    expect(new Set([...Object.values(c.at), ...Object.values(PLACES), ...eyes]).size).toBe(
      4 + 7 + 9,
    );
  });
});

beforeAll(installSrdShims);
afterAll(removeSrdShims);
afterEach(disableSeededDice);

/** In a rest room, set up as `over` says. */
async function atCamp(seed: string, over: Partial<Camp> = {}) {
  enableSeededDice(seed);
  const party = await makeParty(seed);
  const map = generateDungeon(seed, DEFAULT_DUNGEON);
  const roomId = map.rooms[map.entranceId].exits[0];
  Object.assign(map.rooms[roomId], { kind: 'rest', lock: undefined });
  map.rooms[map.entranceId].guardedExits = [];
  const gsm = new GameStateManager(party, map, seed);
  await gsm.execute({ type: 'move', roomId });
  for (const m of party.members) {
    m.maxHP = 400;
    m.hp = 100;
  }
  // @ts-expect-error — the room as it really is.
  const c = gsm.pendingPuzzle!.camp as Camp;
  Object.assign(c, over);
  const pass = () => gsm.execute({ type: 'passWatch' });
  return { gsm, party, c, pass };
}
const BY_DAWN = { watch: TUNING.CAMP.WATCHES - 1, near: 9 };
const slept = (n: number) => ({ Bram: n, Sable: n, Wren: n, Piety: n });

describe('GameStateManager — rest rooms', () => {
  test('a night got through mends everyone and pays for every job at dawn, not before', async () => {
    const { gsm, party, pass } = await atCamp('camp-quiet', {
      near: 9,
      done: { cook: true, brew: false, tale: true, welcome: true },
      stranger: { kind: 'pilgrim', known: false },
    });
    const { favor } = gsm.snapshot();
    expect(JSON.stringify(gsm.snapshot().puzzle)).not.toMatch(/pilgrim|beasts|raiders/);
    Object.assign(party.members[3], { hp: 0, deathSaveFailures: 3 });
    await pass();
    expect(party.members.every((m) => m.hp === 200)).toBe(true); // the fallen too, in time to help
    await pass();
    expect(gsm.snapshot().phase).toBe('rest');
    expect(party.members.every((m) => m.hp === 400 && !m.tempHP)).toBe(true);
    const said = (await pass()).notes!.join(' ');
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().puzzle).toBeNull();
    expect(party.members.every((m) => m.hp === m.maxHP && m.tempHP > 0)).toBe(true);
    expect(said).toMatch(/Potion of Healing/);
    expect(said).toMatch(/Inspiration/);
    expect(gsm.snapshot().favor).toBe(favor + 1);
  });

  test('everyone wakes as rested as they slept', async () => {
    const { party, pass } = await atCamp('camp-sleep', {
      ...BY_DAWN,
      slept: { Bram: 1, Sable: 0, Wren: 0, Piety: 1 },
      busy: ['Wren'],
    });
    const [bram, sable, wren, piety] = party.members;
    await pass();
    expect([bram.hp, sable.hp, wren.hp, piety.hp]).toEqual([400, 200, 100, 400]);
    expect(party.members.map((m) => m.exhaustionLevel())).toEqual([0, 0, 1, 0]);
  });

  test('an attack is by what was out there, on whoever is up, and dawn pays once it is beaten', async () => {
    for (const kin of ['beasts', 'raiders'] as const) {
      const { gsm, party, pass } = await atCamp('camp-attack', {
        kin,
        near: 1,
        watch: 1,
        slept: slept(1),
        done: { cook: true },
      });
      await pass();
      expect(gsm.snapshot().phase).toBe('combat');
      expect(party.members.every((m) => m.hp <= Math.ceil(m.maxHP / 2) && !m.tempHP)).toBe(true);
      // @ts-expect-error — private.
      const types = gsm.pendingEncounter!.monsters.map((m) => m.block.type.toLowerCase());
      expect(types.every((t: string) => KIN_TYPES[kin].some((k) => t.startsWith(k)))).toBe(true);
      for (let i = 0; i < 30 && gsm.snapshot().phase === 'combat'; i++)
        await gsm.execute({ type: 'resolveCombat' });
      expect(gsm.snapshot().phase).toBe('exploration');
      expect(party.members.every((m) => m.hp === m.maxHP && m.tempHP > 0)).toBe(true);
      // @ts-expect-error — private. The next fight must not pay for the night again.
      expect(gsm.night).toBeNull();
    }
  });

  test('a thief robs a sleeping camp and is caught by a waking one', async () => {
    for (const alone of [true, false]) {
      const { party, pass } = await atCamp('camp-thief', {
        ...BY_DAWN,
        slept: slept(2),
        alone,
        done: { welcome: true },
        stranger: { kind: 'thief', known: false },
      });
      party.gold = 100;
      const said = (await pass()).notes!.join(' ');
      expect(party.gold).toBe(alone ? 85 : 100);
      expect(said).toMatch(alone ? /with 15 gp/ : /ran without their bag/);
    }
  });

  test("the actions on offer are the room's, a job survives a save, and breaking camp pays nothing", async () => {
    const { gsm } = await atCamp('camp-save');
    const jobs = gsm.availableActions().filter((a) => a.type === 'puzzleTry');
    expect(new Set(jobs.map((a) => a.act)).size).toBeGreaterThanOrEqual(7);
    expect(jobs.every((a) => CAMP_ACTS.includes(a.act as CampAct))).toBe(true);
    expect((await gsm.execute(jobs.find((a) => a.act === 'watch')!)).ok).toBe(true);
    const before = gsm.snapshot().puzzle!.camp;
    const saved = JSON.stringify(gsm.serialize());
    const back = GameStateManager.restore(JSON.parse(saved));
    expect(back.snapshot().puzzle!.camp).toEqual(before);
    const old = JSON.parse(saved);
    delete old.run.camp;
    expect(GameStateManager.restore(old).snapshot().puzzle!.camp!.watch).toBe(0);
    const { hp } = back.party.members[0];
    await back.execute({ type: 'leaveRest' });
    expect(back.snapshot().phase).toBe('exploration');
    expect(back.snapshot().puzzle).toBeNull();
    expect(back.party.members[0].hp).toBe(hp);
  });

  test('a night kept sensibly is usually got through, and one slept through is not', async () => {
    let safe = 0;
    for (let i = 0; i < 30; i++) {
      const { gsm } = await atCamp(`camp-many-${i}`);
      await campNight(gsm);
      safe += +(gsm.snapshot().phase === 'exploration');
      const { gsm: idle, pass } = await atCamp(`camp-many-${i}`);
      for (let k = 0; k < 3 && idle.snapshot().phase === 'rest'; k++) await pass();
      expect(idle.snapshot().phase).toBe('combat');
    }
    expect(safe).toBeGreaterThanOrEqual(20);
  });
});
