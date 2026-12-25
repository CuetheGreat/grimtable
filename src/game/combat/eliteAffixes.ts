/**
 * Elite modifiers: one is stuck on the toughest creature in every elite room, so an elite is a
 * different fight and not just a bigger one. Effects are plain numbers read by {@link Monster}
 * and `CombatSession`.
 *
 * @module game/combat/eliteAffixes
 */

export interface EliteAffix {
  id: string;
  /** Prefixed to the creature's name: "Volatile Ogre". */
  name: string;
  desc: string;
  damageMult?: number;
  acBonus?: number;
  hpMult?: number;
  speedBonus?: number;
  /** Fraction of the damage its hits deal that it heals back. */
  lifesteal?: number;
  /** Bursts when killed, hitting every creature within this many feet. */
  deathBurstFt?: number;
}

export const ELITE_AFFIXES: EliteAffix[] = [
  { id: 'vicious', name: 'Vicious', desc: 'Hits for a quarter more damage.', damageMult: 1.25 },
  { id: 'ironclad', name: 'Ironclad', desc: '+2 AC.', acBonus: 2 },
  { id: 'hulking', name: 'Hulking', desc: 'A third more hit points.', hpMult: 1.33 },
  {
    id: 'swift',
    name: 'Swift',
    desc: 'Moves 20 feet farther each turn. Your back line is in reach.',
    speedBonus: 20,
  },
  {
    id: 'leeching',
    name: 'Leeching',
    desc: 'Heals for half the damage its hits deal.',
    lifesteal: 0.5,
  },
  {
    id: 'volatile',
    name: 'Volatile',
    desc: 'Bursts when it dies. Everything within 10 feet is caught, on either side.',
    deathBurstFt: 10,
  },
];
