/** The player's second half of the turn, bosses that act between turns, and elite modifiers. */
import { describe, test, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { Monster, type MonsterOptions } from '../../src/game/combat/Monster';
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import { blankBattlefield } from '../../src/game/combat/battlefield';
import { CombatSession, type CombatOptions } from '../../src/game/combat/CombatSession';
import { ELITE_AFFIXES } from '../../src/game/combat/eliteAffixes';
import { applyClassFeatures } from '../../src/game/progression/classFeatures';
import { Character } from '../../src/engine/character';
import { Party } from '../../src/game/party/Party';
import { resetDiceRng, setDiceRng } from '../../src/engine/dice';

beforeAll(() => __setMonsterFetch(srdFsFetch));
afterAll(() => __setMonsterFetch(null));
afterEach(() => resetDiceRng());

function hero(cls: string, name = cls, level = 5): Character {
  const c = new Character({
    name,
    characterClass: cls,
    level,
    hp: 60,
    maxHP: 60,
    ac: 15,
    abilityScores: { str: 18, dex: 30, con: 14, int: 10, wis: 10, cha: 10 },
  });
  applyClassFeatures(c);
  return c;
}

/** Heroes down column 5, one foe beside the first of them. */
async function fight(
  heroes: Character[],
  slug = 'ogre',
  mopts: MonsterOptions = {},
  opts: CombatOptions = {},
  board = blankBattlefield(),
) {
  const foe = new Monster((await loadStatBlock(slug)) as SrdStatBlock, {
    instanceLabel: 'Foe',
    ...mopts,
  });
  setDiceRng(() => 0.5); // and with DEX 30, the heroes always go first
  const enc = new GridEncounter({
    party: new Party({ members: heroes }),
    monsters: [foe],
    battlefield: board,
    partyStart: Object.fromEntries(heroes.map((h, i) => [h.name, { x: 5, y: 5 + i }])),
    monsterStart: { [foe.name]: { x: 6, y: 5 } },
  });
  // Party copies its members, so tests must look at the copies.
  return { session: new CombatSession(enc, opts), foe, enc, pc: enc.party.members[0] };
}
const kinds = (s: CombatSession) => s.choices().map((c) => c.kind);
const pick = (s: CombatSession, kind: string, where: (c: never) => boolean = () => true) =>
  s.choices().find((c) => c.kind === kind && where(c as never))!;

describe('action economy', () => {
  test('a bonus action leaves the action alone and can only be spent once', async () => {
    const { session } = await fight([hero('Rogue')]);
    session.act(pick(session, 'dash', (c: { bonus?: boolean }) => !!c.bonus));
    expect(session.turnState()).toMatchObject({ hasActed: false, bonusUsed: true });
    expect(kinds(session)).toContain('attack');
    expect(session.choices().some((c) => c.bonus)).toBe(false);
  });

  test('Action Surge appears once the action is spent, and works once a turn', async () => {
    const { session } = await fight([hero('Fighter')]);
    expect(kinds(session)).not.toContain('actionSurge');
    session.act(pick(session, 'dodge'));
    expect(kinds(session)).not.toContain('attack');
    session.act(pick(session, 'actionSurge'));
    expect(kinds(session)).toContain('attack');
    session.act(pick(session, 'dodge'));
    expect(kinds(session)).not.toContain('actionSurge');
  });

  test('a potion heals, leaves the pack, and is free once with a Quick-Draw Belt', async () => {
    const h = hero('Rogue');
    h.hp = 10;
    h.addItem({ name: 'Potion of Healing' });
    h.addItem({ name: 'Potion of Healing' });
    const { session, pc } = await fight([h], 'ogre', {}, { heirlooms: ['quick-draw'] });
    const [heal] = session.act(pick(session, 'potion'));
    expect(pc.hp).toBe(18); // 2d4+2 with every die a 3
    expect(heal).toMatchObject({ who: 'Rogue', total: 8, effect: 'Potion of Healing (+8 HP)' });
    expect(session.turnState().bonusUsed).toBe(false);
    session.act(pick(session, 'potion'));
    expect(session.turnState().bonusUsed).toBe(true);
    expect(pc.inventory.some((i) => i.name === 'Potion of Healing')).toBe(false);
  });

  test('a shove moves the target 5 ft, into whatever is behind it', async () => {
    const board = blankBattlefield();
    board.hazards = [{ kind: 'spikePit', squares: [{ x: 7, y: 5 }], act: 3 } as never];
    const { session, foe, enc } = await fight([hero('Fighter')], 'goblin', {}, {}, board);
    setDiceRng(() => 0); // the save fails
    const shove = pick(session, 'shove', (c: { push: boolean }) => c.push);
    expect((shove as { preview?: string }).preview).toMatch(/spike pit/);
    const hp = foe.hp;
    session.act(shove);
    expect(enc.posOf('Foe')).toEqual({ x: 7, y: 5 });
    expect(foe.hp).toBeLessThan(hp);
  });
});

describe('bosses and elites', () => {
  test('a boss acts between turns and enrages at half hit points', async () => {
    const { session, foe } = await fight([hero('Fighter', 'A'), hero('Fighter', 'B')], 'ogre', {
      boss: true,
    });
    expect(session.foeTraits(foe)[0]).toMatch(/Enrages at half/);
    session.endTurn();
    const notes = () => session.log.ofKind('note').map((n) => n.text);
    expect(notes()).toContain('strikes out of turn');
    foe.hp = 1 + Math.floor(foe.maxHp / 4);
    session.act(pick(session, 'dodge'));
    expect(notes().filter((t) => /enraged/.test(t))).toHaveLength(1);
    expect(session.foeTraits(foe)[0]).toMatch(/^Enraged/);
    session.act(pick(session, 'endTurn'));
    expect(notes().filter((t) => /enraged/.test(t))).toHaveLength(1);
  });

  test('a Volatile elite hurts whoever stands beside it when it dies', async () => {
    const affix = ELITE_AFFIXES.find((a) => a.id === 'volatile')!;
    const { session, foe, pc } = await fight([hero('Fighter')], 'goblin', { affix });
    expect(foe.name).toBe('Volatile Foe');
    foe.hp = 1;
    setDiceRng(() => 0.94); // hits, and fails nothing by accident
    session.act(pick(session, 'attack'));
    expect(foe.isDown()).toBe(true);
    const order = session.log.events.map((e) => (e.kind === 'cast' ? e.name : e.kind));
    expect(order.indexOf('attack')).toBeLessThan(order.indexOf('defeated'));
    expect(order).toContain('Death burst');
    expect(pc.hp).toBeLessThan(60);
  });
});

describe('monsters that would not fit', () => {
  test('a Huge creature squeezes through the 2-wide gap a board guarantees', async () => {
    const board = blankBattlefield();
    for (let y = 0; y < board.height; y++) {
      if (y !== 6 && y !== 7) board.wall[y * board.width + 10] = true;
    }
    const giant = new Monster((await loadStatBlock('hill-giant')) as SrdStatBlock, {
      instanceLabel: 'Giant',
    });
    expect(giant.footprint).toBe(3);
    const enc = new GridEncounter({
      party: new Party({ members: [hero('Fighter')] }),
      monsters: [giant],
      battlefield: board,
      partyStart: { Fighter: { x: 3, y: 1 } },
      monsterStart: { Giant: { x: 12, y: 10 } },
    });
    for (let i = 0; i < 12; i++) enc.setPos('Giant', enc.stepToward('Giant', { x: 3, y: 1 }).end);
    expect(enc.isAdjacent('Giant', 'Fighter')).toBe(true);
  });
});
