/**
 * Single-pass weighted random selection. Ported from dungeon-roguelike/src/utils/weightedPick.ts
 * (itself from dnd_mcp/src/loot.ts). Fractional weights work without inflating a pool.
 *
 * @module utils/weightedPick
 */

/** Pick one entry from `[value, weight]` pairs, proportional to weight. Ignores non-positive weights. */
export function weightedPick<T>(
  entries: Array<[T, number]>,
  random?: { nextFloat(): number } | null,
): T {
  const usable = entries.filter(([, w]) => w > 0);
  if (usable.length === 0) {
    throw new Error('weightedPick: no entries with positive weight');
  }
  const total = usable.reduce((sum, [, w]) => sum + w, 0);
  let roll = (random ? random.nextFloat() : Math.random()) * total;
  for (const [value, weight] of usable) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return usable[usable.length - 1][0];
}
