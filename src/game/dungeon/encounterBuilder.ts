/**
 * Builds a monster set for a combat room, drawn to a target DMG encounter-difficulty budget for
 * the current party. Uses the vendored suggestEncounterDifficulty / encounterMultiplier and the
 * bundled SRD monster index.
 *
 * @module game/dungeon/encounterBuilder
 */

import { Seed } from '../rng/seed';
import {
  suggestEncounterDifficulty,
  type EncounterDifficulty,
} from '../../engine/encounter';
import { entriesForCRRange, loadStatBlock, type MonsterIndexEntry, type SrdStatBlock } from '../../data/monsterSource';
import { Monster } from '../combat/Monster';

import { TUNING } from '../config/tuning';


/** A CR window appropriate for a party of `avgLevel`. */
function crWindow(avgLevel: number, kind: 'combat' | 'elite' | 'boss'): [number, number] {
  if (kind === 'boss') return [Math.max(1, avgLevel - 1), avgLevel + 4];
  if (kind === 'elite') return [Math.max(0.5, avgLevel / 3), avgLevel + 1];
  return [Math.max(0.125, avgLevel / 6), Math.max(1, avgLevel * 0.75)];
}

export interface BuiltEncounter {
  monsters: Monster[];
  targetDifficulty: EncounterDifficulty;
  achievedDifficulty: EncounterDifficulty;
  totalXP: number;
}

/**
 * Draws monsters until the multiplier-adjusted XP reaches `target` difficulty (or a monster cap
 * is hit). A boss room adds one apex creature plus a couple of minions.
 */
export async function buildEncounter(
  partyLevels: number[],
  target: EncounterDifficulty,
  opts: { seed: string; kind: 'combat' | 'elite' | 'boss'; maxMonsters?: number },
): Promise<BuiltEncounter> {
  const rng = new Seed(`${opts.seed}:encounter`);
  const avgLevel = partyLevels.reduce((a, b) => a + b, 0) / partyLevels.length;
  const [minCR, maxCR] = crWindow(avgLevel, opts.kind);
  const cap = opts.maxMonsters ?? (opts.kind === 'boss' ? 5 : 8);

  const pool = await entriesForCRRange(minCR, maxCR);
  if (pool.length === 0) {
    return { monsters: [], targetDifficulty: target, achievedDifficulty: 'trivial', totalXP: 0 };
  }

  const chosen: MonsterIndexEntry[] = [];

  if (opts.kind === 'boss') {
    const apexPool = pool.filter((e) => e.cr >= avgLevel).sort((a, b) => b.cr - a.cr);
    chosen.push(apexPool[0] ?? pool.sort((a, b) => b.cr - a.cr)[0]);
  }

  // Stop once the multiplier-adjusted XP reaches the (budget-scaled) target threshold.
  const thresholds = suggestEncounterDifficulty(partyLevels, []).partyThresholds;
  const targetXP =
    { trivial: 0, easy: thresholds.easy, medium: thresholds.medium, hard: thresholds.hard, deadly: thresholds.deadly }[
      target
    ] * TUNING.ENCOUNTER_BUDGET_SCALE;

  let guard = 0;
  while (chosen.length < cap && guard++ < 40) {
    const adjusted = suggestEncounterDifficulty(
      partyLevels,
      chosen.map((e) => e.xp),
    ).adjustedXP;
    if (chosen.length > 0 && adjusted >= targetXP) break;
    chosen.push(rng.choice(pool));
  }

  // Label duplicates.
  const nameCounts = new Map<string, number>();
  const monsters: Monster[] = [];
  for (const entry of chosen) {
    const block = (await loadStatBlock(entry.slug)) as SrdStatBlock | null;
    if (!block) continue;
    const n = (nameCounts.get(entry.name) ?? 0) + 1;
    nameCounts.set(entry.name, n);
    const total = chosen.filter((e) => e.name === entry.name).length;
    monsters.push(new Monster(block, { instanceLabel: total > 1 ? `${entry.name} ${n}` : entry.name }));
  }

  const finalXP = monsters.reduce((sum, m) => sum + m.xp, 0);
  return {
    monsters,
    targetDifficulty: target,
    achievedDifficulty: suggestEncounterDifficulty(
      partyLevels,
      monsters.map((m) => m.xp),
    ).difficulty,
    totalXP: finalXP,
  };
}
