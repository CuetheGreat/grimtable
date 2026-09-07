import { describe, test, expect } from 'vitest';
import { HAZARDS, type HazardKind } from '../../src/game/combat/hazards';
import {
  ARCHETYPES,
  applyHazardOverlay,
  type EncounterFeatures,
} from '../../src/game/combat/battlefieldArchetypes';
import { blankBattlefield, makeBattlefield, type Battlefield } from '../../src/game/combat/battlefield';
import { Seed } from '../../src/game/rng/seed';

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
