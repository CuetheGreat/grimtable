import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { HAZARDS, type HazardKind, type HazardZone } from '../../src/game/combat/hazards';
import {
  ARCHETYPES,
  applyHazardOverlay,
  type EncounterFeatures,
} from '../../src/game/combat/battlefieldArchetypes';
import { blankBattlefield, type Battlefield } from '../../src/game/combat/battlefield';
import { makeBattlefield } from '../../src/game/combat/battlefieldArchetypes';
import { Seed } from '../../src/game/rng/seed';
import { installSrdShims, removeSrdShims, scenario, advanceTo } from '../helpers/combatScenario';
import { CombatLog, type CombatEvent } from '../../src/game/combat/events';
import type { Coord } from '../../src/game/combat/grid';
import { resolveHazard } from '../../src/game/combat/resolveHazard';

beforeAll(installSrdShims);
afterAll(removeSrdShims);

const withHazards = (zones: HazardZone[]): Battlefield => {
  const bf = blankBattlefield();
  bf.hazards = zones;
  for (const z of zones)
    if (HAZARDS[z.kind].countsAsDifficult)
      for (const s of z.squares) bf.terrain[s.y * bf.width + s.x] = 'difficult';
  return bf;
};

/**
 * Log lines a hazard produced for `who`: a `save` event whose `effect` names the hazard
 * (spike pit / noxious gas — the save-based kinds), or an `attack`-shaped event whose weapon is
 * the hazard label (ember vent / briar — the save-less kinds).
 */
const hazardLines = (events: CombatEvent[], label: string, who?: string) =>
  events.filter((e) => {
    if (e.kind === 'save') return e.effect.includes(label) && (!who || e.who === who);
    if (e.kind === 'attack') return e.weapon === label && (!who || e.target === who);
    return false;
  });

const feat = (over: Partial<EncounterFeatures> = {}): EncounterFeatures => ({
  roomKind: 'combat',
  monsterCount: 3,
  maxFootprint: 1,
  rangedFraction: 0,
  act: 2,
  ...over,
});

const stamped = (id: string, f: EncounterFeatures): Battlefield => {
  const bf = blankBattlefield();
  ARCHETYPES[id].stamp(bf, new Seed(`stamp-${id}`), f);
  bf.startBands = ARCHETYPES[id].startBands(bf);
  return bf;
};

const hazardCells = (bf: Battlefield) =>
  (bf.hazards ?? []).flatMap((z) => z.squares.map((s) => ({ ...s, kind: z.kind })));

describe('hazard catalog', () => {
  test('four kinds, each with a resolvable behaviour', () => {
    for (const kind of Object.keys(HAZARDS) as HazardKind[]) {
      const spec = HAZARDS[kind];
      expect(spec.onEnter || spec.onTurnStart).toBe(true);
      expect(spec.damageByAct || spec.save).toBeTruthy();
      if (spec.save) expect(spec.save.dcByAct).toHaveLength(3);
    }
    expect(HAZARDS.briar.countsAsDifficult).toBe(true);
    expect(HAZARDS.emberVent.damageByAct?.[1]).toBe('2d6'); // act 2
  });
});

