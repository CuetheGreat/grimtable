import { describe, test, expect } from 'vitest';
import { WEAPON_STATS, weaponRange } from '../../src/game/combat/weapons';

describe('weaponRange — a normal attack, not a throw', () => {
  test('a thrown melee weapon strikes at 5 ft, not its throw range', () => {
    // Dagger / Handaxe / Javelin / Spear / Light Hammer all carry `range` but are NOT `ranged`.
    for (const name of ['dagger', 'handaxe', 'javelin', 'spear', 'light hammer']) {
      const stats = WEAPON_STATS[name];
      expect(stats.range, name).toBeDefined(); // the weapon can be thrown
      expect(stats.ranged ?? false, name).toBe(false); // but it isn't a ranged weapon
      expect(weaponRange(stats), name).toEqual([5, 5]); // its normal attack is a 5-ft strike
    }
  });

  test('a true ranged weapon keeps its full [normal, long] range', () => {
    expect(weaponRange(WEAPON_STATS['shortbow'])).toEqual([80, 320]);
    expect(weaponRange(WEAPON_STATS['longbow'])).toEqual([150, 600]);
    expect(weaponRange(WEAPON_STATS['sling'])).toEqual([30, 120]);
  });

  test('a plain melee weapon with no range property is 5 ft', () => {
    expect(weaponRange(WEAPON_STATS['longsword'])).toEqual([5, 5]);
    expect(weaponRange(WEAPON_STATS['greatsword'])).toEqual([5, 5]);
  });
});
