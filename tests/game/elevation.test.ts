/** Height on the board: climbing, falling, high ground, reach and sight. Steps are 5 ft. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { installSrdShims, removeSrdShims, scenario } from '../helpers/combatScenario';
import { loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { Character } from '../../src/engine/character';
import { resetDiceRng, setDiceRng } from '../../src/engine/dice';
import { blankBattlefield, type Battlefield } from '../../src/game/combat/battlefield';
import { CombatSession } from '../../src/game/combat/CombatSession';
import { CombatLog } from '../../src/game/combat/events';
import type { Coord } from '../../src/game/combat/grid';
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import { Monster } from '../../src/game/combat/Monster';
import { resolvePcAttack } from '../../src/game/combat/resolveAttack';
import { Party } from '../../src/game/party/Party';

beforeAll(installSrdShims);
afterAll(removeSrdShims);
afterEach(() => resetDiceRng());

/** A board whose ground height depends only on the column. */
function board(heightOf: (x: number) => number): Battlefield {
  const bf = blankBattlefield();
  bf.elevation = Int8Array.from({ length: bf.width * bf.height }, (_, i) => heightOf(i % bf.width));
  return bf;
}

async function setup(bf: Battlefield, hero: Coord, foe: Coord, slug = 'goblin') {
  setDiceRng(() => 0.5); // with DEX 30, the hero always goes first
  const pc = new Character({
    name: 'Bram',
    characterClass: 'Fighter',
    level: 5,
    hp: 60,
    maxHP: 60,
    ac: 15,
    abilityScores: { str: 18, dex: 30, con: 14, int: 10, wis: 10, cha: 10 },
  });
  const mon = new Monster((await loadStatBlock(slug)) as SrdStatBlock, { instanceLabel: 'Foe' });
  const enc = new GridEncounter({
    party: new Party({ members: [pc] }),
    monsters: [mon],
    battlefield: bf,
    partyStart: { Bram: hero },
    monsterStart: { Foe: foe },
  });
  return { enc, mon };
}
const FAR = { x: 18, y: 12 };

describe('climbing', () => {
  const cost = async (from: number, to: number, slug?: string) => {
    const at = { x: 5, y: 5 };
    const bf = board((x) => (x < 6 ? from : to));
    const { enc } = await setup(bf, slug ? FAR : at, slug ? at : FAR, slug);
    return enc.reachableSquares(slug ? 'Foe' : 'Bram', 60).get('6,5')?.costFt;
  };

  test('each step up costs 5 ft more; one step down is free, a deeper climb down is not', async () => {
    expect(await cost(0, 0)).toBe(5);
    expect(await cost(0, 1)).toBe(10);
    expect(await cost(0, 3)).toBe(20);
    expect(await cost(1, 0)).toBe(5);
    expect(await cost(2, 0)).toBe(15);
  });

  test('climbers and flyers ignore it', async () => {
    expect(await cost(0, 3, 'giant-spider')).toBe(5);
    expect(await cost(0, 3, 'giant-eagle')).toBe(5);
  });

  test('a move is charged for the climb and climbing down never hurts', async () => {
    const { enc } = await setup(
      board((x) => (x < 6 ? 2 : 0)),
      { x: 5, y: 5 },
      FAR,
    );
    const session = new CombatSession(enc);
    session.act({ kind: 'moveTo', dest: { x: 6, y: 5 }, path: [], label: '' });
    expect(enc.posOf('Bram')).toEqual({ x: 6, y: 5 });
    expect(session.turnState().feetLeft).toBe(enc.moveBudgetFt('Bram') - 15);
    expect(enc.party.members[0].hp).toBe(60);
  });
});

