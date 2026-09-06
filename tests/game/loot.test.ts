import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { rollTreasure, rollShop, awardItem, crafterDiscount } from '../../src/game/loot/generate';
import { itemsForLevel, MAGIC_ITEMS } from '../../src/game/loot/magicItems';

beforeAll(() => __setSrdFetch(srdFsFetch));
afterAll(() => __setSrdFetch(null));

const CHOICES: PartyMemberChoice[] = [
  {
    name: 'Bram',
    species: 'Dwarf',
    class: 'Fighter',
    background: 'Soldier',
    skillProficiencies: ['Athletics', 'Perception'],
    abilityScoreIncrease: { str: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Wren',
    species: 'Human',
    class: 'Wizard',
    background: 'Sage',
    skillProficiencies: ['Arcana', 'History'],
    abilityScoreIncrease: { int: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
];

async function party() {
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores('loot', i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 50 });
}

describe('itemsForLevel', () => {
  test('rarity is capped by DMG tier', () => {
    expect(itemsForLevel(3).every((i) => ['common', 'uncommon'].includes(i.rarity))).toBe(true);
    expect(itemsForLevel(8).some((i) => i.rarity === 'rare')).toBe(true);
    expect(itemsForLevel(8).some((i) => i.rarity === 'very-rare')).toBe(false);
    expect(itemsForLevel(20).some((i) => i.rarity === 'legendary')).toBe(true);
  });
});

describe('rollTreasure', () => {
  test('is deterministic and scales gold with level; a hoard is bigger', () => {
    const a = rollTreasure('room-1', 5);
    const b = rollTreasure('room-1', 5);
    expect(a).toEqual(b);
    const low = rollTreasure('x', 2).gold;
    const high = rollTreasure('x', 12).gold;
    expect(high).toBeGreaterThan(low);
    const hoard = rollTreasure('x', 12, { hoard: true }).gold;
    expect(hoard).toBeGreaterThan(high);
  });
});

describe('awardItem', () => {
  test('a weapon goes to a martial and is equipped; a potion goes to the bag', async () => {
    const p = await party();
    const weapon = itemsForLevel(8).find((i) => i.name === '+2 Weapon')!;
    const r1 = awardItem(p, weapon);
    expect(r1.recipient).toBe('Bram'); // higher str+dex
    expect(r1.equipped).toBe(true);
    expect(p.member('Bram')!.inventory.some((i) => i.name === '+2 Weapon' && i.equipped)).toBe(
      true,
    );
    // The +2 weapon feeds the attack bonus.
    expect(p.member('Bram')!.equipmentAttackBonus()).toBe(2);

    const potion = itemsForLevel(3).find((i) => i.potionHeal)!;
    const r2 = awardItem(p, potion);
    expect(r2.equipped).toBe(false);
    expect(p.members[0].inventory.some((i) => i.name === potion.name)).toBe(true);
  });

  test('defensive gear goes to the lowest-AC member', async () => {
    const p = await party();
    const cloak = itemsForLevel(8).find((i) => i.name === 'Cloak of Protection')!;
    const r = awardItem(p, cloak);
    // Wren (Wizard, AC ~11) has lower AC than Bram.
    expect(r.recipient).toBe('Wren');
    expect(p.member('Wren')!.effectiveAC()).toBeGreaterThan(11);
  });

  test('the Phase-E1 skill-check / resist fields ride onto the equipped InventoryItem', async () => {
    const p = await party();
    const eagle = itemsForLevel(8).find((i) => i.name === 'Eyes of the Eagle')!;
    awardItem(p, eagle);
    const worn = p.members
      .flatMap((m) => m.inventory)
      .find((i) => i.name === 'Eyes of the Eagle')!;
    expect(worn.equipped).toBe(true);
    expect(worn.checkTags).toEqual(['perception']);
    expect(worn.checkTagBonus).toBe(3);

    const ring = itemsForLevel(8).find((i) => i.name === 'Ring of Fire Resistance')!;
    awardItem(p, ring);
    const holder = p.members.find((m) => m.resistsDamageType('fire'));
    expect(holder).toBeDefined();
  });

  test('a consumable is bagged unequipped on the first member', async () => {
    const p = await party();
    const torch = itemsForLevel(8).find((i) => i.name === 'Torch')!;
    const r = awardItem(p, torch);
    expect(r.equipped).toBe(false);
    expect(p.members[0].inventory.some((i) => i.name === 'Torch')).toBe(true);
  });

  test('Skeleton Key is a rollable bypass consumable tagged for locks', () => {
    const key = MAGIC_ITEMS.find((i) => i.name === 'Skeleton Key')!;
    expect(key.consumable).toBe('bypass');
    expect(key.bypassTags).toContain('lock');
    expect(key.utility).toBeFalsy(); // rollable, not quest-only
    expect(itemsForLevel(8).some((i) => i.name === 'Skeleton Key')).toBe(true);
  });
});

describe('rollShop', () => {
  test('stocks 3-5 distinct priced items for the party level', () => {
    const stock = rollShop('shop-1', 10);
    expect(stock.length).toBeGreaterThanOrEqual(3);
    expect(stock.length).toBeLessThanOrEqual(5);
    expect(new Set(stock.map((s) => s.item.name)).size).toBe(stock.length);
    expect(stock.every((s) => s.price > 0)).toBe(true);
    expect(rollShop('shop-1', 10)).toEqual(stock); // deterministic
  });

  test('a merchant always carries at least one consumable', () => {
    for (const seed of ['s-a', 's-b', 's-c', 's-d', 's-e']) {
      const stock = rollShop(seed, 8);
      expect(stock.some((e) => !!e.item.potionHeal || !!e.item.consumable)).toBe(true);
    }
  });
});

describe('crafterDiscount', () => {
  const CRAFTER: PartyMemberChoice = {
    name: 'Tamsin',
    species: 'Human',
    class: 'Rogue',
    background: 'Artisan', // grants the Crafter feat
    skillProficiencies: ['Stealth', 'Acrobatics', 'Sleight of Hand', 'Perception'],
    abilityScoreIncrease: { dex: 2, int: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  };

  test('a Crafter in the party knocks 20% off every entry; nobody → no change', async () => {
    const scores = [
      rollAndAssignAbilityScores('craft', 0, 0, { name: 'Rogue', saving_throws: [] }).scores,
    ];
    const withCrafter = await createParty([CRAFTER], scores, srdFinders);
    const withoutCrafter = await party(); // Bram/Wren, no Crafter

    const stock = rollShop('shop-craft', 10);
    expect(crafterDiscount(stock, withoutCrafter)).toEqual(stock);

    const discounted = crafterDiscount(stock, withCrafter);
    expect(discounted).not.toEqual(stock);
    discounted.forEach((e, i) => {
      expect(e.price).toBe(Math.max(1, Math.round(stock[i].price * 0.8)));
      expect(e.item).toBe(stock[i].item); // same items, just cheaper
    });
  });
});
