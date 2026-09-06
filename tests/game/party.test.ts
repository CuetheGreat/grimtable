import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import {
  createParty,
  hydrateMember,
  type PartyMemberChoice,
} from '../../src/game/progression/createParty';
import { Party } from '../../src/game/party/Party';
import { resolveLevelUp } from '../../src/engine/characterBuilder';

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
    armor: 'Chain Mail',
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
    background: 'Acolyte', // eligible: Int/Wis/Cha
    skillProficiencies: ['Insight', 'Religion'],
    abilityScoreIncrease: { wis: 2, cha: 1 },
    armor: 'Scale Mail',
    shield: true,
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
];

async function makeParty(): Promise<Party> {
  const scores = CHOICES.map(
    (c, i) =>
      rollAndAssignAbilityScores('party-seed', i, 0, {
        name: c.class,
        // The real class record's saving_throws would come from SRD; the priority table is keyed
        // by name so the empty list is only the fallback path, unused here.
        saving_throws: [],
      }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 25 });
}

describe('createParty', () => {
  test('builds four distinct SRD Characters', async () => {
    const party = await makeParty();
    expect(party.members).toHaveLength(4);
    expect(party.members.map((m) => m.name)).toEqual(['Bram', 'Sable', 'Wren', 'Piety']);
    expect(party.members.map((m) => m.characterClass)).toEqual([
      'Fighter',
      'Rogue',
      'Wizard',
      'Cleric',
    ]);
    expect(party.members.every((m) => m.isPlayerCharacter)).toBe(true);
    expect(party.members.every((m) => m.level === 1)).toBe(true);
    expect(party.members.every((m) => m.maxHP > 0 && m.hp === m.maxHP)).toBe(true);
  });

  test('sheets expose the derived 5e numbers', async () => {
    const party = await makeParty();
    const wren = party.member('Wren')!;
    expect(wren.proficiencyBonus).toBe(2);
    expect(wren.savingThrowProficiencies).toEqual(expect.arrayContaining(['int', 'wis']));
    expect(wren.speed).toBe(30);
    expect(wren.abilityModifier('int')).toBe(Math.floor((wren.abilityScores.int - 10) / 2));

    const piety = party.member('Piety')!;
    // Scale Mail (14, cap +2) + Shield (+2).
    expect(piety.effectiveAC()).toBe(16 + Math.min(2, piety.abilityModifier('dex')));
  });

  test('mismatched array lengths throw', async () => {
    await expect(createParty(CHOICES, [], srdFinders)).rejects.toThrow(/same length/);
  });

  test('rejects an empty party and duplicate / blank member names', async () => {
    await expect(createParty([], [], srdFinders)).rejects.toThrow(/at least one member/);

    const two = [CHOICES[0], { ...CHOICES[1], name: CHOICES[0].name }];
    const scores = two.map(
      () =>
        CHOICES[0].abilityScoreIncrease &&
        rollAndAssignAbilityScores('x', 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    );
    await expect(createParty(two, scores, srdFinders)).rejects.toThrow(/unique/);

    const blank = [{ ...CHOICES[0], name: '  ' }];
    await expect(createParty(blank, [scores[0]], srdFinders)).rejects.toThrow(/non-empty name/);
  });

  test('Musician (origin feat): a long rest hands Heroic Inspiration to PB allies', async () => {
    // Lyra (Musician) + two non-Human allies, so Resourceful doesn't muddy the count.
    const choices: PartyMemberChoice[] = [
      {
        ...CHOICES[0],
        name: 'Lyra',
        background: 'Entertainer', // → Musician
        abilityScoreIncrease: { str: 2, dex: 1 },
      },
      { ...CHOICES[1] }, // Sable, Elf Rogue
      { ...CHOICES[3] }, // Piety, Halfling Cleric
    ];
    const scores = choices.map(
      (c, i) =>
        rollAndAssignAbilityScores('mus', i, 0, { name: c.class, saving_throws: [] }).scores,
    );
    const party = await createParty(choices, scores, srdFinders);
    const lyra = party.member('Lyra')!;
    expect(lyra.feats).toContain('Musician');
    party.members.forEach((m) => (m.hasInspiration = false));
    party.longRestAll();
    const others = party.members.filter((m) => m !== lyra);
    expect(others.filter((m) => m.hasInspiration).length).toBe(
      Math.min(lyra.proficiencyBonus, others.length),
    );
  });

  test('hydrateMember returns a live, fully-hydrated Character with its own starting coins', async () => {
    const scores = rollAndAssignAbilityScores('hm', 0, 0, {
      name: 'Fighter',
      saving_throws: [],
    }).scores;
    const c = await hydrateMember(CHOICES[0], scores, srdFinders);
    expect(c.characterClass).toBe('Fighter');
    expect(c.maxHP).toBeGreaterThan(0);
    expect(c.effectiveAC()).toBeGreaterThan(0);
    expect(c.feats).toContain('Savage Attacker'); // Soldier origin feat applied
    expect(c.gold).toBe(18); // Fighter A (4) + Soldier A (14), not yet pooled
  });

  test('folds each PC starting gold into the shared purse and zeroes personal pouches', async () => {
    const scores = CHOICES.map(
      (c, i) =>
        rollAndAssignAbilityScores('gold-seed', i, 0, { name: c.class, saving_throws: [] }).scores,
    );
    const party = await createParty(CHOICES, scores, srdFinders, { gold: 25 });
    // 25 stipend + parsed coins from four option-A picks (Fighter 4 + Soldier 14 + Rogue 8 +
    // Criminal 10 + Wizard 5 + Sage 8 + Cleric 7 + Acolyte 8).
    expect(party.gold).toBe(95);
    expect(party.members.every((m) => m.gold === 0)).toBe(true);
    expect(party.members.every((m) => !m.inventory.some((i) => /\bGP\b/i.test(i.name)))).toBe(true);
  });
});

describe('Fighting Style selection (createPartyMember → featureState)', () => {
  test('a chosen Fighting Style is threaded onto the character', async () => {
    const scores = rollAndAssignAbilityScores('style-gwf', 0, 0, {
      name: 'Fighter',
      saving_throws: [],
    }).scores;
    const choice: PartyMemberChoice = { ...CHOICES[0], fightingStyle: 'great-weapon' };
    const c = await hydrateMember(choice, scores, srdFinders);
    expect((c.featureState as { fightingStyle?: string }).fightingStyle).toBe('great-weapon');
  });

  test('reachable on Paladin and Ranger too, not just Fighter', async () => {
    const paladinScores = rollAndAssignAbilityScores('style-paladin', 0, 0, {
      name: 'Paladin',
      saving_throws: [],
    }).scores;
    const paladinChoice: PartyMemberChoice = {
      ...CHOICES[0],
      class: 'Paladin',
      skillProficiencies: ['Athletics', 'Religion'],
      fightingStyle: 'dueling',
    };
    const paladin = await hydrateMember(paladinChoice, paladinScores, srdFinders);
    expect((paladin.featureState as { fightingStyle?: string }).fightingStyle).toBe('dueling');

    const rangerScores = rollAndAssignAbilityScores('style-ranger', 0, 0, {
      name: 'Ranger',
      saving_throws: [],
    }).scores;
    const rangerChoice: PartyMemberChoice = {
      ...CHOICES[0],
      class: 'Ranger',
      skillProficiencies: ['Athletics', 'Perception', 'Stealth'],
      fightingStyle: 'defense',
    };
    const ranger = await hydrateMember(rangerChoice, rangerScores, srdFinders);
    expect((ranger.featureState as { fightingStyle?: string }).fightingStyle).toBe('defense');
  });

  test('no Fighting Style chosen falls back to the existing hardcoded default', async () => {
    const scores = rollAndAssignAbilityScores('style-none', 0, 0, {
      name: 'Fighter',
      saving_throws: [],
    }).scores;
    const c = await hydrateMember(CHOICES[0], scores, srdFinders); // CHOICES[0] has no fightingStyle
    expect((c.featureState as { fightingStyle?: string }).fightingStyle).toBe('defense');
  });

  test('a Fighting Style choice on a non-Fighter/Paladin/Ranger class is ignored', async () => {
    const scores = rollAndAssignAbilityScores('style-wizard', 0, 0, {
      name: 'Wizard',
      saving_throws: [],
    }).scores;
    const choice: PartyMemberChoice = {
      ...CHOICES[2],
      fightingStyle: 'great-weapon' as PartyMemberChoice['fightingStyle'],
    };
    const c = await hydrateMember(choice, scores, srdFinders);
    expect((c.featureState as { fightingStyle?: string }).fightingStyle).toBeUndefined();
  });

  test('the picked style survives a level-up', async () => {
    const scores = rollAndAssignAbilityScores('style-levelup', 0, 0, {
      name: 'Fighter',
      saving_throws: [],
    }).scores;
    const choice: PartyMemberChoice = { ...CHOICES[0], fightingStyle: 'great-weapon' };
    const c = await hydrateMember(choice, scores, srdFinders);
    await resolveLevelUp(c, { roll: false }, srdFinders);
    expect((c.featureState as { fightingStyle?: string }).fightingStyle).toBe('great-weapon');
  });
});

describe('Party', () => {
  test('shared gold pool', async () => {
    const party = await makeParty();
    // 25 stipend + each PC's parsed starting coins from their equipment option.
    const start = party.gold;
    expect(start).toBeGreaterThan(25);
    expect(party.spendGold(10)).toBe(true);
    expect(party.gold).toBe(start - 10);
    expect(party.spendGold(start * 10)).toBe(false);
    party.addGold(5);
    expect(party.gold).toBe(start - 5);
  });

  test('isWiped only when every member is down; isDead needs all dead', async () => {
    const party = await makeParty();
    expect(party.isWiped()).toBe(false);
    for (const m of party.members) m.takeDamage(m.maxHP); // to exactly 0 — downed, not instakilled
    expect(party.isWiped()).toBe(true);
    expect(party.isDead()).toBe(false); // unconscious, not dead
    for (const m of party.members) m.deathSaveFailures = 3;
    expect(party.isDead()).toBe(true);
  });

  test('round-trips through toJSON/fromJSON with methods intact', async () => {
    const party = await makeParty();
    party.spendGold(5);
    const restored = Party.fromJSON(JSON.parse(JSON.stringify(party.toJSON())));
    expect(restored.gold).toBe(party.gold);
    expect(restored.members.map((m) => m.name)).toEqual(['Bram', 'Sable', 'Wren', 'Piety']);
    expect(restored.member('Bram')!.effectiveAC()).toBe(party.member('Bram')!.effectiveAC());
    restored.longRestAll();
    expect(restored.members.every((m) => m.hp === m.maxHP)).toBe(true);
  });
});