describe('reach', () => {
  test('height counts as distance, and a bigger body reaches higher', async () => {
    const up = (n: number) => board((x) => (x < 6 ? n : 0));
    const small = async (n: number) => (await setup(up(n), { x: 5, y: 5 }, { x: 6, y: 5 })).enc;
    expect((await small(1)).isAdjacent('Bram', 'Foe')).toBe(true);
    expect((await small(2)).isAdjacent('Bram', 'Foe')).toBe(false);
    expect((await small(2)).feetBetween('Bram', 'Foe')).toBe(10);
    const { enc } = await setup(up(2), { x: 5, y: 5 }, { x: 6, y: 5 }, 'ogre');
    expect(enc.isAdjacent('Bram', 'Foe')).toBe(true);
  });

  test('a foe under a ledge climbs to its target instead of waiting below', async () => {
    const { enc } = await setup(
      board((x) => (x < 6 ? 2 : 0)),
      { x: 5, y: 5 },
      { x: 6, y: 5 },
    );
    enc.setPos('Foe', enc.stepToward('Foe', enc.posOf('Bram')).end);
    expect(enc.isAdjacent('Foe', 'Bram')).toBe(true);
    expect(enc.groundOf('Foe')).toBe(2);
  });

  test('stepping off a ledge out of reach provokes', async () => {
    const { enc } = await setup(
      board((x) => (x < 6 ? 2 : 0)),
      { x: 5, y: 5 },
      { x: 5, y: 6 },
    );
    const path = [
      { x: 5, y: 5 },
      { x: 6, y: 5 },
    ];
    expect(enc.provokedAlong('Bram', path)[0].provokedBy).toEqual(['Foe']);
  });
});

describe('sight and cover', () => {
  const between = async (heightOf: (x: number) => number, foeX = 11) => {
    const { enc } = await setup(board(heightOf), { x: 5, y: 5 }, { x: foeX, y: 5 });
    const both = [enc.lineOfSight('Bram', 'Foe'), enc.lineOfSight('Foe', 'Bram')];
    expect(both[0]).toBe(both[1]);
    return both[0] ? enc.coverBetween('Bram', 'Foe') : 'hidden';
  };

  test('flat ground gives none, a 5 ft ridge is a low wall, a 10 ft ridge hides', async () => {
    expect(await between(() => 0)).toBe('none');
    expect(await between(() => 3)).toBe('none');
    expect(await between((x) => (x === 8 ? 1 : 0))).not.toMatch(/none|hidden/);
    expect(await between((x) => (x === 8 ? 2 : 0))).toBe('hidden');
  });

  test('from the edge of a ledge you see down; from the back of it you do not', async () => {
    expect(await between((x) => (x <= 5 ? 2 : 0))).toBe('none');
    expect(await between((x) => (x <= 9 ? 3 : 0))).toBe('hidden');
  });
});

describe('high ground', () => {
  test('is +2 to hit whoever is below, and nothing the other way', async () => {
    const total = async (mine: number, theirs: number) => {
      const { enc } = await setup(
        board((x) => (x < 6 ? mine : theirs)),
        { x: 5, y: 5 },
        { x: 6, y: 5 },
      );
      const log = new CombatLog();
      resolvePcAttack(enc, 'Bram', 'Foe', log);
      return log.ofKind('attack')[0].total;
    };
    const level = await total(0, 0);
    expect(await total(1, 0)).toBe(level + 2);
    expect(await total(0, 1)).toBe(level);
  });
});

describe('falling', () => {
  const shove = async (mine: number, theirs: number, slug = 'ogre', pit = false) => {
    const bf = board((x) => (x < 8 ? mine : theirs));
    if (pit) bf.hazards = [{ squares: [{ x: 8, y: 5 }], kind: 'briar', act: 1 }];
    const { enc, mon } = await setup(bf, { x: 5, y: 5 }, { x: 6, y: 5 }, slug);
    if (mon.footprint === 1) enc.setPos('Bram', { x: 6, y: 5 });
    if (mon.footprint === 1) enc.setPos('Foe', { x: 7, y: 5 });
    const session = new CombatSession(enc);
    const choice = session.choices().find((c) => c.kind === 'shove' && c.push);
    if (choice) {
      setDiceRng(() => 0.05); // it fails the save
      session.act(choice);
    }
    return { session, mon, preview: (choice as { preview?: string } | undefined)?.preview };
  };

  test('a shove off a 20 ft drop deals 2d6, knocks prone, and says so first', async () => {
    const { session, mon, preview } = await shove(4, 0, 'goblin');
    expect(preview).toBe('off a 20 ft drop');
    const fall = session.log.ofKind('attack').find((e) => e.weapon === 'Fall');
    expect(fall).toMatchObject({ target: 'Foe', damage: 2, damageType: 'bludgeoning' });
    expect(mon.hasCondition('Prone')).toBe(true);
  });

  test('the fall comes before whatever is at the bottom', async () => {
    const { session, preview } = await shove(2, 0, 'goblin', true);
    expect(preview).toBe('off a 10 ft drop, into the briar');
    expect(session.log.ofKind('attack').map((e) => e.weapon)).toEqual(['Fall', 'Briar']);
  });

  test('a 5 ft drop is harmless, and nothing can be shoved uphill', async () => {
    const small = await shove(1, 0, 'goblin');
    expect(small.preview).toBe('5 ft');
    expect(small.session.log.ofKind('attack')).toEqual([]);
    expect((await shove(0, 1, 'goblin')).preview).toBeUndefined();
  });

  test('a flyer does not fall', async () => {
    const { session, preview } = await shove(4, 0, 'giant-bat');
    expect(preview).toBe('5 ft');
    expect(session.log.ofKind('attack')).toEqual([]);
  });
});

