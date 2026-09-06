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

async function fixture(seed: string, kind: string, buff = 24) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 200 });
  for (const m of party.members) {
    for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = buff;
    m.maxHP = 400; // enough to survive the auto-run so the flow keeps moving
    m.hp = 400;
  }
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = kind as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

/** Auto-run every combat until we're back out of it. */
async function runCombats(gsm: GameStateManager, guardMax = 40) {
  let g = 0;
  while (gsm.snapshot().phase === 'combat' && g++ < guardMax) {
    await gsm.execute({ type: 'resolveCombat' });
  }
}

describe('GameStateManager — combat-variant rooms (§12.5)', () => {
  test('Gauntlet: three waves, no rest between, reward after the third', async () => {
    const { gsm, party, targetId } = await fixture('gaunt', 'gauntlet');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.snapshot().phase).toBe('gauntlet');
    const emberBefore = gsm.snapshot().emberstone;
    const bagBefore = party.members.reduce((n, m) => n + m.inventory.length, 0);

    for (let wave = 0; wave < 3; wave++) {
      expect(gsm.snapshot().gauntlet!.wave).toBe(wave);
      await gsm.execute({ type: 'gauntletFight' });
      await runCombats(gsm);
    }
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().emberstone).toBe(emberBefore + 3);
    expect(party.members.reduce((n, m) => n + m.inventory.length, 0)).toBe(bagBefore + 1);
  });

  test('Gauntlet: you can back out only before the first wave', async () => {
    const { gsm, targetId } = await fixture('gaunt-leave', 'gauntlet');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.availableActions().some((a) => a.type === 'leaveGauntlet')).toBe(true);
    await gsm.execute({ type: 'gauntletFight' });
    await runCombats(gsm);
    if (gsm.snapshot().phase === 'gauntlet') {
      expect(gsm.availableActions().some((a) => a.type === 'leaveGauntlet')).toBe(false);
    }
  });

  test('Trapped Corridor: a spotted trap gives the party the initiative, then a treasure lands', async () => {
    const { gsm, party, targetId } = await fixture('trap', 'trappedCorridor');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.snapshot().phase).toBe('trapped');
    const goldBefore = party.gold;
    const res = await gsm.execute({ type: 'trappedProbe' });
    expect(res.notes!.some((n) => /corridor|trap/i.test(n))).toBe(true);
    await runCombats(gsm);
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(party.gold).toBeGreaterThan(goldBefore); // the chests paid out
  });

  test('Arena of Echoes: a champion beats their shade and keeps Echo-Tempered', async () => {
    const { gsm, party, targetId } = await fixture('arena', 'arenaEchoes');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.snapshot().arena!.pcNames).toContain('Bram');
    await gsm.execute({ type: 'arenaChoose', pcName: 'Bram' });
    await runCombats(gsm);
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(party.member('Bram')!.traits.some((t) => t.name === 'Echo-Tempered')).toBe(true);
  });

  test('canSave() is false in every variant phase', async () => {
    for (const kind of ['gauntlet', 'trappedCorridor', 'arenaEchoes']) {
      const { gsm, targetId } = await fixture(`cs-${kind}`, kind);
      await gsm.execute({ type: 'move', roomId: targetId });
      expect(gsm.canSave(), kind).toBe(false);
    }
  });
});
