/**
 * Seeded RNG (Mulberry32 variant) for reproducible dungeon generation and runs. Ported from
 * dungeon-roguelike/src/game/seed.ts; the stray DungeonLayer re-export was dropped, and
 * `wireDiceToSeededRng()` was added to route the engine's dice through this generator.
 *
 * @module game/rng/seed
 */

import { setDiceRng } from '../../engine/dice';

/** Seeded random number generator using a variant of the Mulberry32 algorithm. */
export class Seed {
  private seed: number;

  constructor(seed: string | number) {
    this.seed = typeof seed === 'string' ? this.hashString(seed) : seed;
  }

  private hashString(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash);
  }

  /** Next raw 32-bit unsigned integer in the sequence. */
  next(): number {
    let t = (this.seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Float in [0, 1). */
  nextFloat(): number {
    return this.next() / 0xffffffff;
  }

  /** Integer in [min, max], inclusive on both ends. */
  nextInt(min: number, max: number): number {
    return Math.floor(this.nextFloat() * (max - min + 1)) + min;
  }

  /** A random element of `array`. */
  choice<T>(array: T[]): T {
    return array[this.nextInt(0, array.length - 1)];
  }

  /** Fisher-Yates shuffle in place. Returns the same array. */
  shuffle<T>(array: T[]): T[] {
    for (let i = array.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  /** True with probability `probability` (0..1). */
  chance(probability: number): boolean {
    return this.nextFloat() < probability;
  }

  /** True with `percent`% chance (0..100). */
  percentChance(percent: number): boolean {
    return this.nextFloat() * 100 < percent;
  }
}

let globalRNG: Seed | null = null;

/** Initializes the global RNG with a seed string. Call once at run start. */
export function initializeRNG(seed: string): Seed {
  globalRNG = new Seed(seed);
  return globalRNG;
}

/** The global RNG instance. Throws if not initialized. */
export function getRNG(): Seed {
  if (!globalRNG) {
    throw new Error('RNG not initialized. Call initializeRNG() first.');
  }
  return globalRNG;
}

/** Whether initializeRNG() has been called. */
export function isRNGInitialized(): boolean {
  return globalRNG !== null;
}

/** Resets the global RNG. Test helper. */
export function resetRNG(): void {
  globalRNG = null;
}

/**
 * Routes the engine's dice (src/engine/dice.ts) through the global seeded RNG, so every attack,
 * save, damage, and initiative roll shares one reproducible stream. Falls back to Math.random
 * whenever the global RNG is not initialized.
 *
 * This is a **test / sim opt-in**, not a run-start call — normal play leaves engine dice on the
 * Math.random default so rolls are non-deterministic. Tests reach it via
 * `tests/helpers/seededDice.ts` `enableSeededDice()`; the 24-seed balance sim relies on it for
 * reproducibility. (Ability scores do not go through here — they roll off their own sub-seed in
 * `game/progression/rollScores.ts`.)
 */
export function wireDiceToSeededRng(): void {
  setDiceRng(() => (isRNGInitialized() ? getRNG().nextFloat() : Math.random()));
}

/** Generates a random alphanumeric string. Uses the global RNG when initialized, else Math.random. */
export function generateRandomString(length: number): string {
  const characters = 'abcdefghijklmnopqrstuvwxyz0123456789_-'.split('');
  if (isRNGInitialized()) {
    return Array.from({ length }, () => getRNG().choice(characters)).join('');
  }
  return Array.from(
    { length },
    () => characters[Math.floor(Math.random() * characters.length)],
  ).join('');
}

// ---------------------------------------------------------------------------
// Roll helpers: one canonical mapping -- explicit Seed, else the global RNG,
// else Math.random(). Prefer these over touching getRNG() directly.
// ---------------------------------------------------------------------------

export interface RngLike {
  nextInt(min: number, max: number): number;
  nextFloat(): number;
  choice<T>(array: T[]): T;
  chance(probability: number): boolean;
}

function resolveRng(rng?: RngLike | null): RngLike | null {
  if (rng) return rng;
  if (isRNGInitialized()) return getRNG();
  return null;
}

/** Integer in [min, max] inclusive. */
export function rollInt(min: number, max: number, rng?: RngLike | null): number {
  const r = resolveRng(rng);
  return r ? r.nextInt(min, max) : Math.floor(Math.random() * (max - min + 1)) + min;
}

/** Float in [0, 1). */
export function rollFloat(rng?: RngLike | null): number {
  const r = resolveRng(rng);
  return r ? r.nextFloat() : Math.random();
}

/** True with probability `p` (0..1). */
export function rollChance(p: number, rng?: RngLike | null): boolean {
  const r = resolveRng(rng);
  return r ? r.chance(p) : Math.random() < p;
}

/** A uniformly random element of `array`. */
export function rollPick<T>(array: T[], rng?: RngLike | null): T {
  const r = resolveRng(rng);
  return r ? r.choice(array) : array[Math.floor(Math.random() * array.length)];
}
