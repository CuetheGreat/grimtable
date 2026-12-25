/**
 * Structured combat events. The engine emits these instead of pre-formatted strings so the UI
 * (Phase 8) can render them as React nodes and the tests can assert on fields.
 *
 * @module game/combat/events
 */

import type { Coord } from './grid';

export type CombatEvent =
  | { kind: 'round'; round: number }
  | { kind: 'turn'; actor: string; pos: Coord }
  | {
      kind: 'attack';
      attacker: string;
      target: string;
      weapon: string;
      natural: number;
      total: number;
      targetAC: number;
      outcome: 'hit' | 'miss' | 'crit' | 'critical-miss';
      damage: number;
      damageType: string;
      mode: 'normal' | 'advantage' | 'disadvantage';
      /** Cover the target had from board obstacles, when it changed the AC the attack faced. */
      cover?: 'half' | 'three-quarters';
      /** The attacker stood above the target and got the bonus for it. */
      highGround?: true;
    }
  | {
      kind: 'save';
      who: string;
      ability: string;
      dc: number;
      natural: number;
      total: number;
      success: boolean;
      effect: string;
    }
  | { kind: 'move'; actor: string; from: Coord; to: Coord; path?: Coord[]; provokedFrom?: string[] }
  /**
   * A spell or special ability going off, ahead of what it does to each target. Spells that roll to
   * hit have no `cast`: their `attack` events already say who, whom and what kind of damage.
   */
  | {
      kind: 'cast';
      caster: string;
      name: string;
      spell: boolean;
      /** How it spreads: out from a point, away from the caster, or straight onto its targets. */
      form: 'burst' | 'cone' | 'line' | 'targets';
      /** Where it starts, and every square it covers. Absent for `targets`. */
      area?: { origin: Coord; squares: Coord[] };
      targets: string[];
      damageType?: string;
      helpful?: boolean;
    }
  | { kind: 'condition'; who: string; condition: string; applied: boolean; note?: string }
  | { kind: 'downed'; who: string }
  | { kind: 'death-save'; who: string; natural: number; result: 'success' | 'failure' | 'revive'; successes: number; failures: number }
  | { kind: 'dead'; who: string }
  | { kind: 'stabilized'; who: string }
  /** A one-line beat with no roll behind it (an enrage, a recharge, a legendary resistance). */
  | { kind: 'note'; who: string; text: string }
  | { kind: 'defeated'; who: string; xp: number }
  | { kind: 'concentration'; who: string; spell: string; broken: boolean; dc?: number }
  | {
      kind: 'reaction';
      /** The reacting creature's slot id. */
      who: string;
      /** The {@link module:game/combat/reactions} `ReactionKind` id that fired. */
      reaction: string;
      /** Which trigger window it fired on. */
      trigger:
        | 'move-provokes'
        | 'attack-declared'
        | 'attack-hit'
        | 'damage-pending'
        | 'damage-taken';
      /** Short human-readable effect ("+5 AC", "2d10 fire back"). */
      detail?: string;
    }
  | { kind: 'end'; outcome: 'party-victory' | 'party-defeat'; xpEarned: number };

export class CombatLog {
  readonly events: CombatEvent[] = [];
  push(e: CombatEvent): void {
    this.events.push(e);
  }
  ofKind<K extends CombatEvent['kind']>(kind: K): Array<Extract<CombatEvent, { kind: K }>> {
    return this.events.filter((e): e is Extract<CombatEvent, { kind: K }> => e.kind === kind);
  }
}
