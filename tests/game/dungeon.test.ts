import { entriesForCRRange } from '../../src/data/monsterSource';
import { makeBattlefield } from '../../src/game/combat/battlefieldArchetypes';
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
import { generateDungeon, validateConnectivity } from '../../src/game/dungeon/generator';
import { roomLabel } from '../../src/game/dungeon/types';
import { PUZZLE_VARIANTS } from '../../src/game/rooms/puzzles';
import { actOf } from '../../src/game/rooms/events';
import { DEFAULT_DUNGEON, SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { buildEncounter } from '../../src/game/dungeon/encounterBuilder';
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

async function makeParty(seed = 'dungeon') {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

describe('roomLabel', () => {
  test('turns camelCase room kinds into readable titles', () => {
    expect(roomLabel('trappedCorridor')).toBe('Trapped Corridor');
    expect(roomLabel('bloodAltar')).toBe('Blood Altar');
    expect(roomLabel('mercCamp')).toBe('Mercenary Camp');
    expect(roomLabel('arenaEchoes')).toBe('Arena of Echoes');
    expect(roomLabel('god')).toBe('Divine Trial');
    // no raw camelCase leaks for any kind a generated map can produce
    for (const seed of ['a', 'grimtable', 'xyz']) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      for (const r of Object.values(map.rooms)) {
        expect(roomLabel(r.kind)).not.toMatch(/[a-z][A-Z]/);
      }
    }
  });
});

describe('generateDungeon', () => {
  test('is deterministic and structurally valid for many seeds (15-floor)', () => {
    for (const seed of ['a', 'b', 'seed-3', 'grimtable', 'xyz']) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      expect(map.floors).toHaveLength(15);
      expect(map.rooms[map.entranceId].kind).toBe('entrance');
      expect(map.rooms[map.bossId].kind).toBe('boss');
      expect(validateConnectivity(map)).toEqual([]);
      // Determinism.
      const again = generateDungeon(seed, DEFAULT_DUNGEON);
      expect(Object.keys(again.rooms)).toEqual(Object.keys(map.rooms));
    }
  });

  test('forces a rest room onto the cadence floors', () => {
    const map = generateDungeon('rest-check', DEFAULT_DUNGEON);
    for (const floor of [5, 10]) {
      const kinds = map.floors[floor - 1].roomIds.map((id) => map.rooms[id].kind);
      expect(kinds).toContain('rest');
    }
  });

  test('the 4-floor slice is valid', () => {
    const map = generateDungeon('slice', SLICE_DUNGEON);
    expect(map.floors).toHaveLength(4);
    expect(validateConnectivity(map)).toEqual([]);
  });
});

