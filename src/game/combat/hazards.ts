/**
 * Environmental hazards for the combat board: a small fixed set of typed kinds, each with baked-in
 * behaviour. This module is data only — the overlay that places hazards lives in
 * {@link module:game/combat/battlefieldArchetypes} and the turn-loop resolver in a later unit.
 *
 * @module game/combat/hazards
 */

export type HazardKind = 'emberVent' | 'spikePit' | 'briar' | 'noxiousGas';

export interface HazardSave {
  ability: 'dex' | 'con';
  /** DC by act (1 | 2 | 3 → index 0 | 1 | 2). Starting values; tuned against the sim. */
  dcByAct: [number, number, number];
  /** Condition applied to a combatant that fails the save. */
  onFail: 'Prone' | 'Poisoned';
}

export interface HazardSpec {
  /**
   * Damage dice by act. Applied unconditionally when there is no `save`; applied only to a
   * combatant that *fails* the `save` when one is present.
   */
  damageByAct?: [string, string, string];
  /** A save forced on a combatant entering (and, if `onTurnStart`, starting a turn in) the square. */
  save?: HazardSave;
  /** Resolve when a combatant steps into the square (mid-move). */
  onEnter: boolean;
  /** Resolve when a combatant starts its turn in the square. */
  onTurnStart: boolean;
  /** Briar: the square also counts as difficult terrain (double movement cost). */
  countsAsDifficult?: boolean;
}

export const HAZARDS: Record<HazardKind, HazardSpec> = {
  /** A vent of flame — unconditional fire damage on entry and at the start of a turn spent in it. */
  emberVent: {
    damageByAct: ['1d6', '2d6', '3d6'],
    onEnter: true,
    onTurnStart: true,
  },
  /** Concealed spikes — a Dexterity save on entry or fall Prone (staying in the square) and take damage. */
  spikePit: {
    damageByAct: ['1d10', '2d10', '2d10'],
    save: { ability: 'dex', dcByAct: [12, 13, 14], onFail: 'Prone' },
    onEnter: true,
    onTurnStart: false,
  },
  /** Thorny ground — difficult terrain that also nicks anything moving through it for 1. */
  briar: {
    damageByAct: ['1', '1', '1'],
    onEnter: true,
    onTurnStart: false,
    countsAsDifficult: true,
  },
  /** A pocket of foul gas — a Constitution save on entry / each turn within, or become Poisoned. */
  noxiousGas: {
    save: { ability: 'con', dcByAct: [12, 13, 14], onFail: 'Poisoned' },
    onEnter: true,
    onTurnStart: true,
  },
};

export const HAZARD_DAMAGE_TYPE: Record<HazardKind, string> = {
  emberVent: 'fire',
  spikePit: 'piercing',
  briar: 'slashing',
  noxiousGas: 'poison',
};

/** One placed hazard region on a board: the squares it covers, its kind, and the act it was cut for. */
export interface HazardZone {
  squares: { x: number; y: number }[];
  kind: HazardKind;
  act: 1 | 2 | 3;
}
