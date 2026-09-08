/**
 * GridEncounter: deterministic start placement, opportunity-attack provocation on a move,
 * reachable-square budgeting with terrain and body-blocking, the line-of-sight range gate, cover,
 * flanking, and turn-order / outcome parity with the vendored Encounter.
 */
import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { initializeRNG, wireDiceToSeededRng, resetRNG, Seed } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { Monster } from '../../src/game/combat/Monster';
import { GridEncounter, type GridEncounterOptions } from '../../src/game/combat/GridEncounter';
import { blankBattlefield, isWallAt } from '../../src/game/combat/battlefield';
import { ARCHETYPES } from '../../src/game/combat/battlefieldArchetypes';
import { ckey } from '../../src/game/combat/grid';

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
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function party(seed = 'grid') {
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

async function goblins(n: number) {
  const b = (await loadStatBlock('goblin')) as SrdStatBlock;
  return Array.from({ length: n }, (_, i) => new Monster(b, { instanceLabel: `Goblin ${i + 1}` }));
}

async function makeEnc(
  seed = 'seed-a',
  opts: Partial<GridEncounterOptions> & { monsterCount?: number } = {},
) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const p = await party(seed);
  const { monsterCount = 3, ...encOpts } = opts;
  const m = await goblins(monsterCount);
  return new GridEncounter({ party: p, monsters: m, seed, ...encOpts });
}

describe('start placement', () => {
  test('is deterministic in the seed', async () => {
    const a = await makeEnc('same-seed');
    const b = await makeEnc('same-seed');
    for (const name of ['Bram', 'Wren', 'Piety', 'Sable']) {
      expect(a.posOf(name)).toEqual(b.posOf(name));
    }
    expect(a.posOf('Goblin 1')).toEqual(b.posOf('Goblin 1'));
  });

  test('puts the party on the left and the monsters on the right, one per square', async () => {
    const enc = await makeEnc('sides');
    const pcCols = ['Bram', 'Wren', 'Piety', 'Sable'].map((n) => enc.posOf(n).x);
    const monCols = ['Goblin 1', 'Goblin 2', 'Goblin 3'].map((n) => enc.posOf(n).x);
    expect(Math.max(...pcCols)).toBeLessThan(Math.min(...monCols));
    const all = [...pcCols.map((_, i) => ckey(enc.posOf(['Bram', 'Wren', 'Piety', 'Sable'][i])))];
    expect(new Set(all).size).toBe(all.length); // no two PCs share a square
  });

  test('honours explicit start overrides', async () => {
    const enc = await makeEnc('override', { partyStart: { Bram: { x: 10, y: 7 } } });
    expect(enc.posOf('Bram')).toEqual({ x: 10, y: 7 });
  });

  test('seed jitter actually varies the formation across seeds', async () => {
    // The `:positions` sub-seed drives an in-place shuffle of the free column squares. A prior
    // bug shuffled a throwaway `slice`, so every seed opened in the identical formation.
    const names = ['Bram', 'Wren', 'Piety', 'Sable'];
    const layoutFor = async (seed: string) => {
      const enc = await makeEnc(seed);
      return names.map((n) => ckey(enc.posOf(n))).join('|');
    };
    const a = await layoutFor('jitter-a');
    const b = await layoutFor('jitter-b');
    const c = await layoutFor('jitter-c');
    expect(new Set([a, b, c]).size).toBeGreaterThan(1);
  });

  test('archetype start bands: party deploys left of a chasm divide, monsters right', async () => {
    const bf = blankBattlefield();
    ARCHETYPES.chasmSplit.stamp(bf, new Seed('enc-chasm'), {
      roomKind: 'combat',
      monsterCount: 3,
      maxFootprint: 1,
      rangedFraction: 0,
      act: 2,
    });
    bf.startBands = ARCHETYPES.chasmSplit.startBands(bf);
    const wx = Math.floor(bf.width / 2);
    const enc = await makeEnc('chasm-enc', { battlefield: bf });
    for (const n of ['Bram', 'Wren', 'Piety', 'Sable']) expect(enc.posOf(n).x).toBeLessThan(wx);
    for (const n of ['Goblin 1', 'Goblin 2', 'Goblin 3']) expect(enc.posOf(n).x).toBeGreaterThan(wx);
    // Nobody is standing on a wall.
    for (const n of ['Bram', 'Wren', 'Piety', 'Sable', 'Goblin 1', 'Goblin 2', 'Goblin 3'])
      expect(isWallAt(bf, enc.posOf(n))).toBe(false);
  });

  test('archetype start bands: no token starts on a chokepoint wall', async () => {
    const bf = blankBattlefield();
    ARCHETYPES.chokepointCorridor.stamp(bf, new Seed('enc-ck'), {
      roomKind: 'combat',
      monsterCount: 4,
      maxFootprint: 1,
      rangedFraction: 0,
      act: 2,
    });
    bf.startBands = ARCHETYPES.chokepointCorridor.startBands(bf);
    const enc = await makeEnc('ck-enc', { battlefield: bf, monsterCount: 4 });
    for (const n of ['Bram', 'Wren', 'Piety', 'Sable', 'Goblin 1', 'Goblin 2', 'Goblin 3', 'Goblin 4'])
      expect(isWallAt(bf, enc.posOf(n))).toBe(false);
  });
});

