/**
 * The player-action discriminated union and the phase enum for the run state machine.
 *
 * @module game/state/actions
 */

export type GamePhase =
  | 'exploration'
  | 'combat'
  | 'rest'
  | 'shop'
  | 'game_over'
  | 'victory';

import type { CombatChoice } from '../combat/CombatSession';

export type GameAction =
  | { type: 'move'; roomId: string }
  | { type: 'combatChoice'; choice: CombatChoice } // one per-turn combat decision
  | { type: 'resolveCombat' } // auto-play the rest of the current fight
  | { type: 'longRest' }
  | { type: 'shortRest'; pcNames?: string[] }
  | { type: 'leaveRest' }
  | { type: 'buy'; index: number }
  | { type: 'leaveShop' };

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** Free-text notes about what happened, for the log / UI. */
  notes?: string[];
}
