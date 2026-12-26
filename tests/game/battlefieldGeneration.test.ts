/**
 * Headless coverage for the board generator: every structural archetype crossed with every
 * hazard kind (and with none) must let the auto-player reach a terminal state, and the same seed
 * must produce the same board and the same run outcome. Guards the chokepoint-stall risk (R5),
 * R16, and determinism.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { installSrdShims, removeSrdShims, scenario } from '../helpers/combatScenario';
import { ARCHETYPES, type EncounterFeatures } from '../../src/game/combat/battlefieldArchetypes';
import { blankBattlefield, type Battlefield } from '../../src/game/combat/battlefield';
import { makeBattlefield } from '../../src/game/combat/battlefieldArchetypes';
import { HAZARDS, type HazardKind } from '../../src/game/combat/hazards';
import { Seed } from '../../src/game/rng/seed';

beforeAll(installSrdShims);
afterAll(removeSrdShims);

const FEATURES: EncounterFeatures = {
  roomKind: 'combat',
  monsterCount: 4,
  maxFootprint: 1,
  rangedFraction: 0.25,
  act: 2,
};

/** Stamp `archetypeId` and (optionally) drop one hazard region in the mid-field. */
function board(archetypeId: string, hazard: HazardKind | null, seed: string): Battlefield {
  const bf = blankBattlefield();
  ARCHETYPES[archetypeId].stamp(bf, new Seed(`${seed}:stamp`), FEATURES);
  bf.startBands = ARCHETYPES[archetypeId].startBands(bf);
  if (hazard) {
    const sq = { x: Math.floor(bf.width / 2) + 3, y: Math.floor(bf.height / 2) };
    bf.hazards = [{ squares: [sq], kind: hazard, act: 2 }];
    if (HAZARDS[hazard].countsAsDifficult) bf.terrain[sq.y * bf.width + sq.x] = 'difficult';
  }
  return bf;
}

const HAZARD_KINDS = Object.keys(HAZARDS) as HazardKind[];

describe('every archetype x hazard combination resolves headless', () => {
  for (const archetypeId of Object.keys(ARCHETYPES)) {
    for (const hazard of [null, ...HAZARD_KINDS] as const) {
      test(`${archetypeId} / ${hazard ?? 'no hazard'}`, async () => {
        const { session } = await scenario({
          seed: `gen-${archetypeId}-${hazard}`,
          battlefield: board(archetypeId, hazard, `gen-${archetypeId}-${hazard}`),
          monsters: [
            { slug: 'goblin', at: { x: 15, y: 6 } },
            { slug: 'goblin', at: { x: 16, y: 8 } },
            { slug: 'hobgoblin', at: { x: 17, y: 7 } },
          ],
        });
        session.runToEnd();
        expect(session.isOver()).toBe(true);
      });
    }
  }
});

describe('Covers AE3. a chokepoint board resolves even with unreachable back ranks', () => {
  test('runToEnd terminates on a chokepoint corridor', async () => {
    const { session, enc } = await scenario({
      seed: 'ae3-chokepoint',
      battlefield: board('chokepointCorridor', 'emberVent', 'ae3'),
      monsters: [
        { slug: 'goblin', at: { x: 14, y: 2 } }, // top, far from the mid-row gap
        { slug: 'goblin', at: { x: 15, y: 12 } }, // bottom
        { slug: 'orc', at: { x: 16, y: 7 } },
      ],
    });
    session.runToEnd();
    expect(session.isOver()).toBe(true);
    expect(['party-victory', 'party-defeat']).toContain(enc.outcome());
  });
});