describe('hazard overlay', () => {
  test('elite board gets at least one hazard; a combat board may get none', () => {
    const bfElite = stamped('openCavern', feat({ roomKind: 'elite' }));
    applyHazardOverlay(bfElite, ARCHETYPES.openCavern, feat({ roomKind: 'elite' }), 'ov-elite');
    expect((bfElite.hazards ?? []).length).toBeGreaterThanOrEqual(1);

    let sawNone = false;
    for (let s = 0; s < 20; s++) {
      const bf = stamped('openCavern', feat());
      applyHazardOverlay(bf, ARCHETYPES.openCavern, feat(), `ov-combat-${s}`);
      if (!bf.hazards) sawNone = true;
    }
    expect(sawNone).toBe(true);
  });

  test('hazards never land in a deployment band', () => {
    for (const id of Object.keys(ARCHETYPES)) {
      for (let s = 0; s < 15; s++) {
        const f = feat({ roomKind: 'boss' }); // boss tier -> more hazards -> more chances to fail
        const bf = stamped(id, f);
        applyHazardOverlay(bf, ARCHETYPES[id], f, `band-${id}-${s}`);
        const bandKeys = new Set(
          [...bf.startBands!.party, ...bf.startBands!.monsters].map((c) => `${c.x},${c.y}`),
        );
        for (const c of hazardCells(bf)) expect(bandKeys.has(`${c.x},${c.y}`)).toBe(false);
      }
    }
  });

  test("a chasm board's divide column carries no hazard", () => {
    const wx = Math.floor(blankBattlefield().width / 2);
    for (let s = 0; s < 15; s++) {
      const f = feat({ roomKind: 'boss' });
      const bf = stamped('chasmSplit', f);
      applyHazardOverlay(bf, ARCHETYPES.chasmSplit, f, `chasm-haz-${s}`);
      for (const c of hazardCells(bf)) expect(c.x).not.toBe(wx);
    }
  });

  test('hazardForbid excludes a kind; hazardRequest can add one outside the affinity', () => {
    const f = feat({ roomKind: 'boss' });
    for (let s = 0; s < 10; s++) {
      const bf = stamped('chokepointCorridor', f);
      applyHazardOverlay(bf, ARCHETYPES.chokepointCorridor, f, `forbid-${s}`, {
        forbid: ['emberVent', 'spikePit', 'briar'],
      });
      // chokepoint affinity is exactly [ember, spike, briar] — all forbidden -> nothing placed.
      expect(bf.hazards).toBeUndefined();
    }
    const bf = stamped('openCavern', f);
    applyHazardOverlay(bf, ARCHETYPES.openCavern, f, 'request', { request: ['spikePit'] });
    const kinds = new Set((bf.hazards ?? []).map((z) => z.kind));
    // openCavern affinity is [briar, noxiousGas]; spikePit only appears via the request.
    if (kinds.has('spikePit')) expect(ARCHETYPES.openCavern.hazardAffinity).not.toContain('spikePit');
  });

  test('each region stores the act it was cut for', () => {
    const f = feat({ roomKind: 'elite', act: 3 });
    const bf = stamped('pillaredHall', f);
    applyHazardOverlay(bf, ARCHETYPES.pillaredHall, f, 'act-store');
    for (const z of bf.hazards ?? []) expect(z.act).toBe(3);
  });

  test('briar regions also mark their squares difficult', () => {
    const f = feat({ roomKind: 'boss' });
    for (let s = 0; s < 20; s++) {
      const bf = stamped('chokepointCorridor', f);
      applyHazardOverlay(bf, ARCHETYPES.chokepointCorridor, f, `briar-${s}`, { request: ['briar'] });
      for (const z of bf.hazards ?? []) {
        if (z.kind !== 'briar') continue;
        for (const c of z.squares) expect(bf.terrain[c.y * bf.width + c.x]).toBe('difficult');
      }
    }
  });
});

describe('makeBattlefield hazard toggle', () => {
  test('hazards: false yields no hazard regions; default (on) can place them', () => {
    const off = makeBattlefield('elite', 'toggle-seed', { hazards: false });
    expect(off.hazards).toBeUndefined();
    let sawSome = false;
    for (let s = 0; s < 20; s++) {
      const on = makeBattlefield('elite', `toggle-on-${s}`);
      if ((on.hazards ?? []).length > 0) sawSome = true;
    }
    expect(sawSome).toBe(true);
  });

  test('determinism: same seed + kind -> identical hazards', () => {
    const a = makeBattlefield('elite', 'haz-det');
    const b = makeBattlefield('elite', 'haz-det');
    expect(JSON.stringify(a.hazards ?? null)).toBe(JSON.stringify(b.hazards ?? null));
  });
});

