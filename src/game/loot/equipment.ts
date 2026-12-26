/**
 * What a character wears and wields: which body slot an item belongs in, what comes off when it
 * goes on, and what Armor Class the result gives. `InventoryItem.equipped` stays the only stored
 * state; everything here is derived from it, so there is no second record to drift.
 *
 * `+N` and Adamantine gear is an enchantment laid over the mundane piece in the same slot (a
 * "+1 Armor" over Chain Mail), so both are worn at once.
 *
 * @module game/loot/equipment
 */

import { ARMOR_AC, normaliseKitItem } from '../../engine/characterBuilder';
import { Character, isEnchantment, type InventoryItem } from '../../engine/character';
import { TUNING } from '../config/tuning';
import { resolveWeapons, weaponStatsFor } from '../combat/weapons';
import type { Party } from '../party/Party';
import { MAGIC_ITEMS } from './magicItems';

export type GearSlot =
  'weapon' | 'ranged' | 'shield' | 'armor' | 'cloak' | 'gloves' | 'boots' | 'ring' | 'accessory';

/** The body slot an item goes in, or null for packs, books, potions and other carried things. */
export function gearSlot(item: InventoryItem): GearSlot | null {
  if (item.slot) return item.slot;
  const weapon = weaponStatsFor(item.name);
  if (!weapon) return null;
  return weapon.ranged ? 'ranged' : 'weapon';
}

/** Everything worn in one slot: the mundane piece first, then what is laid over it. */
export function wornIn(pc: Character, slot: GearSlot): InventoryItem[] {
  return pc.inventory
    .filter((i) => i.equipped && gearSlot(i) === slot)
    .sort((a, b) => Number(isEnchantment(a.name)) - Number(isEnchantment(b.name)));
}

const basePiece = (pc: Character, slot: GearSlot) =>
  wornIn(pc, slot).find((i) => !isEnchantment(i.name));

/** Whether they wear armor too stiff to dodge in. */
export function inHeavyArmor(pc: Character): boolean {
  const body = basePiece(pc, 'armor');
  return !!body && ARMOR_AC[normaliseKitItem(body.name)]?.[1] === 0;
}

/** AC from worn mundane armor, shield and DEX, before enchantments, traits and other bonuses. */
export function armorClass(pc: Character): number {
  const dex = pc.abilityModifier('dex');
  const body = basePiece(pc, 'armor');
  const shield = basePiece(pc, 'shield');
  const rating = body && ARMOR_AC[normaliseKitItem(body.name)];
  let ac = 10 + dex;
  if (rating) ac = rating[0] + Math.min(dex, rating[1]);
  else if (pc.characterClass === 'Barbarian') ac += pc.abilityModifier('con');
  else if (pc.characterClass === 'Monk' && !shield) ac += pc.abilityModifier('wis');
  if (shield) ac += 2;
  // Bracers of Defense only work without armor or a shield: cancel their flat bonus.
  if (body || shield) {
    const bracers = pc.inventory.find((i) => i.equipped && i.name === 'Bracers of Defense');
    ac -= bracers?.acBonus ?? 0;
  }
  return ac;
}

/**
 * Run a change to worn gear or ability scores and carry the AC difference onto `pc.ac`. A
 * difference, not a recompute, so a saved AC this module cannot derive survives untouched.
 */
export function withArmorClass<T>(pc: Character, change: () => T): T {
  const before = armorClass(pc);
  const result = change();
  pc.ac += armorClass(pc) - before;
  return result;
}

/** Wear or wield a carried item. Returns the names of what came off to make room. */
export function equipGear(pc: Character, itemName: string): string[] {
  const item = pc.inventory.find((i) => i.name === itemName && !i.equipped);
  const slot = item && gearSlot(item);
  if (!item || !slot) return [];
  return withArmorClass(pc, () => {
    const off: InventoryItem[] = [];
    // Mundane weapons carry no engine slot, so the engine's caps do not see them.
    if (!item.slot) off.push(...wornIn(pc, slot).filter((i) => !i.slot));
    // Both hands: a two-handed weapon and a shield cannot be held together.
    if (slot === 'weapon' && weaponStatsFor(item.name)?.twoHanded)
      off.push(...wornIn(pc, 'shield'));
    if (slot === 'shield') {
      off.push(...wornIn(pc, 'weapon').filter((i) => weaponStatsFor(i.name)?.twoHanded));
    }
    for (const i of off) i.equipped = false;
    return [...off.map((i) => i.name), ...pc.equipItem(itemName).unequipped];
  });
}

export function unequipGear(pc: Character, itemName: string): void {
  withArmorClass(pc, () => pc.unequipItem(itemName));
}

const attuned = (pc: Character) => pc.inventory.filter((i) => i.equipped && i.attunement).length;

export function partyAttunedCount(party: Party): number {
  return party.members.reduce((n, m) => n + attuned(m), 0);
}

