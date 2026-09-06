import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { characterToStatBlock } from '../../src/game/combat/characterToStatBlock';
import { Monster } from '../../src/game/combat/Monster';

beforeAll(() => __setSrdFetch(srdFsFetch));
afterAll(() => __setSrdFetch(null));

const CHOICES: PartyMemberChoice[] = [
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

describe('characterToStatBlock', () => {
  test("mirrors the PC's HP / AC and yields a usable Monster with an attack", async () => {
    const scores = CHOICES.map(
      (c, i) => rollAndAssignAbilityScores('shade', i, 0, { name: c.class, saving_throws: [] }).scores,
    );
    const party = await createParty(CHOICES, scores, srdFinders);
    const bram = party.member('Bram')!;

    const block = characterToStatBlock(bram);
    expect(block.name).toBe('Shade of Bram');
    expect(block.hit_points).toBe(bram.maxHP);
    expect(block.armor_class[0].value).toBe(bram.effectiveAC());
    expect(block.actions?.[0].attack_bonus).toBeGreaterThan(0);
    expect(block.actions?.[0].damage?.[0].damage_dice).toMatch(/^1d8/);

    const shade = new Monster(block, { instanceLabel: 'Shade of Bram' });
    expect(shade.maxHp).toBe(bram.maxHP);
    expect(shade.attackProfiles().length).toBeGreaterThan(0);
  });
});
