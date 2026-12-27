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
  {
    name: 'Bram',
    species: 'Dwarf',
    class: 'Fighter',
    background: 'Soldier',
    skillProficiencies: ['Athletics', 'Perception'],
    abilityScoreIncrease: { str: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Wren',
    species: 'Human',
    class: 'Wizard',
    background: 'Sage',
    skillProficiencies: ['Arcana', 'History'],
    abilityScoreIncrease: { int: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Piety',
    species: 'Halfling',
    class: 'Cleric',
    background: 'Acolyte',
    skillProficiencies: ['Insight', 'Religion'],
    abilityScoreIncrease: { wis: 2, cha: 1 },
    armor: 'Scale Mail',
    shield: true,
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Sable',
    species: 'Elf',
    class: 'Rogue',
    background: 'Criminal',
    skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'],
    abilityScoreIncrease: { dex: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
];

async function makeParty() {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores('gsm-event', i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 200 });
}

/** Build a GSM whose entrance leads straight into a forced `event` room. */
async function eventRunFixture() {
  initializeRNG('gsm-event');
  wireDiceToSeededRng();
  const party = await makeParty();
  const map = generateDungeon('gsm-event', SLICE_DUNGEON);
  const entrance = map.rooms[map.entranceId];
  const targetId = entrance.exits[0];
  map.rooms[targetId].kind = 'event';
  const gsm = new GameStateManager(party, map, 'gsm-event');
  return { gsm, party, map, targetId };
}

describe('GameStateManager — event rooms', () => {
  test('entering an event room sets the event phase with a serializable offer', async () => {
    const { gsm, targetId } = await eventRunFixture();
    await gsm.execute({ type: 'move', roomId: targetId });

    const snap = gsm.snapshot();
    expect(snap.phase).toBe('event');
    expect(snap.event).not.toBeNull();
    expect(typeof snap.event!.title).toBe('string');
    expect(snap.event!.options.length).toBeGreaterThanOrEqual(2);
    // Plain data only — round-trips through JSON unchanged.
    expect(JSON.parse(JSON.stringify(snap.event))).toEqual(snap.event);
  });

  test('availableActions offers one choice per option plus a leave', async () => {
    const { gsm, targetId } = await eventRunFixture();
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    const actions = gsm.availableActions();
    const chooses = actions.filter((a) => a.type === 'eventChoose');
    expect(chooses).toHaveLength(snap.event!.options.length);
    expect(actions.some((a) => a.type === 'leaveEvent')).toBe(true);
  });

  test('leaveEvent returns to exploration and clears the pending event', async () => {
    const { gsm, targetId } = await eventRunFixture();
    await gsm.execute({ type: 'move', roomId: targetId });
    const res = await gsm.execute({ type: 'leaveEvent' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().event).toBeNull();
  });

  test('canSave() is true while in an event room, and the event survives a save round-trip', async () => {
    const { gsm, targetId } = await eventRunFixture();
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.canSave()).toBe(true);

    const save = gsm.serialize();
    expect(save.run.pendingEventId).toBeTruthy();

    const restored = GameStateManager.restore(save);
    expect(restored.snapshot().phase).toBe('event');
    expect(restored.snapshot().event).toEqual(gsm.snapshot().event);
    expect(restored.availableActions().map((a) => a.type).sort()).toEqual(
      gsm.availableActions().map((a) => a.type).sort(),
    );
  });

  test('eventChoose resolves the option and returns to exploration', async () => {
    const { gsm, targetId } = await eventRunFixture();
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    const safeIndex = snap.event!.options.findIndex((o) => /leave/i.test(o.label));
    const res = await gsm.execute({ type: 'eventChoose', index: safeIndex });
    expect(res.ok).toBe(true);
    expect(res.notes && res.notes.length).toBeGreaterThan(0);
    expect(gsm.snapshot().phase).toBe('exploration');
  });
});

/** Enter the slice's first room as an `event`, then force a specific event id. */
async function forcedEvent(id: string) {
  initializeRNG(`fe-${id}`);
  wireDiceToSeededRng();
  const party = await makeParty();
  const map = generateDungeon(`fe-${id}`, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = 'event';
  const gsm = new GameStateManager(party, map, `fe-${id}`);
  await gsm.execute({ type: 'move', roomId: targetId });
  // @ts-expect-error — swap in the event we want to test.
  gsm.pendingEventId = id;
  return { gsm, party, map, targetId };
}

describe('GameStateManager — Phase F cluster 2 run-effects', () => {
  test('Cursed Reliquary applies a removable generic curse', async () => {
    const { gsm, party } = await forcedEvent('cursed-reliquary');
    await gsm.execute({ type: 'eventChoose', index: 0 });
    const snap = gsm.snapshot();
    expect(snap.curses.some((c) => /Reliquary/i.test(c))).toBe(true);
    expect(
      party.members.every((m) =>
        m.traits.some((t) => t.name.startsWith('Curse:') && t.savingThrowBonus === -1),
      ),
    ).toBe(true);

    // A shrine Mend lifts it.
    const restId = Object.values(gsm.map.rooms).find((r) => r.kind !== 'entrance')!.id;
    gsm.map.rooms[gsm.snapshot().currentRoomId].exits = [restId];
    gsm.map.rooms[restId].kind = 'shrine' as never;
    await gsm.execute({ type: 'move', roomId: restId });
    await gsm.execute({ type: 'shrineChoose', choice: 'mend' });
    expect(gsm.snapshot().curses.some((c) => /Reliquary/i.test(c))).toBe(false);
  });

  test('The Tithe drops max HP and grants a greater blessing', async () => {
    const { gsm, party } = await forcedEvent('the-tithe');
    const maxBefore = party.members.map((m) => m.maxHP);
    const blessBefore = gsm.snapshot().blessings.length;
    await gsm.execute({ type: 'eventChoose', index: 0 });
    expect(party.members.every((m, i) => m.maxHP < maxBefore[i])).toBe(true);
    expect(gsm.snapshot().blessings.length).toBe(blessBefore + 1);
    expect(gsm.snapshot().blessings.some((b) => b.rarity === 'greater')).toBe(true);
  });

  test('Blood Sacrifice Shrine halves one PC and buffs the party until a long rest', async () => {
    const { gsm, party } = await forcedEvent('blood-sacrifice-shrine');
    const hpBefore = party.members.map((m) => m.hp);
    await gsm.execute({ type: 'eventChoose', index: 0 });
    expect(party.members.some((m, i) => m.hp <= hpBefore[i] / 2 + 1)).toBe(true);
    expect(party.members.every((m) => m.traits.some((t) => t.name === 'Blood Rite'))).toBe(true);

    const restId = Object.values(gsm.map.rooms).find((r) => r.kind !== 'entrance')!.id;
    gsm.map.rooms[gsm.snapshot().currentRoomId].exits = [restId];
    gsm.map.rooms[restId].kind = 'rest' as never;
    await gsm.execute({ type: 'move', roomId: restId });
    await campNight(gsm);
    expect(party.members.some((m) => m.traits.some((t) => t.name === 'Blood Rite'))).toBe(false);
  });
});

describe('GameStateManager — Phase F cluster 3 run-effects', () => {
  test('Shrine of the Fallen banks an auto-stabilize charge that survives a save', async () => {
    const { gsm, party } = await forcedEvent('shrine-of-the-fallen');
    party.gold = 200;
    await gsm.execute({ type: 'eventChoose', index: 0 });
    const save = gsm.serialize();
    expect(save.run.autoStabilizeCharges).toBe(1);
    const restored = GameStateManager.restore(save);
    expect(restored.serialize().run.autoStabilizeCharges).toBe(1);
  });

  test('Trophy Hall scales the buff off lifetime kills', async () => {
    const { gsm, party } = await forcedEvent('trophy-hall');
    // @ts-expect-error — fake a healthy kill count.
    gsm.stats.monstersDefeated = 30;
    await gsm.execute({ type: 'eventChoose', index: 0 });
    expect(party.members.every((m) => m.traits.some((t) => t.name === 'Trophy'))).toBe(true);
    const trophy = party.members[0].traits.find((t) => t.name === 'Trophy')!;
    expect(trophy.damageBonus).toBe(2); // floor(30/12) = 2
    expect(trophy.attackBonus).toBe(1); // n >= 2
  });

});
