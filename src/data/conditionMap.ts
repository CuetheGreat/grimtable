/**
 * Maps a 5e condition name (as used in the spell overlay and by Character.addCondition) to the
 * SRD condition index that appears in a monster stat block's `condition_immunities`. Homebrew
 * rider names (Blessed, Slowed, Baned, ...) have no SRD index and are simply absent — an
 * immunity check on them always passes.
 *
 * @module data/conditionMap
 */

export const SRD_CONDITION_TO_GAME: Record<string, string> = {
  blinded: 'blinded',
  charmed: 'charmed',
  deafened: 'deafened',
  exhaustion: 'exhaustion',
  frightened: 'frightened',
  grappled: 'grappled',
  incapacitated: 'incapacitated',
  invisible: 'invisible',
  paralyzed: 'paralyzed',
  petrified: 'petrified',
  poisoned: 'poisoned',
  prone: 'prone',
  restrained: 'restrained',
  stunned: 'stunned',
  unconscious: 'unconscious',
};
