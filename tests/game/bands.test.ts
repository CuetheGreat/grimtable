import { describe, test, expect } from 'vitest';
import {
  BANDS,
  bandsBetween,
  feetToBandSteps,
  inMeleeReach,
  reaches,
  stepBand,
} from '../../src/game/combat/bands';

describe('bands — 4-band track', () => {
  test('the track is melee / near / far / distant', () => {
    expect(BANDS).toEqual(['melee', 'near', 'far', 'distant']);
  });

  test('bandsBetween spans 0..3', () => {
    expect(bandsBetween('melee', 'melee')).toBe(0);
    expect(bandsBetween('melee', 'near')).toBe(1);
    expect(bandsBetween('melee', 'far')).toBe(2);
    expect(bandsBetween('melee', 'distant')).toBe(3);
    expect(bandsBetween('distant', 'near')).toBe(2);
  });

  test("stepBand 'out' from far now reaches distant instead of clamping", () => {
    expect(stepBand('far', 'out')).toBe('distant');
    expect(stepBand('distant', 'out')).toBe('distant'); // clamps at the back
    expect(stepBand('melee', 'in')).toBe('melee'); // clamps at the front
  });

  test('inMeleeReach is still melee-to-melee only', () => {
    expect(inMeleeReach('melee', 'melee')).toBe(true);
    expect(inMeleeReach('melee', 'near')).toBe(false);
    expect(inMeleeReach('near', 'near')).toBe(false);
  });
});

describe('feetToBandSteps', () => {
  test('Touch / Self / 5-ft reach stays in the same band', () => {
    expect(feetToBandSteps(0)).toBe(0);
    expect(feetToBandSteps(5)).toBe(0);
  });

  test('roughly one band per 30 ft, rounded', () => {
    expect(feetToBandSteps(20)).toBe(1); // thrown dagger
    expect(feetToBandSteps(30)).toBe(1);
    expect(feetToBandSteps(60)).toBe(2);
    expect(feetToBandSteps(90)).toBe(3);
  });

  test('anything past the width of the track is capped at 3', () => {
    expect(feetToBandSteps(120)).toBe(3);
    expect(feetToBandSteps(150)).toBe(3);
    expect(feetToBandSteps(600)).toBe(3);
  });
});

describe('reaches', () => {
  test('a long-range spell/weapon crosses the whole board', () => {
    expect(reaches('melee', 'distant', 150)).toBe(true);
  });

  test('a short-range effect cannot cross the board', () => {
    expect(reaches('melee', 'distant', 30)).toBe(false);
    expect(reaches('melee', 'far', 30)).toBe(false);
  });

  test('a 60-ft effect reaches two bands but not three', () => {
    expect(reaches('near', 'distant', 60)).toBe(true); // 2 steps
    expect(reaches('melee', 'distant', 60)).toBe(false); // 3 steps
  });

  test('touch/melee only ever reaches the same band', () => {
    expect(reaches('near', 'near', 5)).toBe(true);
    expect(reaches('near', 'far', 5)).toBe(false);
  });
});
