import { describe, test, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { enableSeededDice, disableSeededDice } from '../helpers/seededDice';
import { getDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import { resolveSoloCheck } from '../../src/game/rooms/skillCheck';
import { Party } from '../../src/game/party/Party';

/**
 * Seeded world, fresh dice (U2). Driving `GameStateManager` directly — the way `simRun.ts`
 * does — with **no** `enableSeededDice()` call, a run gets `Math.random` combat dice and a
 * fully seeded world. The seeded-dice opt-in still reproduces a run end to end.
 *
 * `src/engine/dice.ts` `rng` is module-level state that persists between tests in a file, so
 * every test resets it via `afterEach(disableSeededDice)`; a test that wants seeded dice opts in
 * explicitly first.
 */

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});
afterEach(disableSeededDice);

const CHOICES: PartyMemberChoice[] = [
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

/** Build a party + slice dungeon whose first room after the entrance is a combat room. Nothing
 *  here touches engine dice — ability scores roll off their own sub-seed, the dungeon off the
 *  run seed — so this is identical every call for a given seed regardless of dice wiring. */
async function buildRun(seed: string, firstRoomKind: 'combat' | 'treasure' = 'combat') {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 200 });
  // Beef the party so the first fight resolves to a win with *varying* damage taken.
  for (const m of party.members) {
    for (const k of ABILITIES) m.abilityScores[k] = 18;
    m.maxHP = 60;
    m.hp = 60;
  }
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = firstRoomKind as never;
  const gsm = new GameStateManager(party, map, seed);
  return { gsm, party, map, targetId };
}

/** A compact, order-free signal for "how did this fight go": final party HP, phase, XP. */
function outcomeSignal(gsm: GameStateManager, party: Party): string {
  const snap = gsm.snapshot();
  return JSON.stringify({
    hp: party.members.map((m) => Math.max(0, Math.round(m.hp))),
    phase: snap.phase,
    xp: snap.stats.xpEarned,
  });
}

async function fightFirstRoom(seed: string): Promise<string> {
  const { gsm, party, targetId } = await buildRun(seed);
  await gsm.execute({ type: 'move', roomId: targetId }); // hydrate the encounter + start combat
  await gsm.execute({ type: 'resolveCombat' }); // runToEnd()
  return outcomeSignal(gsm, party);
}

describe('world generation stays a pure function of the run seed (AE1 / R1, R2)', () => {
  test('two dungeons from the same seed are structurally identical', () => {
    const shape = (seed: string) => {
      const m = generateDungeon(seed, SLICE_DUNGEON);
      return {
        floors: m.floors,
        entrance: m.entranceId,
        boss: m.bossId,
        rooms: Object.fromEntries(
          Object.entries(m.rooms).map(([id, r]) => [id, { kind: r.kind, exits: r.exits }]),
        ),
      };
    };
    expect(shape('world-repro')).toEqual(shape('world-repro'));
  });

  test('the encounter drawn for a room is identical across two same-seed runs', async () => {
    const roster = async (seed: string) => {
      const { gsm, targetId } = await buildRun(seed);
      await gsm.execute({ type: 'move', roomId: targetId });
      return gsm
        .combatView()!
        .tokens.filter((t) => t.side === 'monsters')
        .map((t) => `${t.art ?? t.id}:${t.maxHp}`)
        .sort();
    };
    expect(await roster('enc-repro')).toEqual(await roster('enc-repro'));
  });
});

describe('combat dice are non-deterministic in normal play (AE2 / R6 / R8)', () => {
  test('nothing in the run path wires engine dice to the seeded RNG', async () => {
    disableSeededDice();
    const { gsm, targetId } = await buildRun('r8');
    await gsm.execute({ type: 'move', roomId: targetId });
    expect(getDiceRng()).toBe(Math.random);
  });

  test('the same first-room fight, replayed, produces different outcomes', async () => {
    disableSeededDice();
    const signals = new Set<string>();
    for (let i = 0; i < 8; i++) signals.add(await fightFirstRoom('fresh-div'));
    expect(signals.size).toBeGreaterThan(1);
  });
});

