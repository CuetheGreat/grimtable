/**
 * Initiative order, turn tracking, and DMG XP-budget math. Vendored from dnd_mcp/src/encounter.ts
 * as-is, except the `./character.js` import is extensionless. Operates on the plain `Combatant`
 * interface, never a `Character` instance.
 */

import { addConditionToList, removeConditionFromList, type Condition } from './character';

/**
 * A combatant's position relative to whoever's turn it was when last declared. Descriptive only:
 * once declared, the label doesn't track whose turn it currently is.
 */
export type Zone = 'melee' | 'near' | 'far' | 'distant';

export interface Combatant {
  name: string;
  ac: number;
  hp: number;
  maxHp: number;
  initiative: number;
  isPersistedCharacter: boolean;
  xp: number;
  monsterName?: string;
  team?: string;
  conditions?: Condition[];
  zone?: Zone;
  sizeCategory?: string;
}

/** One entry in `Encounter.upcomingTurns()`'s lookahead queue. */
export interface UpcomingTurn {
  combatant: Combatant;
  round: number;
  startsNewRound: boolean;
}

export class Encounter {
  combatants: Combatant[];
  turnIndex: number;
  round: number;
  version: number;

  constructor(combatants: Combatant[]) {
    if (combatants.length === 0) {
      throw new Error('Encounter requires at least one combatant.');
    }
    for (const c of combatants) {
      if (c.maxHp <= 0) {
        throw new Error(`Combatant "${c.name}"'s maxHp must be positive, got ${c.maxHp}.`);
      }
      if (c.hp < 0) {
        throw new Error(`Combatant "${c.name}"'s hp can't be negative, got ${c.hp}.`);
      }
      if (c.ac <= 0) {
        throw new Error(`Combatant "${c.name}"'s ac must be positive, got ${c.ac}.`);
      }
    }

    this.combatants = [...combatants].sort((a, b) => b.initiative - a.initiative);
    this.turnIndex = 0;
    this.round = 1;
    this.version = 0;
  }

  getInitiativeOrder(): Combatant[] {
    return [...this.combatants].sort((a, b) => b.initiative - a.initiative);
  }

  private combatantAt(turnIndex: number): Combatant {
    return this.combatants[turnIndex % this.combatants.length];
  }

  getCurrentTurn(): Combatant {
    return this.combatantAt(this.turnIndex);
  }

  private scanForward(fromTurnIndex: number): { turnIndex: number; roundsAdvanced: number } {
    let turnIndex = fromTurnIndex;
    let roundsAdvanced = 0;
    for (let i = 0; i < this.combatants.length; i++) {
      turnIndex++;
      if (turnIndex % this.combatants.length === 0) {
        roundsAdvanced++;
      }
      if (this.combatantAt(turnIndex).hp > 0) {
        return { turnIndex, roundsAdvanced };
      }
    }
    return { turnIndex, roundsAdvanced };
  }

  nextTurn(): Combatant {
    this.version++;
    const { turnIndex, roundsAdvanced } = this.scanForward(this.turnIndex);
    this.turnIndex = turnIndex;
    this.round += roundsAdvanced;
    return this.getCurrentTurn();
  }

  upcomingTurns(count = 3): UpcomingTurn[] {
    if (this.combatants.filter((c) => c.hp > 0).length <= 1) {
      return [];
    }
    const result: UpcomingTurn[] = [];
    let turnIndex = this.turnIndex;
    let round = this.round;
    for (let i = 0; i < count; i++) {
      const scan = this.scanForward(turnIndex);
      turnIndex = scan.turnIndex;
      round += scan.roundsAdvanced;
      result.push({
        combatant: this.combatantAt(turnIndex),
        round,
        startsNewRound: scan.roundsAdvanced > 0,
      });
    }
    return result;
  }

  applyDamage(targetName: string, damage: number): Combatant {
    const target = this.combatants.find((c) => c.name === targetName);
    if (!target) {
      throw new Error(`Combatant "${targetName}" not found.`);
    }
    target.hp = Math.max(0, target.hp - damage);
    this.version++;
    return target;
  }

  heal(targetName: string, amount: number): Combatant {
    const target = this.combatants.find((c) => c.name === targetName);
    if (!target) {
      throw new Error(`Combatant "${targetName}" not found.`);
    }
    target.hp = Math.min(target.maxHp, target.hp + amount);
    this.version++;
    return target;
  }

  setHp(targetName: string, hp: number): Combatant {
    const target = this.combatants.find((c) => c.name === targetName);
    if (!target) {
      throw new Error(`Combatant "${targetName}" not found.`);
    }
    target.hp = Math.max(0, hp);
    this.version++;
    return target;
  }

  setConditions(targetName: string, conditions: Condition[]): Combatant {
    const target = this.combatants.find((c) => c.name === targetName);
    if (!target) {
      throw new Error(`Combatant "${targetName}" not found.`);
    }
    target.conditions = conditions;
    this.version++;
    return target;
  }

  setZone(targetName: string, zone: Zone): Combatant {
    const target = this.combatants.find((c) => c.name === targetName);
    if (!target) {
      throw new Error(`Combatant "${targetName}" not found.`);
    }
    target.zone = zone;
    return target;
  }

  addCondition(
    combatantName: string,
    name: string,
    options?: { level?: number; roundsRemaining?: number },
  ): Combatant {
    const combatant = this.findAdHocCombatant(combatantName);
    combatant.conditions = addConditionToList(combatant.conditions ?? [], name, options);
    this.version++;
    return combatant;
  }

  removeCondition(combatantName: string, name: string, options?: { levels?: number }): Combatant {
    const combatant = this.findAdHocCombatant(combatantName);
    combatant.conditions = removeConditionFromList(combatant.conditions ?? [], name, options);
    this.version++;
    return combatant;
  }

