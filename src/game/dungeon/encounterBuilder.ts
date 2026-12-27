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
import { entriesForCRRange, loadMonsterIndex, loadStatBlock, type MonsterIndexEntry, type SrdStatBlock } from '../../data/monsterSource';
import { Monster } from '../combat/Monster';
import { ELITE_AFFIXES } from '../combat/eliteAffixes';

import { TUNING } from '../config/tuning';
import { CRYPT, type Theme } from './themes';


/** A CR window appropriate for a party of `avgLevel`. */
function crWindow(avgLevel: number, kind: 'combat' | 'elite' | 'boss'): [number, number] {
  if (kind === 'boss') return [Math.max(1, avgLevel - 1), avgLevel + TUNING.BOSS.APEX_OVER[1]];
  if (kind === 'elite') return [Math.max(0.5, avgLevel / 3), avgLevel + 1];
  return [Math.max(0.125, avgLevel / 6), Math.max(1, avgLevel * 0.75)];
}

export interface BuiltEncounter {
  monsters: Monster[];
  targetDifficulty: EncounterDifficulty;
  achievedDifficulty: EncounterDifficulty;
  totalXP: number;
  /** Set when the room is themed: the board should be cut to match. */
  theme?: Theme;
}

/**
 * Draws monsters until the multiplier-adjusted XP reaches `target` difficulty (or a monster cap
 * is hit). A boss room adds one apex creature plus a couple of minions.
 */
export async function buildEncounter(
  partyLevels: number[],
  target: EncounterDifficulty,
  opts: {
    seed: string;
    kind: 'combat' | 'elite' | 'boss';
    maxMonsters?: number;
    /** Slug of a creature that has to be among them. */
    lead?: string;
    /** Creature types to draw from, where enough of them suit the level. */
    types?: readonly string[];
    /** Run-difficulty multipliers (Burden, Mercenary Contract). */
    budgetMult?: number;
    damageMult?: number;
    hpMult?: number;
  },
): Promise<BuiltEncounter> {
  const rng = new Seed(`${opts.seed}:encounter`);
  const avgLevel = partyLevels.reduce((a, b) => a + b, 0) / partyLevels.length;
  const [minCR, maxCR] = crWindow(avgLevel, opts.kind);
  const cap = opts.maxMonsters ?? (opts.kind === 'boss' ? 5 : 8);

  // Nothing here has water in it.
  let pool = (await entriesForCRRange(minCR, maxCR)).filter((e) => !e.aquatic);
  if (pool.length === 0) {
    return { monsters: [], targetDifficulty: target, achievedDifficulty: 'trivial', totalXP: 0 };
  }

  const isApex = (e: MonsterIndexEntry) => e.cr >= avgLevel + TUNING.BOSS.APEX_OVER[0];
  // Its own seed, so rooms that stay unthemed draw what they always did.
  let theme: Theme | undefined;
  const asked = pool.filter((e) => opts.types?.includes(e.type));
  if (asked.length >= TUNING.THEMES.MIN_KINDS) pool = asked;
  else if (new Seed(`${opts.seed}:theme`).nextFloat() < TUNING.THEMES.CRYPT_CHANCE) {
    const dwellers = pool.filter((e) => e.type === CRYPT.type);
    if (
      dwellers.length >= TUNING.THEMES.MIN_KINDS &&
      (opts.kind !== 'boss' || dwellers.some(isApex))
    ) {
      theme = CRYPT;
      pool = dwellers;
    }
  }

  const chosen: MonsterIndexEntry[] = [];

  if (opts.kind === 'boss') {
    // Any creature clearly above the party can be the boss, so the last room isn't the same
    // stat block every run.
    const apexPool = pool.filter(isApex);
    chosen.push(
      apexPool.length ? rng.choice(apexPool) : pool.reduce((a, b) => (b.cr > a.cr ? b : a)),
    );
  }

  if (opts.lead) {
    const lead = (await loadMonsterIndex()).find((e) => e.slug === opts.lead);
    if (lead) chosen.push(lead);
  }

  // Stop once the multiplier-adjusted XP reaches the (budget-scaled) target threshold.
  const thresholds = suggestEncounterDifficulty(partyLevels, []).partyThresholds;
  const targetXP =
    { trivial: 0, easy: thresholds.easy, medium: thresholds.medium, hard: thresholds.hard, deadly: thresholds.deadly }[
      target
    ] *
    TUNING.ENCOUNTER_BUDGET_SCALE *
    (opts.budgetMult ?? 1);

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
  const leader = chosen.reduce((a, b) => (b.cr > a.cr ? b : a));
  const affix = opts.kind === 'elite' ? rng.choice(ELITE_AFFIXES) : undefined;
  let led = false;
  for (const entry of chosen) {
    const block = (await loadStatBlock(entry.slug)) as SrdStatBlock | null;
    if (!block) continue;
    const n = (nameCounts.get(entry.name) ?? 0) + 1;
    nameCounts.set(entry.name, n);
    const total = chosen.filter((e) => e.name === entry.name).length;
    const leads: boolean = entry === leader && !led;
    led ||= leads;
    const boss = leads && opts.kind === 'boss';
    monsters.push(
      new Monster(block, {
        instanceLabel: total > 1 ? `${entry.name} ${n}` : entry.name,
        affix: leads ? affix : undefined,
        boss,
        damageMult: (opts.damageMult ?? 1) * (boss ? TUNING.BOSS.DAMAGE : 1),
        hpMult: (opts.hpMult ?? 1) * (boss ? TUNING.BOSS.HP : 1),
      }),
    );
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
    theme,
  };
}