/** A copy of `pc` with the item on, plus what came off. The original is not touched. */
function tryOn(pc: Character, itemName: string): { pc: Character; off: string[] } {
  const copy = Character.fromJSON(structuredClone(pc.toJSON()));
  return { off: equipGear(copy, itemName), pc: copy };
}

/** Why `pc` cannot put this item on, in words for the player; null when they can. */
export function equipBlocker(party: Party, pc: Character, item: InventoryItem): string | null {
  if (!gearSlot(item)) return `${item.name} is carried, not worn.`;
  if (pc.isDead()) return `${pc.name} is dead.`;
  if (!item.attunement) return null;
  // Counted after the swap, so trading one attuned item for another is always allowed. A save
  // from before the cap can already be over it; only going further over is refused.
  const change = attuned(tryOn(pc, item.name).pc) - attuned(pc);
  return change > 0 && partyAttunedCount(party) + change > TUNING.ATTUNEMENT_CAP
    ? `The party is attuned to ${TUNING.ATTUNEMENT_CAP} items, the most it can hold. Take one off first.`
    : null;
}

/** True when the item goes on without taking anything off. */
export function fitsFreely(party: Party, pc: Character, item: InventoryItem): boolean {
  const probe = Character.fromJSON(structuredClone(pc.toJSON()));
  probe.inventory.push({ ...item, equipped: false });
  return !equipBlocker(party, probe, item) && equipGear(probe, item.name).length === 0;
}

const sheet = (pc: Character) => {
  const { melee } = resolveWeapons(pc);
  return {
    weapon: melee.stats.name,
    dice: melee.dice,
    numbers: {
      AC: pc.effectiveAC(),
      'to hit': pc.equipmentAttackBonus(),
      damage: pc.equipmentDamageBonus(),
      saves: pc.equipmentSavingThrowBonus(),
      checks: pc.equipmentAbilityCheckBonus(),
      speed: pc.inventory.reduce((n, i) => n + (i.equipped ? (i.auraSpeedBonus ?? 0) : 0), 0),
    },
  };
};

/** What putting the item on would change: "AC +2", "to hit −1", "2d6 damage". */
export function equipChanges(
  pc: Character,
  itemName: string,
): { changes: string[]; off: string[] } {
  const { pc: after, off } = tryOn(pc, itemName);
  const a = sheet(pc);
  const b = sheet(after);
  const changes = Object.entries(b.numbers).flatMap(([label, value]) => {
    const d = value - a.numbers[label as keyof typeof a.numbers];
    const unit = label === 'speed' ? ' ft' : '';
    return d === 0 ? [] : [`${label} ${d > 0 ? '+' : '−'}${Math.abs(d)}${unit}`];
  });
  if (a.weapon !== b.weapon || a.dice !== b.dice) {
    const own = weaponStatsFor(itemName)?.name === b.weapon;
    changes.unshift(own ? `${b.dice} damage` : `${b.weapon} ${b.dice}`);
  }
  return { changes, off };
}

/** Hand an item to another member. It arrives in their pack; a worn item comes off first. */
export function giveGear(from: Character, to: Character, itemName: string): boolean {
  const item =
    from.inventory.find((i) => i.name === itemName && !i.equipped) ??
    from.inventory.find((i) => i.name === itemName);
  if (!item) return false;
  withArmorClass(from, () => from.inventory.splice(from.inventory.indexOf(item), 1));
  to.inventory.push({ ...item, equipped: false });
  return true;
}

/**
 * Bring a character's `equipped` flags in line with the slots. The builder marks the whole
 * starting kit equipped, and saves from before the slots existed do too, with every magic
 * trinket filed under 'accessory'. Safe to run on every load: settled gear is left alone.
 * Magic items over a cap stay on; the cap applies at the next change.
 */
export function settleGear(pc: Character): void {
  for (const item of pc.inventory) {
    const cat = MAGIC_ITEMS.find((m) => m.name === item.name);
    if (cat?.slot) item.slot = cat.slot;
    if (cat?.attunement) item.attunement = true;
    if (!gearSlot(item)) item.equipped = false;
  }
  // One weapon in hand and one ranged weapon ready: the ones combat was already picking.
  const { melee, ranged } = resolveWeapons(pc);
  const kept = new Set<string>();
  for (const item of pc.inventory) {
    const stats = weaponStatsFor(item.name);
    if (!stats || !item.equipped) continue;
    item.equipped = (stats === melee.stats || stats === ranged?.stats) && !kept.has(stats.name);
    if (item.equipped) kept.add(stats.name);
  }
  // Old saves took Chain Mail off when "+1 Armor" went on, but kept counting its AC.
  for (const slot of ['armor', 'shield'] as const) {
    const base = pc.inventory.find((i) => i.slot === slot && !isEnchantment(i.name));
    if (base && !basePiece(pc, slot) && wornIn(pc, slot).length > 0 && pc.ac > armorClass(pc)) {
      base.equipped = true;
    }
  }
}
