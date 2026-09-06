/**
 * A curated magic-item table with real mechanical effects. The Open5e magic-items list is names
 * + rarity only (no structured bonuses), so rather than bundle 874 files this hand-authors the
 * items the game actually grants, mapped to the vendored InventoryItem bonus fields.
 *
 * @module game/loot/magicItems
 */

import type { InventoryItem } from '../../engine/character';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'very-rare' | 'legendary';

/** What a `consumable` item does when used (see game/loot/consumables). */
export type ConsumableKind = 'heal' | 'cure' | 'antitoxin' | 'bypass' | 'scout';

/**
 * Canonical ability-check tag vocabulary shared by skill-check gear (`checkTags`) and puzzle
 * obstacles (`Obstacle.tags`). Kept small on purpose so a handful of items cover the space.
 *   perception · lore · arcana · social · agility · might · lockpick · survival
 * plus the bypass-only tags used by consumables: `light`, `climb-aid`, `agility`, `lock`.
 */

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
  /** Skill-check gear — ability-check tags this item helps with. */
  checkTags?: string[];
  /** Flat bonus on a check whose tags intersect `checkTags`. */
  checkTagBonus?: number;
  /** Advantage on a check whose tags intersect `checkTags`. */
  checkTagAdvantage?: boolean;
  /** Damage types this item grants Resistance to while equipped, lowercase. */
  damageResistances?: string[];
  /** Abilities whose saving throws this item always makes at Advantage while equipped. */
  saveAdvantageAbilities?: InventoryItem['saveAdvantageAbilities'];
  /** Condition names this item grants Advantage on saves to avoid or end while equipped. */
  saveAdvantageVs?: string[];
  /** Combat aura while carried: HP each conscious ally mends at the start of every round. */
  auraRegenPerRound?: number;
  /** Combat aura while carried: +this to every ally's attack rolls in round 1. */
  auraAttackBonusRound1?: number;
  /** Wearer-only: +this to the wearer's combat movement speed. */
  auraSpeedBonus?: number;
  /** A one-shot consumable rather than an equippable — heals this many HP when used. */
  potionHeal?: string;
  /** A one-shot consumable and what it does. `bypass` items also carry `bypassTags`. */
  consumable?: ConsumableKind;
  /** For `consumable: 'bypass'` — the puzzle-obstacle tags this item auto-clears. */
  bypassTags?: string[];
  /** Quest / utility item — never appears in a random loot roll (treasure, shop, event, reforge,
   * puzzle). Handed out only by scripted content. */
  utility?: boolean;
  note: string;
}