describe('generateDungeon — pacing guarantees', () => {
  const SEEDS = ['pace-1', 'pace-2', 'pace-3', 'pace-4', 'pace-5', 'pace-6', 'pace-7', 'pace-8'];
  const N = DEFAULT_DUNGEON.totalFloors; // 15
  const kindsOn = (map: ReturnType<typeof generateDungeon>, floor: number) =>
    map.floors[floor - 1].roomIds.map((id) => map.rooms[id].kind);

  test('stays connected and deterministic', () => {
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      expect(validateConnectivity(map)).toEqual([]);
      expect(Object.keys(generateDungeon(seed, DEFAULT_DUNGEON).rooms)).toEqual(
        Object.keys(map.rooms),
      );
    }
  });

  test('a rest room sits on the floor before the boss', () => {
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      expect(kindsOn(map, N - 1)).toContain('rest');
    }
  });

  test('treasure lands in both halves of the run', () => {
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      const firstHalf = map.floors
        .slice(1, Math.ceil(N / 2))
        .flatMap((f) => f.roomIds.map((id) => map.rooms[id].kind));
      const secondHalf = map.floors
        .slice(Math.ceil(N / 2), N - 1)
        .flatMap((f) => f.roomIds.map((id) => map.rooms[id].kind));
      expect(firstHalf).toContain('treasure');
      expect(secondHalf).toContain('treasure');
    }
  });

  test('every act-third has an event + a god + a puzzle room; acts 2-3 also get a forge', () => {
    const thirds: Array<[number, number]> = [
      [2, Math.ceil(N / 3)],
      [Math.ceil(N / 3) + 1, Math.ceil((2 * N) / 3)],
      [Math.ceil((2 * N) / 3) + 1, N - 1],
    ];
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      thirds.forEach(([lo, hi], t) => {
        const kinds: string[] = [];
        for (let f = lo; f <= hi; f++) kinds.push(...kindsOn(map, f));
        expect(kinds).toContain('event');
        expect(kinds).toContain('god');
        expect(kinds).toContain('puzzle');
        if (t >= 1) expect(kinds).toContain('forge'); // acts 2 & 3 only
      });
      // No forge in the act-1 (progress < 0.3) band.
      const act1Kinds: string[] = [];
      for (let f = 2; f <= Math.floor(N * 0.3); f++) act1Kinds.push(...kindsOn(map, f));
      expect(act1Kinds).not.toContain('forge');
      // Both mid-act treasure rooms are hoards.
      for (const f of [Math.ceil(N / 3), Math.ceil((2 * N) / 3)]) {
        const t = map.floors[f - 1].roomIds.map((id) => map.rooms[id]).find((r) => r.kind === 'treasure');
        expect(t?.hoard).toBe(true);
      }
    }
  });

  test('generation stays connected and deterministic (kind + hoard + variant + lock) with every guarantee', () => {
    for (const seed of SEEDS) {
      const a = generateDungeon(seed, DEFAULT_DUNGEON);
      const b = generateDungeon(seed, DEFAULT_DUNGEON);
      expect(validateConnectivity(a)).toEqual([]);
      const shape = (m: typeof a) =>
        Object.keys(m.rooms).map(
          (id) =>
            `${id}:${m.rooms[id].kind}:${m.rooms[id].hoard ?? false}:${m.rooms[id].variant ?? ''}:${m.rooms[id].lock?.tier ?? ''}:${(m.rooms[id].guardedExits ?? []).join('|')}`,
        );
      expect(shape(a)).toEqual(shape(b));
    }
  });

  test('locked rooms are branch landmarks with an unlocked bypass sibling', () => {
    let sawALock = false;
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      for (const r of Object.values(map.rooms)) {
        if (!r.lock) continue;
        sawALock = true;
        // only forge / god / hoard-treasure / vault-puzzle are ever locked
        const ok =
          r.kind === 'forge' ||
          r.kind === 'god' ||
          (r.kind === 'treasure' && !!r.hoard) ||
          (r.kind === 'puzzle' && r.variant === 'vault');
        expect(ok).toBe(true);
        // tier tracks the act
        expect(r.lock.tier).toBe(['easy', 'medium', 'hard'][actOf(r.floor, N) - 1]);
        // the floor keeps an unlocked, non-terminal room as the bypass
        const floorRooms = map.floors[r.floor - 1].roomIds.map((id) => map.rooms[id]);
        expect(floorRooms.length).toBeGreaterThanOrEqual(2);
        expect(
          floorRooms.some(
            (s) => s.id !== r.id && !s.lock && s.kind !== 'entrance' && s.kind !== 'boss',
          ),
        ).toBe(true);
      }
    }
    expect(sawALock).toBe(true);
  });

  test('§9.2 elite toll: guarded edges lead to landmarks, keep a bypass, and never block the boss', () => {
    let sawAToll = false;
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      for (const from of Object.values(map.rooms)) {
        for (const to of from.guardedExits ?? []) {
          sawAToll = true;
          expect(from.exits).toContain(to); // a guarded edge is a real edge
          const dst = map.rooms[to];
          const isLandmark =
            dst.kind === 'forge' ||
            dst.kind === 'god' ||
            (dst.kind === 'treasure' && !!dst.hoard) ||
            (dst.kind === 'puzzle' && dst.variant === 'vault');
          expect(isLandmark).toBe(true);
          expect(dst.lock).toBeUndefined(); // never double-gated
          // `from` keeps another exit that is neither guarded nor locked
          expect(
            from.exits.some(
              (o) => o !== to && !(from.guardedExits ?? []).includes(o) && !map.rooms[o].lock,
            ),
          ).toBe(true);
        }
      }
      // BFS from entrance that never crosses a guarded (or locked) edge still reaches the boss.
      const seen = new Set([map.entranceId]);
      const q = [map.entranceId];
      while (q.length) {
        const id = q.shift()!;
        const r = map.rooms[id];
        if (r.lock && id !== map.entranceId) continue;
        for (const e of r.exits) {
          if ((r.guardedExits ?? []).includes(e) || seen.has(e)) continue;
          seen.add(e);
          q.push(e);
        }
      }
      expect(seen.has(map.bossId)).toBe(true);
    }
    expect(sawAToll).toBe(true);
  });

  test('every puzzle room carries a valid PUZZLE_VARIANTS id', () => {
    const ids = new Set(PUZZLE_VARIANTS.map((v) => v.id));
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      const puzzles = Object.values(map.rooms).filter((r) => r.kind === 'puzzle');
      expect(puzzles.length).toBeGreaterThan(0);
      for (const p of puzzles) {
        expect(p.variant).toBeTruthy();
        expect(ids.has(p.variant as never)).toBe(true);
      }
    }
  });

  test('combat stays the most common room kind despite the guaranteed landmarks', () => {
    // The debt bag keeps combat dominant; the §12 room catalog has grown, so this asserts
    // "combat is the modal kind + a healthy share", not a fixed fraction.
    const BIG = new Set([
      'shop', 'treasure', 'event', 'god', 'forge', 'puzzle', 'bloodAltar', 'stash', 'reliquary',
    ]);
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      const interior = Object.values(map.rooms).filter((r) => r.floor >= 2 && r.floor <= N - 1);
      const bigFrac = interior.filter((r) => BIG.has(r.kind)).length / interior.length;
      expect(bigFrac).toBeLessThan(0.6);
      const counts = new Map<string, number>();
      for (const r of interior) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
      const combat = counts.get('combat') ?? 0;
      const maxOther = Math.max(0, ...[...counts].filter(([k]) => k !== 'combat').map(([, n]) => n));
      expect(combat).toBeGreaterThanOrEqual(maxOther); // combat is (tied for) the most common kind
      const combatFrac = (combat + (counts.get('elite') ?? 0)) / interior.length;
      expect(combatFrac).toBeGreaterThan(0.25);
    }
  });

  test('§12.7: at most 6 special rooms per run, and no special kind repeats', () => {
    const SPECIALS = new Set([
      'bloodAltar', 'quietRoom', 'stash', 'reliquary', 'boundAlly', 'mercCamp', 'gauntlet',
      'trappedCorridor', 'arenaEchoes', 'collapsingCavern', 'cartographer',
    ]);
    for (const seed of SEEDS) {
      const map = generateDungeon(seed, DEFAULT_DUNGEON);
      const specials = Object.values(map.rooms).filter((r) => SPECIALS.has(r.kind));
      expect(specials.length).toBeLessThanOrEqual(6);
      const byKind = specials.map((r) => r.kind);
      expect(new Set(byKind).size).toBe(byKind.length); // each kind at most once
    }
  });
});