describe('move / opportunity attacks', () => {
  test('leaving a square adjacent to an enemy provokes that enemy', async () => {
    const enc = await makeEnc('oa', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 11, y: 7 } },
    });
    const mv = enc.move('Bram', [
      { x: 10, y: 7 },
      { x: 8, y: 7 },
    ]);
    expect(mv.from).toEqual({ x: 10, y: 7 });
    expect(mv.to).toEqual({ x: 8, y: 7 });
    expect(mv.entered.flatMap((e) => e.provokedBy)).toEqual(['Goblin 1']);
  });

  test('a Disengaged move provokes nobody', async () => {
    const enc = await makeEnc('oa2', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 11, y: 7 } },
    });
    const mv = enc.move('Bram', [{ x: 10, y: 7 }, { x: 8, y: 7 }], { disengaged: true });
    expect(mv.entered.flatMap((e) => e.provokedBy)).toEqual([]);
  });

  test('a move that stays adjacent to the enemy does not provoke', async () => {
    const enc = await makeEnc('oa3', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 11, y: 7 } },
    });
    const mv = enc.move('Bram', [{ x: 10, y: 7 }, { x: 11, y: 8 }]);
    expect(mv.entered.flatMap((e) => e.provokedBy)).toEqual([]);
  });

  test('move() still halts on onEnterSquare "stop" and leaves the mover on the last square', async () => {
    const enc = await makeEnc('oa-stop', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 0, y: 0 } },
    });
    const seen: string[] = [];
    const mv = enc.move(
      'Bram',
      [
        { x: 10, y: 7 },
        { x: 9, y: 7 },
        { x: 8, y: 7 },
        { x: 7, y: 7 },
      ],
      {
        onEnterSquare: (sq) => {
          seen.push(`${sq.x},${sq.y}`);
          return sq.x === 8 ? 'stop' : undefined;
        },
      },
    );
    expect(seen).toEqual(['9,7', '8,7']);
    expect(mv.entered.map((e) => `${e.sq.x},${e.sq.y}`)).toEqual(['9,7', '8,7']);
    expect(mv.to).toEqual({ x: 8, y: 7 });
    expect(enc.posOf('Bram')).toEqual({ x: 8, y: 7 });
  });
});