describe('the seeded-dice opt-in still reproduces a run end to end (AE5 pre-check / R12, R13)', () => {
  test('two same-seed runs under enableSeededDice produce the identical fight outcome', async () => {
    enableSeededDice('seeded-repro');
    const a = await fightFirstRoom('seeded-repro');
    enableSeededDice('seeded-repro');
    const b = await fightFirstRoom('seeded-repro');
    expect(a).toBe(b);
  });
});

describe('consecutive skill checks are statistically independent (AE4 / R11)', () => {
  const soloParty = async () => {
    const scores = CHOICES.map((c, i) =>
      rollAndAssignAbilityScores('ae4', i, 0, { name: c.class, saving_throws: [] }).scores,
    );
    const p = await createParty(CHOICES, scores, srdFinders);
    for (const m of p.members) for (const k of ABILITIES) m.abilityScores[k] = 14; // ~coin-flip vs a hard DC
    return p;
  };
  const maxStreak = (bits: boolean[]) => {
    let best = 0;
    let run = 0;
    let prev: boolean | null = null;
    for (const b of bits) {
      run = b === prev ? run + 1 : 1;
      prev = b;
      if (run > best) best = run;
    }
    return best;
  };

  test('deterministic guard: a re-introduced per-check seed would blow past this streak bound', async () => {
    const party = await soloParty();
    enableSeededDice('ae4-indep');
    const passes = Array.from(
      { length: 1000 },
      () => resolveSoloCheck(party, { ability: 'str', tier: 'hard' }, 1).success,
    );
    expect(passes.some(Boolean) && passes.some((p) => !p)).toBe(true);
    expect(maxStreak(passes)).toBeLessThanOrEqual(18);
  });

  test('distribution sanity under Math.random: no runaway streaks', async () => {
    disableSeededDice();
    const party = await soloParty();
    const passes = Array.from(
      { length: 2000 },
      () => resolveSoloCheck(party, { ability: 'str', tier: 'hard' }, 1).success,
    );
    expect(passes.some(Boolean)).toBe(true);
    expect(passes.some((p) => !p)).toBe(true);
    // Honest union bound at p≈0.5: ~2000·2^-29 ≈ 4e-6 per run.
    expect(maxStreak(passes)).toBeLessThanOrEqual(30);
  });
});

describe("a room's loot is keyed on (seed, roomId), not stream position (AE6 / R5)", () => {
  test('re-entering a reloaded pre-treasure save yields the identical haul', async () => {
    disableSeededDice();
    const { gsm, targetId } = await buildRun('loot-ae6', 'treasure');
    const save = JSON.parse(JSON.stringify(gsm.serialize()));

    const haul = async () => {
      const g = GameStateManager.restore(JSON.parse(JSON.stringify(save)));
      await g.execute({ type: 'move', roomId: targetId });
      return {
        gold: g.snapshot().gold,
        items: g.party.members.flatMap((m) => m.inventory.map((it) => it.name)).sort(),
      };
    };
    expect(await haul()).toEqual(await haul());
  });
});

describe('a save/reload re-randomises the pending fight (AE3 / R9)', () => {
  test('re-fighting a reloaded pre-combat save yields varying roll outcomes, same encounter', async () => {
    disableSeededDice();
    const { gsm, targetId } = await buildRun('reload-ae3');
    const save = JSON.parse(JSON.stringify(gsm.serialize()));

    const rosters = new Set<string>();
    const outcomes = new Set<string>();
    // About 2 in 3 of these fights end with nobody hurt, so a handful can all match by chance.
    for (let i = 0; i < 30; i++) {
      const g = GameStateManager.restore(JSON.parse(JSON.stringify(save)));
      await g.execute({ type: 'move', roomId: targetId });
      rosters.add(
        JSON.stringify(
          g
            .combatView()!
            .tokens.filter((t) => t.side === 'monsters')
            .map((t) => `${t.art ?? t.id}:${t.maxHp}`)
            .sort(),
        ),
      );
      await g.execute({ type: 'resolveCombat' });
      outcomes.add(outcomeSignal(g, g.party));
    }
    expect(rosters.size).toBe(1); // the encounter (monsters, HP) is seeded — unchanged by reload
    expect(outcomes.size).toBeGreaterThan(1); // the dice from that point are fresh
  });
});