describe('R5. chokepoint geometry keeps the pack behind the wall', () => {
  test('the wall spine sits left of the monster deployment band', () => {
    const bf = blankBattlefield();
    ARCHETYPES.chokepointCorridor.stamp(bf, new Seed('r5-choke'), FEATURES);
    const bands = ARCHETYPES.chokepointCorridor.startBands(bf);
    // The busiest wall column is the spine.
    const byCol = new Map<number, number>();
    for (let y = 0; y < bf.height; y++)
      for (let x = 0; x < bf.width; x++)
        if (bf.wall[y * bf.width + x]) byCol.set(x, (byCol.get(x) ?? 0) + 1);
    const spine = [...byCol.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const minMonsterX = Math.min(...bands.monsters.map((c) => c.x));
    const maxPartyX = Math.max(...bands.party.map((c) => c.x));
    expect(maxPartyX).toBeLessThan(spine); // party is on the near side of the wall
    expect(minMonsterX).toBeGreaterThan(spine); // monsters must come through the gap
    // No deployment square is a wall.
    for (const c of [...bands.party, ...bands.monsters])
      expect(bf.wall[c.y * bf.width + c.x]).toBe(false);
  });
});

describe('R16. the auto-player always reaches a terminal state', () => {
  test('runToEnd returns true on a normal fight', async () => {
    const { session } = await scenario({
      seed: 'r16-normal',
      battlefield: board('openCavern', null, 'r16'),
      monsters: [{ slug: 'goblin', at: { x: 15, y: 7 } }],
    });
    expect(session.runToEnd()).toBe(true);
    expect(session.isOver()).toBe(true);
  });

  test('runToEnd returns false (does not hang) on an unresolvable stalemate', async () => {
    // A full-height wall between the lines: monsters carry no movement budget so they can never
    // reach the party, the party can never reach them, and no HP changes. The no-progress
    // breaker must trip and return false within maxSteps rather than spinning.
    const bf = blankBattlefield();
    for (let y = 0; y < bf.height; y++) bf.wall[y * bf.width + 10] = true;
    const { session } = await scenario({
      seed: 'stalemate',
      battlefield: bf,
      monsters: [{ slug: 'goblin', at: { x: 18, y: 7 } }],
      partyAt: { Bram: { x: 2, y: 7 }, Wren: { x: 2, y: 6 }, Piety: { x: 2, y: 8 }, Sable: { x: 3, y: 7 } },
    });
    const resolved = session.runToEnd(3000);
    expect(resolved).toBe(false);
    expect(session.isOver()).toBe(false);
  });
});

describe('a Large mover takes a hazard under its footprint', () => {
  test('a Large brown bear closing across a briar band is nicked (footprint, not just anchor)', async () => {
    // A full-height 2-wide briar band: a melee-only Large brown bear (2x2) closing on the party
    // from its right edge has no way round, and its body — not just its anchor — should trigger the
    // briar. (From further back it would wait at the edge and could be killed there.)
    const bf = blankBattlefield();
    const briar: { x: number; y: number }[] = [];
    for (let y = 0; y < bf.height; y++) briar.push({ x: 11, y }, { x: 12, y });
    bf.hazards = [{ squares: briar, kind: 'briar', act: 2 }];
    for (const s of briar) bf.terrain[s.y * bf.width + s.x] = 'difficult';
    const { session } = await scenario({
      seed: 'bear-briar',
      battlefield: bf,
      monsters: [{ slug: 'brown-bear', label: 'Bear', at: { x: 13, y: 7 } }],
      partyAt: { Bram: { x: 2, y: 7 }, Wren: { x: 2, y: 6 }, Piety: { x: 2, y: 8 }, Sable: { x: 3, y: 7 } },
    });
    session.runToEnd();
    const briarHits = session.log.events.filter(
      (e) => e.kind === 'attack' && e.weapon === 'Briar' && e.target === 'Bear',
    );
    expect(briarHits.length).toBeGreaterThanOrEqual(1);
  });
});

describe('board + run determinism', () => {
  test('same seed + monsters -> identical board layers', () => {
    const a = makeBattlefield('elite', 'det-run', { partyLevel: 8 });
    const b = makeBattlefield('elite', 'det-run', { partyLevel: 8 });
    expect(a.wall).toEqual(b.wall);
    expect(a.terrain).toEqual(b.terrain);
    expect(a.halfCover).toEqual(b.halfCover);
    expect(JSON.stringify(a.hazards ?? null)).toBe(JSON.stringify(b.hazards ?? null));
    expect(JSON.stringify(a.startBands)).toBe(JSON.stringify(b.startBands));
  });

  test('same seed -> identical run outcome', async () => {
    const run = async () => {
      const { session } = await scenario({
        seed: 'det-outcome',
        battlefield: board('pillaredHall', 'noxiousGas', 'det-outcome'),
        monsters: [
          { slug: 'goblin', at: { x: 15, y: 7 } },
          { slug: 'hobgoblin', at: { x: 16, y: 6 } },
        ],
      });
      session.runToEnd();
      return {
        outcome: session.outcome(),
        hp: session.enc.party.members.map((m) => m.hp),
      };
    };
    expect(await run()).toEqual(await run());
  });
});