  private findAdHocCombatant(name: string): Combatant {
    const combatant = this.combatants.find((c) => c.name === name);
    if (!combatant) {
      throw new Error(`Combatant "${name}" not found.`);
    }
    if (combatant.isPersistedCharacter) {
      throw new Error(
        `"${name}" is a persisted character -- edit its conditions on the Character, which the turn loop syncs onto this combatant.`,
      );
    }
    return combatant;
  }

  totalXPEarned(): number {
    return this.combatants.filter((c) => c.hp <= 0).reduce((total, c) => total + c.xp, 0);
  }

  isCombatOver(): boolean {
    const conscious = this.combatants.filter((c) => c.hp > 0);
    const teamsInUse = new Set(this.combatants.map((c) => c.team)).size > 1;
    return teamsInUse
      ? new Set(conscious.map((c) => c.team)).size <= 1
      : conscious.length <= 1;
  }
}

export interface XPThresholds {
  easy: number;
  medium: number;
  hard: number;
  deadly: number;
}

/**
 * Standard D&D 5e (2014 DMG) "XP Thresholds by Character Level" table. Well-established published
 * reference values, not from any cached SRD file (this is DMG content, never open SRD text).
 */
export const XP_THRESHOLDS_BY_LEVEL: Record<number, XPThresholds> = {
  1: { easy: 25, medium: 50, hard: 75, deadly: 100 },
  2: { easy: 50, medium: 100, hard: 150, deadly: 200 },
  3: { easy: 75, medium: 150, hard: 225, deadly: 400 },
  4: { easy: 125, medium: 250, hard: 375, deadly: 500 },
  5: { easy: 250, medium: 500, hard: 750, deadly: 1100 },
  6: { easy: 300, medium: 600, hard: 900, deadly: 1400 },
  7: { easy: 350, medium: 750, hard: 1100, deadly: 1700 },
  8: { easy: 450, medium: 900, hard: 1400, deadly: 2100 },
  9: { easy: 550, medium: 1100, hard: 1600, deadly: 2400 },
  10: { easy: 600, medium: 1200, hard: 1900, deadly: 2800 },
  11: { easy: 800, medium: 1600, hard: 2400, deadly: 3600 },
  12: { easy: 1000, medium: 2000, hard: 3000, deadly: 4500 },
  13: { easy: 1100, medium: 2200, hard: 3400, deadly: 5100 },
  14: { easy: 1250, medium: 2500, hard: 3800, deadly: 5700 },
  15: { easy: 1400, medium: 2800, hard: 4300, deadly: 6400 },
  16: { easy: 1600, medium: 3200, hard: 4800, deadly: 7200 },
  17: { easy: 2000, medium: 3900, hard: 5900, deadly: 8800 },
  18: { easy: 2100, medium: 4200, hard: 6300, deadly: 9500 },
  19: { easy: 2400, medium: 4900, hard: 7300, deadly: 10900 },
  20: { easy: 2800, medium: 5700, hard: 8500, deadly: 12700 },
};

/**
 * The DMG's encounter multiplier: more simultaneous monsters means more actions per round, so
 * total monster XP is scaled up before comparing against the party's thresholds. The tier shifts
 * up one column for a small party (1-2) and down one column for a large party (6+).
 */
export function encounterMultiplier(monsterCount: number, partySize: number): number {
  const tiers = [
    { max: 1, base: 1 },
    { max: 2, base: 1.5 },
    { max: 6, base: 2 },
    { max: 10, base: 2.5 },
    { max: 14, base: 3 },
    { max: Infinity, base: 4 },
  ];
  const shiftedTiers =
    partySize <= 2
      ? [1.5, 2, 2.5, 3, 4, 4]
      : partySize >= 6
        ? [0.5, 1, 1.5, 2, 2.5, 3]
        : tiers.map((t) => t.base);

  const index = tiers.findIndex((t) => monsterCount <= t.max);
  return shiftedTiers[index === -1 ? shiftedTiers.length - 1 : index];
}

export type EncounterDifficulty = 'trivial' | 'easy' | 'medium' | 'hard' | 'deadly';

export interface EncounterDifficultyResult {
  totalMonsterXP: number;
  adjustedXP: number;
  partyThresholds: XPThresholds;
  difficulty: EncounterDifficulty;
}

/** Sums the party's per-level thresholds and compares the monsters' multiplier-adjusted XP against them. */
export function suggestEncounterDifficulty(
  partyLevels: number[],
  monsterXPs: number[],
): EncounterDifficultyResult {
  const partyThresholds = partyLevels.reduce<XPThresholds>(
    (totals, level) => {
      const t = XP_THRESHOLDS_BY_LEVEL[level];
      if (!t) {
        throw new Error(`No XP threshold for party level ${level} (valid range: 1-20)`);
      }
      return {
        easy: totals.easy + t.easy,
        medium: totals.medium + t.medium,
        hard: totals.hard + t.hard,
        deadly: totals.deadly + t.deadly,
      };
    },
    { easy: 0, medium: 0, hard: 0, deadly: 0 },
  );

  const totalMonsterXP = monsterXPs.reduce((sum, xp) => sum + xp, 0);
  const adjustedXP = totalMonsterXP * encounterMultiplier(monsterXPs.length, partyLevels.length);

  let difficulty: EncounterDifficulty = 'trivial';
  if (adjustedXP >= partyThresholds.deadly) difficulty = 'deadly';
  else if (adjustedXP >= partyThresholds.hard) difficulty = 'hard';
  else if (adjustedXP >= partyThresholds.medium) difficulty = 'medium';
  else if (adjustedXP >= partyThresholds.easy) difficulty = 'easy';

  return { totalMonsterXP, adjustedXP, partyThresholds, difficulty };
}
