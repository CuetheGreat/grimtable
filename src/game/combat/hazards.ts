/**
 * Environmental hazards for the combat board. This unit exports only the hazard-kind union so the
 * generator signature ({@link module:game/combat/battlefield.makeBattlefield} `opts`) can name it;
 * the typed behaviour catalog and the turn-loop resolver land in a later unit.
 *
 * @module game/combat/hazards
 */

export type HazardKind = 'emberVent' | 'spikePit' | 'briar' | 'noxiousGas';
