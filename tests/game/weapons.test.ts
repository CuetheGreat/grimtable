import { describe, test, expect } from 'vitest';
import { WEAPON_STATS, weaponRange, resolvePrimaryWeapon } from '../../src/game/combat/weapons';
import { Character } from '../../src/engine/character';
import { applyClassFeatures } from '../../src/game/progression/classFeatures';

function bare(
  cls: string,
  level: number,
  feats: string[] = [],
  opts?: {
    inventory?: { name: string; equipped: boolean; slot?: 'weapon' | 'armor' | 'shield' }[];
    fightingStyle?: string;
  },
): Character {
  const c = new Character({
    name: cls,
    abilityScores: { str: 16, dex: 16, con: 14, int: 10, wis: 12, cha: 10 },
    maxHP: 10 * level,
    ac: 14,
    level,
    characterClass: cls,
    feats,
    inventory: opts?.inventory ?? [],
    featureState: opts?.fightingStyle ? { fightingStyle: opts.fightingStyle } : undefined,
  });
  applyClassFeatures(c);
  return c;
}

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

  test('a Reach weapon strikes at 10 ft', () => {
    for (const name of ['glaive', 'halberd', 'whip']) {
      expect(WEAPON_STATS[name].reach, name).toBe(true);
      expect(weaponRange(WEAPON_STATS[name]), name).toEqual([10, 10]);
    }
  });
});

describe('resolvePrimaryWeapon — unarmed strikes', () => {
  test('a level-1 Monk with no weapon resolves 1d6, not the default 1d2', () => {
    const monk = bare('Monk', 1);
    expect(resolvePrimaryWeapon(monk).dice).toBe('1d6');
  });

  test('a level-11 Monk resolves 1d10', () => {
    const monk = bare('Monk', 11);
    expect(resolvePrimaryWeapon(monk).dice).toBe('1d10');
  });

  test('a level-5 Monk with Tavern Brawler still resolves the Martial Arts die (1d8), not 1d4', () => {
    const monk = bare('Monk', 5, ['Tavern Brawler']);
    expect(resolvePrimaryWeapon(monk).dice).toBe('1d8');
  });

  test('a non-Monk with no weapon still resolves the default 1d2 unarmed strike', () => {
    const fighter = bare('Fighter', 5);
    expect(resolvePrimaryWeapon(fighter).dice).toBe('1d2');
  });

  test('a non-Monk with Tavern Brawler still resolves 1d4 (regression guard)', () => {
    const rogue = bare('Rogue', 5, ['Tavern Brawler']);
    expect(resolvePrimaryWeapon(rogue).dice).toBe('1d4');
  });
});

describe('resolvePrimaryWeapon — wieldedTwoHanded', () => {
  test('an inherently two-handed weapon (Greatsword) is wieldedTwoHanded', () => {
    const fighter = bare('Fighter', 5, [], { inventory: [{ name: 'Greatsword', equipped: true }] });
    expect(resolvePrimaryWeapon(fighter).wieldedTwoHanded).toBe(true);
  });

  test('a versatile weapon (Longsword) resolves to its two-handed die and is wieldedTwoHanded', () => {
    const fighter = bare('Fighter', 5, [], { inventory: [{ name: 'Longsword', equipped: true }] });
    const weapon = resolvePrimaryWeapon(fighter);
    expect(weapon.dice).toBe('1d10'); // the versatile (two-handed) die
    expect(weapon.wieldedTwoHanded).toBe(true);
  });

  test('a one-handed-only weapon (Rapier) is not wieldedTwoHanded', () => {
    const fighter = bare('Fighter', 5, [], { inventory: [{ name: 'Rapier', equipped: true }] });
    expect(resolvePrimaryWeapon(fighter).wieldedTwoHanded).toBe(false);
  });

  test('a versatile weapon with a shield equipped resolves to its one-handed die, not two-handed', () => {
    const fighter = bare('Fighter', 5, [], {
      inventory: [
        { name: 'Longsword', equipped: true },
        { name: 'Shield', equipped: true, slot: 'shield' },
      ],
    });
    const weapon = resolvePrimaryWeapon(fighter);
    expect(weapon.dice).toBe('1d8'); // one-handed die, not the versatile 1d10
    expect(weapon.wieldedTwoHanded).toBe(false);
  });
});
