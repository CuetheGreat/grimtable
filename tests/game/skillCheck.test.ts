import { describe, test, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { enableSeededDice, disableSeededDice } from '../helpers/seededDice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { SKILL_NAMES } from '../../src/engine/srd2024parse';
import {
  dcFor,
  SKILL_ABILITY,
  resolveSoloCheck,
  resolveAssignedCheck,
  resolvePartyCheck,
  resolveSkillChallenge,
  type Tier,
} from '../../src/game/rooms/skillCheck';
import { TUNING } from '../../src/game/config/tuning';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});
// Skill-check dice now come from the shared engine source: Math.random by default, seeded only
// when a test opts in. Reset before every test and after (so a test that opts in can't leak
// its seeded stream into the next one).
beforeEach(disableSeededDice);
afterEach(disableSeededDice);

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
  {
    name: 'Piety',
    species: 'Halfling',
    class: 'Cleric',
    background: 'Acolyte',
    skillProficiencies: ['Insight', 'Religion'],
    abilityScoreIncrease: { wis: 2, cha: 1 },
    armor: 'Scale Mail',
    shield: true,
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Sable',
    species: 'Elf',
    class: 'Rogue',
    background: 'Criminal',
    skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'],
    abilityScoreIncrease: { dex: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
];

async function makeParty(seed = 'skillcheck') {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

describe('dcFor', () => {
  test('exact ladder at representative levels', () => {
    const cases: Array<[Tier, number, number]> = [
      ['trivial', 1, 8],
      ['easy', 1, 10],
      ['medium', 1, 12],
      ['hard', 1, 15],
      ['brutal', 1, 18],
      ['trivial', 6, 9],
      ['easy', 6, 12],
      ['medium', 6, 15],
      ['hard', 6, 18],
      ['brutal', 6, 21],
      ['medium', 12, 18],
      ['hard', 20, 25],
      ['brutal', 20, 28],
    ];
    for (const [tier, L, dc] of cases) expect(dcFor(tier, L)).toBe(dc);
  });
});

describe('SKILL_ABILITY', () => {
  test('covers exactly the canonical skill list', () => {
    expect(Object.keys(SKILL_ABILITY).sort()).toEqual([...SKILL_NAMES].sort());
  });
  test('every value is a valid ability key', () => {
    const abilities = new Set(['str', 'dex', 'con', 'int', 'wis', 'cha']);
    for (const v of Object.values(SKILL_ABILITY)) expect(abilities.has(v)).toBe(true);
  });
});

describe('resolveSoloCheck', () => {
  test('reproducible under the seeded-dice opt-in', async () => {
    enableSeededDice('r1');
    const a = resolveSoloCheck(await makeParty(), { skill: 'Arcana', tier: 'medium' }, 5);
    enableSeededDice('r1');
    const b = resolveSoloCheck(await makeParty(), { skill: 'Arcana', tier: 'medium' }, 5);
    expect(a).toEqual(b);
  });

  test('the seeded stream depends on the seed', async () => {
    const roll8 = (seed: string) => {
      enableSeededDice(seed);
      return Array.from(
        { length: 8 },
        () => resolveSoloCheck(party, { ability: 'str', tier: 'medium' }, 5).roll.total,
      );
    };
    const party = await makeParty();
    expect(roll8('seedA')).not.toEqual(roll8('seedB'));
  });

  test('dcDelta shifts the DC and never drops it below 5', async () => {
    const party = await makeParty();
    const base = resolveSoloCheck(party, { ability: 'wis', tier: 'medium' }, 8);
    const eased = resolveSoloCheck(party, { ability: 'wis', tier: 'medium', dcDelta: -2 }, 8);
    expect(eased.dc).toBe(base.dc - 2);
    const floored = resolveSoloCheck(party, { ability: 'wis', tier: 'trivial', dcDelta: -50 }, 1);
    expect(floored.dc).toBe(5);
  });

  test('picks the strongest living PC for the ability and honours proficiency', async () => {
    const party = await makeParty();
    // Arcana -> int; the Wizard should be chosen and flagged proficient.
    const res = resolveSoloCheck(party, { skill: 'Arcana', tier: 'easy' }, 5);
    expect(res.who).toBe('Wren');
    expect(res.proficient).toBe(true);
    expect(res.ability).toBe('int');
  });

  test('never picks a downed PC', async () => {
    const party = await makeParty();
    party.members.forEach((m) => (m.hp = 0)); // whole party down
    const res = resolveSoloCheck(party, { ability: 'str', tier: 'easy' }, 5);
    expect(res.who).toBe('—');
    expect(res.success).toBe(false);
  });
});

describe('resolveAssignedCheck', () => {
  test('rolls for the named PC even when another is the better fit', async () => {
    const party = await makeParty();
    // Arcana -> int: the Wizard is the natural pick; force the Fighter instead.
    const res = resolveAssignedCheck(party, { skill: 'Arcana', tier: 'easy' }, 'Bram', 5);
    expect(res.who).toBe('Bram');
    expect(res.ability).toBe('int');
  });

  test('reproducible under the seeded-dice opt-in', async () => {
    enableSeededDice('s');
    const a = resolveAssignedCheck(await makeParty(), { ability: 'str', tier: 'medium' }, 'Bram', 5);
    enableSeededDice('s');
    const b = resolveAssignedCheck(await makeParty(), { ability: 'str', tier: 'medium' }, 'Bram', 5);
    expect(a.roll.total).toBe(b.roll.total);
  });

  test('a downed named PC yields a synthetic auto-fail (no roll)', async () => {
    const party = await makeParty();
    party.member('Bram')!.hp = 0;
    const res = resolveAssignedCheck(party, { ability: 'str', tier: 'easy' }, 'Bram', 5);
    expect(res.who).toBe('Bram');
    expect(res.success).toBe(false);
    expect(res.roll.total).toBe(0);
  });

  test('an unknown name yields a placeholder auto-fail', async () => {
    const res = resolveAssignedCheck(await makeParty(), { ability: 'str', tier: 'easy' }, 'Nobody', 5);
    expect(res.who).toBe('—');
    expect(res.success).toBe(false);
  });
});

describe('resolvePartyCheck', () => {
  test('success iff at least half the living PCs pass', async () => {
    const party = await makeParty();
    const res = resolvePartyCheck(party, { ability: 'dex', tier: 'easy' }, 3);
    expect(res.perMember).toHaveLength(4);
    expect(res.passes + res.fails).toBe(4);
    expect(res.success).toBe(res.passes >= Math.ceil(4 / 2));
  });

  test('excludes downed PCs from the roll and the threshold', async () => {
    const party = await makeParty();
    party.members[0].hp = 0;
    party.members[1].hp = 0;
    const res = resolvePartyCheck(party, { ability: 'wis', tier: 'easy' }, 3);
    expect(res.perMember).toHaveLength(2);
    expect(res.success).toBe(res.passes >= 1);
  });
});

describe('resolveSkillChallenge', () => {
  test('stops at successesNeeded (full) — trivial DC, capable party', async () => {
    // Trivial (DC 8) with +CON clears 3 before 3 fails with overwhelming margin, but pin the
    // dice so the assertion is a guard, not a coin flip.
    enableSeededDice('chal-full');
    const res = resolveSkillChallenge(await makeParty(), {
      obstacles: Array.from({ length: 6 }, () => ({ ability: 'con' as const, tier: 'trivial' as Tier })),
      successesNeeded: 3,
      failuresAllowed: 3,
      partyLevel: 3,
    });
    expect(res.outcome).toBe('full');
    expect(res.successes).toBe(3);
    expect(res.steps.length).toBeLessThanOrEqual(6);
  });

  test('stops at failures > failuresAllowed (zero/partial) — impossible DC', async () => {
    enableSeededDice('chal-zero');
    const res = resolveSkillChallenge(await makeParty(), {
      obstacles: Array.from({ length: 8 }, () => ({ ability: 'str' as const, tier: 'brutal' as Tier })),
      successesNeeded: 4,
      failuresAllowed: 3,
      partyLevel: 1,
    });
    expect(['zero', 'partial']).toContain(res.outcome);
    expect(res.failures).toBe(4);
  });

  test('reproducible under the seeded-dice opt-in', async () => {
    const opts = {
      obstacles: [
        { skill: 'Arcana', tier: 'medium' as Tier },
        { ability: 'dex' as const, tier: 'medium' as Tier },
        { ability: 'wis' as const, tier: 'medium' as Tier },
      ],
      successesNeeded: 2,
      failuresAllowed: 3,
      partyLevel: 5,
    };
    enableSeededDice('chal-det');
    const a = resolveSkillChallenge(await makeParty(), opts);
    enableSeededDice('chal-det');
    const b = resolveSkillChallenge(await makeParty(), opts);
    expect(a).toEqual(b);
  });
});

test('TUNING difficulty ramp is level-keyed (sanity)', () => {
  expect(TUNING.DIFFICULTY_RAMP.easyMaxLevel).toBeLessThan(TUNING.DIFFICULTY_RAMP.mediumMaxLevel);
});