describe('provokedAlong (pure provoke helper)', () => {
  async function ogres(n: number) {
    const b = (await loadStatBlock('ogre')) as SrdStatBlock;
    return Array.from({ length: n }, (_, i) => new Monster(b, { instanceLabel: `Ogre ${i + 1}` }));
  }

  test('marks only the step that leaves an enemy reach; later steps are clean (AE2)', async () => {
    const enc = await makeEnc('pa-ae2', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 11, y: 7 } },
    });
    const steps = enc.provokedAlong('Bram', [
      { x: 10, y: 7 },
      { x: 9, y: 7 },
      { x: 8, y: 7 },
      { x: 7, y: 7 },
    ]);
    expect(steps.map((s) => s.provokedBy)).toEqual([['Goblin 1'], [], []]);
    // No position was committed.
    expect(enc.posOf('Bram')).toEqual({ x: 10, y: 7 });
  });

  test('a disengaged path never provokes (AE3)', async () => {
    const enc = await makeEnc('pa-ae3', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 11, y: 7 } },
    });
    const steps = enc.provokedAlong(
      'Bram',
      [
        { x: 10, y: 7 },
        { x: 8, y: 7 },
      ],
      { disengaged: true },
    );
    expect(steps.flatMap((s) => s.provokedBy)).toEqual([]);
  });

  test('honours the threatCellsOf callback for a 10-ft ring, and defaults to a 5-ft ring', async () => {
    const enc = await makeEnc('pa-reach', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 12, y: 7 } }, // two squares away
    });
    const path = [
      { x: 10, y: 7 },
      { x: 9, y: 7 },
    ];
    // With reach 2, Bram starts inside the ring and the step out provokes.
    expect(
      enc.provokedAlong('Bram', path, { threatCellsOf: () => 2 })[0].provokedBy,
    ).toEqual(['Goblin 1']);
    // With the default reach 1, Bram was never inside the ring — no provoke.
    expect(enc.provokedAlong('Bram', path)[0].provokedBy).toEqual([]);
  });

  test('a Large mover provokes when any footprint cell leaves the ring', async () => {
    // Mover is an Ogre (monsters side); the threatening foe must be on the opposite side, so
    // Bram stands next to the Ogre's 2×2 footprint and the others are parked far away.
    const p = await party('pa-large');
    const big = new GridEncounter({
      party: p,
      monsters: await ogres(1),
      seed: 'pa-large',
      monsterStart: { 'Ogre 1': { x: 10, y: 7 } },
      partyStart: { Bram: { x: 12, y: 7 }, Wren: { x: 2, y: 2 }, Piety: { x: 2, y: 3 }, Sable: { x: 2, y: 4 } },
    });
    expect(big.footprintOf('Ogre 1')).toBe(2);
    // The Ogre's (11,7) cell is adjacent to Bram at (12,7); stepping the anchor to (9,7) clears it.
    const steps = big.provokedAlong('Ogre 1', [
      { x: 10, y: 7 },
      { x: 9, y: 7 },
    ]);
    expect(steps[0].provokedBy).toEqual(['Bram']);
  });

  test('an incapacitated enemy never contributes a provoker', async () => {
    const enc = await makeEnc('pa-incap', {
      monsterCount: 1,
      partyStart: { Bram: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 11, y: 7 } },
    });
    (enc.slot('Goblin 1')!.ref as Monster).addCondition('Stunned');
    const steps = enc.provokedAlong('Bram', [
      { x: 10, y: 7 },
      { x: 8, y: 7 },
    ]);
    expect(steps.flatMap((s) => s.provokedBy)).toEqual([]);
  });

  test('parity: provokedAlong equals move().entered for the same path and threatCellsOf', async () => {
    const mkPath = (from: { x: number; y: number }) => {
      const out = [from];
      for (let i = 1; i <= 4; i++) out.push({ x: from.x - i, y: from.y });
      return out;
    };
    for (const reach of [() => 1, (eid: string) => (eid.startsWith('Ogre') ? 2 : 1)]) {
      const p = await party('parity');
      const mons = [...(await ogres(1)), ...(await goblins(2))];
      const enc = new GridEncounter({
        party: p,
        monsters: mons,
        seed: 'parity',
        partyStart: { Bram: { x: 14, y: 7 }, Wren: { x: 2, y: 2 }, Piety: { x: 2, y: 3 }, Sable: { x: 2, y: 4 } },
        monsterStart: { 'Ogre 1': { x: 15, y: 7 }, 'Goblin 1': { x: 15, y: 8 }, 'Goblin 2': { x: 0, y: 0 } },
      });
      const path = mkPath({ x: 14, y: 7 });
      const pure = enc.provokedAlong('Bram', path, { threatCellsOf: reach });
      const mv = enc.move('Bram', path, { threatCellsOf: reach });
      expect(mv.entered).toEqual(pure);
    }
  });
});

