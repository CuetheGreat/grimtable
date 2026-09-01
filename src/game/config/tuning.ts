/**
 * All the balance knobs in one place, so difficulty can be tuned without hunting through the
 * combat and dungeon code. Every value here is a deliberate deviation from raw 5e/DMG math to
 * make an auto-resolvable roguelike winnable-but-real.
 *
 * @module game/config/tuning
 */

export const TUNING = {
  /** Rolled monster damage is multiplied by this before it lands. <1 takes the edge off. */
  MONSTER_DAMAGE_SCALE: 0.8,

  /** The DMG encounter XP budget for a room is multiplied by this when drawing monsters. */
  ENCOUNTER_BUDGET_SCALE: 0.75,

  /** Displayed XP is scaled down from the raw multiplier-adjusted budget sum (cosmetic; leveling is milestone). */
  XP_DISPLAY_SCALE: 0.15,

  /** Short rests allowed per floor. */
  SHORT_RESTS_PER_FLOOR: 2,

  /** A combatant at or below this HP fraction is "bloodied" — the auto-AI plays defensively. */
  BLOODIED_FRACTION: 0.4,

  /** Rounds a Barbarian's Rage lasts (5e: 1 minute = 10 rounds). */
  RAGE_ROUNDS: 10,

  /** Difficulty ramp: fraction-of-run thresholds for the standard combat-room target. */
  DIFFICULTY_RAMP: {
    easyUntil: 0.35,
    mediumUntil: 0.7,
    hardUntil: 0.92,
    // beyond hardUntil -> 'deadly' only for the boss; a plain combat room caps at 'hard'.
  },
} as const;
