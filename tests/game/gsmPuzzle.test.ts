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
import { isLit, waysThrough, type MirrorHall } from '../../src/game/rooms/mirrorHall';
import { setAct, type CodeVault } from '../../src/game/rooms/codeVault';
import { solveLock, type SigilLock } from '../../src/game/rooms/sigilLock';
import type { StoneFaces } from '../../src/game/rooms/stoneFaces';
import type { PuzzleVariantId } from '../../src/game/rooms/puzzles';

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

/** GSM whose entrance leads straight into a forced puzzle room of `variant`. */
async function puzzleFixture(
  seed: string,
  variant: PuzzleVariantId,
  buff?: number,
  nerf?: boolean,
) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const party = await makeParty(seed);
  if (buff) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = buff;
  if (nerf) for (const m of party.members) for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = 1;
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = 'puzzle' as never;
  map.rooms[targetId].variant = variant;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

/** Walk in, and past the room's board when there is one. */
async function enter(gsm: GameStateManager, roomId: string) {
  await gsm.execute({ type: 'move', roomId });
  if (gsm.snapshot().puzzle?.stage === 'board')
    await gsm.execute({ type: 'puzzleForce' });
}

/** Auto-assign the best living PC until the challenge leaves the `challenge` stage. */
async function runChallenge(gsm: GameStateManager) {
  let guard = 0;
  while (gsm.snapshot().puzzle?.stage === 'challenge' && guard++ < 20) {
    const cand = gsm.snapshot().puzzle!.candidates.filter((c) => !c.down);
    cand.sort((a, b) => b.modifier - a.modifier);
    await gsm.execute({ type: 'puzzleAssign', pcName: cand[0].pcName });
  }
}

