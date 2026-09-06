import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { srdFinders } from '../../src/data/srdFinders';
import {
  buildCharacterFromSRD,
  resolveLevelUp,
  classFeatureProgressionsAtLevel,
  seedClassResource,
  type BuildCharacterOptions,
} from '../../src/engine/characterBuilder';
import { Character } from '../../src/engine/character';

beforeAll(() => __setSrdFetch(srdFsFetch));
afterAll(() => __setSrdFetch(null));

// Soldier's ability set is Str/Dex/Con -- fits a Str Fighter's { str: 2, con: 1 } increase.
const base: BuildCharacterOptions = {
  name: 'Test Fighter',
  species: 'Elf',
  class: 'Fighter',
  background: 'Soldier',
  abilityScores: { str: 15, dex: 14, con: 13, int: 10, wis: 12, cha: 8 },
  abilityScoreIncrease: { str: 2, con: 1 },
  skillProficiencies: ['Athletics', 'Perception'],
  classEquipmentChoice: 'A',
  backgroundEquipmentChoice: 'A',
};

describe('buildCharacterFromSRD', () => {
  test("applies the background's ability score increase", async () => {
    const built = await buildCharacterFromSRD(base, srdFinders);
    expect(built.abilityScores).toEqual({ str: 17, dex: 14, con: 14, int: 10, wis: 12, cha: 8 });
  });

  test('accepts a +1/+1/+1 split', async () => {
    const built = await buildCharacterFromSRD(
      { ...base, abilityScoreIncrease: { str: 1, con: 1, dex: 1 } },
      srdFinders,
    );
    expect(built.abilityScores).toEqual({ str: 16, dex: 15, con: 14, int: 10, wis: 12, cha: 8 });
  });

  test('rejects an ineligible ability, an over-cap bump, and a wrong total', async () => {
    await expect(
      buildCharacterFromSRD({ ...base, abilityScoreIncrease: { int: 2, wis: 1 } }, srdFinders),
    ).rejects.toThrow(/not an eligible ability/);
    await expect(
      buildCharacterFromSRD({ ...base, abilityScoreIncrease: { str: 3 } }, srdFinders),
    ).rejects.toThrow(/cannot exceed \+2/);
    await expect(
      buildCharacterFromSRD({ ...base, abilityScoreIncrease: { str: 1 } }, srdFinders),
    ).rejects.toThrow(/total \+3/);
  });

  test('maxHP = hit die + final CON modifier (+ species bonus)', async () => {
    const built = await buildCharacterFromSRD(base, srdFinders); // Fighter d10, final CON 14 -> +2
    expect(built.maxHP).toBe(12);
    const dwarf = await buildCharacterFromSRD({ ...base, species: 'Dwarf' }, srdFinders);
    expect(dwarf.maxHP).toBe(13); // Dwarven Toughness +1 at creation
  });

  test('class-kit armor is worn: Fighter choice A (Chain Mail) enters at AC 16', async () => {
    const built = await buildCharacterFromSRD(base, srdFinders);
    expect(built.ac).toBe(16); // Chain Mail is a flat 16, no Dex
    // and the kit row is tagged so it counts toward effectiveAC / can be swapped by loot
    expect(built.inventory).toEqual(
      expect.arrayContaining([{ name: 'Chain Mail', equipped: true, slot: 'armor' }]),
    );
  });

  test('unarmored AC (10 + Dex) when the kit is all cash — Fighter choice C', async () => {
    const built = await buildCharacterFromSRD(
      { ...base, classEquipmentChoice: 'C' },
      srdFinders,
    ); // Dex 14 -> +2
    expect(built.ac).toBe(12);
  });

  test('an explicit Armor choice overrides the kit armor', async () => {
    const built = await buildCharacterFromSRD({ ...base, armor: 'Leather Armor' }, srdFinders);
    expect(built.ac).toBe(13); // 11 + Dex 2, not Chain Mail's 16
  });

  test('armored AC respects the medium-armor Dex cap and a shield', async () => {
    const highDex: BuildCharacterOptions = {
      ...base,
      abilityScores: { ...base.abilityScores, dex: 16 },
      abilityScoreIncrease: { dex: 2, con: 1 }, // final dex 18
    };
    const scale = await buildCharacterFromSRD({ ...highDex, armor: 'Scale Mail' }, srdFinders);
    expect(scale.ac).toBe(16); // 14 + min(4, 2)
    const scaleShield = await buildCharacterFromSRD(
      { ...highDex, armor: 'Scale Mail', shield: true },
      srdFinders,
    );
    expect(scaleShield.ac).toBe(18);
  });

  test('records species, class, background, speed, and saving throws', async () => {
    const built = await buildCharacterFromSRD(base, srdFinders);
    expect(built.race).toBe('Elf');
    expect(built.characterClass).toBe('Fighter');
    expect(built.background).toBe('Soldier');
    expect(built.speed).toBe(30);
    expect(built.savingThrowProficiencies).toEqual(expect.arrayContaining(['str', 'dex']));
    expect(built.level).toBe(1);
  });

  test('resolves the background feat to a canonical name', async () => {
    const built = await buildCharacterFromSRD(base, srdFinders); // Soldier -> Savage Attacker
    expect(built.backgroundFeat).toBe('Savage Attacker');
  });

  test('resolves skills: chosen + fixed, exact count enforced', async () => {
    const built = await buildCharacterFromSRD(base, srdFinders);
    expect(built.proficiencies).toEqual(expect.arrayContaining(['Athletics', 'Perception']));
    await expect(
      buildCharacterFromSRD({ ...base, skillProficiencies: ['Athletics'] }, srdFinders),
    ).rejects.toThrow(/exactly/);
    await expect(
      buildCharacterFromSRD(
        { ...base, skillProficiencies: ['Athletics', 'Arcana', 'Perception'] },
        srdFinders,
      ),
    ).rejects.toThrow();
  });

  test('itemises the chosen starting equipment as equipped inventory', async () => {
    const built = await buildCharacterFromSRD(base, srdFinders);
    expect(built.inventory!.length).toBeGreaterThan(0);
    expect(built.inventory!.every((i) => i.equipped)).toBe(true);
  });

  test('pulls starting gold out of the equipment options instead of leaving it in inventory', async () => {
    // Fighter option A ends "...and 4 GP"; Soldier background option A ends "...14 GP".
    const built = await buildCharacterFromSRD(base, srdFinders);
    expect(built.gold).toBe(18);
    expect(built.inventory!.some((i) => /\bGP\b/i.test(i.name))).toBe(false);
  });

  test('the all-cash equipment option becomes gold, not an item', async () => {
    // Fighter option C is a bare "155 GP"; Soldier option B is "50 GP".
    const built = await buildCharacterFromSRD(
      { ...base, classEquipmentChoice: 'C', backgroundEquipmentChoice: 'B' },
      srdFinders,
    );
    expect(built.gold).toBe(205);
    expect(built.inventory!.some((i) => /\bGP\b/i.test(i.name))).toBe(false);
  });

  test('throws for an invalid equipment letter', async () => {
    await expect(
      buildCharacterFromSRD({ ...base, classEquipmentChoice: 'Z' }, srdFinders),
    ).rejects.toThrow(/not a valid equipment option/);
  });

  test('seeds a class resource at level 1 only when the class has one', async () => {
    const barb = await buildCharacterFromSRD(
      {
        ...base,
        class: 'Barbarian',
        skillProficiencies: ['Athletics', 'Perception'],
        abilityScoreIncrease: { str: 2, con: 1 },
      },
      srdFinders,
    );
    const rage = barb.resources!.find((r) => r.name === 'Rage');
    expect(rage).toBeDefined();
    expect(rage!.current).toBe(rage!.max);

    const rogue = await buildCharacterFromSRD(
      {
        ...base,
        class: 'Rogue',
        skillProficiencies: ['Athletics', 'Perception', 'Stealth', 'Acrobatics'],
      },
      srdFinders,
    );
    expect(rogue.resources ?? []).toHaveLength(0);
  });
});

