import { describe, test, expect, afterEach } from 'vitest';
import { Seed, initializeRNG, getRNG, isRNGInitialized, resetRNG, wireDiceToSeededRng } from '../../src/game/rng/seed';
import { resetDiceRng, rollD20, roll4d6DropLowest } from '../../src/engine/dice';

afterEach(() => {
  resetRNG();
  resetDiceRng();
});

describe('Seed', () => {
  test('same seed produces the same sequence', () => {
    const a = new Seed('grimtable');
    const b = new Seed('grimtable');
    for (let i = 0; i < 50; i++) {
      expect(a.nextInt(1, 100)).toBe(b.nextInt(1, 100));
    }
  });

  test('different seeds diverge', () => {
    const a = new Seed('one');
    const b = new Seed('two');
    const seqA = Array.from({ length: 20 }, () => a.nextInt(1, 1_000_000));
    const seqB = Array.from({ length: 20 }, () => b.nextInt(1, 1_000_000));
    expect(seqA).not.toEqual(seqB);
  });

  test('nextInt stays within the inclusive range', () => {
    const rng = new Seed(42);
    for (let i = 0; i < 500; i++) {
      const v = rng.nextInt(3, 7);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(7);
    }
  });

  test('shuffle is a permutation', () => {
    const rng = new Seed('shuffle');
    const src = [1, 2, 3, 4, 5, 6, 7, 8];
    const shuffled = rng.shuffle([...src]);
    expect([...shuffled].sort((x, y) => x - y)).toEqual(src);
  });
});

describe('global RNG', () => {
  test('getRNG throws before initialization', () => {
    expect(isRNGInitialized()).toBe(false);
    expect(() => getRNG()).toThrow();
  });

  test('initializeRNG makes getRNG available and reproducible', () => {
    initializeRNG('run-seed');
    const first = Array.from({ length: 10 }, () => getRNG().nextInt(1, 20));
    resetRNG();
    initializeRNG('run-seed');
    const second = Array.from({ length: 10 }, () => getRNG().nextInt(1, 20));
    expect(first).toEqual(second);
  });
});

describe('wireDiceToSeededRng', () => {
  test('routes engine dice through the seeded stream reproducibly', () => {
    initializeRNG('dice-seed');
    wireDiceToSeededRng();
    const rollsA = Array.from({ length: 20 }, () => rollD20({}).chosen);
    const scoresA = Array.from({ length: 6 }, () => roll4d6DropLowest().total);

    resetRNG();
    initializeRNG('dice-seed');
    wireDiceToSeededRng();
    const rollsB = Array.from({ length: 20 }, () => rollD20({}).chosen);
    const scoresB = Array.from({ length: 6 }, () => roll4d6DropLowest().total);

    expect(rollsA).toEqual(rollsB);
    expect(scoresA).toEqual(scoresB);
  });

  test('falls back to Math.random when the RNG is not initialized', () => {
    wireDiceToSeededRng();
    expect(isRNGInitialized()).toBe(false);
    const v = rollD20({}).chosen;
    expect(v).toBeGreaterThanOrEqual(1);
    expect(v).toBeLessThanOrEqual(20);
  });
});
