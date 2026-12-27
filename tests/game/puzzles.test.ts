import { describe, test, expect } from 'vitest';
import {
  PUZZLE_VARIANTS,
  RIDDLES,
  boardSpec,
  buildPuzzleObstacles,
  pickPuzzleVariant,
  pickRiddle,
  puzzleById,
  type PendingPuzzle,
  type PuzzleVariantId,
} from '../../src/game/rooms/puzzles';
import { buildCamp } from '../../src/game/rooms/camp';
import { SKILL_ABILITY, dcFor } from '../../src/game/rooms/skillCheck';
import { TUNING } from '../../src/game/config/tuning';
import type { Act } from '../../src/game/rooms/events';

const IDS: PuzzleVariantId[] = [
  'pressure-floor',
  'sigil-lock',
  'mirror-hall',
  'cursed-tome',
  'collapsing-span',
  'riddle',
  'vault',
  'hall-of-darkness',
];

describe('PUZZLE_VARIANTS catalog', () => {
  test('has exactly the expected variants', () => {
    // The last three are what treasure rooms, rest rooms, forges and shops are: no puzzle room is dealt them.
    const rooms = ['stolen-cup', 'long-watch', 'smiths-wager', 'goblin-market'];
    expect(PUZZLE_VARIANTS.map((v) => v.id).sort()).toEqual([...IDS, ...rooms].sort());
  });

  test('every obstacle spec resolves to an ability (via ability or SKILL_ABILITY)', () => {
    for (const v of PUZZLE_VARIANTS) {
      for (const o of v.obstacles) {
        const ok = !!o.ability || (!!o.skill && !!SKILL_ABILITY[o.skill]);
        expect(ok, `${v.id} obstacle ${JSON.stringify(o)}`).toBe(true);
      }
    }
  });

  test('vault is the only set-piece and the only keyed variant', () => {
    const setpieces = PUZZLE_VARIANTS.filter((v) => v.size === 'setpiece').map((v) => v.id);
    const keyed = PUZZLE_VARIANTS.filter((v) => v.requires).map((v) => v.id);
    expect(setpieces).toEqual(['vault']);
    expect(keyed).toEqual(['vault']);
    expect(puzzleById('vault').requires?.item).toBe('Vault Key');
  });

  test('puzzleById throws on an unknown id', () => {
    expect(() => puzzleById('nope' as PuzzleVariantId)).toThrow();
  });
});

describe('pickPuzzleVariant', () => {
  test('is deterministic per (seed, act)', () => {
    for (const act of [1, 2, 3] as Act[]) {
      expect(pickPuzzleVariant('seed-x', act).id).toBe(pickPuzzleVariant('seed-x', act).id);
    }
  });

  test('never returns the vault in act 1 (weight 0), can in acts 2-3', () => {
    const act1 = new Set<string>();
    const later = new Set<string>();
    for (let i = 0; i < 200; i++) {
      act1.add(pickPuzzleVariant(`a1-${i}`, 1).id);
      later.add(pickPuzzleVariant(`a3-${i}`, 3).id);
    }
    expect(act1.has('vault')).toBe(false);
    expect(later.has('vault')).toBe(true);
  });
});

describe('buildPuzzleObstacles', () => {
  test('standard → 6 obstacles at the act tier with the passed dcDelta', () => {
    const v = puzzleById('pressure-floor');
    const obs = buildPuzzleObstacles(v, 2, 0);
    const [need, allowed] = TUNING.PUZZLE.SIZE.standard;
    expect(obs).toHaveLength(need + allowed);
    expect(obs.every((o) => o.tier === TUNING.PUZZLE.TIER_BY_ACT[2])).toBe(true);
    expect(obs.every((o) => o.dcDelta === 0)).toBe(true);
  });

  test('rolls on a board stop at medium, whatever the act; forcing past it does not', () => {
    const tiers = ([1, 2, 3] as Act[]).map((act) => {
      const obstacles = buildPuzzleObstacles(puzzleById('long-watch'), act, 0);
      const p = { obstacles, camp: buildCamp('tier', ['Bram'], false) } as unknown as PendingPuzzle;
      return [obstacles[0].tier, boardSpec(p, 'cook').tier];
    });
    expect(tiers).toEqual([
      ['easy', 'easy'],
      ['medium', 'medium'],
      ['hard', 'medium'],
    ]);
  });

  test('vault → 8 obstacles at the brutal tier; keyless delta rides on every one', () => {
    const v = puzzleById('vault');
    const obs = buildPuzzleObstacles(v, 3, TUNING.PUZZLE.VAULT_NO_KEY_DC_DELTA);
    const [need, allowed] = TUNING.PUZZLE.SIZE.setpiece;
    expect(obs).toHaveLength(need + allowed);
    expect(obs.every((o) => o.tier === TUNING.PUZZLE.VAULT_TIER)).toBe(true);
    expect(obs.every((o) => o.dcDelta === TUNING.PUZZLE.VAULT_NO_KEY_DC_DELTA)).toBe(true);
    // the delta really does raise the effective DC
    const base = dcFor(TUNING.PUZZLE.VAULT_TIER, 10);
    expect(dcFor(obs[0].tier, 10) + (obs[0].dcDelta ?? 0)).toBe(base + TUNING.PUZZLE.VAULT_NO_KEY_DC_DELTA);
  });
});

describe('RIDDLES', () => {
  test('at least six, each with three answers and an in-range correct index', () => {
    expect(RIDDLES.length).toBeGreaterThanOrEqual(6);
    for (const r of RIDDLES) {
      expect(r.answers).toHaveLength(3);
      expect(r.correct).toBeGreaterThanOrEqual(0);
      expect(r.correct).toBeLessThanOrEqual(2);
    }
  });

  test('pickRiddle is deterministic per seed', () => {
    expect(pickRiddle('r1').prompt).toBe(pickRiddle('r1').prompt);
  });
});

describe('hall-of-darkness variant', () => {
  test('carries the light-bypass on obstacle 0 and a nonsenseWithoutTrait list', () => {
    const v = puzzleById('hall-of-darkness');
    expect(v.nonsenseWithoutTrait).toContain('Darkvision');
    const obs = buildPuzzleObstacles(v, 2, 0);
    expect(obs[0].bypassTags).toContain('light');
    expect(obs.every((o) => o.tags?.includes('perception'))).toBe(true);
  });

  test('act 1 never rolls it; acts 2-3 can', () => {
    const a1 = new Set<string>();
    const later = new Set<string>();
    for (let i = 0; i < 200; i++) {
      a1.add(pickPuzzleVariant(`hd-a1-${i}`, 1).id);
      later.add(pickPuzzleVariant(`hd-a3-${i}`, 3).id);
    }
    expect(a1.has('hall-of-darkness')).toBe(false);
    expect(later.has('hall-of-darkness')).toBe(true);
  });
});