describe('monsters that shoot', () => {
  const HERO = { x: 5, y: 5 };
  const ledge = () => board((x) => (x >= 12 ? 2 : 0));
  const fight = async (bf: Battlefield, foe: Coord, slug?: string) => {
    const { enc } = await setup(bf, HERO, foe, slug);
    return { enc, session: new CombatSession(enc) };
  };

  test('climb, shoot from above, and stay there; the preview says so first', async () => {
    const { enc, session } = await fight(ledge(), { x: 10, y: 5 });
    const before = session.intents()[0];
    expect(before).toMatchObject({
      willMove: true,
      highGround: true,
      ranged: true,
      targetId: 'Bram',
    });
    expect(enc.posOf('Foe')).toEqual({ x: 10, y: 5 });
    session.endTurn();
    const perch = enc.posOf('Foe');
    expect(perch.x).toBe(12);
    expect(session.log.ofKind('attack')[0]).toMatchObject({ attacker: 'Foe', highGround: true });
    expect(session.intents()[0]).toMatchObject({ willMove: false, highGround: false });
    session.endTurn();
    expect(enc.posOf('Foe')).toEqual(perch);
  });

  test('stay put when the ledge is out of reach this turn or behind a hazard', async () => {
    expect((await fight(ledge(), { x: 7, y: 5 })).session.intents()[0].highGround).toBe(false);
    const bf = ledge();
    const squares = Array.from({ length: bf.height }, (_, y) => ({ x: 11, y }));
    bf.hazards = [{ squares, kind: 'emberVent', act: 1 }];
    expect((await fight(bf, { x: 10, y: 5 })).session.intents()[0].highGround).toBe(false);
  });

  test('melee monsters ignore it', async () => {
    const { enc, session } = await fight(ledge(), { x: 10, y: 5 }, 'wolf');
    session.endTurn();
    expect(enc.posOf('Foe').x).toBeLessThan(10);
  });

  test('do not leave the reach of a foe for it', async () => {
    const { enc, session } = await scenario({
      battlefield: ledge(),
      monsters: [{ slug: 'goblin', label: 'Foe' }],
    });
    for (const m of enc.party.members) m.hp = m.maxHP;
    enc.party.member('Bram')!.hp = enc.party.member('Bram')!.maxHP + 50; // not the weakest target
    ['Wren', 'Piety', 'Sable'].forEach((id, i) => enc.setPos(id, { x: 4, y: 4 + i }));
    enc.setPos('Foe', { x: 10, y: 5 });
    enc.setPos('Bram', { x: 5, y: 5 });
    expect(session.intents()[0].highGround).toBe(true);
    enc.setPos('Bram', { x: 9, y: 5 });
    expect(session.intents()[0].highGround).toBe(false);
  });
});

test('a whole fight on broken ground plays to the end', async () => {
  const { enc } = await setup(
    board((x) => [0, 1, 2, 3, 1][x % 5]),
    { x: 2, y: 5 },
    { x: 12, y: 8 },
  );
  const session = new CombatSession(enc);
  expect(session.runToEnd()).toBe(true);
});

describe('speed', () => {
  test('a monster moves at the faster of its walk and its flight', async () => {
    const speed = async (slug: string) =>
      (await setup(board(() => 0), { x: 2, y: 2 }, FAR, slug)).enc.moveBudgetFt('Foe');
    expect(await speed('goblin')).toBe(30);
    expect(await speed('specter')).toBe(50); // walks 0 ft
    expect(await speed('air-elemental')).toBe(90); // no walking speed at all
  });
});
