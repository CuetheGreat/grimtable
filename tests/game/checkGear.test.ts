import { describe, test, expect, afterEach } from 'vitest';
import { Character, type AbilityScores } from '../../src/engine/character';
import { Party } from '../../src/game/party/Party';
import { resolveSoloCheck, taggedGearFor } from '../../src/game/rooms/skillCheck';
import { enableSeededDice, disableSeededDice } from '../helpers/seededDice';

afterEach(disableSeededDice);

const SCORES: AbilityScores = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

function pc(name: string): Character {
  return new Character({ name, abilityScores: { ...SCORES }, maxHP: 20, ac: 12 });
}

describe('taggedGearFor', () => {
  test('sums checkTagBonus and ORs checkTagAdvantage across matching equipped items', () => {
    const c = pc('Eagle');
    c.addItem({ name: 'Eyes of the Eagle', slot: 'accessory', equipped: true, checkTags: ['perception'], checkTagBonus: 3 });
    c.addItem({ name: 'Lantern of Revealing', slot: 'accessory', equipped: true, checkTags: ['perception', 'light'], checkTagAdvantage: true });
    const g = taggedGearFor(c, ['perception']);
    expect(g.bonus).toBe(3);
    expect(g.advantage).toBe(true);
  });

  test('ignores non-matching tags and unequipped items', () => {
    const c = pc('Nope');
    c.addItem({ name: 'Eyes of the Eagle', slot: 'accessory', equipped: true, checkTags: ['perception'], checkTagBonus: 3 });
    c.addItem({ name: 'Gauntlets of Ogre Power', slot: 'accessory', equipped: false, checkTags: ['might'], checkTagBonus: 3 });
    expect(taggedGearFor(c, ['might'])).toEqual({ bonus: 0, advantage: false });
    expect(taggedGearFor(c, undefined)).toEqual({ bonus: 0, advantage: false });
  });
});

describe('tagged gear reaches resolveSoloCheck', () => {
  test('a flat checkTagBonus raises the rolled total when the obstacle carries the tag', () => {
    // enableSeededDice restarts the stream at position 0 on every call, so both resolves draw
    // the identical d20 face — the total delta is purely the gear bonus.
    const bare = new Party({ members: [pc('A').toJSON()] });
    const geared = new Party({ members: [pc('A').toJSON()] });
    geared.members[0].addItem({
      name: 'Gauntlets of Ogre Power',
      slot: 'accessory',
      equipped: true,
      checkTags: ['might'],
      checkTagBonus: 3,
    });
    enableSeededDice('s');
    const a = resolveSoloCheck(bare, { ability: 'str', tier: 'easy', tags: ['might'] }, 5);
    enableSeededDice('s');
    const b = resolveSoloCheck(geared, { ability: 'str', tier: 'easy', tags: ['might'] }, 5);
    expect(b.roll.total - a.roll.total).toBe(3);
  });

  test('a plain abilityCheckBonus item applies with no tags on the spec', () => {
    const geared = new Party({ members: [pc('A').toJSON()] });
    geared.members[0].addItem({
      name: 'Stone of Good Luck',
      slot: 'accessory',
      equipped: true,
      abilityCheckBonus: 1,
    });
    const bare = new Party({ members: [pc('A').toJSON()] });
    enableSeededDice('s2');
    const a = resolveSoloCheck(bare, { ability: 'wis', tier: 'easy' }, 5);
    enableSeededDice('s2');
    const b = resolveSoloCheck(geared, { ability: 'wis', tier: 'easy' }, 5);
    expect(b.roll.total - a.roll.total).toBe(1);
  });
});
