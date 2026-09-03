/**
 * A full 15-floor playthrough harness with a printed floor-by-floor trace. The run driver lives
 * in `tests/helpers/simRun.ts`; `tests/playthrough.sim.test.ts` aggregates the same driver over
 * many seeds for the balance readout.
 *
 *   npx vitest run tests/playthrough.manual.test.ts
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { installSrdShims, removeSrdShims, playFullRun } from './helpers/simRun';

beforeAll(installSrdShims);
afterAll(removeSrdShims);

describe('full 15-floor playthrough', () => {
  for (const seed of ['alpha', 'bravo', 'charlie']) {
    test(`seed "${seed}"`, async () => {
      const res = await playFullRun(seed, { trace: true });
      expect(['victory', 'game_over']).toContain(res.outcome);
    }, 60_000);
  }
});
