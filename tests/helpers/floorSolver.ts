import { neighbours, type FloorView } from '../../src/game/rooms/pressureFloor';

/**
 * What a careful player can work out from what the board shows: every reachable plate's chance of
 * being a trap, 0 and 1 being certain. Counts every trap layout that fits the numbers.
 */
export function deduce(v: FloorView): Map<number, number> {
  const known = (i: number) => v.plates[i].state;
  const isTrap = (i: number) => ['trap', 'held', 'sprung'].includes(known(i));
  const clues = v.plates.flatMap((p, i) =>
    p.traps == null
      ? []
      : [
          {
            left: p.traps - neighbours(i).filter(isTrap).length,
            open: neighbours(i).filter((n) => known(n) === 'hidden'),
          },
        ],
  );
  const cells = [...new Set(clues.flatMap((c) => c.open))].sort((a, b) => a - b);
  const wins = new Map(cells.map((c) => [c, 0]));
  let total = 0;
  const guess = new Map<number, number>();
  const fits = () =>
    clues.every((c) => {
      const set = c.open.filter((n) => guess.has(n));
      const sum = set.reduce((a, n) => a + guess.get(n)!, 0);
      return sum <= c.left && sum + (c.open.length - set.length) >= c.left;
    });
  const walk = (k: number) => {
    if (!fits()) return;
    if (k === cells.length) {
      total++;
      for (const c of cells) if (guess.get(c)) wins.set(c, wins.get(c)! + 1);
      return;
    }
    for (const b of [0, 1]) {
      guess.set(cells[k], b);
      walk(k + 1);
    }
    guess.delete(cells[k]);
  };
  walk(0);
  return new Map(
    v.reach.map((i) => [
      i,
      known(i) === 'safe' ? 0 : known(i) === 'trap' ? 1 : wins.has(i) ? wins.get(i)! / total : 0.35,
    ]),
  );
}