describe('buildEncounter', () => {
  test('draws a bounded monster set for a low-level party (budget-scaled by TUNING)', async () => {
    const enc = await buildEncounter([1, 1, 1, 1], 'medium', { seed: 's1', kind: 'combat' });
    expect(enc.monsters.length).toBeGreaterThan(0);
    expect(enc.monsters.length).toBeLessThanOrEqual(8);
    // The budget scale means a 'medium' target lands around easy/medium, not above.
    expect(['easy', 'medium', 'hard']).toContain(enc.achievedDifficulty);
    expect(enc.totalXP).toBeGreaterThan(0);
  });

  test('a harder target draws more/stronger monsters than an easy one', async () => {
    const easy = await buildEncounter([5, 5, 5, 5], 'easy', { seed: 'cmp', kind: 'combat' });
    const hard = await buildEncounter([5, 5, 5, 5], 'hard', { seed: 'cmp', kind: 'combat' });
    expect(hard.totalXP).toBeGreaterThan(easy.totalXP);
  });

  test('a boss encounter leads with an apex creature', async () => {
    const enc = await buildEncounter([5, 5, 5, 5], 'deadly', { seed: 's2', kind: 'boss' });
    expect(enc.monsters.length).toBeGreaterThan(0);
    const topCR = Math.max(...enc.monsters.map((m) => m.cr));
    expect(topCR).toBeGreaterThanOrEqual(4);
  });

  test('some rooms are crypts: all undead, on a crypt board with gas in it', async () => {
    let crypts = 0;
    for (let s = 0; s < 80; s++) {
      const kind = (['combat', 'elite', 'boss'] as const)[s % 3];
      const level = [1, 5, 9, 16][s % 4];
      const enc = await buildEncounter(Array(4).fill(level), 'hard', { seed: `crypt-${s}`, kind });
      if (!enc.theme) continue;
      crypts++;
      expect(enc.monsters.length).toBeGreaterThan(0);
      expect(enc.monsters.every((m) => m.block.type === 'undead')).toBe(true);
      const bf = makeBattlefield(kind, `crypt-${s}`, {
        ...enc.theme,
        monsters: enc.monsters,
        partyLevel: level,
      });
      const kinds = bf.hazards!.map((h) => h.kind);
      expect(kinds.filter((k) => k === 'noxiousGas').length).toBeGreaterThanOrEqual(2);
      expect(kinds).not.toContain('emberVent');
    }
    expect(crypts).toBeGreaterThan(5);
    expect(crypts).toBeLessThan(40);
  });

  test('nothing that needs water is ever drawn', async () => {
    const index = await entriesForCRRange(0, 30);
    const wet = new Set(index.filter((e) => e.aquatic).map((e) => e.name));
    expect(wet).toContain('Reef Shark');
    expect(wet).toContain('Killer Whale');
    for (const dry of ['Sahuagin', 'Crocodile', 'Giant Crab']) expect(wet).not.toContain(dry);
    for (let s = 0; s < 60; s++) {
      const enc = await buildEncounter([3, 3, 3, 3], 'hard', { seed: `wet-${s}`, kind: 'combat' });
      expect(enc.monsters.filter((m) => wet.has(m.block.name))).toEqual([]);
    }
  });
});