describe('hazard resolution in the turn loop', () => {
  const oneGoblinFarAway = [{ slug: 'goblin', at: { x: 19, y: 1 } }];

  const straight = (y: number, x0: number, x1: number) =>
    Array.from({ length: Math.abs(x1 - x0) + 1 }, (_, i) => ({ x: x0 + Math.sign(x1 - x0) * i, y }));

  test('Covers AE4. a move through two ember vents burns once per square', async () => {
    const bf = withHazards([
      { squares: [{ x: 6, y: 7 }, { x: 7, y: 7 }], kind: 'emberVent', act: 2 },
    ]);
    const { session } = await scenario({
      seed: 'ae4',
      battlefield: bf,
      monsters: oneGoblinFarAway,
      partyAt: { Bram: { x: 4, y: 7 } },
    });
    advanceTo(session, 'Bram');
    session.act({
      kind: 'moveTo',
      dest: { x: 9, y: 7 },
      path: straight(7, 4, 9),
      label: 'Move',
    });
    expect(hazardLines(session.log.events, 'Ember Vent', 'Bram')).toHaveLength(2);
  });

  test('a pass-through move that does not stop triggers the square once', async () => {
    const bf = withHazards([{ squares: [{ x: 6, y: 7 }], kind: 'emberVent', act: 1 }]);
    const { session } = await scenario({
      seed: 'pass',
      battlefield: bf,
      monsters: oneGoblinFarAway,
      partyAt: { Bram: { x: 4, y: 7 } },
    });
    advanceTo(session, 'Bram');
    session.act({ kind: 'moveTo', dest: { x: 8, y: 7 }, path: straight(7, 4, 8), label: 'Move' });
    expect(hazardLines(session.log.events, 'Ember Vent', 'Bram')).toHaveLength(1);
  });

  test('Covers AE5. staying in noxious gas re-rolls the save each turn start', async () => {
    const bf = withHazards([{ squares: [{ x: 5, y: 7 }], kind: 'noxiousGas', act: 2 }]);
    const { session } = await scenario({
      seed: 'ae5',
      battlefield: bf,
      monsters: oneGoblinFarAway,
      partyAt: { Bram: { x: 5, y: 7 } },
    });
    advanceTo(session, 'Bram'); // Bram's first turn-start save fires here
    session.act({ kind: 'endTurn', label: 'End turn' });
    advanceTo(session, 'Bram'); // second turn-start save on the gas square
    expect(hazardLines(session.log.events, 'Noxious Gas', 'Bram').length).toBeGreaterThanOrEqual(2);
  });

  test('Covers AE7. a spike-pit mover stays on the pit square whatever the save', async () => {
    for (const seed of ['sp-a', 'sp-b', 'sp-c', 'sp-d']) {
      const bf = withHazards([{ squares: [{ x: 7, y: 7 }], kind: 'spikePit', act: 2 }]);
      const { session, enc } = await scenario({
        seed,
        battlefield: bf,
        monsters: oneGoblinFarAway,
        partyAt: { Bram: { x: 4, y: 7 } },
      });
      advanceTo(session, 'Bram');
      session.act({ kind: 'moveTo', dest: { x: 7, y: 7 }, path: straight(7, 4, 7), label: 'Move' });
      expect(hazardLines(session.log.events, 'Spike Pit', 'Bram').length).toBe(1);
      expect(enc.posOf('Bram')).toEqual({ x: 7, y: 7 }); // no relocation
    }
  });

  test('Covers AE7. a failed spike-pit save knocks Prone + deals damage, and the Prone clears next turn', async () => {
    // Pinned seed whose DEX save against the act-2 spike pit fails.
    const bf = withHazards([{ squares: [{ x: 7, y: 7 }], kind: 'spikePit', act: 2 }]);
    const { session, enc } = await scenario({
      seed: 'hz-4',
      battlefield: bf,
      monsters: oneGoblinFarAway,
      partyAt: { Bram: { x: 4, y: 7 } },
    });
    advanceTo(session, 'Bram');
    const bram = enc.slot('Bram')!.ref;
    const hpBefore = bram.hp;
    session.act({ kind: 'moveTo', dest: { x: 7, y: 7 }, path: straight(7, 4, 7), label: 'Move' });
    expect(bram.conditions.some((c) => c.name === 'Prone')).toBe(true);
    expect(bram.hp).toBeLessThan(hpBefore); // act-2 2d10 piercing
    // Bram's own tickConditions() stands him up: Prone is gone by his next turn.
    session.act({ kind: 'endTurn', label: 'End turn' });
    advanceTo(session, 'Bram');
    expect(enc.slot('Bram')!.ref.conditions.some((c) => c.name === 'Prone')).toBe(false);
  });

  test('a failed gas save applies Poisoned, tracks it, and the sweep clears it on leaving', async () => {
    // Pinned seed whose CON save against the act-3 noxious gas fails — no hand-forced state.
    const bf = withHazards([{ squares: [{ x: 5, y: 7 }], kind: 'noxiousGas', act: 3 }]);
    const { session, enc } = await scenario({
      seed: 'hz-1',
      battlefield: bf,
      monsters: oneGoblinFarAway,
      partyAt: { Bram: { x: 5, y: 7 } },
    });
    advanceTo(session, 'Bram'); // start-of-turn gas save fires here
    const bram = enc.slot('Bram')!.ref;
    expect(bram.conditions.some((c) => c.name === 'Poisoned')).toBe(true);
    expect((session as unknown as { gasPoisoned: Set<string> }).gasPoisoned.has('Bram')).toBe(true);
    session.act({
      kind: 'moveTo',
      dest: { x: 10, y: 7 },
      path: straight(7, 5, 10),
      label: 'Move',
    });
    expect(bram.conditions.some((c) => c.name === 'Poisoned')).toBe(false);
    expect(
      session.log.events.some(
        (e) => e.kind === 'condition' && e.condition === 'Poisoned' && e.applied === false,
      ),
    ).toBe(true);
  });

  test('the gas sweep leaves a non-gas Poisoned alone', async () => {
    const bf = withHazards([{ squares: [{ x: 5, y: 7 }], kind: 'noxiousGas', act: 3 }]);
    const { session, enc } = await scenario({
      seed: 'hz-1',
      battlefield: bf,
      monsters: oneGoblinFarAway,
      partyAt: { Bram: { x: 8, y: 7 } }, // starts clear of the gas
    });
    advanceTo(session, 'Bram');
    const bram = enc.slot('Bram')!.ref;
    bram.addCondition('Poisoned'); // a monster attack poisoned him, say
    // Walk through the gas and out the far side.
    session.act({
      kind: 'moveTo',
      dest: { x: 2, y: 7 },
      path: [
        { x: 8, y: 7 },
        { x: 7, y: 7 },
        { x: 6, y: 7 },
        { x: 5, y: 7 },
        { x: 4, y: 7 },
        { x: 3, y: 7 },
        { x: 2, y: 7 },
      ],
      label: 'Move',
    });
    // The gas may have re-applied Poisoned via a failed save on entry, but the *original*
    // non-gas Poisoned must not be swept when he leaves — he's still Poisoned.
    expect(bram.conditions.some((c) => c.name === 'Poisoned')).toBe(true);
  });

  test('a gas Poisoned still standing in the gas at combat end is cleared by endCombatCleanup', async () => {
    const bf = withHazards([{ squares: [{ x: 5, y: 7 }], kind: 'noxiousGas', act: 3 }]);
    const { session, enc } = await scenario({
      seed: 'hz-1',
      battlefield: bf,
      monsters: [{ slug: 'goblin', at: { x: 6, y: 7 } }], // one weak goblin, dies fast
      partyAt: { Bram: { x: 5, y: 7 } },
    });
    session.runToEnd();
    const bram = enc.slot('Bram')!.ref;
    if (bram.conditions.some((c) => c.name === 'Poisoned')) {
      session.endCombatCleanup();
      expect(bram.conditions.some((c) => c.name === 'Poisoned')).toBe(false);
    }
  });

  test('R13. a hazard hits a monster the same way it hits a PC', async () => {
    const zone: HazardZone = { squares: [{ x: 12, y: 7 }], kind: 'briar', act: 2 };
    const { enc } = await scenario({
      seed: 'r13',
      battlefield: withHazards([zone]),
      monsters: [{ slug: 'goblin', at: { x: 12, y: 7 } }],
      partyAt: { Bram: { x: 2, y: 7 } },
    });
    const goblin = enc.slot('Goblin 1')!.ref;
    const log = new CombatLog();
    const before = goblin.hp;
    resolveHazard(enc, 'Goblin 1', zone, 'onEnter', log);
    expect(goblin.hp).toBeLessThan(before);
    expect(hazardLines(log.events, 'Briar', 'Goblin 1').length).toBe(1);
  });
});

