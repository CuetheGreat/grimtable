/**
 * The player-action discriminated union and the phase enum for the run state machine.
 *
 * @module game/state/actions
 */

export type GamePhase =
  | 'exploration'
  | 'combat'
  | 'rest'
  | 'game_over'
  | 'victory';

export type GameAction =
  | { type: 'move'; roomId: string }
  | { type: 'resolveCombat' } // headless: auto-runs the encounter (Phase 8 replaces with per-turn actions)
  | { type: 'longRest' }
  | { type: 'shortRest'; pcNames?: string[] }
  | { type: 'leaveRest' };

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** Free-text notes about what happened, for the log / UI. */
  notes?: string[];
}
