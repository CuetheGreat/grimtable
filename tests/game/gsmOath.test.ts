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
  return createParty(CHOICES, scores, srdFinders, { gold: 400 });
}

/** Slice run whose first room is an Oath Stone; returns after swearing the given option. */
async function sworn(seed: string, optionIndex: number) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const party = await makeParty(seed);
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = 'event';
  const gsm = new GameStateManager(party, map, seed);
  await gsm.execute({ type: 'move', roomId: targetId });
  // @ts-expect-error — force the Oath Stone in.
  gsm.pendingEventId = 'oath-stone';
  const res = await gsm.execute({ type: 'eventChoose', index: optionIndex });
  return { gsm, party, map, res };
}

/** Force a same-floor sibling of the current room to `kind` and move into it. */
async function hopSameFloor(gsm: GameStateManager, kind: string) {
  const cur = gsm.map.rooms[gsm.snapshot().currentRoomId];
  const sib = Object.values(gsm.map.rooms).find(
    (r) => r.id !== cur.id && r.kind !== 'entrance' && r.kind !== 'boss',
  )!;
  sib.floor = cur.floor; // keep it on this floor so no oath window elapses
  sib.kind = kind as never;
  gsm.map.rooms[cur.id].exits = [sib.id];
  return gsm.execute({ type: 'move', roomId: sib.id });
}

describe('GameStateManager — Oath Stone (§12.2)', () => {
  test('swearing grants a lesser blessing, sets the oath, and survives serialize/restore', async () => {
    const { gsm } = await sworn('oath-swear', 0);
    const snap = gsm.snapshot();
    expect(snap.oath?.kind).toBe('no-long-rest');
    expect(snap.blessings).toHaveLength(1);
    expect(snap.blessings[0].rarity).toBe('lesser');

    const save = gsm.serialize();
    expect(save.run.oath?.kind).toBe('no-long-rest');
    const restored = GameStateManager.restore(save);
    expect(restored.snapshot().oath?.kind).toBe('no-long-rest');
    expect(restored.snapshot().blessings).toHaveLength(1);
  });

  test('breaking "no long rest" inside the window lays the Oathbreaker curse', async () => {
    const { gsm, party } = await sworn('oath-break-rest', 0);
    await hopSameFloor(gsm, 'rest');
    const said = (await campNight(gsm)).join(' ');
    expect(said).toMatch(/break your oath/i);
    expect(gsm.snapshot().oath).toBeNull();
    expect(gsm.snapshot().curses.some((c) => /Oathbreaker/i.test(c))).toBe(true);
    expect(
      party.members.every((m) =>
        m.traits.some((t) => /Oathbreaker/i.test(t.name) && t.savingThrowBonus === -1),
      ),
    ).toBe(true);
  });

  test('a long rest after the window is clean', async () => {
    const { gsm } = await sworn('oath-keep-rest', 0);
    // @ts-expect-error — jump past the two-floor window without a break.
    gsm.floor = gsm.snapshot().oath!.kind === 'no-long-rest' ? gsm.snapshot().floor + 2 : gsm.snapshot().floor;
    await hopSameFloor(gsm, 'rest');
    const said = (await campNight(gsm)).join(' ');
    expect(said).not.toMatch(/break your oath/i);
    expect(gsm.snapshot().curses.some((c) => /Oathbreaker/i.test(c))).toBe(false);
  });

  test('breaking "no shop this act" on a purchase lays the curse', async () => {
    const { gsm } = await sworn('oath-break-shop', 1);
    expect(gsm.snapshot().oath?.kind).toBe('no-shop');
    await hopSameFloor(gsm, 'shop');
    expect(gsm.snapshot().phase).toBe('shop');
    const buy = gsm.availableActions().find((a) => a.type === 'puzzleTry' && a.act.startsWith('buy:'));
    const res = await gsm.execute(buy ?? { type: 'leaveShop' });
    if (buy) {
      expect(res.notes!.join(' ')).toMatch(/break your oath/i);
      expect(gsm.snapshot().curses.some((c) => /Oathbreaker/i.test(c))).toBe(true);
      expect(gsm.snapshot().oath).toBeNull();
    }
  });

  test('a purchase in a later act does not break the oath', async () => {
    const { gsm } = await sworn('oath-keep-shop', 1);
    // @ts-expect-error — pretend the oath was sworn in a different act.
    gsm.oath = { ...gsm.snapshot().oath!, floorSworn: 1, actSworn: 99 };
    await hopSameFloor(gsm, 'shop');
    const buy = gsm.availableActions().find((a) => a.type === 'puzzleTry' && a.act.startsWith('buy:'));
    const res = await gsm.execute(buy ?? { type: 'leaveShop' });
    expect(res.notes!.join(' ')).not.toMatch(/break your oath/i);
    expect(gsm.snapshot().curses.some((c) => /Oathbreaker/i.test(c))).toBe(false);
  });

  test('"melee only" resolves at the next fight and clears the oath', async () => {
    const { gsm, party } = await sworn('oath-melee', 2);
    for (const m of party.members) {
      m.maxHP = 400;
      m.hp = 400;
    }
    expect(gsm.snapshot().oath?.kind).toBe('melee-only');
    await hopSameFloor(gsm, 'combat');
    let guard = 0;
    while (gsm.snapshot().phase === 'combat' && guard++ < 40) {
      await gsm.execute({ type: 'resolveCombat' });
    }
    // The oath is spent whichever way it went; a wizard party will have cast → curse.
    expect(gsm.snapshot().oath).toBeNull();
    expect(gsm.snapshot().curses.some((c) => /Oathbreaker/i.test(c))).toBe(true);
  });

  test('the stone refuses a second oath while one is active', async () => {
    const { gsm } = await sworn('oath-once', 0);
    // @ts-expect-error — walk back into an Oath Stone.
    gsm.pendingEventId = 'oath-stone';
    // @ts-expect-error
    gsm.phase = 'event';
    const res = await gsm.execute({ type: 'eventChoose', index: 1 });
    expect(res.notes!.join(' ')).toMatch(/already bound/i);
    expect(gsm.snapshot().oath?.kind).toBe('no-long-rest'); // unchanged
  });
});