describe('reachable squares', () => {
  test('difficult terrain shortens the reach', async () => {
    const bf = blankBattlefield();
    for (let y = 0; y < bf.height; y++) {
      bf.terrain[y * bf.width + 12] = 'difficult';
      bf.terrain[y * bf.width + 13] = 'difficult';
    }
    const enc = await makeEnc('dt', { battlefield: bf, partyStart: { Sable: { x: 10, y: 7 } } });
    const reach = enc.reachableSquares('Sable', 30);
    // 10->11(5)->12(10)->13(10)->14(5) = 30
    expect(reach.get('14,7')?.costFt).toBe(30);
    expect(reach.has('15,7')).toBe(false);
  });

  test('a living combatant blocks the destination square but can be passed through by an ally', async () => {
    const enc = await makeEnc('block', {
      partyStart: { Sable: { x: 10, y: 7 }, Bram: { x: 12, y: 7 } },
    });
    const reach = enc.reachableSquares('Sable', 30);
    expect(reach.has('12,7')).toBe(false); // Bram is standing there
    expect(reach.has('14,7')).toBe(true); // but Sable can move past him
  });
});

describe('sight / reach / cover / flanking', () => {
  test('canReach fails past range and through a wall', async () => {
    const bf = blankBattlefield();
    bf.wall[7 * bf.width + 13] = true;
    const enc = await makeEnc('reach', {
      battlefield: bf,
      partyStart: { Wren: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 16, y: 7 }, 'Goblin 2': { x: 11, y: 7 } },
    });
    expect(enc.canReach('Wren', 'Goblin 2', 30)).toBe(true); // adjacent-ish, clear
    expect(enc.canReach('Wren', 'Goblin 1', 20)).toBe(false); // 30 ft away, range 20
    expect(enc.canReach('Wren', 'Goblin 1', 120)).toBe(false); // in range but the wall blocks LoS
  });

  test('coverBetween reports half cover behind a low obstacle', async () => {
    const bf = blankBattlefield();
    bf.halfCover[7 * bf.width + 13] = true;
    const enc = await makeEnc('cover', {
      battlefield: bf,
      partyStart: { Wren: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 16, y: 7 } },
    });
    expect(enc.coverBetween('Wren', 'Goblin 1')).toBe('half');
  });

  test('flanked is true only with an ally on the opposite side', async () => {
    const enc = await makeEnc('flank', {
      partyStart: { Bram: { x: 9, y: 7 }, Sable: { x: 11, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 10, y: 7 } },
    });
    expect(enc.flanked('Goblin 1', 'Bram')).toBe(true); // Sable is directly opposite
    enc.setPos('Sable', { x: 9, y: 8 }); // now same side as Bram
    expect(enc.flanked('Goblin 1', 'Bram')).toBe(false);
  });

  test('flanking a Large (2×2) target pivots on one consistent target cell', async () => {
    const p = await party('flank-lg');
    const ogreBlock = (await loadStatBlock('ogre')) as SrdStatBlock;
    const ogre = new Monster(ogreBlock, { instanceLabel: 'Ogre' });
    expect(ogre.footprint).toBe(2);
    // Ogre body occupies { (12,7),(13,7),(12,8),(13,8) }. Both flankers sit diagonally
    // opposite across the ogre's NW corner cell (12,7): Bram SW of it, Sable NE of it.
    const enc = new GridEncounter({
      party: p,
      monsters: [ogre],
      seed: 'flank-lg',
      partyStart: { Bram: { x: 11, y: 8 }, Sable: { x: 13, y: 6 } },
      monsterStart: { Ogre: { x: 12, y: 7 } },
    });
    expect(enc.flanked('Ogre', 'Bram')).toBe(true);
    enc.setPos('Sable', { x: 11, y: 6 }); // now NW — same side as Bram relative to (12,7)
    expect(enc.flanked('Ogre', 'Bram')).toBe(false);
  });
});

describe('turn order / outcome parity', () => {
  test('advances rounds and reports victory when the monsters are gone', async () => {
    const enc = await makeEnc('parity');
    expect(enc.round).toBe(1);
    expect(enc.outcome()).toBe('ongoing');
    expect(enc.initiativeOrder()).toHaveLength(7); // 4 PCs + 3 goblins
    for (const m of enc.monsters) m.hp = 0;
    expect(enc.outcome()).toBe('party-victory');
    expect(enc.xpEarned()).toBe(enc.monsters.reduce((s, m) => s + m.xp, 0));
  });
});
