import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { installSrdShims, removeSrdShims, scenario } from '../helpers/combatScenario';
import { aoePlacement } from '../../src/game/combat/resolveSpell';
import { blankBattlefield } from '../../src/game/combat/battlefield';

/**
 * `aoePlacement` is the shared geometry + legality core behind both `resolveSpell`'s templated
 * branch and the combat UI's free-aim reticle preview. It must agree with the resolver on which
 * squares a template covers, and report (without gating) whether a placement is in range and in
 * line of sight.
 */
beforeAll(installSrdShims);
afterAll(removeSrdShims);

const cluster = (zone: Array<{ x: number; y: number }>) =>
  new Set(zone.map((c) => `${c.x},${c.y}`));

describe('aoePlacement', () => {
  test('a placed sphere centres on the aim cell and covers its Chebyshev disc', async () => {
    const { enc } = await scenario({
      partyAt: { Wren: { x: 10, y: 7 } },
      monsterAt: { 'Goblin 1': { x: 14, y: 7 } },
    });
    const aim = { x: 14, y: 7 };
    const p = aoePlacement(enc, 'Wren', { shape: 'sphere', radiusFt: 20 }, 150, aim);

    expect(p.legal).toBe(true);
    expect(p.origin).toEqual(aim); // placed, not caster-anchored
    const sq = cluster(p.zone);
    expect(sq.has('14,7')).toBe(true); // centre
    expect(sq.has('18,7')).toBe(true); // 4 squares = 20 ft edge
    expect(sq.has('19,7')).toBe(false); // 25 ft — outside
  });

  test('a placed blast beyond range is flagged (but the zone is still computed)', async () => {
    const { enc } = await scenario({
      partyAt: { Wren: { x: 2, y: 7 } },
      monsterAt: { 'Goblin 1': { x: 18, y: 7 } },
    });
    // 16 squares away = 80 ft; Shatter-style 30 ft range can't reach.
    const p = aoePlacement(enc, 'Wren', { shape: 'sphere', radiusFt: 10 }, 30, { x: 18, y: 7 });

    expect(p.legal).toBe(false);
    expect(p.reason).toBe('blast centre out of range');
    expect(p.zone.length).toBeGreaterThan(0);
  });

  test('a placed blast with a wall on the sightline is flagged as no line of sight', async () => {
    const bf = blankBattlefield();
    bf.wall[7 * bf.width + 13] = true; // between caster (x10) and aim (x16)
    const { enc } = await scenario({
      battlefield: bf,
      partyAt: { Wren: { x: 10, y: 7 } },
      monsterAt: { 'Goblin 1': { x: 16, y: 7 } },
    });
    const p = aoePlacement(enc, 'Wren', { shape: 'sphere', radiusFt: 20 }, 150, { x: 16, y: 7 });

    expect(p.legal).toBe(false);
    expect(p.reason).toBe('no line of sight');
  });

  test('a directional cone emanates from the caster and is always legal, even aimed far off', async () => {
    const { enc } = await scenario({
      partyAt: { Wren: { x: 10, y: 7 } },
      monsterAt: { 'Goblin 1': { x: 12, y: 7 } },
    });
    const caster = enc.posOf('Wren');
    const p = aoePlacement(enc, 'Wren', { shape: 'cone', lengthFt: 15 }, 0, { x: 19, y: 7 });

    expect(p.legal).toBe(true);
    expect(p.origin).toEqual(caster); // caster-anchored, not the aim cell
    const sq = cluster(p.zone);
    expect(sq.has('10,7')).toBe(false); // the origin square itself is excluded for a cone
    expect(sq.has('11,7')).toBe(true); // first step toward the aim
    expect(sq.has('13,7')).toBe(true); // 15 ft reach
  });
});
