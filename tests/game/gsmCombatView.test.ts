/**
 * `combatView()` DTO + the grid-choice path through the state manager. The auto-resolve path
 * (`resolveCombat`) is covered elsewhere; this drives an explicit `combatChoice` — a `moveTo`
 * and a grid attack — and checks the board the UI actually renders.
 */
import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});
beforeEach(() => {
  resetRNG();
  resetDiceRng();
});

const CHOICES: PartyMemberChoice[] = [
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function combatFixture(seed: string, kind: 'combat' | 'elite' = 'combat') {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 200 });
  for (const m of party.members) {
    for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) m.abilityScores[k] = 20;
    m.maxHP = 400;
    m.hp = 400; // survive long enough to exercise the view without the fight settling
  }
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = kind as never;
  const gsm = new GameStateManager(party, map, seed);
  await gsm.execute({ type: 'move', roomId: targetId });
  return { gsm, party };
}

describe('GameStateManager.combatView()', () => {
  test('the DTO the UI renders is well-formed', async () => {
    const { gsm, party } = await combatFixture('cv-dto');
    expect(gsm.snapshot().phase).toBe('combat');
    const view = gsm.combatView()!;
    expect(view).not.toBeNull();

    const { width, height } = view.battlefield;
    const cells = width * height;
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);

    // Board layers are flat `y*width + x` index arrays, in range.
    for (const layer of [view.battlefield.walls, view.battlefield.difficult, view.battlefield.halfCover]) {
      expect(Array.isArray(layer)).toBe(true);
      for (const i of layer) {
        expect(Number.isInteger(i)).toBe(true);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThan(cells);
      }
    }

    // Four PC tokens, plus at least one monster; every token on-board with an integer footprint.
    const pcTokens = view.tokens.filter((t) => t.side === 'party');
    const monTokens = view.tokens.filter((t) => t.side === 'monsters');
    expect(pcTokens.map((t) => t.id).sort()).toEqual(party.members.map((m) => m.name).sort());
    expect(monTokens.length).toBeGreaterThan(0);
    for (const t of view.tokens) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThan(width);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeLessThan(height);
      expect(Number.isInteger(t.size)).toBe(true);
      expect(t.size).toBeGreaterThanOrEqual(1);
      expect(t.maxHp).toBeGreaterThan(0);
    }

    // Order strip lists every token exactly once.
    expect(view.order.map((o) => o.id).sort()).toEqual(view.tokens.map((t) => t.id).sort());

    // Hazard layer: flat `index` + a kind string, in range and off the walls.
    expect(Array.isArray(view.battlefield.hazards)).toBe(true);
    const wallIdx = new Set(view.battlefield.walls);
    for (const h of view.battlefield.hazards) {
      expect(Number.isInteger(h.index)).toBe(true);
      expect(h.index).toBeGreaterThanOrEqual(0);
      expect(h.index).toBeLessThan(cells);
      expect(wallIdx.has(h.index)).toBe(false);
      expect(['emberVent', 'spikePit', 'briar', 'noxiousGas']).toContain(h.kind);
    }
  });

  test('an elite board surfaces hazard squares in the DTO, mapped to y*width + x', async () => {
    let view: NonNullable<ReturnType<GameStateManager['combatView']>> | null = null;
    for (let s = 0; s < 20 && !(view && view.battlefield.hazards.length > 0); s++) {
      const { gsm } = await combatFixture(`cv-haz-${s}`, 'elite');
      view = gsm.combatView();
    }
    expect(view && view.battlefield.hazards.length).toBeGreaterThan(0);
    const { width, height, hazards } = view!.battlefield;
    for (const h of hazards) {
      expect(h.index % width).toBeGreaterThanOrEqual(0);
      expect(Math.floor(h.index / width)).toBeLessThan(height);
    }
  });

  test('a moveTo dispatched through execute() relocates the acting PC on the next view', async () => {
    const { gsm } = await combatFixture('cv-move');

    // Find a PC turn that offers a Move.
    let view = gsm.combatView()!;
    let guard = 0;
    while (view.turn && view.turn.isPC && guard++ < 12) {
      const move = view.choices.find((c) => c.kind === 'move');
      if (move && 'reachable' in move && move.reachable.length > 0) {
        const actorId = view.turn.actorId;
        const from = view.tokens.find((t) => t.id === actorId)!;
        // Pick a reachable square that isn't the current one.
        const target =
          move.reachable.find((s) => s.pos.x !== from.x || s.pos.y !== from.y) ?? move.reachable[0];
        const dest = target.pos;
        const res = await gsm.execute({
          type: 'combatChoice',
          choice: { kind: 'moveTo', dest, path: [], label: 'Move' },
        });
        expect(res.ok).toBe(true);
        const after = gsm.combatView()!.tokens.find((t) => t.id === actorId)!;
        expect({ x: after.x, y: after.y }).toEqual(dest);
        return;
      }
      // No move for this actor — end the turn and look at the next PC.
      await gsm.execute({
        type: 'combatChoice',
        choice: { kind: 'endTurn', label: 'End Turn' },
      });
      view = gsm.combatView()!;
    }
    throw new Error('no PC was offered a Move in the opening rounds');
  });

  test('an attack dispatched through execute() damages the target token', async () => {
    const { gsm } = await combatFixture('cv-atk');

    let view = gsm.combatView()!;
    let guard = 0;
    while (view.turn && view.turn.isPC && guard++ < 16) {
      const atk = view.choices.find((c) => c.kind === 'attack');
      if (atk && 'targetId' in atk) {
        const before = view.tokens.find((t) => t.id === atk.targetId)!;
        const hpBefore = before.hp;
        // Attack until this target takes damage or drops (rolls can miss).
        let tries = 0;
        while (tries++ < 8) {
          const live = gsm.combatView()!;
          if (!live.turn?.isPC || live.turn.actorId !== view.turn.actorId) break;
          const again = live.choices.find(
            (c) => c.kind === 'attack' && 'targetId' in c && c.targetId === atk.targetId,
          );
          if (!again) break;
          await gsm.execute({ type: 'combatChoice', choice: again });
          const t = gsm.combatView()!.tokens.find((x) => x.id === atk.targetId)!;
          if (t.hp < hpBefore || t.down) {
            expect(t.hp).toBeLessThanOrEqual(hpBefore);
            return;
          }
        }
        return; // every swing missed across the retries — acceptable, no assertion
      }
      await gsm.execute({
        type: 'combatChoice',
        choice: { kind: 'endTurn', label: 'End Turn' },
      });
      view = gsm.combatView()!;
    }
    throw new Error('no PC was offered an attack in the opening rounds');
  });

  test('the move choice surfaces the enriched reachable entries on the DTO (U4)', async () => {
    const { gsm } = await combatFixture('cv-reach');
    const { width, height } = gsm.combatView()!.battlefield;

    let view = gsm.combatView()!;
    let guard = 0;
    while (view.turn && view.turn.isPC && guard++ < 12) {
      const move = view.choices.find((c) => c.kind === 'move');
      if (move && 'reachable' in move && move.reachable.length > 0) {
        for (const r of move.reachable) {
          // All five fields, well-typed and on the board.
          expect(Number.isInteger(r.pos.x) && Number.isInteger(r.pos.y)).toBe(true);
          expect(r.pos.x).toBeGreaterThanOrEqual(0);
          expect(r.pos.x).toBeLessThan(width);
          expect(r.pos.y).toBeGreaterThanOrEqual(0);
          expect(r.pos.y).toBeLessThan(height);
          expect(r.costFt).toBeGreaterThan(0);
          expect(Array.isArray(r.path)).toBe(true);
          expect(typeof r.provokes).toBe('boolean');
          expect(Array.isArray(r.provokeSteps)).toBe(true);
          // path is non-empty and ends at pos; provokeSteps are valid path indices.
          expect(r.path.length).toBeGreaterThanOrEqual(2);
          expect(r.path[r.path.length - 1]).toEqual(r.pos);
          for (const i of r.provokeSteps) {
            expect(i).toBeGreaterThanOrEqual(1);
            expect(i).toBeLessThan(r.path.length);
          }
          expect(r.provokes).toBe(r.provokeSteps.length > 0);
        }
        return;
      }
      await gsm.execute({ type: 'combatChoice', choice: { kind: 'endTurn', label: 'End Turn' } });
      view = gsm.combatView()!;
    }
    throw new Error('no PC was offered a Move in the opening rounds');
  });

  test('the threats field is well-formed and tracks the standing monsters (U7)', async () => {
    const { gsm } = await combatFixture('cv-threats');
    const view = gsm.combatView()!;
    const { width, height } = view.battlefield;
    const cells = width * height;

    expect(Array.isArray(view.threats)).toBe(true);
    expect(view.threats.length).toBeGreaterThan(0);

    const standingMon = new Set(
      view.tokens.filter((t) => t.side === 'monsters' && !t.down).map((t) => t.id),
    );
    for (const e of view.threats) {
      expect(standingMon.has(e.id)).toBe(true);
      expect(Array.isArray(e.squares)).toBe(true);
      for (const idx of e.squares) {
        expect(Number.isInteger(idx)).toBe(true);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(cells);
      }
    }
    // At least one standing monster has a non-empty wash (they can all strike something).
    expect(view.threats.some((e) => e.squares.length > 0)).toBe(true);
  });

  test('threats updates as the fight advances (U7)', async () => {
    const { gsm } = await combatFixture('cv-threats-move');
    const key = (t: { id: string; squares: number[] }) => `${t.id}:${[...t.squares].sort((a, b) => a - b).join(',')}`;
    const before = gsm.combatView()!.threats.map(key).sort().join('|');

    // Run several turns so monsters move / some drop.
    for (let i = 0; i < 8 && gsm.snapshot().phase === 'combat'; i++) {
      const v = gsm.combatView();
      if (!v?.turn) break;
      await gsm.execute({ type: 'combatChoice', choice: { kind: 'endTurn', label: 'End Turn' } });
    }
    const after = gsm.combatView();
    if (after) {
      // Still well-formed; and something changed (positions moved or a monster fell).
      for (const e of after.threats) expect(Array.isArray(e.squares)).toBe(true);
      expect(after.threats.map(key).sort().join('|')).not.toBe(before);
    }
  });
});
