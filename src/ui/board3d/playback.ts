/**
 * The engine resolves a whole turn at once; the 3D board plays it back event by event. This works
 * out how the board should look part-way through, from the finished state and the events not yet
 * shown. Skipping is then just "no events left".
 *
 * @module ui/board3d/playback
 */

import type { CombatEvent } from '../../game/combat/events';

/** Who an event hurts (positive) or heals (negative), by how much, and with what. */
export function hpLoss(e: CombatEvent): { who: string; by: number; type?: string } | null {
  if (e.kind === 'attack')
    return e.outcome === 'hit' || e.outcome === 'crit'
      ? { who: e.target, by: e.damage, type: e.damageType }
      : null;
  if (e.kind !== 'save') return null;
  if (e.ability === 'heal') return e.total > 0 ? { who: e.who, by: -e.total } : null;
  // Save-based damage only appears in the effect text: "Fire Breath (24 fire)", "Spikes (Prone, 5 piercing)".
  const dmg = /(\d+) ([a-z]+)\)$/i.exec(e.effect);
  return dmg && Number(dmg[1]) > 0 ? { who: e.who, by: Number(dmg[1]), type: dmg[2] } : null;
}

interface Standing {
  id: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  down: boolean;
}

/**
 * `tokens` as they stood before `pending` happened. `before` is each one's hit points at the last
 * settled moment: it caps the answer, since a killing blow deals more than there was left to lose.
 */
export function asShown<T extends Standing>(
  tokens: T[],
  pending: CombatEvent[],
  before: ReadonlyMap<string, number>,
): T[] {
  return tokens.map((t) => {
    let { x, y, hp, down } = t;
    let moved = false;
    let fate = false;
    let owed = false;
    for (const e of pending) {
      const loss = hpLoss(e);
      if (loss?.who === t.id) [hp, owed] = [hp + loss.by, true];
      // The first unseen step or fall says where, and how, it was until then.
      if (e.kind === 'move' && e.actor === t.id && !moved) {
        ({ x, y } = e.from);
        moved = true;
      }
      if (fate || !('who' in e) || e.who !== t.id) continue;
      if (e.kind === 'defeated' || e.kind === 'downed') [down, fate] = [false, true];
      else if (e.kind === 'death-save' || e.kind === 'dead') [down, fate] = [true, true];
    }
    if (owed) hp = Math.min(hp, before.get(t.id) ?? t.maxHp, t.maxHp);
    hp = down ? hp : Math.max(1, hp);
    return { ...t, x, y, hp, down };
  });
}
