import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import type { Character } from '../../src/engine/character';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
});

const base: Omit<PartyMemberChoice, 'species' | 'class' | 'background'> = {
  name: 'Test',
  skillProficiencies: ['Athletics', 'Perception'],
  abilityScoreIncrease: { str: 2, con: 1 },
  classEquipmentChoice: 'A',
  backgroundEquipmentChoice: 'A',
};

async function buildOne(overrides: Partial<PartyMemberChoice>): Promise<Character> {
  const choice = {
    ...base,
    species: 'Human',
    class: 'Fighter',
    background: 'Soldier',
    ...overrides,
  } as PartyMemberChoice;
  const scores = rollAndAssignAbilityScores('species-test', 0, 0, {
    name: choice.class,
    saving_throws: [],
  }).scores;
  const party = await createParty([choice], [scores], srdFinders);
  return party.members[0];
}

describe('applySpeciesTraits', () => {
  test('Elf records Fey Ancestry as Advantage on saves vs Charmed', async () => {
    const elf = await buildOne({ species: 'Elf' });
    expect(elf.traits.some((t) => t.name === 'Fey Ancestry')).toBe(true);
    expect(elf.hasSaveAdvantageAgainst('Charmed')).toBe(true);
    expect(elf.hasSaveAdvantageAgainst('Frightened')).toBe(false);
  });

  test('Dwarf gets poison Resistance and Advantage on saves vs Poisoned', async () => {
    const dwarf = await buildOne({ species: 'Dwarf' });
    expect(dwarf.resistsDamageType('poison')).toBe(true);
    expect(dwarf.resistsDamageType('fire')).toBe(false);
    expect(dwarf.hasSaveAdvantageAgainst('Poisoned')).toBe(true);
  });

  test('Dwarven Toughness is not double-counted into maxHP', async () => {
    const dwarf = await buildOne({ species: 'Dwarf' });
    const conMod = Math.floor((dwarf.abilityScores.con - 10) / 2);
    // Fighter d10 + CON mod + exactly one point from Dwarven Toughness at level 1.
    expect(dwarf.maxHP).toBe(10 + conMod + 1);
    expect(dwarf.traits.filter((t) => t.name === 'Dwarven Toughness')).toHaveLength(1);
  });

  test('Gnomish Cunning grants Advantage on INT/WIS/CHA saving throws', async () => {
    const gnome = await buildOne({ species: 'Gnome' });
    const trait = gnome.traits.find((t) => t.name === 'Gnomish Cunning');
    expect(trait?.saveAdvantageAbilities).toEqual(['int', 'wis', 'cha']);
    const save = gnome.rollAbilityCheck('wis', 5, { isSavingThrow: true });
    expect(save.roll.mode).toBe('advantage');
    const strSave = gnome.rollAbilityCheck('str', 5, { isSavingThrow: true });
    expect(strSave.roll.mode).toBe('normal');
  });

  test('Wood Elf lineage raises Speed to 35 and grants the Druidcraft cantrip', async () => {
    const woodElf = await buildOne({ species: 'Elf', speciesLineage: 'Wood Elf' });
    expect(woodElf.speed).toBe(35);
    expect(woodElf.cantripsKnown).toContain('druidcraft');
  });

  test('Drow lineage widens Darkvision to 120 ft.', async () => {
    const drow = await buildOne({ species: 'Elf', speciesLineage: 'Drow' });
    const names = drow.traits.map((t) => t.name);
    expect(names).toContain('Darkvision 120 ft.');
    expect(names).not.toContain('Darkvision 60 ft.');
    expect(drow.cantripsKnown).toContain('dancing-lights');
  });

  test('Fiendish Legacy (Abyssal) grants poison Resistance from the level-1 cell', async () => {
    const tiefling = await buildOne({ species: 'Tiefling', speciesLineage: 'Abyssal' });
    expect(tiefling.resistsDamageType('poison')).toBe(true);
    expect(tiefling.cantripsKnown).toContain('poison-spray');
  });

  test('Elf Keen Senses skill pick lands in proficiencies', async () => {
    const elf = await buildOne({ species: 'Elf', speciesSkillChoice: 'Survival' });
    expect(elf.proficiencies).toContain('Survival');
  });

  test('the chosen lineage spellcasting ability is recorded on the lineage trait', async () => {
    const elf = await buildOne({
      species: 'Elf',
      speciesLineage: 'High Elf',
      lineageSpellAbility: 'int',
    });
    const lineage = elf.traits.find((t) => t.name === 'Elven Lineage: High Elf');
    expect(lineage?.spellcastingAbility).toBe('int');
  });

  test('Dragonborn Draconic Ancestry grants Resistance to its dragon damage type', async () => {
    const red = await buildOne({ species: 'Dragonborn', speciesLineage: 'Red' });
    expect(red.resistsDamageType('fire')).toBe(true);
    expect(red.traits.some((t) => t.name === 'Draconic Ancestry: Red')).toBe(true);

    const white = await buildOne({ species: 'Dragonborn', speciesLineage: 'White' });
    expect(white.resistsDamageType('cold')).toBe(true);
  });

  test('Gnomish Lineage grants its cantrips and records the spellcasting ability', async () => {
    const rock = await buildOne({
      species: 'Gnome',
      speciesLineage: 'Rock Gnome',
      lineageSpellAbility: 'int',
    });
    expect(rock.cantripsKnown).toEqual(expect.arrayContaining(['mending', 'prestidigitation']));
    const trait = rock.traits.find((t) => t.name === 'Gnomish Lineage: Rock Gnome');
    expect(trait?.spellcastingAbility).toBe('int');

    const forest = await buildOne({ species: 'Gnome', speciesLineage: 'Forest Gnome' });
    expect(forest.cantripsKnown).toContain('minor-illusion');
  });

  test("Goliath Giant Ancestry records the boon trait and a Giant's Might resource", async () => {
    const g = await buildOne({ species: 'Goliath', speciesLineage: "Frost's Chill" });
    expect(g.traits.some((t) => t.name === "Giant Ancestry: Frost's Chill")).toBe(true);
    const might = g.getResource("Giant's Might");
    expect(might?.max).toBe(g.proficiencyBonus);
    expect(might?.recharge).toBe('longRest');
  });

  test('the two on-damage reaction boons are now offerable; Cloud’s Jaunt is not', async () => {
    const { GIANT_BOONS } = await import('../../src/game/progression/speciesTraits');
    expect(Object.keys(GIANT_BOONS)).toEqual(
      expect.arrayContaining([
        "Fire's Burn",
        "Frost's Chill",
        "Hill's Tumble",
        "Stone's Endurance",
        "Storm's Thunder",
      ]),
    );
    expect(Object.keys(GIANT_BOONS)).not.toContain("Cloud's Jaunt");

    const g = await buildOne({ species: 'Goliath', speciesLineage: "Stone's Endurance" });
    expect(g.traits.some((t) => t.name === "Giant Ancestry: Stone's Endurance")).toBe(true);
    expect(g.getResource("Giant's Might")?.recharge).toBe('longRest');
  });
});