describe('GameStateManager — puzzle rooms', () => {
  test('entering a non-riddle puzzle opens the challenge stage with a serializable view', async () => {
    const { gsm, targetId } = await puzzleFixture('pz-enter', 'sigil-lock');
    await enter(gsm, targetId);
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('puzzle');
    expect(snap.puzzle).not.toBeNull();
    expect(snap.puzzle!.stage).toBe('challenge');
    expect(JSON.parse(JSON.stringify(snap.puzzle))).toEqual(snap.puzzle);
    expect(gsm.canSave()).toBe(false);
  });

  test('puzzleAssign advances progress and the step log by one', async () => {
    const { gsm, targetId } = await puzzleFixture('pz-assign', 'pressure-floor');
    await enter(gsm, targetId);
    const p0 = gsm.snapshot().puzzle!;
    const total0 = p0.progress.successes + p0.progress.failures;
    await gsm.execute({ type: 'puzzleAssign', pcName: p0.candidates[0].pcName });
    const p1 = gsm.snapshot().puzzle!;
    expect(p1.progress.successes + p1.progress.failures).toBe(total0 + 1);
    expect(p1.steps.length).toBe(p0.steps.length + 1);
  });

  test('a buffed party fully solves and claims a magic item', async () => {
    const { gsm, party, targetId } = await puzzleFixture('pz-full', 'pressure-floor', 20);
    await enter(gsm, targetId);
    const bagBefore = party.members.reduce((n, m) => n + m.inventory.length, 0);
    const xpBefore = gsm.snapshot().xpToNextLevel;
    await runChallenge(gsm);
    const snap = gsm.snapshot();
    expect(snap.puzzle!.stage).toBe('reward');
    expect(snap.puzzle!.reward!.outcome).toBe('full');
    await gsm.execute({ type: 'puzzleClaim' });
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(party.members.reduce((n, m) => n + m.inventory.length, 0)).toBe(bagBefore + 1);
    expect(gsm.snapshot().xpToNextLevel).toBeLessThan(xpBefore);
  });

  test('a nerfed party misses the solve: gold up, PCs battered, and a zero result yields no loot/XP', async () => {
    const { gsm, party, targetId } = await puzzleFixture('pz-zero-2', 'pressure-floor', undefined, true);
    await enter(gsm, targetId);
    const goldBefore = gsm.snapshot().gold;
    const bagBefore = party.members.reduce((n, m) => n + m.inventory.length, 0);
    const xpBefore = gsm.snapshot().xpToNextLevel;
    const hpBefore = party.members.map((m) => m.hp);
    await runChallenge(gsm);
    const snap = gsm.snapshot();
    const outcome = snap.puzzle!.reward!.outcome;
    expect(outcome).not.toBe('full');
    expect(snap.gold).toBeGreaterThan(goldBefore);
    expect(party.members.some((m, i) => m.hp < hpBefore[i])).toBe(true);
    await gsm.execute({ type: 'puzzleClaim' });
    if (outcome === 'zero') {
      expect(party.members.reduce((n, m) => n + m.inventory.length, 0)).toBe(bagBefore);
      expect(gsm.snapshot().xpToNextLevel).toBe(xpBefore);
    }
  });

  test('riddle stage: a correct answer moves to the challenge', async () => {
    const { gsm, targetId } = await puzzleFixture('pz-riddle', 'riddle', 20);
    await enter(gsm, targetId);
    const snap = gsm.snapshot();
    expect(snap.puzzle!.stage).toBe('riddle');
    expect(snap.puzzle!.riddle!.answers).toHaveLength(3);
    // Read the correct index off the private pending state.
    // @ts-expect-error — private
    const correct = gsm.pendingPuzzle.riddle.correct as number;
    await gsm.execute({ type: 'puzzleAnswer', index: correct });
    expect(gsm.snapshot().puzzle!.stage).toBe('challenge');
    await runChallenge(gsm);
    expect(gsm.snapshot().puzzle!.reward!.outcome).toBe('full');
  });

  test('keyless vault raises every obstacle DC by VAULT_NO_KEY_DC_DELTA', async () => {
    const { gsm, targetId } = await puzzleFixture('pz-vault-nokey', 'vault');
    await enter(gsm, targetId);
    // @ts-expect-error — private
    const obs = gsm.pendingPuzzle.obstacles as Array<{ dcDelta?: number }>;
    expect(obs.every((o) => o.dcDelta === 2)).toBe(true);
    expect(gsm.snapshot().puzzle!.hasKey).toBe(false);
  });

  test('a held Vault Key clears the penalty and is consumed on a full solve', async () => {
    const { gsm, party, targetId } = await puzzleFixture('pz-vault-key-12', 'vault', 20);
    party.members[0].addItem({ name: 'Vault Key' });
    await enter(gsm, targetId);
    expect(gsm.snapshot().puzzle!.hasKey).toBe(true);
    // @ts-expect-error — private
    const obs = gsm.pendingPuzzle.obstacles as Array<{ dcDelta?: number }>;
    expect(obs.every((o) => (o.dcDelta ?? 0) === 0)).toBe(true);
    await runChallenge(gsm);
    expect(gsm.snapshot().puzzle!.reward!.outcome).toBe('full');
    await gsm.execute({ type: 'puzzleClaim', index: 0 });
    expect(party.members.some((m) => m.inventory.some((i) => i.name === 'Vault Key'))).toBe(false);
  });

  test('a held Torch surfaces puzzleBypass at a light obstacle, and using it clears one step', async () => {
    const { gsm, party, targetId } = await puzzleFixture('pz-bypass', 'mirror-hall');
    party.members[0].addItem({ name: 'Torch' });
    await enter(gsm, targetId);
    // mirror-hall obstacle 1 carries bypassTags: ['light'].
    const bypass = gsm.availableActions().find((a) => a.type === 'puzzleBypass');
    expect(bypass).toBeDefined();
    const before = gsm.snapshot().puzzle!;
    await gsm.execute(bypass!);
    const after = gsm.snapshot().puzzle!;
    expect(after.progress.successes).toBe(before.progress.successes + 1);
    expect(after.steps.length).toBe(before.steps.length + 1);
    expect(party.members.some((m) => m.inventory.some((i) => i.name === 'Torch'))).toBe(false);
  });

  test('leavePuzzle mid-challenge forfeits into a consolation and returns to exploration', async () => {
    const { gsm, targetId } = await puzzleFixture('pz-leave', 'pressure-floor', undefined, true);
    await enter(gsm, targetId);
    const goldBefore = gsm.snapshot().gold;
    await gsm.execute({ type: 'puzzleAssign', pcName: gsm.snapshot().puzzle!.candidates[0].pcName });
    const res = await gsm.execute({ type: 'leavePuzzle' });
    expect(res.ok).toBe(true);
    expect(gsm.snapshot().phase).toBe('exploration');
    expect(gsm.snapshot().gold).toBeGreaterThanOrEqual(goldBefore);
  });

  test('canSave() is false through every puzzle stage, true once resolved', async () => {
    const { gsm, targetId } = await puzzleFixture('pz-save', 'riddle', 20);
    await enter(gsm, targetId);
    expect(gsm.canSave()).toBe(false); // riddle
    // @ts-expect-error — private
    await gsm.execute({ type: 'puzzleAnswer', index: gsm.pendingPuzzle.riddle.correct });
    expect(gsm.canSave()).toBe(false); // challenge
    await runChallenge(gsm);
    expect(gsm.canSave()).toBe(false); // reward
    await gsm.execute({ type: 'puzzleClaim' });
    expect(gsm.canSave()).toBe(true);
  });

  test('the in-flight puzzle is never written to the save', async () => {
    const { gsm, targetId } = await puzzleFixture('pz-noser', 'pressure-floor');
    await enter(gsm, targetId);
    const save = gsm.serialize();
    expect('pendingPuzzle' in save.run).toBe(false);
    expect(Object.keys(save.run)).not.toContain('puzzle');
  });

  /** Step on every safe plate in reach, nearest the exit first, reading the hidden traps. */
  async function crossSafely(gsm: GameStateManager) {
    for (let n = 0; n < 40 && gsm.snapshot().puzzle!.stage === 'board'; n++) {
      // @ts-expect-error — private
      const traps = gsm.pendingPuzzle.floor.traps as Set<number>;
      const v = gsm.snapshot().puzzle!.floor!;
      const square = v.reach.filter((i) => !traps.has(i)).sort((a, b) => (b % v.width) - (a % v.width))[0];
      await gsm.execute({ type: 'puzzleTry', pcName: 'Bram', act: 'step', square });
    }
  }

  test('crossing the Pressure Floor costs nothing when every step is right, and pays real gear', async () => {
    for (const seed of ['pf-1', 'pf-2', 'pf-3', 'pf-4', 'pf-5']) {
      const { gsm, party, targetId } = await puzzleFixture(seed, 'pressure-floor');
      await gsm.execute({ type: 'move', roomId: targetId });
      expect(gsm.snapshot().puzzle!.stage).toBe('board');
      expect(gsm.canSave()).toBe(false);
      const hp = party.members.map((m) => m.hp);
      await crossSafely(gsm);
      expect(party.members.map((m) => m.hp)).toEqual(hp);
      const { reward } = gsm.snapshot().puzzle!;
      expect(reward!.outcome).toBe('full');
      expect(reward!.text).not.toMatch(/\(common\)|Potion/);
    }
  });

  test('forcing the floor swaps the board for plain checks', async () => {
    const { gsm, targetId } = await puzzleFixture('pf-force', 'pressure-floor', 30);
    await enter(gsm, targetId);
    expect(gsm.snapshot().puzzle).toMatchObject({ stage: 'challenge' });
    expect(gsm.snapshot().puzzle!.floor).toBeUndefined();
    await runChallenge(gsm);
    expect(gsm.snapshot().puzzle!.reward!.outcome).toBe('full');
  });

  test('spikes can drop a hero but never the last one able to act', async () => {
    const { gsm, party, targetId } = await puzzleFixture('pf-spikes', 'pressure-floor', undefined, true);
    await gsm.execute({ type: 'move', roomId: targetId });
    for (const m of party.members) m.hp = 1;
    // Everyone walks onto known traps until only one is left standing.
    for (let n = 0; n < 60 && gsm.snapshot().puzzle?.stage === 'board'; n++) {
      // @ts-expect-error — private
      const traps = gsm.pendingPuzzle.floor.traps as Set<number>;
      const v = gsm.snapshot().puzzle!.floor!;
      const who = v.heroes.find((h) => !h.down)!;
      const square = v.reach.find((i) => traps.has(i)) ?? v.reach[0];
      expect((await gsm.execute({ type: 'puzzleTry', pcName: who.name, act: 'step', square })).ok).toBe(true);
    }
    expect(gsm.snapshot().puzzle!.stage).toBe('reward');
    expect(party.members.filter((m) => m.hp > 0).length).toBeGreaterThan(0);
    expect(party.members.some((m) => m.hp <= 0)).toBe(true);
  });

  /** Set every mirror one real way through needs, dark ones first. */
  async function openHall(gsm: GameStateManager) {
    for (let n = 0; n < 60 && gsm.snapshot().puzzle!.stage === 'board'; n++) {
      // @ts-expect-error — private
      const h = gsm.pendingPuzzle.hall as MirrorHall;
      const [way] = waysThrough(h, new Set(h.mirrors.keys()));
      const wrong = [...way].filter(([i, l]) => h.mirrors.get(i)!.lean !== l).map(([i]) => i);
      const square = wrong.find((i) => !isLit(h, i)) ?? wrong[0];
      const act = { type: 'puzzleTry', pcName: 'Bram', act: 'turn', square } as const;
      expect((await gsm.execute(act)).ok).toBe(true);
    }
  }

  test('lighting the eye in the Hall of Mirrors pays real gear', async () => {
    for (const seed of ['mh-1', 'mh-2', 'mh-3']) {
      const { gsm, targetId } = await puzzleFixture(seed, 'mirror-hall', 30);
      await gsm.execute({ type: 'move', roomId: targetId });
      const v = gsm.snapshot().puzzle!;
      expect(v.stage).toBe('board');
      expect(JSON.parse(JSON.stringify(v))).toEqual(v);
      const [square] = v.hall!.reach;
      const wrong = { type: 'puzzleTry', pcName: 'Bram', act: 'step', square } as const;
      expect((await gsm.execute(wrong)).ok).toBe(false); // the other board's approach
      await openHall(gsm);
      const { reward } = gsm.snapshot().puzzle!;
      expect(reward!.outcome).toBe('full');
      expect(reward!.text).not.toMatch(/\(common\)|Potion/);
    }
  });

  test('the light can drop a hero but never the last one able to act', async () => {
    const { gsm, party, targetId } = await puzzleFixture('mh-burn', 'mirror-hall', undefined, true);
    await gsm.execute({ type: 'move', roomId: targetId });
    for (const m of party.members) m.hp = 1;
    for (let n = 0; n < 60 && gsm.snapshot().puzzle?.stage === 'board'; n++) {
      const v = gsm.snapshot().puzzle!.hall!;
      const pcName = v.heroes.find((h) => !h.down)!.name;
      const square = v.mirrors.find((m) => m.lit)!.square;
      await gsm.execute({ type: 'puzzleTry', pcName, act: 'turn', square });
    }
    expect(party.members.filter((m) => m.hp > 0)).toHaveLength(1);
  });

  test('getting everyone over the Collapsing Span pays real gear, and nobody left over is dropped', async () => {
    for (const [seed, hp] of [['cs-1', 99], ['cs-2', 99], ['cs-3', 1]] as const) {
      const { gsm, party, targetId } = await puzzleFixture(seed, 'collapsing-span', hp === 1 ? undefined : 30, hp === 1);
      party.members[0].addItem({ name: 'Plate Armor', equipped: true, slot: 'armor' });
      await gsm.execute({ type: 'move', roomId: targetId });
      if (hp === 1) for (const m of party.members) m.hp = 1;
      const v = gsm.snapshot().puzzle!;
      expect(v.stage).toBe('board');
      expect(JSON.parse(JSON.stringify(v))).toEqual(v);
      expect(v.span!.heroes.map((h) => h.weight)).toEqual([2, 1, 1, 1]);
      for (let n = 0; n < 80 && gsm.snapshot().puzzle!.stage === 'board'; n++) {
        const { heroes, width } = gsm.snapshot().puzzle!.span!;
        // Whoever is furthest over goes on, as far as they can.
        const up = heroes.filter((h) => !h.down && !h.holding).sort((a, b) => (b.square % width) - (a.square % width));
        const far = (h: (typeof up)[number]) =>
          Object.entries(h.ways).filter(([, w]) => w.acts.includes('cross')).map(([i]) => Number(i)).sort((a, b) => (b % width) - (a % width))[0];
        const act = { type: 'puzzleTry', pcName: up[0].name, act: 'cross', square: far(up[0]) } as const;
        expect((await gsm.execute(act)).ok).toBe(true);
      }
      expect(gsm.snapshot().puzzle!.reward!.outcome).toBe('full');
      expect(gsm.snapshot().puzzle!.reward!.text).not.toMatch(/\(common\)|Potion/);
      expect(party.members.some((m) => m.hp > 0)).toBe(true);
    }
  });

  test('bringing every sigil to the gate pays real gear', async () => {
    for (const seed of ['sl-1', 'sl-2', 'sl-3']) {
      const { gsm, targetId } = await puzzleFixture(seed, 'sigil-lock', 30);
      await gsm.execute({ type: 'move', roomId: targetId });
      const v = gsm.snapshot().puzzle!;
      expect(v.stage).toBe('board');
      expect(JSON.parse(JSON.stringify(v))).toEqual(v);
      for (let n = 0; n < 40 && gsm.snapshot().puzzle!.stage === 'board'; n++) {
        // @ts-expect-error — private
        const l = gsm.pendingPuzzle.lock as SigilLock;
        const { cost, key } = solveLock(l.drags);
        const [best] = l.rings
          .flatMap((_, ring) => ([1, -1] as const).map((way) => ({ ring, way })))
          .map((o) => {
            const rings = [...l.rings];
            for (const [r, w] of [[o.ring, 1], ...l.drags[o.ring]]) rings[r] = (rings[r] + w * o.way + 8) % 8;
            return { ...o, c: cost[key(rings)] };
          })
          .sort((a, b) => a.c - b.c);
        const square = gsm.snapshot().puzzle!.lock!.rings[best.ring].square;
        const act = { type: 'puzzleTry', pcName: 'Wren', act: best.way === 1 ? 'right' : 'left', square } as const;
        expect((await gsm.execute(act)).ok).toBe(true);
      }
      expect(gsm.snapshot().puzzle!.reward!.outcome).toBe('full');
      expect(gsm.snapshot().puzzle!.reward!.text).not.toMatch(/\(common\)|Potion/);
    }
  });

  test('working out the vault offers three pieces of real gear, spends the key, and never shows the code', async () => {
    for (const key of [true, false]) {
      const { gsm, party, targetId } = await puzzleFixture(`cv-${key}`, 'vault', 30);
      if (key) party.members[0].addItem({ name: 'Vault Key' });
      await gsm.execute({ type: 'move', roomId: targetId });
      const v = gsm.snapshot().puzzle!;
      expect(v.stage).toBe('board');
      expect(JSON.parse(JSON.stringify(v))).toEqual(v);
      expect(v.vault).not.toHaveProperty('code');
      expect(v.vault!.locked.filter(Boolean)).toHaveLength(key ? 1 : 0);
      // @ts-expect-error — private
      const { code, dials } = gsm.pendingPuzzle.vault as CodeVault;
      for (let d = 0; d < code.length; d++) {
        if (dials[d] === code[d]) continue;
        const act = { type: 'puzzleTry', pcName: 'Wren', act: setAct(code[d]), square: d + 1 } as const;
        expect(gsm.availableActions()).toContainEqual(act);
        expect((await gsm.execute(act)).ok).toBe(true);
      }
      const hp = party.members.map((m) => m.hp);
      expect((await gsm.execute({ type: 'puzzleTry', pcName: 'Wren', act: 'pull', square: 6 })).ok).toBe(true);
      expect(party.members.map((m) => m.hp)).toEqual(hp);
      const { reward } = gsm.snapshot().puzzle!;
      expect(reward!.choices).toHaveLength(3);
      for (const c of reward!.choices!) expect(c.name).not.toMatch(/Potion/);
      expect(party.members.some((m) => m.inventory.some((i) => i.name === 'Vault Key'))).toBe(false);
      expect((await gsm.execute({ type: 'puzzleClaim', index: 2 })).notes!.join()).toContain(reward!.choices![2].name);
      expect(gsm.snapshot().phase).toBe('exploration');
    }
  });

  /** Walk into `variant` with a party that seldom fails, checking what the screen is given. */
  async function board(seed: string, variant: PuzzleVariantId) {
    const { gsm, targetId } = await puzzleFixture(seed, variant, 30);
    await gsm.execute({ type: 'move', roomId: targetId });
    const v = gsm.snapshot().puzzle!;
    expect(v.stage).toBe('board');
    expect(JSON.parse(JSON.stringify(v))).toEqual(v);
    return gsm;
  }
  const tries = (gsm: GameStateManager) =>
    gsm.availableActions().filter((a) => a.type === 'puzzleTry');
  function paidInFull(gsm: GameStateManager) {
    const { reward } = gsm.snapshot().puzzle!;
    expect(reward!.outcome).toBe('full');
    expect(reward!.text).not.toMatch(/\(common\)|Potion/);
  }

  test('pulling the chain and reaching the door of the Hall of Darkness pays real gear', async () => {
    for (const seed of ['hd-1', 'hd-2', 'hd-3']) {
      const gsm = await board(seed, 'hall-of-darkness');
      for (let n = 0; n < 60 && gsm.snapshot().puzzle!.stage === 'board'; n++) {
        const v = gsm.snapshot().puzzle!.dark!;
        const goal = v.barred ? v.hunter.den : v.door;
        const far = new Map([[goal, 0]]);
        for (const [i, d] of far)
          for (let j = 0; j < v.width * v.height; j++) {
            const beside =
              Math.abs((i % v.width) - (j % v.width)) <= 1 &&
              Math.abs(Math.floor(i / v.width) - Math.floor(j / v.width)) <= 1;
            if (beside && !far.has(j) && !v.pillars.includes(j)) far.set(j, d + 1);
          }
        const [best] = tries(gsm)
          .filter((a) => a.act !== 'throw' && far.has(a.square))
          .sort((a, b) => far.get(a.square)! - far.get(b.square)!);
        expect((await gsm.execute(best)).ok).toBe(true);
      }
      paidInFull(gsm);
    }
  });

  test('reading every rune of the Cursed Tome pays real gear', async () => {
    for (const seed of ['ct-1', 'ct-2', 'ct-3']) {
      const gsm = await board(seed, 'cursed-tome');
      for (let n = 0; n < 60 && gsm.snapshot().puzzle!.stage === 'board'; n++) {
        const all = tries(gsm);
        const next = all.find((a) => a.act === 'trace') ?? all.find((a) => a.act === 'leap');
        expect((await gsm.execute(next!)).ok).toBe(true);
      }
      paidInFull(gsm);
    }
  });

  test('naming the right face at the Riddle Door pays real gear, and the view never says which', async () => {
    for (const seed of ['rd-1', 'rd-2', 'rd-3']) {
      const gsm = await board(seed, 'riddle');
      const v = gsm.snapshot().puzzle!;
      expect(v.riddle).toBeFalsy(); // kept for whoever forces the door
      expect(v.faces!.keeper).toBeNull();
      expect(v.faces!.liars).toEqual(expect.any(Number)); // how many, not who
      // @ts-expect-error — private
      const { keeper } = gsm.pendingPuzzle.faces as StoneFaces;
      const { square } = v.faces!.faces[keeper];
      await gsm.execute({ type: 'puzzleTry', pcName: 'Wren', act: 'name', square });
      paidInFull(gsm);
    }
  });

  test('forcing the three newest rooms swaps the board for what they used to be', async () => {
    for (const [variant, stage] of [
      ['hall-of-darkness', 'challenge'],
      ['cursed-tome', 'challenge'],
      ['riddle', 'riddle'],
    ] as const) {
      const gsm = await board(`force-${variant}`, variant);
      await gsm.execute({ type: 'puzzleForce' });
      const v = gsm.snapshot().puzzle!;
      expect(v.stage).toBe(stage);
      expect(v.dark ?? v.tome ?? v.faces).toBeUndefined();
    }
  });
});
