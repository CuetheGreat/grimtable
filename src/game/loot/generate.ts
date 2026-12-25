/**
 * Loot generation: gold + magic items for treasure rooms, and shop inventories. Seeded.
 *
 * @module game/loot/generate
 */

import { Seed } from '../rng/seed';
import { weightedPick } from '../../utils/weightedPick';
import { equipGear, fitsFreely } from './equipment';
import { itemsForLevel, itemValue, rarityWeight, type MagicItem } from './magicItems';
import type { Character, InventoryItem } from '../../engine/character';
import type { Party } from '../party/Party';

/** True if `item` is used up in one go rather than worn. */
export function isConsumable(item: MagicItem): boolean {
  return !!item.potionHeal || !!item.consumable;
}

/**
 * Project a catalog `MagicItem` onto the `InventoryItem` fields a carried copy has — slot,
 * attunement, the flat `bonus` fields plus the Phase-E1 skill-check / resist / aura fields. Shared by
 * `awardItem`, the shop `buy`, and Forge Reforge so every path stamps the same shape.
 */
export function magicItemToInventoryFields(item: MagicItem): Partial<InventoryItem> {
  return {
    ...(item.slot ? { slot: item.slot } : {}),
    ...(item.attunement ? { attunement: true } : {}),
    ...(item.bonus ?? {}),
    ...(item.checkTags ? { checkTags: item.checkTags } : {}),
    ...(item.checkTagBonus != null ? { checkTagBonus: item.checkTagBonus } : {}),
    ...(item.checkTagAdvantage ? { checkTagAdvantage: item.checkTagAdvantage } : {}),
    ...(item.damageResistances ? { damageResistances: item.damageResistances } : {}),
    ...(item.saveAdvantageAbilities ? { saveAdvantageAbilities: item.saveAdvantageAbilities } : {}),
    ...(item.saveAdvantageVs ? { saveAdvantageVs: item.saveAdvantageVs } : {}),
    ...(item.auraRegenPerRound != null ? { auraRegenPerRound: item.auraRegenPerRound } : {}),
    ...(item.auraAttackBonusRound1 != null
      ? { auraAttackBonusRound1: item.auraAttackBonusRound1 }
      : {}),
    ...(item.auraSpeedBonus != null ? { auraSpeedBonus: item.auraSpeedBonus } : {}),
  };
}

export interface TreasureHaul {
  gold: number;
  items: MagicItem[];
}

/** Roll a treasure haul for a party of `avgLevel`. `hoard` quadruples gold + draws more items;
 * `rarityStep` shifts the item pool up ~one DMG tier per step (a Blessing effect). */
export function rollTreasure(
  seed: string,
  avgLevel: number,
  opts?: { hoard?: boolean; rarityStep?: number },
): TreasureHaul {
  const rng = new Seed(`${seed}:treasure`);
  const pool = itemsForLevel(
    Math.max(1, Math.min(20, avgLevel + (opts?.rarityStep ?? 0) * 6)),
  );
  const goldBase = Math.round((10 + avgLevel * avgLevel * 3) * (opts?.hoard ? 4 : 1));
  const gold = goldBase + rng.nextInt(0, goldBase);

  const count = opts?.hoard ? rng.nextInt(1, 3) : rng.nextInt(0, 1) + (rng.chance(0.5) ? 1 : 0);
  const items: MagicItem[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    items.push(
      weightedPick(
        pool.map((it) => [it, rarityWeight(it.rarity)] as [MagicItem, number]),
        { nextFloat: () => rng.nextFloat() },
      ),
    );
  }
  return { gold, items };
}

/**
 * Roll a single magic item for a party of `avgLevel` — used by event / puzzle rewards.
 * `rarityStep` bumps the eligible pool up ~one DMG tier per step (clamped to level 20);
 * `consumable` restricts to potions, `gear` to equipment better than common (each falling back
 * to the full pool if none qualify).
 */
export function rollOneItem(
  seed: string,
  avgLevel: number,
  opts?: { rarityStep?: number; consumable?: boolean; gear?: boolean },
): MagicItem {
  const rng = new Seed(`${seed}:item`);
  const step = opts?.rarityStep ?? 0;
  const level = Math.max(1, Math.min(20, avgLevel + step * 6));
  let pool = itemsForLevel(level);
  if (opts?.consumable) {
    const consumables = pool.filter(isConsumable);
    if (consumables.length > 0) pool = consumables;
  }
  if (opts?.gear) {
    const gear = pool.filter((i) => i.slot && i.rarity !== 'common' && !isConsumable(i));
    if (gear.length > 0) pool = gear;
  }
  return weightedPick(
    pool.map((it) => [it, rarityWeight(it.rarity)] as [MagicItem, number]),
    { nextFloat: () => rng.nextFloat() },
  );
}

