import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import type { Character } from '../../src/engine/character';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
});
beforeEach(() => {
  resetRNG();
  resetDiceRng();
});

const base: Omit<PartyMemberChoice, 'species' | 'class' | 'background' | 'abilityScoreIncrease'> = {
  name: 'Test',
  skillProficiencies: ['Athletics', 'Perception'],
  classEquipmentChoice: 'A',
  backgroundEquipmentChoice: 'A',
};

/** A valid +2/+1 split drawn from whatever the background actually allows. */
async function eligibleAsi(background: string) {
  const bg = await srdFinders.findBackground(background);
  const abilities = (bg.benefits.find((b) => b.type === 'ability_score')?.desc ?? '')
    .split(',')
    .map((n) => n.trim().slice(0, 3).toLowerCase());
  return { [abilities[0]]: 2, [abilities[1]]: 1 };
}

async function buildOne(overrides: Partial<PartyMemberChoice>): Promise<Character> {
  const background = overrides.background ?? 'Soldier';
  const choice = {
    ...base,
    species: 'Human',
    class: 'Fighter',
    background,
    abilityScoreIncrease: await eligibleAsi(background),
    ...overrides,
  } as PartyMemberChoice;
  const scores = rollAndAssignAbilityScores('feat-test', 0, 0, {
    name: choice.class,
    saving_throws: [],
  }).scores;
  const party = await createParty([choice], [scores], srdFinders);
  return party.members[0];
}

describe('applyOriginFeat', () => {
  test('Soldier grants the Savage Attacker feat', async () => {
    const pc = await buildOne({ background: 'Soldier' });
    expect(pc.feats).toContain('Savage Attacker');
  });

  test('Farmer grants Tough: +2 max HP per level at creation', async () => {
    const pc = await buildOne({ background: 'Farmer' });
    expect(pc.feats).toContain('Tough');
    const conMod = Math.floor((pc.abilityScores.con - 10) / 2);
    // Human Fighter: d10 + CON mod + Tough's +2 at level 1 (no species HP trait).
    expect(pc.maxHP).toBe(10 + conMod + 2);
    expect(pc.hp).toBe(pc.maxHP);
  });

  test('Guard grants the Alert feat', async () => {
    const alert = await buildOne({ background: 'Guard' });
    expect(alert.feats).toContain('Alert');
    // The +PB-to-initiative wiring lives in GridEncounter's combatant construction, keyed on
    // `feats.includes('Alert')`.
  });

  test('Magic Initiate on a non-caster seeds a tiny loadout', async () => {
    const fighter = await buildOne({ background: 'Acolyte' }); // Magic Initiate (Cleric)
    expect(fighter.feats).toContain('Magic Initiate');
    expect(fighter.cantripsKnown).toHaveLength(2);
    expect(fighter.spellsPrepared).toHaveLength(1);
    expect(fighter.spellSlotsMax).toEqual([0, 1]);
    expect(fighter.spellSlotRecharge).toBe('longRest');
  });

  test('Magic Initiate on a full caster adds 2 cantrips + 1 spell but no extra slot', async () => {
    const cleric = await buildOne({
      class: 'Cleric',
      background: 'Acolyte',
      skillProficiencies: ['Insight', 'Religion'],
    });
    expect(cleric.feats).toContain('Magic Initiate');
    const plain = await buildOne({
      class: 'Cleric',
      background: 'Guard', // Alert, no spell grant
      skillProficiencies: ['Insight', 'Religion'],
    });
    // Acolyte's Magic Initiate adds exactly 2 cantrips + 1 prepared spell over the class table.
    expect(cleric.cantripsKnown).toHaveLength((plain.cantripsKnown ?? []).length + 2);
    expect(cleric.spellsPrepared).toHaveLength((plain.spellsPrepared ?? []).length + 1);
    // Slots stay the class-table amount — a caster casts the extra spell from what it has.
    expect(cleric.spellSlotsMax).toEqual(plain.spellSlotsMax);
  });

  test('Merchant grants Lucky: a Luck resource pool of proficiency bonus', async () => {
    const pc = await buildOne({ background: 'Merchant' });
    expect(pc.feats).toContain('Lucky');
    const luck = pc.getResource('Luck');
    expect(luck?.max).toBe(pc.proficiencyBonus);
    expect(luck?.recharge).toBe('longRest');
  });

  test("Hermit grants Healer: a Healer's Kit resource pool of proficiency bonus", async () => {
    const pc = await buildOne({ background: 'Hermit' });
    expect(pc.feats).toContain('Healer');
    const kit = pc.getResource("Healer's Kit");
    expect(kit?.max).toBe(pc.proficiencyBonus);
    expect(kit?.recharge).toBe('longRest');
  });

  test('Noble + Skilled: the three chosen skills land in proficiencies', async () => {
    const pc = await buildOne({
      background: 'Noble',
      originSkillChoices: ['Arcana', 'Nature', 'Survival'],
    });
    expect(pc.feats).toContain('Skilled');
    expect(pc.proficiencies).toEqual(expect.arrayContaining(['Arcana', 'Nature', 'Survival']));
  });

  test('Sailor + Tavern Brawler: an unarmed strike deals 1d4', async () => {
    const { resolvePrimaryWeapon } = await import('../../src/game/combat/weapons');
    const pc = await buildOne({ background: 'Sailor' });
    expect(pc.feats).toContain('Tavern Brawler');
    pc.inventory = []; // fight bare-handed
    expect(resolvePrimaryWeapon(pc).dice).toBe('1d4');
  });

  test('Magic Initiate honours explicit cantrip / spell / ability picks over the auto-picker', async () => {
    const fighter = await buildOne({
      background: 'Acolyte', // Magic Initiate (Cleric)
      magicInitiateCantrips: ['guidance', 'resistance'],
      magicInitiateLevel1Spell: 'bless',
      magicInitiateAbility: 'cha',
    });
    expect(fighter.cantripsKnown).toEqual(expect.arrayContaining(['guidance', 'resistance']));
    expect(fighter.cantripsKnown).toHaveLength(2);
    expect(fighter.spellsPrepared).toEqual(['bless']);
    // the chosen casting ability is recorded on a trait resolveSpell reads for non-class casters
    expect(
      fighter.traits.find((t) => t.spellcastingAbility)?.spellcastingAbility,
    ).toBe('cha');
  });

  test('Magic Initiate without picks still falls back to the auto-picker (old saves)', async () => {
    const fighter = await buildOne({ background: 'Acolyte' });
    expect(fighter.cantripsKnown).toHaveLength(2);
    expect(fighter.spellsPrepared).toHaveLength(1);
  });
});

