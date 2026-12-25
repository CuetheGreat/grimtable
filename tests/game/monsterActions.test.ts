/** The SRD prose parser, and the save-based attacks it feeds. */
import { describe, test, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import {
  parseArea,
  parseExtraDamage,
  parseRider,
  parseSpecials,
  parseTraits,
} from '../../src/game/combat/monsterActions';
import { Monster } from '../../src/game/combat/Monster';
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import { planSpecial, repeatSaves, resolveSaveEffect } from '../../src/game/combat/resolveSpecial';
import { CombatLog } from '../../src/game/combat/events';
import { Character } from '../../src/engine/character';
import { Party } from '../../src/game/party/Party';
import { resetDiceRng, setDiceRng } from '../../src/engine/dice';

beforeAll(() => __setMonsterFetch(srdFsFetch));
afterAll(() => __setMonsterFetch(null));
afterEach(() => resetDiceRng());

const block = async (slug: string) => (await loadStatBlock(slug)) as SrdStatBlock;
const pc = (name: string) =>
  new Character({
    name,
    characterClass: 'Fighter',
    level: 5,
    hp: 60,
    maxHP: 60,
    ac: 15,
    abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  });

describe('reading a stat block', () => {
  test('a dragon gets a recharging cone with a save, dice and half damage', async () => {
    const breath = parseSpecials(await block('young-red-dragon')).find((s) => s.rechargeOn);
    expect(breath).toMatchObject({
      ability: 'dex',
      template: { shape: 'cone' },
      rechargeOn: 5,
      half: true,
      damageType: 'fire',
    });
    expect(breath!.dc).toBeGreaterThan(10);
    expect(breath!.dice).toMatch(/^\d+d6/);
  });

  test('a ghoul claw carries a paralysis save; a wolf bite knocks prone', async () => {
    const claws = (await block('ghoul')).actions!.find((a) => a.name === 'Claws')!;
    expect(parseRider(claws.desc!)).toMatchObject({ ability: 'con', dc: 10, condition: 'Paralyzed' });
    const bite = (await block('wolf')).actions!.find((a) => a.name === 'Bite')!;
    expect(parseRider(bite.desc!)).toMatchObject({ ability: 'str', condition: 'Prone' });
  });

  test('traits, extra damage and areas', async () => {
    expect(parseTraits(await block('wolf')).packTactics).toBe(true);
    expect(parseTraits(await block('troll')).regeneration).toBe(10);
    expect(parseTraits(await block('goblin'))).toMatchObject({
      packTactics: false,
      regeneration: 0,
      legendaryResistances: 0,
    });
    expect(parseExtraDamage('Hit: 9 (2d6 + 2) piercing damage plus 7 (2d6) fire damage.')).toEqual([
      { dice: '2d6', type: 'fire' },
    ]);
    expect(parseArea('exhales fire in a 30-foot cone')).toEqual({ shape: 'cone', lengthFt: 30 });
    expect(parseArea('one creature it can see')).toBeUndefined();
  });

  test('a 10-foot reach is melee, not a ranged attack', async () => {
    const giant = new Monster(await block('ogre'));
    expect(giant.attackProfiles().find((p) => /club/i.test(p.name))!.ranged).toBe(false);
    const reach = new Monster(await block('young-red-dragon'))
      .attackProfiles()
      .find((p) => p.rangeFeet[0] === 10);
    expect(reach?.ranged).toBe(false);
  });
});

describe('using a special', () => {
  async function dragonFight() {
    const party = new Party({ members: [pc('A'), pc('B')] });
    const dragon = new Monster(await block('young-red-dragon'), { instanceLabel: 'Dragon' });
    const enc = new GridEncounter({
      party,
      monsters: [dragon],
      partyStart: { A: { x: 5, y: 6 }, B: { x: 5, y: 7 } },
      monsterStart: { Dragon: { x: 8, y: 6 } },
    });
    return { party, dragon, enc };
  }

  test('the plan is announced, spent on use, and comes back on a recharge', async () => {
    const { dragon, enc } = await dragonFight();
    const plan = planSpecial(enc, 'Dragon', false)!;
    expect(plan.targetIds.sort()).toEqual(['A', 'B']);
    expect(plan.zone.length).toBeGreaterThan(0);
    dragon.useSpecial(plan.special);
    expect(planSpecial(enc, 'Dragon', false)).toBeNull();
    dragon.rechargeSpecials(true);
    expect(planSpecial(enc, 'Dragon', false)).not.toBeNull();
  });

  test('a made save halves; an inflicted condition ends on a repeat save', async () => {
    const { party, enc } = await dragonFight();
    const log = new CombatLog();
    const effect = { ability: 'dex' as const, dc: 12, dice: '4d6', half: true };
    setDiceRng(() => 0.999); // save made, every die a 6
    resolveSaveEffect(enc, 'A', effect, 'Test', log, { scale: 1 });
    expect(party.member('A')!.hp).toBe(60 - 12);
    setDiceRng(() => 0); // save failed, every die a 1
    // CON: a paralysed creature fails every STR and DEX save outright.
    const hold = { ...effect, ability: 'con' as const, condition: 'Paralyzed' };
    resolveSaveEffect(enc, 'B', hold, 'Test', log, { scale: 1 });
    expect(party.member('B')!.hp).toBe(60 - 4);
    expect(party.member('B')!.hasCondition('Paralyzed')).toBe(true);
    repeatSaves(enc, 'B', log);
    expect(party.member('B')!.hasCondition('Paralyzed')).toBe(true);
    setDiceRng(() => 0.999);
    repeatSaves(enc, 'B', log);
    expect(party.member('B')!.hasCondition('Paralyzed')).toBe(false);
  });
});