/**
 * Same-rarity, same-slot alternatives to `current` from the level-appropriate pool — the Forge
 * "Reforge" candidate set. Empty when nothing else qualifies (e.g. the uncommon shield line has
 * only "+1 Shield").
 */
export function reforgePool(avgLevel: number, current: MagicItem): MagicItem[] {
  return itemsForLevel(avgLevel).filter(
    (i) => i.rarity === current.rarity && i.slot === current.slot && i.name !== current.name,
  );
}

export interface ShopEntry {
  item: MagicItem;
  price: number;
}

/** A shop's stock for a party of `avgLevel`. */
export function rollShop(seed: string, avgLevel: number): ShopEntry[] {
  const rng = new Seed(`${seed}:shop`);
  const pool = itemsForLevel(avgLevel);
  const n = rng.nextInt(3, 5);
  const stock: ShopEntry[] = [];
  const seen = new Set<string>();
  let guard = 0;
  while (stock.length < n && guard++ < 40) {
    const it = weightedPick(
      pool.map((i) => [i, rarityWeight(i.rarity)] as [MagicItem, number]),
      { nextFloat: () => rng.nextFloat() },
    );
    if (seen.has(it.name)) continue;
    seen.add(it.name);
    stock.push({ item: it, price: Math.round(itemValue(it) * (0.9 + rng.nextFloat() * 0.4)) });
  }
  // A merchant always carries at least one consumable (design §8.3 "guaranteed slot").
  if (!stock.some((e) => isConsumable(e.item))) {
    const cons = rollOneItem(`${seed}:shopcons`, avgLevel, { consumable: true });
    if (isConsumable(cons) && !seen.has(cons.name)) {
      const lowIdx = stock.reduce(
        (lo, e, i) => (itemValue(e.item) < itemValue(stock[lo].item) ? i : lo),
        0,
      );
      stock[lowIdx] = {
        item: cons,
        price: Math.round(itemValue(cons) * (0.9 + rng.nextFloat() * 0.4)),
      };
    }
  }
  return stock;
}

/**
 * Crafter origin feat: knock 20% off every shop entry (SRD's "nonmagical item" discount, widened
 * to the whole merchant since grimtable's shop is all magic gear). Floor of 1 gp. A no-op unless
 * some party member carries the feat. Applied to `entry.price` at roll time so the snapshot, the
 * affordability filter and `buy()` all agree and the discount survives a save with no extra flag.
 */
export function crafterDiscount(stock: ShopEntry[], party: Party): ShopEntry[] {
  if (!party.members.some((m) => (m.feats ?? []).includes('Crafter'))) return stock;
  return stock.map((e) => ({ ...e, price: Math.max(1, Math.round(e.price * 0.8)) }));
}

/**
 * Give a magic item to the party. Consumables go into a shared bag (first member's inventory);
 * gear goes to the member it most improves among those with room for it, and goes straight on.
 * When nobody has a free slot (or the party is fully attuned) it waits in a pack: what comes off
 * is the player's call.
 */
export function awardItem(party: Party, item: MagicItem): { recipient: string; equipped: boolean } {
  if (isConsumable(item)) {
    party.members[0].addItem({ name: item.name });
    return { recipient: party.members[0].name, equipped: false };
  }
  // Pick the recipient: martials want weapons, everyone wants AC/saves.
  const rank = (c: Character): number => {
    if (item.slot === 'weapon') return c.abilityModifier('str') + c.abilityModifier('dex');
    return -c.effectiveAC(); // lowest-AC member benefits most from defensive gear
  };
  const gear = { name: item.name, equipped: false, ...magicItemToInventoryFields(item) };
  const ranked = party.members.filter((m) => !m.isDead()).sort((a, b) => rank(b) - rank(a));
  const wearer = ranked.find((m) => fitsFreely(party, m, gear));
  const recipient = wearer ?? ranked[0] ?? party.members[0];
  recipient.addItem(gear);
  if (wearer) equipGear(wearer, item.name);
  return { recipient: recipient.name, equipped: !!wearer };
}
