/**
 * Room themes: a theme picks who is in a fight, then shapes the board to suit them.
 *
 * @module game/dungeon/themes
 */

import type { HazardKind } from '../combat/hazards';

export interface Theme {
  id: 'crypt';
  /** How the room is announced. */
  name: string;
  /** Stat-block creature type its monsters are drawn from. */
  type: string;
  /** Archetype weights, in place of the room kind's own. */
  layouts: Record<string, number>;
  /** Hazard regions the room always has, one per entry. */
  hazardRequest: readonly HazardKind[];
  hazardForbid: readonly HazardKind[];
}

/** Tombs between pillars, and foul air that most of the dead can stand in and the living can't. */
export const CRYPT: Theme = {
  id: 'crypt',
  name: 'A crypt',
  type: 'undead',
  layouts: { pillaredHall: 3, dais: 2 },
  hazardRequest: ['noxiousGas', 'noxiousGas'],
  hazardForbid: ['emberVent'],
};