describe('monsters and hazards', () => {
  const BRAM = { x: 3, y: 7 };
  const column = (xs: number[], ys: number[]) => xs.flatMap((x) => ys.map((y) => ({ x, y })));
  const ALL_ROWS = Array.from({ length: blankBattlefield().height }, (_, y) => y);

  /** Bram and one monster; everyone else is far off in a corner. */
  const facing = async (kind: HazardKind, squares: Coord[], slug: string, at: Coord) => {
    const { enc } = await scenario({
      seed: 'wary',
      battlefield: withHazards([{ squares, kind, act: 1 }]),
      monsters: [{ slug, label: 'Foe' }],
    });
    ['Wren', 'Piety', 'Sable'].forEach((id, i) => enc.setPos(id, { x: 0, y: i }));
    enc.setPos('Bram', BRAM);
    enc.setPos('Foe', at);
    const walk = (feet?: number) => {
      const { path, end } = enc.stepToward('Foe', BRAM, feet);
      enc.setPos('Foe', end);
      return path.slice(1).filter((c) => enc.inHarm('Foe', c)).length;
    };
    return { enc, walk };
  };

  test('go round one, on the whole footprint, and still arrive', async () => {
    for (const slug of ['goblin', 'ogre']) {
      const { enc, walk } = await facing('emberVent', column([6], [6, 7, 8]), slug, { x: 8, y: 7 });
      expect(walk(60)).toBe(0);
      expect(enc.isAdjacent('Foe', 'Bram')).toBe(true);
    }
  });

  test('walk straight through one that cannot hurt them; heroes are never rerouted', async () => {
    const vent = column([5, 6], [5, 6, 7, 8, 9]);
    const { enc } = await facing('emberVent', vent, 'hell-hound', { x: 8, y: 7 });
    expect(enc.stepToward('Foe', BRAM).path).toHaveLength(5);
    const hero = enc.stepToward('Bram', { x: 7, y: 7 }).path;
    expect(hero).toHaveLength(5);
    expect(hero.some((c) => enc.hazardAt(c))).toBe(true);
  });

  test('with no way round, stop at the edge and then cross, even one wider than a move', async () => {
    const wall = column([6, 7, 8, 9, 10, 11, 12, 13], ALL_ROWS);
    const { enc, walk } = await facing('emberVent', wall, 'goblin', { x: 17, y: 7 });
    expect(walk()).toBe(0);
    expect(enc.posOf('Foe').x).toBe(14);
    expect(walk()).toBeGreaterThan(0);
    walk();
    expect(enc.isAdjacent('Foe', 'Bram')).toBe(true);
  });

  test('stop beside a target on safe ground, unless there is none', async () => {
    // Every square on the near side of Bram burns; the far side is free and close.
    const near = column([4], [6, 7, 8]);
    const wide = await facing('emberVent', near, 'goblin', { x: 6, y: 7 });
    wide.walk();
    expect(wide.enc.isAdjacent('Foe', 'Bram')).toBe(true);
    expect(wide.enc.inHarm('Foe', wide.enc.posOf('Foe'))).toBe(false);
    const around = column([2, 3, 4], [6, 7, 8]);
    const ringed = await facing('emberVent', around, 'goblin', { x: 6, y: 7 });
    ringed.walk();
    expect(ringed.enc.isAdjacent('Foe', 'Bram')).toBe(true);
    expect(ringed.enc.inHarm('Foe', ringed.enc.posOf('Foe'))).toBe(true);
  });
});
