/**
 * The one opt-in that makes engine dice deterministic in a test.
 *
 * In normal play the engine dice source (`src/engine/dice.ts`) stays at its `Math.random`
 * default — combat and skill-check rolls are non-deterministic, so a reload re-randomises
 * upcoming rolls and a shared run seed reproduces the *world*, not the playthrough. Tests that
 * need reproducible dice (the 24-seed balance sim, the skill-check unit tests) call
 * `enableSeededDice(seed)` and pair it with `disableSeededDice()` teardown.
 *
 * @module tests/helpers/seededDice
 */

import { initializeRNG, resetRNG, wireDiceToSeededRng } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';

/**
 * Route the engine dice through a seeded generator restarted at stream position 0. Re-callable:
 * calling it again (same or different seed) restarts the stream, so a test can call it before
 * each of two paired resolver calls to draw identical faces. `initializeRNG` already builds a
 * fresh `Seed`; the leading resets are belt-and-suspenders and keep symmetry with
 * `disableSeededDice`.
 */
export function enableSeededDice(seed: string): void {
  resetRNG();
  resetDiceRng();
  initializeRNG(seed);
  wireDiceToSeededRng();
}

/** Back to the `Math.random` default — the normal-play dice source. */
export function disableSeededDice(): void {
  resetRNG();
  resetDiceRng();
}
