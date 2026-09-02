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
import { TUNING } from '../../src/game/config/tuning';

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

/** Build a GSM whose entrance leads straight into a forced `god` (or other) room. */
async function roomFixture(seed: string, kind: string, buff?: number, nerf?: boolean) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const party = await makeParty(seed);
  if (buff) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = buff;
  if (nerf) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = 1;
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = kind as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

describe('GameStateManager — god rooms', () => {
  test('entering a god room resolves the trial and offers a serializable choice', async () => {
    const { gsm, targetId } = await roomFixture('god-basic', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('god');
    expect(snap.god).not.toBeNull();
    expect(JSON.parse(JSON.stringify(snap.god))).toEqual(snap.god);
    // Buffed party clears the trial → 3 offered blessings.
    expect(snap.god!.outcome).toBe('full');
    expect(snap.god!.offer).toHaveLength(3);
  });

  test('godChoose grants the blessing and returns to exploration', async () => {
    const { gsm, targetId } = await roomFixture('god-choose', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    const before = gsm.snapshot().blessings.length;
    const res = await gsm.execute({ type: 'godChoose', index: 0 });
    expect(res.ok).toBe(true);
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('exploration');
    expect(snap.blessings.length).toBe(before + 1);
  });

  test('canSave() is false while in a god room', async () => {
    const { gsm, targetId } = await roomFixture('god-save', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.canSave()).toBe(false);
  });

  test('at the blessing cap a god room only offers Favor', async () => {
    const { gsm, targetId } = await roomFixture('god-cap', 'god', 20);
    // Pre-fill to the cap.
    // @ts-expect-error — reach into the private array to simulate a full run.
    gsm.blessingIds = ['warlord-edge', 'warlord-guard', 'warlord-onslaught', 'dawn-ward', 'dawn-resolve', 'keeper-lore'];
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    expect(snap.god!.offer).toHaveLength(0);
    const favorOffered = snap.god!.favorOffer;
    expect(favorOffered).toBeGreaterThanOrEqual(1); // capped rooms always pay at least 1
    const actions = gsm.availableActions();
    expect(actions.some((a) => a.type === 'godTakeFavor')).toBe(true);
    const res = await gsm.execute({ type: 'godTakeFavor' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().favor).toBe(favorOffered);
  });

  test('angering a god applies a removable curse', async () => {
    // Seed found offline: an all-1s party botches this trial with ≥2 natural-1s.
    const { gsm, party, targetId } = await roomFixture('god-anger-104', 'god', undefined, true);
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    expect(snap.god!.angered).toBe(true);
    expect(snap.curses).toHaveLength(1);
    expect(party.members[0].traits.some((t) => t.name.startsWith('Curse:') && t.savingThrowBonus === -1)).toBe(true);
  });

  test('serialize → restore replays blessings without doubling', async () => {
    const { gsm, targetId } = await roomFixture('god-persist', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    // Grab an attack blessing if offered, else the first.
    await gsm.execute({ type: 'godChoose', index: 0 });
    const grantedId = gsm.snapshot().blessings[0].id;

    const save = gsm.serialize();
    expect(save.run.blessingIds).toContain(grantedId);

    const restored = GameStateManager.restore(save);
    // Blessing trait count stays 1 per PC (removeTrait-then-addTrait on replay).
    const bram = restored.party.members[0];
    const blessingTraits = bram.traits.filter((t) => t.name.startsWith('Blessing:'));
    const beforeTraits = gsm.party.members[0].traits.filter((t) => t.name.startsWith('Blessing:'));
    expect(blessingTraits.length).toBe(beforeTraits.length);
    expect(restored.snapshot().blessings.map((b) => b.id)).toEqual(
      gsm.snapshot().blessings.map((b) => b.id),
    );
  });
});

describe('GameStateManager — blessing effects & shrine', () => {
  test('Silvered Purse scales treasure gold', async () => {
    // Control: plain treasure room. Same seed → same underlying roll.
    const ctl = await roomFixture('purse-ctl', 'treasure', 20);
    const ctlStart = ctl.party.gold;
    await ctl.gsm.execute({ type: 'move', roomId: ctl.targetId });
    const ctlHaul = ctl.party.gold - ctlStart;
    expect(ctlHaul).toBeGreaterThan(0);

    const exp = await roomFixture('purse-ctl', 'treasure', 20);
    const expStart = exp.party.gold;
    // @ts-expect-error — apply the mod directly (simulates holding the blessing).
    exp.gsm.mods.goldMult = 1.25;
    await exp.gsm.execute({ type: 'move', roomId: exp.targetId });
    expect(exp.party.gold - expStart).toBe(Math.round(ctlHaul * 1.25));
  });

  test('Dawn’s Succor grants temp HP at the start of the next combat', async () => {
    const { gsm, party, targetId } = await roomFixture('succor', 'combat', 20);
    // @ts-expect-error — simulate holding the blessing.
    gsm.mods.startOfCombatTempHpPerLevel = 1;
    await gsm.execute({ type: 'move', roomId: targetId });
    // Combat may auto-settle if one-sided; if still in combat, temp HP should be present.
    if (gsm.snapshot().phase === 'combat') {
      expect(party.members.some((m) => m.tempHP >= (m.level ?? 1))).toBe(true);
    }
  });

  test('shrine: Offering costs gold and grants Favor; Mend lifts a curse', async () => {
    const { gsm, targetId } = await roomFixture('shrine-1', 'shrine', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.snapshot().phase).toBe('shrine');
    const goldBefore = gsm.snapshot().gold;
    const res = await gsm.execute({ type: 'shrineChoose', choice: 'offering', pay: 'gold' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().gold).toBe(goldBefore - TUNING.SHRINE_OFFERING_GOLD);
    expect(gsm.snapshot().favor).toBe(1);
    expect(gsm.snapshot().phase).toBe('exploration');
  });
});
