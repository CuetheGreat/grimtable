import { describe, test, expect } from 'vitest';
import { pxToCell, tokenCenterPx } from '../../src/ui/screens/RunScreen';

/**
 * Pure geometry behind the combat free-aim reticle. The reticle itself is a DOM overlay that
 * reads `getBoundingClientRect` (not exercised here), but every px→cell and cell→token decision
 * lives in these helpers so they can be pinned without rendering CombatView.
 *
 * `stride` in all cases is CELL (35) + the 1px grid gap = 36.
 */
const STRIDE = 36;
const CELL = 35;

describe('pxToCell', () => {
  test('origin px maps to cell (0,0)', () => {
    expect(pxToCell(0, 0, STRIDE, 10, 10)).toEqual({ x: 0, y: 0 });
  });

  test('mid-tile px stays in its cell', () => {
    expect(pxToCell(20, 20, STRIDE, 10, 10)).toEqual({ x: 0, y: 0 });
    expect(pxToCell(50, 50, STRIDE, 10, 10)).toEqual({ x: 1, y: 1 });
  });

  test('the stride boundary is the first px of the next column', () => {
    expect(pxToCell(35, 0, STRIDE, 10, 10)).toEqual({ x: 0, y: 0 }); // last px still col 0
    expect(pxToCell(36, 0, STRIDE, 10, 10)).toEqual({ x: 1, y: 0 }); // gap px → col 1
  });

  test('far edge of the last column resolves, one px past it is null', () => {
    // width 10 → columns 0..9; column 9 spans localX [324, 359].
    expect(pxToCell(324, 0, STRIDE, 10, 10)).toEqual({ x: 9, y: 0 });
    expect(pxToCell(359, 0, STRIDE, 10, 10)).toEqual({ x: 9, y: 0 });
    expect(pxToCell(360, 0, STRIDE, 10, 10)).toBeNull();
  });

  test('negative px (cursor left/above the board) is null', () => {
    expect(pxToCell(-1, 10, STRIDE, 10, 10)).toBeNull();
    expect(pxToCell(10, -0.5, STRIDE, 10, 10)).toBeNull();
  });

  test('past the last row is null', () => {
    expect(pxToCell(10, 8 * STRIDE, STRIDE, 10, 8)).toBeNull();
  });
});

describe('tokenCenterPx', () => {
  test('Medium token centres in its single tile', () => {
    expect(tokenCenterPx({ x: 0, y: 0, size: 1 }, STRIDE, CELL)).toEqual({ x: 17.5, y: 17.5 });
  });

  test('Large token centres across its 2×2 footprint (footprint = 2*35 + 1 gap)', () => {
    expect(tokenCenterPx({ x: 2, y: 3, size: 2 }, STRIDE, CELL)).toEqual({ x: 107.5, y: 143.5 });
  });
});
