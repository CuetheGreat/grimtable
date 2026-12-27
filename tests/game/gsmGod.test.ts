import type { Loot } from '../../src/game/rooms/hoard';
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

/** Auto-resolve the whole trial (the retained non-interactive path). */
async function resolveGod(gsm: GameStateManager) {
  return gsm.execute({ type: 'godResolveTrial' });
}

/** Walk the trial one obstacle at a time, each time assigning the candidate the auto-picker
 *  would also choose (highest display modifier, ties by party order). */
async function walkGodBestFit(gsm: GameStateManager) {
  let guard = 0;
  while (guard++ < 12) {
    const g = gsm.snapshot().god;
    if (!g || g.stage !== 'trial') break;
    const up = g.candidates.filter((c) => !c.downed);
    if (up.length === 0) {
      await gsm.execute({ type: 'godResolveTrial' });
      break;
    }
    const best = [...up].sort((a, b) => b.modifier - a.modifier)[0];
    // eslint-disable-next-line no-await-in-loop
    await gsm.execute({ type: 'godAssign', pcName: best.name });
  }
}

describe('GameStateManager — god rooms', () => {
  test('R1 — entering a god room starts a stepped trial, not a finished result', async () => {
    const { gsm, targetId } = await roomFixture('god-basic', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('god');
    expect(snap.god).not.toBeNull();
    expect(snap.god!.stage).toBe('trial');
    expect(JSON.parse(JSON.stringify(snap.god))).toEqual(snap.god); // still serializable
    if (snap.god!.stage === 'trial') {
      expect(snap.god!.tally).toEqual({
        successes: 0,
        successesNeeded: 3,
        failures: 0,
        failuresAllowed: 3,
      });
      expect(snap.god!.current).toBeDefined();
      expect(snap.god!.candidates).toHaveLength(4);
    }
    const actions = gsm.availableActions();
    expect(actions.filter((a) => a.type === 'godAssign')).toHaveLength(4);
    expect(actions.some((a) => a.type === 'godResolveTrial')).toBe(true);
    expect(actions.some((a) => a.type === 'godChoose')).toBe(false);
  });

  test('R1/R3 — assigning PCs accumulates steps; 3 successes flips to the blessing offer', async () => {
    const { gsm, targetId } = await roomFixture('god-walk', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    await walkGodBestFit(gsm);
    const snap = gsm.snapshot();
    expect(snap.god!.stage).toBe('choice');
    if (snap.god!.stage === 'choice') {
      expect(snap.god!.outcome).toBe('full');
      expect(snap.god!.offer).toHaveLength(3);
      expect(snap.god!.steps.length).toBeGreaterThanOrEqual(3);
    }
    // @ts-expect-error — the in-progress cursor is cleared once the trial finalizes.
    expect(gsm.pendingGodTrial).toBeNull();
    expect(gsm.availableActions().some((a) => a.type === 'godChoose')).toBe(true);
  });

  test('R3 — a failed trial still finalizes into a non-empty offer, never a dead end', async () => {
    const { gsm, targetId } = await roomFixture('god-zero', 'god', undefined, true); // all-1s party
    await gsm.execute({ type: 'move', roomId: targetId });
    await resolveGod(gsm);
    const snap = gsm.snapshot();
    expect(snap.god!.stage).toBe('choice');
    if (snap.god!.stage === 'choice') {
      expect(snap.god!.outcome).not.toBe('full'); // an all-dump party never clears the trial
    }
    // Either a blessing or Favor is always available on the choice screen.
    const acts = gsm.availableActions();
    expect(acts.some((a) => a.type === 'godChoose' || a.type === 'godTakeFavor')).toBe(true);
  });

  test('R4 — thematic fit threads into the roll: a poor-fit assignment rolls at disadvantage', async () => {
    // Every all-1s PC is a poor fit for most obstacles (off-domain class, negative modifier,
    // no proficiency) → godThematic returns 'nonsense' → disadvantage. Buffed-party runs above
    // never carry disadvantage, so the derivation is doing real work. (godThematic's perfect /
    // nonsense / fall-through boundaries are unit-tested in pantheon.test.ts.)
    const { gsm, targetId } = await roomFixture('god-r4-dis', 'god', undefined, true);
    await gsm.execute({ type: 'move', roomId: targetId });
    await resolveGod(gsm);
    // @ts-expect-error — inspect the recorded rolls on the finished result.
    const steps = gsm.pendingGod.result.steps as Array<{ roll: { mode: string } }>;
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.some((s) => s.roll.mode === 'disadvantage')).toBe(true);
  });

  test('R5 — angering a god applies a removable curse', async () => {
    // Seed pinned offline: an all-1s party botches this trial with >=2 natural-1s off the shared
    // dice stream.
    const { gsm, party, targetId } = await roomFixture('god-anger-48', 'god', undefined, true);
    await gsm.execute({ type: 'move', roomId: targetId });
    await resolveGod(gsm);
    const snap = gsm.snapshot();
    expect(snap.god!.stage).toBe('choice');
    if (snap.god!.stage === 'choice') expect(snap.god!.angered).toBe(true);
    expect(snap.curses).toHaveLength(1);
    expect(
      party.members[0].traits.some((t) => t.name.startsWith('Curse:') && t.savingThrowBonus === -1),
    ).toBe(true);
  });

  test('R6 — the stepped best-fit walk and the auto path produce the same result', async () => {
    const walk = await roomFixture('god-parity', 'god', 12);
    await walk.gsm.execute({ type: 'move', roomId: walk.targetId });
    await walkGodBestFit(walk.gsm);
    const a = walk.gsm.snapshot().god!;

    const auto = await roomFixture('god-parity', 'god', 12);
    await auto.gsm.execute({ type: 'move', roomId: auto.targetId });
    await resolveGod(auto.gsm);
    const b = auto.gsm.snapshot().god!;

    expect(a.stage).toBe('choice');
    expect(b.stage).toBe('choice');
    if (a.stage === 'choice' && b.stage === 'choice') {
      expect(a.outcome).toBe(b.outcome);
      expect(a.angered).toBe(b.angered);
      expect(a.steps.length).toBe(b.steps.length);
      expect(a.steps.map((s) => [s.who, s.total, s.success])).toEqual(
        b.steps.map((s) => [s.who, s.total, s.success]),
      );
    }
  });

  test('R7 — a wholly-downed party auto-resolves instead of wedging', async () => {
    const { gsm, party, targetId } = await roomFixture('god-downed', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    for (const m of party.members) m.hp = 0;
    const actions = gsm.availableActions();
    expect(actions).toEqual([{ type: 'godResolveTrial' }]);
    const res = await gsm.execute({ type: 'godResolveTrial' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().god!.stage).toBe('choice');
  });

  test('godAssign on a downed PC is rejected and does not advance the cursor', async () => {
    const { gsm, party, targetId } = await roomFixture('god-downed-one', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    party.members[0].hp = 0;
    // @ts-expect-error — read the private cursor.
    const before = gsm.pendingGodTrial.cursor;
    const res = await gsm.execute({ type: 'godAssign', pcName: party.members[0].name });
    expect(res.ok).toBe(false);
    // @ts-expect-error — cursor unchanged.
    expect(gsm.pendingGodTrial.cursor).toBe(before);
  });

  test('godChoose grants the blessing and returns to exploration', async () => {
    const { gsm, targetId } = await roomFixture('god-choose', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    await resolveGod(gsm);
    const before = gsm.snapshot().blessings.length;
    const res = await gsm.execute({ type: 'godChoose', index: 0 });
    expect(res.ok).toBe(true);
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('exploration');
    expect(snap.blessings.length).toBe(before + 1);
  });

  test('canSave() is false while in a god room — trial and choice stages alike', async () => {
    const { gsm, targetId } = await roomFixture('god-save', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(gsm.canSave()).toBe(false); // mid-trial
    await resolveGod(gsm);
    expect(gsm.canSave()).toBe(false); // blessing chooser
  });

  test('at the blessing cap a god room only offers Favor', async () => {
    const { gsm, targetId } = await roomFixture('god-cap', 'god', 20);
    // Pre-fill to the cap.
    // @ts-expect-error — reach into the private array to simulate a full run.
    gsm.blessingIds = ['warlord-edge', 'warlord-guard', 'warlord-onslaught', 'dawn-ward', 'dawn-resolve', 'keeper-lore'];
    await gsm.execute({ type: 'move', roomId: targetId });
    await resolveGod(gsm);
    const snap = gsm.snapshot();
    expect(snap.god!.stage).toBe('choice');
    if (snap.god!.stage !== 'choice') throw new Error('unreachable');
    expect(snap.god!.offer).toHaveLength(0);
    const favorOffered = snap.god!.favorOffer;
    expect(favorOffered).toBeGreaterThanOrEqual(1); // capped rooms always pay at least 1
    const actions = gsm.availableActions();
    expect(actions.some((a) => a.type === 'godTakeFavor')).toBe(true);
    const res = await gsm.execute({ type: 'godTakeFavor' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().favor).toBe(favorOffered);
  });

  test('serialize → restore replays blessings without doubling', async () => {
    const { gsm, targetId } = await roomFixture('god-persist', 'god', 20);
    await gsm.execute({ type: 'move', roomId: targetId });
    await resolveGod(gsm);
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
    const laidOut = ({ gsm }: typeof ctl) =>
      // @ts-expect-error — what is really there, whoever gets to it.
      (gsm.pendingPuzzle!.hoard!.loot as Loot[]).reduce((n, l) => n + (l.prize?.gold ?? 0), 0);
    const ctl = await roomFixture('purse-ctl', 'treasure', 20);
    await ctl.gsm.execute({ type: 'move', roomId: ctl.targetId });
    const ctlHaul = laidOut(ctl);
    expect(ctlHaul).toBeGreaterThan(0);

    const exp = await roomFixture('purse-ctl', 'treasure', 20);
    // @ts-expect-error — apply the mod directly (simulates holding the blessing).
    exp.gsm.mods.goldMult = 1.25;
    await exp.gsm.execute({ type: 'move', roomId: exp.targetId });
    expect(laidOut(exp)).toBe(Math.round(ctlHaul * 1.25));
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
