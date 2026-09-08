import { describe, test, expect } from 'vitest';
import {
  resolveCellOverlay,
  overlayStyle,
  hoveredPath,
  costChipAnchor,
} from '../../src/ui/screens/RunScreen';
import type { ReachableSquare } from '../../src/game/combat/CombatSession';

/**
 * Pure decision logic behind the combat tactical overlay (U8). `CombatView` wires pointer state
 * to these; the render itself is exercised by the later UI units. Everything here runs without
 * mounting React.
 */

const OFF = {
  isWall: false,
  reachable: false,
  squareProvokes: false,
  onHoveredPath: false,
  hoveredStepProvokes: false,
  inThreat: false,
};

describe('resolveCellOverlay', () => {
  test('a reachable square with no provoke reads as a safe move tint', () => {
    expect(resolveCellOverlay({ ...OFF, reachable: true })).toEqual({ move: 'safe', threat: false });
  });

  test('a reachable square whose shortest path provokes reads as a provoke tint (R3)', () => {
    expect(resolveCellOverlay({ ...OFF, reachable: true, squareProvokes: true })).toEqual({
      move: 'provoke',
      threat: false,
    });
  });

  test('the hovered route step classification wins over the square own R3 tint (R4)', () => {
    // Square's own shortest path provokes, but the currently-hovered route reaches it safely.
    expect(
      resolveCellOverlay({
        ...OFF,
        reachable: true,
        squareProvokes: true,
        onHoveredPath: true,
        hoveredStepProvokes: false,
      }),
    ).toEqual({ move: 'safe', threat: false });
  });

  test('a wall never takes an overlay even with every flag set', () => {
    expect(
      resolveCellOverlay({
        isWall: true,
        reachable: true,
        squareProvokes: true,
        onHoveredPath: true,
        hoveredStepProvokes: true,
        inThreat: true,
      }),
    ).toEqual({ move: 'none', threat: false });
  });

  test('the threat wash composes with the move tint — a provoke step inside reach is both (R11/AE7)', () => {
    const o = resolveCellOverlay({
      ...OFF,
      onHoveredPath: true,
      hoveredStepProvokes: true,
      inThreat: true,
    });
    expect(o).toEqual({ move: 'provoke', threat: true });
  });

  test('threat wash with no move context reports threat only', () => {
    // Not reachable, not on a path — move stays 'none'; the wash is independent.
    expect(resolveCellOverlay({ ...OFF, inThreat: true })).toEqual({ move: 'none', threat: true });
  });
});

describe('overlayStyle', () => {
  test('a provoke step emits a hatch that layers over whatever base the cell has', () => {
    const st = overlayStyle({ move: 'provoke', threat: false });
    expect(st.backgroundImage).toMatch(/repeating-linear-gradient/);
  });

  test('a safe step emits only an outline, no fill image', () => {
    const st = overlayStyle({ move: 'safe', threat: false });
    expect(st.backgroundImage).toBeUndefined();
    expect(st.outline).toBeTruthy();
  });

  test('an AE7 cell keeps both cues — the provoke hatch and the threat wash', () => {
    const st = overlayStyle({ move: 'provoke', threat: true });
    expect(st.backgroundImage).toMatch(/repeating-linear-gradient/); // provoke
    expect(st.boxShadow).toMatch(/oxblood/); // threat wash
  });

  test('F2: a safe route step inside a threat wash keeps the route outline and the wash', () => {
    const o = resolveCellOverlay({
      ...OFF,
      onHoveredPath: true,
      hoveredStepProvokes: false,
      inThreat: true,
    });
    expect(o).toEqual({ move: 'safe', threat: true });
    const st = overlayStyle(o);
    expect(st.outline).toBeTruthy(); // move route still readable
    expect(st.boxShadow).toMatch(/oxblood/); // over the wash
  });
});

describe('hoveredPath', () => {
  const entry = (
    x: number,
    y: number,
    path: Array<[number, number]>,
    provokeSteps: number[],
  ): ReachableSquare => ({
    pos: { x, y },
    costFt: path.length * 5,
    path: path.map(([px, py]) => ({ x: px, y: py })),
    provokes: provokeSteps.length > 0,
    provokeSteps,
  });

  const width = 10;
  const idx = (x: number, y: number) => y * width + x;
  const reach = new Map<number, ReachableSquare>([
    [idx(7, 7), entry(7, 7, [[10, 7], [9, 7], [8, 7], [7, 7]], [1])],
    [idx(11, 8), entry(11, 8, [[10, 7], [11, 8]], [])],
  ]);

  test('returns the route and provoke flags for a hovered reachable square', () => {
    const hp = hoveredPath(reach, idx(7, 7));
    expect(hp).not.toBeNull();
    expect(hp!.path[0]).toEqual({ x: 10, y: 7 });
    expect(hp!.path[hp!.path.length - 1]).toEqual({ x: 7, y: 7 });
    expect(hp!.provokeSteps).toEqual([1]);
  });

  test('null hovered index returns null', () => {
    expect(hoveredPath(reach, null)).toBeNull();
  });

  test('a hovered index that is not a reachable square returns null', () => {
    expect(hoveredPath(reach, idx(0, 0))).toBeNull();
  });
});

describe('costChipAnchor', () => {
  test('a mid-board head cell anchors above-left', () => {
    expect(costChipAnchor(8, 6, 20)).toEqual({ vertical: 'above', horizontal: 'left' });
  });

  test('a top-row head cell flips the chip below', () => {
    expect(costChipAnchor(8, 0, 20)).toEqual({ vertical: 'below', horizontal: 'left' });
  });

  test('a head cell within two columns of the right edge right-aligns the chip', () => {
    expect(costChipAnchor(19, 5, 20).horizontal).toBe('right');
    expect(costChipAnchor(18, 5, 20).horizontal).toBe('right');
    expect(costChipAnchor(17, 5, 20).horizontal).toBe('left');
  });

  test('the top-right corner flips both axes', () => {
    expect(costChipAnchor(19, 0, 20)).toEqual({ vertical: 'below', horizontal: 'right' });
  });
});