describe('classFeatureProgressionsAtLevel / seedClassResource', () => {
  test('Rage Damage appears and grows with level', async () => {
    const barb = await srdFinders.findClass('Barbarian');
    const l1 = classFeatureProgressionsAtLevel(barb, 1);
    const l9 = classFeatureProgressionsAtLevel(barb, 9);
    expect(l1['Rage Damage']).toBeDefined();
    expect(parseInt(l9['Rage Damage'], 10)).toBeGreaterThan(parseInt(l1['Rage Damage'], 10));
  });

  test('seedClassResource: Cleric gets Channel Divinity at 2, not 1', async () => {
    const cleric = await srdFinders.findClass('Cleric');
    expect(await seedClassResource(cleric, 1)).toBeUndefined();
    const at2 = await seedClassResource(cleric, 2);
    expect(at2?.name).toBe('Channel Divinity');
    expect(at2?.max).toBeGreaterThanOrEqual(1);
  });
});

describe('resolveLevelUp', () => {
  async function makeFighter() {
    return Character.fromJSON(await buildCharacterFromSRD(base, srdFinders));
  }

  test('grows level, HP, and proficiency bonus from stored SRD class data', async () => {
    const c = await makeFighter();
    const before = c.maxHP;
    const r = await resolveLevelUp(c, { roll: false }, srdFinders);
    expect(r.newLevel).toBe(2);
    expect(c.maxHP).toBeGreaterThan(before);
    expect(c.hitDiceRemaining).toBe(2);
  });

  test('stores a subclass only at its grant level', async () => {
    const c = await makeFighter();
    await resolveLevelUp(c, { roll: false }, srdFinders); // 2
    await expect(
      resolveLevelUp(c, { roll: false, subclass: 'Champion' }, srdFinders), // would be level 3
    ).resolves.toMatchObject({ newLevel: 3 });
    expect(c.subclass).toBe('Champion');
  });

  test('applies an Ability Score Improvement feat on the level-up that reaches level 4', async () => {
    const c = await makeFighter();
    await resolveLevelUp(c, { roll: false }, srdFinders); // 2
    await resolveLevelUp(c, { roll: false }, srdFinders); // 3
    const strBefore = c.abilityScores.str;
    await resolveLevelUp(
      c,
      { roll: false, featChoice: 'Ability Score Improvement', abilityScoreIncrease: { str: 2 } },
      srdFinders,
    ); // 4 + ASI
    expect(c.level).toBe(4);
    expect(c.abilityScores.str).toBe(Math.min(strBefore + 2, 20));
    expect(c.feats).toContain('Ability Score Improvement');
  });

  test('rejects an ASI feat on a non-feat level', async () => {
    const c = await makeFighter();
    await expect(
      resolveLevelUp(
        c,
        { roll: false, featChoice: 'Ability Score Improvement', abilityScoreIncrease: { str: 2 } },
        srdFinders,
      ), // reaches level 2 -- not an ASI level
    ).rejects.toThrow(/doesn't grant a feat choice/);
  });

  test('an Elven Lineage grants its level-3 and level-5 spells, with a bonus slot for a non-caster', async () => {
    const c = Character.fromJSON(await buildCharacterFromSRD(base, srdFinders)); // Elf Fighter
    c.traits.push({ name: 'Elven Lineage: High Elf', source: 'species' });

    await resolveLevelUp(c, { roll: false }, srdFinders); // 2 — nothing yet
    expect(c.spellsPrepared ?? []).not.toContain('detect-magic');

    await resolveLevelUp(c, { roll: false }, srdFinders); // 3 — Detect Magic
    expect(c.spellsPrepared).toContain('detect-magic');
    expect((c.spellSlotsMax ?? [])[2]).toBe(1); // bonus slot for the Fighter

    await resolveLevelUp(c, { roll: false }, srdFinders); // 4
    await resolveLevelUp(c, { roll: false }, srdFinders); // 5 — Misty Step
    expect(c.spellsPrepared).toContain('misty-step');
    // Still one bonus slot — a non-caster who got it at L3 now "has slots", so both
    // lineage spells share the single recharging slot.
    expect((c.spellSlotsMax ?? [])[2]).toBe(1);
  });
});
