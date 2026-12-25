/**
 * Aims and resolves a monster's save-based actions. `planSpecial` is pure and drives both the
 * monster's turn and the intent preview, so what the board shows is what will happen.
 *
 * @module game/combat/resolveSpecial
 */

import { rollDamage } from '../../engine/dice';
import type { GridEncounter } from './GridEncounter';
import { chebyshev, ckey, templateSquares, type Coord } from './grid';
import { Monster } from './Monster';
import type { MonsterSpecial, SaveEffect } from './monsterActions';
import type { CombatLog } from './events';
import { targetSave } from './resolveSpell';
import { applyCondition, dealDamage } from './spellDamage';

export interface SpecialPlan {
  special: MonsterSpecial;
  zone: Coord[];
  targetIds: string[];
}

/** Rounds a monster-inflicted condition can last even if every save fails: no permanent lockdown. */
const MAX_CONDITION_ROUNDS = 3;

/** Squares within `radiusFt` of any part of a creature's footprint. */
export function burstCells(enc: GridEncounter, id: string, radiusFt: number): Coord[] {
  const bounds = { width: enc.battlefield.width, height: enc.battlefield.height };
  const out = new Map<string, Coord>();
  for (const c of enc.cellsOf(id)) {
    for (const s of templateSquares({ shape: 'sphere', radiusFt }, c, c, bounds)) {
      out.set(ckey(s), s);
    }
  }
  return [...out.values()];
}

function areaFor(
  enc: GridEncounter,
  monId: string,
  special: MonsterSpecial,
  aim: Coord,
): { zone: Coord[]; origin: Coord } {
  const cells = enc.cellsOf(monId);
  const origin = cells.reduce((a, b) => (chebyshev(b, aim) < chebyshev(a, aim) ? b : a));
  const t = special.template!;
  if (t.shape === 'sphere') return { zone: burstCells(enc, monId, t.radiusFt), origin };
  const own = new Set(cells.map(ckey));
  const bounds = { width: enc.battlefield.width, height: enc.battlefield.height };
  const zone = templateSquares(t, origin, aim, bounds).filter((c) => !own.has(ckey(c)));
  return { zone, origin };
}

/**
 * The best use of a ready special from where the monster stands, or null. An area attack waits
 * for a second target while one exists, so spreading out is a real defence against a breath.
 */
export function planSpecial(enc: GridEncounter, monId: string, free: boolean): SpecialPlan | null {
  const mon = enc.slot(monId)?.ref;
  if (!(mon instanceof Monster)) return null;
  const foes = enc.enemiesOf(monId);
  let best: SpecialPlan | null = null;
  for (const special of mon.specials) {
    if (special.free !== free || !mon.specialReady(special)) continue;
    // A condition-only action is wasted on someone who already has it.
    const open = special.dice
      ? foes
      : foes.filter((f) => !f.ref.conditions.some((c) => c.name === special.condition));
    let plan: SpecialPlan | null = null;
    if (special.template) {
      for (const aim of open) {
        const { zone, origin } = areaFor(enc, monId, special, aim.pos);
        const cells = new Set(zone.map(ckey));
        const targetIds = open
          .filter((f) => cells.has(ckey(f.pos)) && enc.lineOfSightPos(origin, f.pos))
          .map((f) => f.id);
        if (targetIds.length > (plan?.targetIds.length ?? 0)) plan = { special, zone, targetIds };
      }
      if (plan && plan.targetIds.length < Math.min(2, foes.length)) plan = null;
    } else {
      const t = open
        .filter((f) => enc.canReach(monId, f.id, special.rangeFeet))
        .sort((a, b) => a.ref.hp - b.ref.hp)[0];
      if (t) plan = { special, zone: [t.pos], targetIds: [t.id] };
    }
    if (plan && (!best || plan.targetIds.length > best.targetIds.length)) best = plan;
  }
  return best;
}

/** One creature saves against `effect` and suffers what's left of it. Returns the damage dealt. */
export function resolveSaveEffect(
  enc: GridEncounter,
  targetId: string,
  effect: SaveEffect,
  label: string,
  log: CombatLog,
  opts: { scale: number; dodging?: boolean },
): number {
  const slot = enc.slot(targetId);
  if (!slot || enc.isDown(slot)) return 0;
  const save = targetSave(slot.ref, effect.ability, effect.dc, effect.condition, {
    advantage: opts.dodging && effect.ability === 'dex',
  });
  let dmg = effect.dice ? Math.round(rollDamage(effect.dice).total * opts.scale) : 0;
  if (save.success) dmg = effect.half ? Math.floor(dmg / 2) : 0;
  log.push({
    kind: 'save',
    who: slot.ref.name,
    ability: effect.ability,
    dc: effect.dc,
    natural: save.natural,
    total: save.total,
    success: save.success,
    effect: dmg > 0 ? `${label} (${dmg} ${effect.damageType ?? 'damage'})` : label,
  });
  if (dmg > 0) dealDamage(enc, targetId, dmg, log, effect.damageType);
  if (!save.success && effect.condition && !enc.isDown(slot)) {
    const prone = effect.condition === 'Prone';
    applyCondition(enc, targetId, effect.condition, log, {
      roundsRemaining: prone ? 1 : MAX_CONDITION_ROUNDS,
      save: prone ? undefined : { ability: effect.ability, dc: effect.dc },
    });
  }
  return dmg;
}

/** End-of-turn repeat saves against every condition that allows one. */
export function repeatSaves(enc: GridEncounter, id: string, log: CombatLog): void {
  const ref = enc.slot(id)?.ref;
  if (!ref) return;
  for (const c of [...ref.conditions]) {
    if (!c.save) continue;
    const save = targetSave(ref, c.save.ability, c.save.dc, c.name, { consumeInspiration: false });
    log.push({
      kind: 'save',
      who: ref.name,
      ability: c.save.ability,
      dc: c.save.dc,
      natural: save.natural,
      total: save.total,
      success: save.success,
      effect: save.success ? `shakes off ${c.name}` : `still ${c.name}`,
    });
    if (save.success) ref.removeCondition(c.name);
  }
}