export const MAGIC_ITEMS: MagicItem[] = [
  // --- consumables: healing ---
  { name: 'Potion of Healing', rarity: 'common', potionHeal: '2d4+2', consumable: 'heal', note: 'Drink to regain 2d4+2 HP.' },
  { name: 'Potion of Greater Healing', rarity: 'uncommon', potionHeal: '4d4+4', consumable: 'heal', note: 'Regain 4d4+4 HP.' },
  { name: 'Restorative Draught', rarity: 'uncommon', potionHeal: '3d4+3', consumable: 'heal', note: 'A bitter tonic — regain 3d4+3 HP.' },
  { name: 'Potion of Superior Healing', rarity: 'rare', potionHeal: '8d4+8', consumable: 'heal', note: 'Regain 8d4+8 HP.' },
  { name: 'Potion of Supreme Healing', rarity: 'very-rare', potionHeal: '10d4+20', consumable: 'heal', note: 'Regain 10d4+20 HP.' },

  // --- consumables: utility ---
  { name: 'Antitoxin', rarity: 'common', consumable: 'antitoxin', note: 'Ends the Poisoned condition on one ally.' },
  { name: 'Torch', rarity: 'common', consumable: 'bypass', bypassTags: ['light'], note: 'A guttering brand — skip one obstacle that hinges on seeing in the dark.' },
  { name: 'Grappling Hook', rarity: 'common', consumable: 'bypass', bypassTags: ['climb-aid'], note: 'Iron and rope — skip one climb or spanning obstacle.' },
  { name: 'Dust of Disappearing', rarity: 'uncommon', consumable: 'bypass', bypassTags: ['agility'], note: 'A pinch of grey powder — slip past one obstacle that needs nimble feet.' },
  { name: 'Skeleton Key', rarity: 'uncommon', consumable: 'bypass', bypassTags: ['lock'], note: 'A blank iron key that reshapes itself in the lock. Opens one locked door, then snaps.' },
  { name: 'Elixir of Health', rarity: 'rare', consumable: 'cure', note: 'Ends Poisoned, Blinded, Frightened, or Paralyzed on one ally.' },
  { name: 'Map Fragment', rarity: 'common', consumable: 'scout', note: 'A torn scrap of chart — reveals the next couple of floors on the descent map.' },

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

  // --- skill-check gear (accessory; helps ability checks whose tags match) ---
  { name: 'Amulet of the Scholar', rarity: 'common', slot: 'accessory', checkTags: ['lore'], checkTagBonus: 1, note: '+1 to lore checks (Arcana, History, Religion, Investigation).' },
  { name: 'Eyes of the Eagle', rarity: 'uncommon', slot: 'accessory', checkTags: ['perception'], checkTagBonus: 3, note: '+3 to Perception-based checks.' },
  { name: 'Gloves of Thievery', rarity: 'uncommon', slot: 'accessory', checkTags: ['lockpick', 'agility'], checkTagBonus: 2, note: '+2 to lockpicking and sleight of hand.' },
  { name: 'Boots of the Cat', rarity: 'uncommon', slot: 'accessory', checkTags: ['agility'], checkTagBonus: 2, note: '+2 to Acrobatics and other nimble checks.' },
  { name: 'Cloak of the Diplomat', rarity: 'uncommon', slot: 'accessory', checkTags: ['social'], checkTagAdvantage: true, note: 'Advantage on social checks (Persuasion, Deception, Intimidation).' },
  { name: 'Gauntlets of Ogre Power', rarity: 'rare', slot: 'accessory', attunement: true, checkTags: ['might'], checkTagBonus: 3, note: '+3 to Athletics and feats of raw strength.' },
  { name: 'Headband of Intellect', rarity: 'rare', slot: 'accessory', attunement: true, checkTags: ['lore', 'arcana'], checkTagBonus: 2, note: '+2 to lore and arcana checks.' },
  { name: 'Lantern of Revealing', rarity: 'rare', slot: 'accessory', checkTags: ['perception', 'light'], checkTagAdvantage: true, note: 'Advantage on checks that hinge on seeing clearly.' },
  { name: 'Slippers of Spider Climbing', rarity: 'rare', slot: 'accessory', attunement: true, checkTags: ['climb-aid'], checkTagAdvantage: true, note: 'Advantage on climbing and spanning checks.' },

  // --- save & resist gear (accessory) ---
  { name: 'Brooch of Shielding', rarity: 'uncommon', slot: 'accessory', damageResistances: ['force'], note: 'Resistance to force damage while worn.' },
  { name: 'Ring of Fire Resistance', rarity: 'rare', slot: 'accessory', attunement: true, damageResistances: ['fire'], note: 'Resistance to fire damage while worn.' },
  { name: 'Ring of Cold Resistance', rarity: 'rare', slot: 'accessory', attunement: true, damageResistances: ['cold'], note: 'Resistance to cold damage while worn.' },
  { name: 'Periapt of Proof against Poison', rarity: 'rare', slot: 'accessory', attunement: true, damageResistances: ['poison'], saveAdvantageVs: ['Poisoned'], note: 'Resistance to poison damage and advantage on saves against the Poisoned condition.' },
  { name: 'Scarab of Protection', rarity: 'very-rare', slot: 'accessory', attunement: true, saveAdvantageVs: ['Frightened', 'Charmed'], note: 'Advantage on saves against fear and charm.' },
  { name: 'Mantle of Spell Resistance', rarity: 'very-rare', slot: 'accessory', attunement: true, saveAdvantageAbilities: ['int', 'wis', 'cha'], note: 'Advantage on Intelligence, Wisdom, and Charisma saving throws.' },

  // --- movement & party auras (accessory) ---
  { name: 'Boots of Striding and Springing', rarity: 'uncommon', slot: 'accessory', auraSpeedBonus: 5, note: 'The wearer moves +5 ft in combat.' },
  { name: 'Everburning Censer', rarity: 'rare', slot: 'accessory', attunement: true, auraRegenPerRound: 1, note: 'While carried, each conscious ally mends 1 HP at the start of every round.' },
  { name: 'Winged Boots', rarity: 'rare', slot: 'accessory', attunement: true, auraSpeedBonus: 10, note: 'The wearer moves +10 ft in combat.' },
  { name: 'Banner of the Vanguard', rarity: 'very-rare', slot: 'accessory', attunement: true, auraAttackBonusRound1: 1, note: 'The party strikes true on the opening round: +1 to hit during round 1.' },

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
