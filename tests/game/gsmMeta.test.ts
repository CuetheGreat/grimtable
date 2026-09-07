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

async function fixture(seed: string, kind: string) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 400 });
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = kind as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

describe('GameStateManager — meta rooms (§12.6)', () => {
  test('Quiet Room refills spell slots + resources but not HP', async () => {
    const { gsm, party, targetId } = await fixture('qr', 'quietRoom');
    await gsm.execute({ type: 'move', roomId: targetId }); // floor advance heals; then we wound
    const wren = party.member('Wren')!;
    wren.expendSlot(1);
    wren.hp = Math.max(1, wren.maxHP - 10);
    const woundedHp = wren.hp;
    const res = await gsm.execute({ type: 'quietRest' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(wren.spellSlots).toEqual(wren.spellSlotsMax);
    expect(wren.hp).toBe(woundedHp); // HP untouched
  });

  test('Stash: a deposit is spent now and paid back +5% when the boss falls', async () => {
    const { gsm, party, targetId } = await fixture('st', 'stash');
    await gsm.execute({ type: 'move', roomId: targetId });
    const before = party.gold;
    await gsm.execute({ type: 'stashDeposit', amount: 100 });
    expect(party.gold).toBe(before - 100);
    expect(gsm.serialize().run.stashedGold).toBe(100);

    // Fake reaching + clearing the boss room.
    // @ts-expect-error — drive the private settle path via a boss room.
    gsm.currentRoomId = gsm.map.bossId;
    gsm.map.rooms[gsm.map.bossId].kind = 'boss' as never;
    // @ts-expect-error — private
    gsm.phase = 'combat';
    // @ts-expect-error — a finished one-sided combat
    gsm.combat = { isOver: () => true, outcome: () => 'party-victory', xpEarned: () => 0, turnState: () => ({ round: 1 }), autoStabilizeUsed: () => 0, endCombatCleanup: () => {} };
    // @ts-expect-error — private
    await gsm.settleCombatIfOver();
    expect(party.gold).toBe(before - 100 + Math.round(100 * 1.05));
  });

  test('a PC still down when the fight ends is stabilized, not left bleeding', async () => {
    const { gsm, party, targetId } = await fixture('stab', 'combat');
    await gsm.execute({ type: 'move', roomId: targetId });

    const sable = party.member('Sable')!;
    sable.takeDamage(sable.hp + 5); // to 0 -> unconscious
    sable.deathSaveFailures = 2; // mid-bleed
    expect(sable.isUnconscious()).toBe(true);

    // @ts-expect-error — private
    gsm.phase = 'combat';
    // prettier-ignore
    // @ts-expect-error — a finished, won combat
    gsm.combat = { isOver: () => true, outcome: () => 'party-victory', xpEarned: () => 0, turnState: () => ({ round: 3 }), autoStabilizeUsed: () => 0, pcUsedRangedOrSpell: () => false, endCombatCleanup: () => {} };
    // @ts-expect-error — private
    const res = await gsm.settleCombatIfOver();

    expect(sable.isUnconscious()).toBe(true); // still down...
    expect(sable.deathSaveFailures).toBe(0); // ...but no longer bleeding out
    expect(sable.isDead()).toBe(false);
    expect(res?.notes?.some((n: string) => /stabiliz/i.test(n))).toBe(true);

    // and a rest brings them back from there
    party.longRestAll();
    expect(sable.hp).toBeGreaterThan(0);
    expect(sable.isUnconscious()).toBe(false);
  });

  test('Reliquary: choosing a relic moves a mods field and survives serialize/restore', async () => {
    const { gsm, targetId } = await fixture('rel', 'reliquary');
    await gsm.execute({ type: 'move', roomId: targetId });
    const offer = gsm.snapshot().reliquary!.offer;
    expect(offer).toHaveLength(3);
    await gsm.execute({ type: 'reliquaryChoose', index: 0 });
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().relics.map((r) => r.id)).toEqual([offer[0].id]);

    const save = gsm.serialize();
    expect(save.run.relicIds).toEqual([offer[0].id]);
    const restored = GameStateManager.restore(save);
    expect(restored.snapshot().relics.map((r) => r.id)).toEqual([offer[0].id]);
  });

  test('canSave() is true in all three meta phases', async () => {
    for (const kind of ['quietRoom', 'stash', 'reliquary']) {
      const { gsm, targetId } = await fixture(`cs-${kind}`, kind);
      await gsm.execute({ type: 'move', roomId: targetId });
      expect(gsm.canSave(), kind).toBe(true);
    }
  });
});
