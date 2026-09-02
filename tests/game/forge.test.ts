import { describe, test, expect } from 'vitest';
import { Character } from '../../src/engine/character';

/** A minimal L1 Fighter-ish character for equip mechanics. */
function pc(): Character {
  return new Character({
    name: 'Bram',
    abilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
    characterClass: 'Fighter',
    level: 1,
    proficiencyBonus: 2,
    maxHP: 12,
    hp: 12,
    ac: 16,
  });
}

describe('Character.upgradeEquipped', () => {
  test('weapon: +1 → +2 bumps attack & damage in place and renames', () => {
    const c = pc();
    c.addItem({ name: '+1 Weapon', slot: 'weapon', equipped: true, attackBonus: 1, damageBonus: 1 });
    const before = c.inventory.find((i) => i.name === '+1 Weapon')!.equippedAt;

    const res = c.upgradeEquipped('+1 Weapon');
    expect(res).toEqual({ newName: '+2 Weapon' });
    expect(c.equipmentAttackBonus()).toBe(2);
    expect(c.equipmentDamageBonus()).toBe(2);
    const item = c.inventory.find((i) => i.name === '+2 Weapon')!;
    expect(item.equipped).toBe(true);
    expect(item.equippedAt).toBe(before); // no slot churn
  });

  test('weapon: +2 → +3, then +3 is capped', () => {
    const c = pc();
    c.addItem({ name: '+2 Weapon', slot: 'weapon', equipped: true, attackBonus: 2, damageBonus: 2 });
    expect(c.upgradeEquipped('+2 Weapon')).toEqual({ newName: '+3 Weapon' });
    expect(c.equipmentAttackBonus()).toBe(3);
    expect(c.upgradeEquipped('+3 Weapon')).toBeNull(); // cap
    expect(c.inventory.find((i) => i.name === '+3 Weapon')!.attackBonus).toBe(3);
  });

  test('armor: +1 → +2 bumps AC', () => {
    const c = pc();
    c.addItem({ name: '+1 Armor', slot: 'armor', equipped: true, acBonus: 1 });
    const acBefore = c.effectiveAC();
    expect(c.upgradeEquipped('+1 Armor')).toEqual({ newName: '+2 Armor' });
    expect(c.effectiveAC()).toBe(acBefore + 1);
  });

  test('shield: +1 → +2 (synthesised name, no catalog row) bumps AC', () => {
    const c = pc();
    c.addItem({ name: '+1 Shield', slot: 'shield', equipped: true, acBonus: 1 });
    expect(c.upgradeEquipped('+1 Shield')).toEqual({ newName: '+2 Shield' });
    expect(c.inventory.find((i) => i.name === '+2 Shield')!.acBonus).toBe(2);
  });

  test('rejects a non-+N line, an accessory, and a bagged item', () => {
    const c = pc();
    c.addItem({ name: 'Cloak of Protection', slot: 'accessory', equipped: true, acBonus: 1, savingThrowBonus: 1 });
    c.addItem({ name: '+1 Weapon', slot: 'weapon', equipped: false, attackBonus: 1, damageBonus: 1 });
    expect(c.upgradeEquipped('Cloak of Protection')).toBeNull();
    expect(c.upgradeEquipped('+1 Weapon')).toBeNull(); // not equipped
    expect(c.upgradeEquipped('nonexistent')).toBeNull();
  });

  test('survives a toJSON round-trip', () => {
    const c = pc();
    c.addItem({ name: '+1 Weapon', slot: 'weapon', equipped: true, attackBonus: 1, damageBonus: 1 });
    c.upgradeEquipped('+1 Weapon');
    const back = Character.fromJSON(c.toJSON());
    expect(back.equipmentAttackBonus()).toBe(2);
    expect(back.inventory.some((i) => i.name === '+2 Weapon' && i.equipped)).toBe(true);
  });
});