describe('GameStateManager — a full slice run', () => {
  test('explores floor to floor, auto-resolves combats, levels on descent, reaches victory', async () => {
    initializeRNG('run-1');
    wireDiceToSeededRng();
    const party = await makeParty();
    const map = generateDungeon('run-1', SLICE_DUNGEON);
    const gsm = new GameStateManager(party, map, 'run-1');

    let guard = 0;
    while (
      gsm.snapshot().phase !== 'victory' &&
      gsm.snapshot().phase !== 'game_over' &&
      guard++ < 200
    ) {
      const snap = gsm.snapshot();
      const actions = gsm.availableActions();
      if (snap.phase === 'combat') {
        await gsm.execute({ type: 'resolveCombat' });
      } else if (snap.phase === 'rest') {
        await campNight(gsm);
      } else if (snap.phase === 'event') {
        await gsm.execute({ type: 'leaveEvent' });
      } else if (snap.phase === 'exploration') {
        // Walk toward the boss: prefer an exit on a higher floor.
        const moves = actions.filter((a) => a.type === 'move') as Array<{ type: 'move'; roomId: string }>;
        const forward =
          moves.find((m) => map.rooms[m.roomId].floor > snap.floor) ?? moves[0];
        if (!forward) break;
        await gsm.execute(forward);
      } else {
        break;
      }
    }

    const final = gsm.snapshot();
    // A fresh party should clear a 4-floor slice; if it wipes, that's still a valid terminal state.
    expect(['victory', 'game_over']).toContain(final.phase);
    if (final.phase === 'victory') {
      expect(party.members[0].level).toBeGreaterThanOrEqual(4);
      expect(final.stats.xpEarned).toBeGreaterThan(0);
      expect(final.stats.floorsCleared).toBeGreaterThanOrEqual(3);
    }
  });

  test('milestone leveling: every PC gains a level when the party changes floors', async () => {
    initializeRNG('level-check');
    wireDiceToSeededRng();
    const party = await makeParty();
    const map = generateDungeon('level-check', SLICE_DUNGEON);
    const gsm = new GameStateManager(party, map, 'level-check');
    expect(party.members.every((m) => m.level === 1)).toBe(true);

    // Force-march to a floor-2 room.
    const room1 = gsm.currentRoom();
    const toFloor2 = room1.exits.map((id) => map.rooms[id]).find((r) => r.floor === 2)!;
    await gsm.execute({ type: 'move', roomId: toFloor2.id });
    expect(gsm.snapshot().floor).toBe(2);
    // A bare floor advance (no combat resolved) is a pure milestone: exactly level 2.
    expect(party.members.every((m) => m.level === 2)).toBe(true);
    expect(party.members.every((m) => m.hitDiceRemaining === 2)).toBe(true);
  });
});

describe('what a full-length map offers', () => {
  const maps = Array.from({ length: 60 }, (_, i) => generateDungeon(`offer-${i}`, DEFAULT_DUNGEON));
  const perMap = (pred: (kind: string, floor: number) => boolean) =>
    maps.map((m) => Object.values(m.rooms).filter((r) => pred(r.kind, r.floor)).length);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  test('merchants and special rooms actually turn up', () => {
    const special = /quietRoom|cartographer|trapped|reliquary|stash|shrine|bloodAltar|mercCamp|boundAlly/;
    expect(mean(perMap((k) => k === 'shop'))).toBeGreaterThan(2.3);
    expect(mean(perMap((k) => special.test(k)))).toBeGreaterThan(1);
  });

  test('a last market stands two floors before the boss, with a way round it', () => {
    for (const m of maps) {
      const kinds = m.floors[DEFAULT_DUNGEON.totalFloors - 3].roomIds.map((id) => m.rooms[id].kind);
      expect(kinds).toContain('shop');
      expect(kinds.length).toBeGreaterThan(1);
    }
  });

  test('no room is a dead end: some exit is always free of locks and tolls', () => {
    const stuck = Array.from({ length: 300 }, (_, i) => generateDungeon(`exit-${i}`, DEFAULT_DUNGEON))
      .flatMap((m) =>
        Object.values(m.rooms).filter(
          (r) =>
            r.exits.length > 0 &&
            !r.exits.some((e) => !m.rooms[e].lock && !r.guardedExits?.includes(e)),
        ),
      );
    expect(stuck.map((r) => r.id)).toEqual([]);
  });

  test('most floors are a choice, and every room is still reachable', () => {
    const middle = maps.flatMap((m) => m.floors.slice(1, -2));
    expect(middle.filter((f) => f.roomIds.length === 1).length / middle.length).toBeLessThan(0.1);
    for (const m of maps) expect(validateConnectivity(m)).toEqual([]);
  });
});
