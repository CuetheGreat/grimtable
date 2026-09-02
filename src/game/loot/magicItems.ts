/**
 * A curated magic-item table with real mechanical effects. The Open5e magic-items list is names
 * + rarity only (no structured bonuses), so rather than bundle 874 files this hand-authors the
 * items the game actually grants, mapped to the vendored InventoryItem bonus fields.
 *
 * @module game/loot/magicItems
 */

import type { InventoryItem } from '../../engine/character';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'very-rare' | 'legendary';

export interface MagicItem {
  name: string;
  rarity: Rarity;
  slot?: InventoryItem['slot'];
  /** Requires attunement (party is capped at 3 attuned items total). */
  attunement?: boolean;
  /** Bonus fields applied while equipped (see engine/character InventoryItem). */
  bonus?: Pick<
    InventoryItem,
    'acBonus' | 'attackBonus' | 'damageBonus' | 'savingThrowBonus' | 'abilityCheckBonus'
  >;
  /** A one-shot consumable rather than an equippable — heals this many HP when used. */
  potionHeal?: string;
  /** Quest / utility item — never appears in a random loot roll (treasure, shop, event, reforge,
   * puzzle). Handed out only by scripted content. */
  utility?: boolean;
  note: string;
}

export const MAGIC_ITEMS: MagicItem[] = [
  // --- common ---
  { name: 'Potion of Healing', rarity: 'common', potionHeal: '2d4+2', note: 'Drink to regain 2d4+2 HP.' },
  { name: 'Potion of Greater Healing', rarity: 'uncommon', potionHeal: '4d4+4', note: 'Regain 4d4+4 HP.' },
  { name: 'Potion of Superior Healing', rarity: 'rare', potionHeal: '8d4+8', note: 'Regain 8d4+8 HP.' },
  { name: 'Potion of Supreme Healing', rarity: 'very-rare', potionHeal: '10d4+20', note: 'Regain 10d4+20 HP.' },

  // --- uncommon ---
  { name: '+1 Weapon', rarity: 'uncommon', slot: 'weapon', bonus: { attackBonus: 1, damageBonus: 1 }, note: '+1 to attack and damage rolls.' },
  { name: '+1 Shield', rarity: 'uncommon', slot: 'shield', bonus: { acBonus: 1 }, note: '+1 AC beyond a normal shield.' },
  { name: 'Cloak of Protection', rarity: 'uncommon', slot: 'accessory', attunement: true, bonus: { acBonus: 1, savingThrowBonus: 1 }, note: '+1 AC and +1 to all saves.' },
  { name: 'Bracers of Defense', rarity: 'rare', slot: 'accessory', attunement: true, bonus: { acBonus: 2 }, note: '+2 AC when wearing no armor or shield.' },
  { name: 'Stone of Good Luck', rarity: 'uncommon', slot: 'accessory', attunement: true, bonus: { savingThrowBonus: 1, abilityCheckBonus: 1 }, note: '+1 to ability checks and saves.' },
  { name: 'Adamantine Armor', rarity: 'uncommon', slot: 'armor', note: 'Critical hits against you become normal hits.' },

  // --- rare ---
  { name: '+2 Weapon', rarity: 'rare', slot: 'weapon', bonus: { attackBonus: 2, damageBonus: 2 }, note: '+2 to attack and damage rolls.' },
  { name: '+1 Armor', rarity: 'rare', slot: 'armor', bonus: { acBonus: 1 }, note: '+1 AC.' },
  { name: 'Ring of Protection', rarity: 'rare', slot: 'accessory', attunement: true, bonus: { acBonus: 1, savingThrowBonus: 1 }, note: '+1 AC and +1 to all saves.' },
  { name: 'Amulet of Health', rarity: 'rare', slot: 'accessory', attunement: true, bonus: {}, note: 'Your Constitution score is 19 (flavour; HP unchanged here).' },
  { name: 'Belt of Hill Giant Strength', rarity: 'rare', slot: 'accessory', attunement: true, bonus: { attackBonus: 1, damageBonus: 2 }, note: 'Strength 21 — heavier hits.' },

  // --- very rare ---
  { name: '+3 Weapon', rarity: 'very-rare', slot: 'weapon', bonus: { attackBonus: 3, damageBonus: 3 }, note: '+3 to attack and damage rolls.' },
  { name: '+2 Armor', rarity: 'very-rare', slot: 'armor', bonus: { acBonus: 2 }, note: '+2 AC.' },
  { name: '+3 Shield', rarity: 'very-rare', slot: 'shield', bonus: { acBonus: 3 }, note: '+3 AC beyond a normal shield.' },
  { name: 'Cloak of Displacement', rarity: 'rare', slot: 'accessory', attunement: true, bonus: { acBonus: 2 }, note: 'Attackers have a harder time landing hits.' },

  // --- legendary ---
  { name: '+3 Armor', rarity: 'legendary', slot: 'armor', bonus: { acBonus: 3 }, note: '+3 AC.' },
  { name: 'Belt of Fire Giant Strength', rarity: 'legendary', slot: 'accessory', attunement: true, bonus: { attackBonus: 2, damageBonus: 4 }, note: 'Strength 25.' },

  // --- utility / quest (excluded from every random loot pool) ---
  { name: 'Vault Key', rarity: 'rare', utility: true, note: 'A toothless key that hums beside sealed doors. Opens one Sealed Vault, then crumbles.' },
];

/** Items eligible at a party level (DMG tier caps). Utility/quest items are never rolled. */
export function itemsForLevel(level: number): MagicItem[] {
  const cap: Rarity =
    level >= 17 ? 'legendary' : level >= 11 ? 'very-rare' : level >= 5 ? 'rare' : 'uncommon';
  const order: Rarity[] = ['common', 'uncommon', 'rare', 'very-rare', 'legendary'];
  const maxRank = order.indexOf(cap);
  return MAGIC_ITEMS.filter((i) => !i.utility && order.indexOf(i.rarity) <= maxRank);
}

const RARITY_WEIGHT: Record<Rarity, number> = {
  common: 40,
  uncommon: 30,
  rare: 16,
  'very-rare': 8,
  legendary: 2,
};

export function rarityWeight(r: Rarity): number {
  return RARITY_WEIGHT[r];
}

/** gp value used for shop pricing. */
export function itemValue(item: MagicItem): number {
  return { common: 50, uncommon: 300, rare: 3000, 'very-rare': 30000, legendary: 100000 }[item.rarity];
}
