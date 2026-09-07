/**
 * Headless coverage for the board generator: every structural archetype crossed with every
 * hazard kind (and with none) must let the auto-player reach a terminal state, and the same seed
 * must produce the same board and the same run outcome. Guards the chokepoint-stall risk (R5),
 * R16, and determinism.
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { installSrdShims, removeSrdShims, scenario } from '../helpers/combatScenario';
import { ARCHETYPES, type EncounterFeatures } from '../../src/game/combat/battlefieldArchetypes';
import { blankBattlefield, makeBattlefield, type Battlefield } from '../../src/game/combat/battlefield';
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
