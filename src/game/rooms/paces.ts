/**
 * Getting about a room's board: who stands where, and how they get beside something.
 *
 * @module game/rooms/paces
 */

/** The squares touching each square of a `W` by `H` board, corners included. */
export const nearOf = (W: number, H: number): number[][] => {
  const squares = Array.from({ length: W * H }, (_, i) => i);
  return squares.map((i) =>
    squares.filter(
      (n) =>
        n !== i &&
        Math.abs((n % W) - (i % W)) <= 1 &&
        Math.abs(Math.floor(n / W) - Math.floor(i / W)) <= 1,
    ),
  );
};

/** The shortest way for `who` to stand beside any of `goals`, start included. */
export function wayBeside(
  near: number[][],
  walls: ReadonlySet<number>,
  at: Record<string, number>,
  who: string,
  goals: number[],
): number[] {
  const taken = new Set(Object.entries(at).flatMap(([n, i]) => (n === who ? [] : [i])));
  const from = at[who];
  const came = new Map<number, number | null>([[from, null]]);
  for (const i of came.keys()) {
    if (!taken.has(i) && near[i].some((n) => goals.includes(n))) {
      const path = [i];
      for (let p = came.get(i); p != null; p = came.get(p)) path.unshift(p);
      return path;
    }
    for (const n of near[i]) if (!came.has(n) && !walls.has(n)) came.set(n, i);
  }
  return [from]; // crowded out: they lean over from where they are
}
