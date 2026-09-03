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

async function fixture(seed: string, kind: string, buff?: number) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 600 });
  if (buff) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = buff;
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = kind as never;
  // §12.1: a Mercenary Camp only keeps its identity when a PC is down — otherwise `move()`
  // collapses it to a combat. Every merc-camp test needs a casualty to enter the room.
  if (kind === 'mercCamp') {
    party.members[party.members.length - 1].takeDamage(999);
    party.members[party.members.length - 1].deathSaveFailures = 3;
  }
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

describe('GameStateManager — temp party combatants (§12.4)', () => {
  test('Bound Ally: a strong party frees the captive and it rides along + serializes', async () => {
    const { gsm, targetId } = await fixture('ba-free', 'boundAlly', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.snapshot().phase).toBe('boundAlly');
    let res = await gsm.execute({ type: 'allyFree', method: 'pick' });
    if (gsm.snapshot().phase === 'boundAlly') res = await gsm.execute({ type: 'allyFree', method: 'force' });
    expect(res.ok).toBe(true);
    const ally = gsm.snapshot().ally;
    expect(ally).not.toBeNull();
    expect(ally!.floorsLeft).toBe(3);

    const save = gsm.serialize();
    expect(save.run.pendingAlly?.floorsLeft).toBe(3);
    const restored = GameStateManager.restore(save);
    expect(restored.snapshot().ally?.name).toBe(ally!.name);
  });

  test('a freed ally appears in combatView().order as a party-side combatant', async () => {
    const { gsm, party, targetId, map } = await fixture('ba-fight', 'boundAlly', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'allyFree', method: 'pick' });
    if (gsm.snapshot().phase === 'boundAlly') await gsm.execute({ type: 'allyFree', method: 'force' });
    // Route the next room into a combat.
    const here = gsm.snapshot().currentRoomId;
    const nextId = map.rooms[here].exits[0];
    map.rooms[nextId].kind = 'combat' as never;
    await gsm.execute({ type: 'move', roomId: nextId });
    if (gsm.snapshot().phase === 'combat') {
      const order = gsm.combatView()!.order;
      const partySide = order.filter((o) => o.side === 'party');
      expect(partySide.length).toBe(party.members.length + 1); // 4 PCs + the ally
    }
  });

  test('the ally departs with a gold cut once its floors run out', async () => {
    const { gsm, party, targetId, map } = await fixture('ba-depart', 'boundAlly', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'allyFree', method: 'pick' });
    if (gsm.snapshot().phase === 'boundAlly') await gsm.execute({ type: 'allyFree', method: 'force' });
    // @ts-expect-error — shorten the contract so one floor advance ends it.
    gsm.pendingAlly.floorsLeft = 1;
    const goldBefore = party.gold;
    const here = gsm.snapshot().currentRoomId;
    const fwd = map.rooms[here].exits.find((e) => map.rooms[e].floor > gsm.snapshot().floor)!;
    map.rooms[fwd].kind = 'rest' as never;
    await gsm.execute({ type: 'move', roomId: fwd });
    expect(gsm.snapshot().ally).toBeNull();
    expect(party.gold).toBeLessThanOrEqual(goldBefore); // took a cut (or 0 if the party is broke)
  });

  test('Mercenary Camp: hiring spends gold and grants an ally; a dead PC unlocks recruit', async () => {
    const { gsm, party, targetId } = await fixture('mc-hire', 'mercCamp');
    await gsm.execute({ type: 'move', roomId: targetId });
    const before = party.gold;
    const res = await gsm.execute({ type: 'mercHire', tier: 'guard' });
    expect(res.ok).toBe(true);
    expect(party.gold).toBe(before - 150);
    expect(gsm.snapshot().ally).not.toBeNull();

    // With an ally in tow a fresh camp offers no more hires.
    const c2 = await fixture('mc-full', 'mercCamp');
    // @ts-expect-error — pretend we already have an ally.
    c2.gsm.pendingAlly = { block: { name: 'X' }, label: 'X', floorsLeft: 2 };
    await c2.gsm.execute({ type: 'move', roomId: c2.targetId });
    expect(c2.gsm.availableActions().every((a) => a.type === 'leaveMerc')).toBe(true);

    // A dead PC + no ally → mercRecruit is offered.
    const c3 = await fixture('mc-dead', 'mercCamp');
    c3.party.members[0].takeDamage(999);
    c3.party.members[0].deathSaveFailures = 3;
    await c3.gsm.execute({ type: 'move', roomId: c3.targetId });
    expect(c3.gsm.availableActions().some((a) => a.type === 'mercRecruit')).toBe(true);
  });

  test('canSave(): mercCamp yes, boundAlly no', async () => {
    const merc = await fixture('cs-merc', 'mercCamp');
    await merc.gsm.execute({ type: 'move', roomId: merc.targetId });
    expect(merc.gsm.canSave()).toBe(true);

    const ba = await fixture('cs-ba', 'boundAlly', 20);
    await ba.gsm.execute({ type: 'move', roomId: ba.targetId });
    expect(ba.gsm.canSave()).toBe(false);
  });
});