describe('applyVersatileFeat (Human Versatile)', () => {
  test("adds the chosen feat alongside the background's and applies its mechanics", async () => {
    const pc = await buildOne({ species: 'Human', background: 'Soldier', versatileFeat: 'Tough' });
    expect(pc.feats).toEqual(expect.arrayContaining(['Savage Attacker', 'Tough']));
    const conMod = Math.floor((pc.abilityScores.con - 10) / 2);
    expect(pc.maxHP).toBe(10 + conMod + 2); // Tough's +2 at level 1
  });

  test('no versatileFeat on the choice -> nothing extra', async () => {
    const pc = await buildOne({ species: 'Human', background: 'Guard' }); // Guard grants Alert
    expect(pc.feats).toEqual(['Alert']);
  });

  test('is idempotent when it duplicates the background feat', async () => {
    const pc = await buildOne({
      species: 'Human',
      background: 'Farmer', // grants Tough
      versatileFeat: 'Tough',
    });
    expect(pc.feats.filter((f) => f === 'Tough')).toHaveLength(1);
    const conMod = Math.floor((pc.abilityScores.con - 10) / 2);
    expect(pc.maxHP).toBe(10 + conMod + 2); // applied once, not twice
  });

  test('Versatile → Crafter records the 3 chosen Artisan\'s Tools as proficiencies', async () => {
    const pc = await buildOne({
      species: 'Human',
      background: 'Guard', // Alert
      versatileFeat: 'Crafter',
      featToolChoices: ["Smith's Tools", "Tinker's Tools", "Mason's Tools"],
    });
    expect(pc.feats).toEqual(expect.arrayContaining(['Alert', 'Crafter']));
    expect(pc.proficiencies).toEqual(
      expect.arrayContaining(["Smith's Tools", "Tinker's Tools", "Mason's Tools"]),
    );
  });

  test('Versatile → Magic Initiate uses the picked list + spells', async () => {
    const pc = await buildOne({
      species: 'Human',
      background: 'Guard', // Alert (no spell grant)
      versatileFeat: 'Magic Initiate',
      versatileMagicList: 'Wizard',
      magicInitiateCantrips: ['fire-bolt', 'light'],
      magicInitiateLevel1Spell: 'magic-missile',
      magicInitiateAbility: 'int',
    });
    expect(pc.feats).toEqual(expect.arrayContaining(['Alert', 'Magic Initiate']));
    expect(pc.cantripsKnown).toEqual(expect.arrayContaining(['fire-bolt', 'light']));
    expect(pc.spellsPrepared).toEqual(['magic-missile']);
    expect(pc.spellSlotsMax).toEqual([0, 1]); // non-caster gets the one free slot
  });
});
