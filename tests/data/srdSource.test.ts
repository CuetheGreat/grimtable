import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import {
  __setSrdFetch,
  loadSrdIndex,
  findClass2024,
  findSpecies2024,
  findSpell2024,
  listSpells2024,
  listCategory,
} from '../../src/data/srdSource';

beforeAll(() => __setSrdFetch(srdFsFetch));
afterAll(() => __setSrdFetch(null));

describe('SRD 2024 manifest', () => {
  test('every category is populated', async () => {
    const index = await loadSrdIndex();
    expect(index).not.toBeNull();
    expect(index!.classes).toHaveLength(12);
    expect(index!.subclasses).toHaveLength(12);
    expect(index!.species).toHaveLength(9);
    expect(index!.backgrounds).toHaveLength(16);
    expect(index!.feats).toHaveLength(75);
    expect(index!.armor.length).toBeGreaterThan(10);
    expect(index!.weapons.length).toBeGreaterThan(30);
    expect(index!.spells).toHaveLength(339);
  });

  test('spell manifest entries carry level and class list', async () => {
    const index = await loadSrdIndex();
    const fireball = index!.spells.find((s) => s.slug === 'fireball')!;
    expect(fireball.level).toBe(3);
    expect(fireball.classes).toEqual(expect.arrayContaining(['Wizard', 'Sorcerer']));
  });
});

describe('finders', () => {
  test('resolve an exact slug', async () => {
    const wizard = await findClass2024<{ name: string; hit_dice: string }>('wizard');
    expect(wizard.name).toBe('Wizard');
    expect(wizard.hit_dice).toBe('D6');
  });

  test('resolve a display name', async () => {
    const elf = await findSpecies2024<{ name: string }>('Elf');
    expect(elf.name).toBe('Elf');
  });

  test('resolve fuzzily and case-insensitively', async () => {
    const fb = await findSpell2024<{ name: string; level: number }>('fireball');
    expect(fb.name).toBe('Fireball');
    const fb2 = await findSpell2024<{ name: string }>('firebal');
    expect(fb2.name).toBe('Fireball');
  });

  test('throw for a name with no match', async () => {
    await expect(findClass2024('definitely not a class')).rejects.toThrow(/not found/);
  });
});

describe('listSpells2024', () => {
  test('filters by class and max level', async () => {
    const wizardL1 = await listSpells2024({ className: 'Wizard', maxLevel: 1 });
    expect(wizardL1.length).toBeGreaterThan(0);
    expect(wizardL1.every((s) => s.level <= 1)).toBe(true);
    expect(wizardL1.every((s) => s.classes.includes('Wizard'))).toBe(true);
    // Fireball is level 3 -> excluded.
    expect(wizardL1.some((s) => s.slug === 'fireball')).toBe(false);
  });

  test('listCategory returns manifest entries', async () => {
    const classes = await listCategory('classes');
    expect(classes.map((c) => c.slug)).toEqual(
      expect.arrayContaining(['fighter', 'wizard', 'cleric', 'rogue']),
    );
  });
});
