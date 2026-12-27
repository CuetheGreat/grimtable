/**
 * All the balance knobs in one place, so difficulty can be tuned without hunting through the
 * combat and dungeon code. Every value here is a deliberate deviation from raw 5e/DMG math to
 * make an auto-resolvable roguelike winnable-but-real.
 *
 * These numbers were fitted against `tests/playthrough.sim.test.ts` — 72 full 15-floor runs
 * under a naive auto-player (walks to the boss, fights everything, rests only when badly hurt).
 * At the values below naive play wins ~60%, reaches the boss at party level ~17, and loses mostly
 * to the boss, with the rest of the TPKs spread across floors 3-13. Re-run that test
 * after touching anything here.
 *
 * @module game/config/tuning
 */

import type { Tier } from '../rooms/skillCheck';

export const TUNING = {
  /**
   * Rolled monster attack damage is multiplied by this before it lands (after crit/bonus dice,
   * before Rage/species resistances; `resolveAttack.ts`). An auto-resolved party never kites or
   * spreads out, so raw 5e damage over-punishes it. Fitted together with the two knobs below on
   * 210 runs outside the guard's seeds (60% naive wins). Raising this to 1.0 costs a few points
   * and moves deaths earlier (floors 7-10); re-fit in small steps and on more than 72 seeds,
   * where the noise alone is about +/-6 points.
   */
  MONSTER_DAMAGE_SCALE: 0.85,

  /**
   * Same idea for save-based monster damage: breath weapons, area slams and on-hit poison. Lower
   * than the attack scale because these land on several PCs at once and even a save takes half.
   */
  MONSTER_SPECIAL_SCALE: 0.45,

  /**
   * The boss acts between the party's turns, so its raw numbers come down to pay for it.
   * `APEX_OVER` is the CR band above party level it is drawn from; `LEGENDARY` the out-of-turn
   * actions per round (for a stat block with legendary actions / without).
   */
  BOSS: { DAMAGE: 0.45, HP: 0.6, APEX_OVER: [1, 4], LEGENDARY: [2, 1] },

  /** The DMG encounter XP budget for a room is multiplied by this when drawing monsters. */
  ENCOUNTER_BUDGET_SCALE: 0.75,

  /**
   * Grid-combat knobs. `START_SEPARATION` is the column gap between the party's deployment edge
   * and the monsters' (see `GridEncounter.assignStartPositions`). The band model had monsters
   * effectively one move from the party; a wide grid gap hands the auto-party several free
   * ranged rounds while the monsters close, which spiked the naive win rate. Keep it tight.
   */
  GRID: {
    START_SEPARATION: 6,
    /** Bonus to hit anyone standing on lower ground. */
    HIGH_GROUND_TO_HIT: 2,
    /** Steps (5 ft each) a creature can drop without climbing down or, if pushed, being hurt. */
    SAFE_DROP: 1,
  },

  /**
   * Combat-board generation. `HAZARDS_ENABLED` gates the environmental-hazard overlay pass so a
   * balance regression can be bisected between the structural archetypes and the hazard layer
   * (the sim flips this flag; unit tests pass `makeBattlefield({ hazards })` directly).
   */
  BOARD: {
    HAZARDS_ENABLED: true,
  },

  /** Themed rooms (docs/core-gameplay-design.md §18). A fight is a crypt this often, if at least
   * `MIN_KINDS` sorts of undead suit the party's level. */
  THEMES: { CRYPT_CHANCE: 0.25, MIN_KINDS: 3 },

  /** Displayed lifetime XP is scaled down from the raw budget sum — cosmetic only (`stats.xpEarned`). */
  XP_DISPLAY_SCALE: 0.15,

  /**
   * Hybrid leveling. A milestone level is granted on every floor advance (party level >= floor);
   * on top of that, *display-scaled* encounter XP (`rawXp * XP_DISPLAY_SCALE`) plus flat
   * `EVENT_XP_ON_SUCCESS` from solved rooms is *banked*, and each time it crosses
   * `bonusLevelCost` the party gains an extra level (capped at 20). `bonusLevelCost(level) =
   * round(BASE * (1 + level * SLOPE))`. A greedy clear nets ~4-6 bonus levels over 15 floors
   * (sim: level 16-19 at the boss); a skip-heavy run nets ~1-2. Deliberately NOT 5e's
   * `xpThresholdForLevel` (L20 = 355k — far too steep once compressed into one run).
   *
   * NOTE: combat banks the *scaled* XP, matching these constants — banking the raw DMG sum
   * (~6.7x larger) made one deadly fight worth 1-3 bonus levels and the party hit L20 by floor
   * ~10, which in turn shoved every mid/late room into deadly. See `settleCombatIfOver`.
   */
  BONUS_LEVEL_XP_BASE: 220,
  BONUS_LEVEL_XP_SLOPE: 0.55,
  /** A solved event / puzzle check contributes this much to the XP bank (feeds bonus leveling). */
  EVENT_XP_ON_SUCCESS: 40,

  /** God Rooms & Blessings (docs/core-gameplay-design.md §5). Blessings are persistent in-run
   * modifiers; Favor is the run-scoped currency that buys them. */
  BLESSING_CAP_PER_RUN: 6,
  /** Shrine "Offering": pay this % of each PC's max HP (floored at 1 HP) for +1 Favor. */
  SHRINE_OFFERING_HP_PCT: 15,
  /** Shrine "Offering": alternative gold cost for +1 Favor. */
  SHRINE_OFFERING_GOLD: 50,
  /** Favor spent to petition a declined god for one random lesser Blessing. */
  GOD_PETITION_FAVOR: 2,

  /** Forge Rooms & Emberstone (docs/core-gameplay-design.md §7). Emberstone is the third
   * currency (gold / Favor / Emberstone). A run nets ~10-16: elites 1 each, boss 3, two treasure
   * hoards 2 each, one Cold Anvil salvage ~2. */
  FORGE: {
    EMBER_PER_ELITE: 1,
    EMBER_PER_BOSS: 3,
    EMBER_PER_HOARD: 2,
    /** Emberstone to REACH +2 / +3. Drops arrive at +1, so only two steps exist. */
    ENHANCE_EMBER: { 2: 2, 3: 4 } as Record<number, number>,
    /** Gold co-cost for the same steps. */
    ENHANCE_GOLD: { 2: 150, 3: 600 } as Record<number, number>,
    REFORGE_EMBER: 2,
    TEMPER_EMBER: 1,
    TEMPER_DAMAGE: 2,
    /** The Smith's Wager: `ENOUGH` good strikes finish a piece of work and `MASTER` make it a
     * masterwork. The imp starts `IMP` paces from the Emberstone. */
    WAGER: { WIDTH: 8, HEIGHT: 5, ENOUGH: 3, MASTER: 5, IMP: 3 },
  },

  /** The Goblin Market (docs/core-gameplay-design.md §21). */
  MARKET: {
    WIDTH: 9,
    HEIGHT: 4,
    BELLS: 4,
    /** Bells the rival needs to reach a stall. */
    LEGS: 2,
    /** Shares of a thing's worth that the counter and the rival pay. */
    SELL: 0.5,
    BAIT: 0.75,
    /** Most the shopkeeper has to spend, and the rival too: worth goes up tenfold with each rarity,
     * and without a limit one spare rare item would buy out every shop in the run. */
    PURSE: 150,
    PURSE_PER_LEVEL: 50,
    /** What plain gear is worth, and what a masterwork or a flaw does to anything else. */
    PLAIN: 10,
    MASTERWORK: 1.25,
    FLAW: 0.85,
    HAGGLE_OFF: 0.25,
    HAGGLE_UP: 0.15,
    /** Stealing is harder than the rest: it costs nothing if it works. */
    STEAL_DC: 5,
  },

  /** Puzzle Rooms (docs/core-gameplay-design.md §6). An interactive X-successes-before-Y-failures
   * challenge; the player assigns a living PC per obstacle. */
  PUZZLE: {
    /** Obstacle tier by act (1|2|3). The vault set-piece overrides with VAULT_TIER. */
    TIER_BY_ACT: { 1: 'easy', 2: 'medium', 3: 'hard' } as Record<number, Tier>,
    VAULT_TIER: 'brutal' as Tier,
    /** [successesNeeded, failuresAllowed] by size. */
    SIZE: { standard: [3, 3], setpiece: [5, 3] } as Record<string, [number, number]>,
    /** Full success: reward item rolled this many rarity steps above treasure parity. */
    FULL_RARITY_STEP: 1,
    /** Zero-success trap: every living PC loses this % of max HP. */
    CONSOLATION_DAMAGE_PCT: 10,
    /** Pressure-Floor / Collapsing-Span per-obstacle failure rider: the assigned PC loses this % max HP. */
    PRESSURE_FAIL_DAMAGE_PCT: 8,
    /** Vault attempted with no Vault Key: +this to every obstacle DC. */
    VAULT_NO_KEY_DC_DELTA: 2,
    /** Partial success banks this fraction of EVENT_XP_ON_SUCCESS (rounded). */
    PARTIAL_XP_FRACTION: 0.5,
    /** The Pressure Floor board. `TRAPS` by act; spikes take `SPIKE_PCT` of max HP plus
     * `DANGER_PCT` per point of danger; a caught hero takes `FALL` sound plates down
     * with them. A failed look costs `DANGER_PCT` as a dart. */
    FLOOR: {
      WIDTH: 8,
      HEIGHT: 5,
      TRAPS: { 1: 9, 2: 11, 3: 12 } as Record<number, number>,
      SPIKE_PCT: 15,
      DANGER_PCT: 8,
      FALL: 2,
    },
    /** The Hall of Mirrors board. `MIRRORS` and how many are `FALSE` by act; `BENDS` the fewest
     * mirrors any way through may use (light leaves the way it came in, so 5 is really 6). Burns cost what the floor's spikes do. */
    HALL: {
      WIDTH: 9,
      HEIGHT: 6,
      MIRRORS: { 1: 9, 2: 10, 3: 11 } as Record<number, number>,
      FALSE: { 1: 2, 2: 3, 3: 4 } as Record<number, number>,
      BENDS: { 1: 4, 2: 5, 3: 5 } as Record<number, number>,
    },
    /** The Collapsing Span board. `GONE` slabs at the start, and the `ROLLS` that even the best
     * crossing owes, by act. A wedge adds `WEDGE`; a failed crossing cracks `SHOCK` slabs nearby.
     * Falls cost what the floor's spikes do. */
    SPAN: {
      WIDTH: 9,
      HEIGHT: 4,
      GONE: { 1: 5, 2: 6, 3: 7 } as Record<number, number>,
      ROLLS: { 1: 2, 2: 2, 3: 3 } as Record<number, number>,
      WEDGE: 2,
      SHOCK: 2,
    },
    /** The Sigil Lock board, by act: how many rings are `UNREAD` at first, and the fewest and most
     * `TURNS` the best order may take. That order always owes one roll, which is as many as three
     * rings ever can; four rings proved too tangled to think through. Burns cost what the floor's
     * spikes do. */
    LOCK: {
      RINGS: 3,
      UNREAD: { 1: 1, 2: 1, 3: 2 } as Record<number, number>,
      TURNS: { 1: [3, 3], 2: [4, 4], 3: [5, 5] } as Record<number, [number, number]>,
    },
    /** The Sealed Vault (§6.9). `GLYPHS` the dials carry, and how many old pulls are `MARKS` on the
     * wall. Its own rolls sit `EASE` under the set-piece tier, which is for forcing the door. */
    VAULT: { GLYPHS: { 1: 5, 2: 5, 3: 6 } as Record<number, number>, MARKS: 1, EASE: -6 },
    /** The Hall of Darkness (§6.10). Squares a turn: a creeping hero goes `PACE`, or `SIGHTED` with
     * darksight, a dashing one `DASH`; what hunts them goes `HUNT` toward a noise and `HOME` back.
     * Stones fly `THROW` squares. By act: `PILLARS`, how many `STONES` there are, and the
     * `DANGER` it starts at. Claws cost what spikes do. */
    DARK: {
      WIDTH: 9,
      HEIGHT: 6,
      PACE: 2,
      SIGHTED: 3,
      DASH: 4,
      THROW: 4,
      HUNT: 3,
      HOME: 1,
      PILLARS: { 1: 14, 2: 14, 3: 16 } as Record<number, number>,
      STONES: { 1: 2, 2: 2, 3: 1 } as Record<number, number>,
      DANGER: { 1: 1, 2: 2, 3: 3 } as Record<number, number>,
    },
    /** The Cursed Tome (§6.11). `STROKES` the page takes at the very least, by act: every one after
     * the first owes a roll. `BLOTS` is the fewest and most of the page that is spoilt. */
    TOME: {
      WIDTH: 7,
      HEIGHT: 5,
      STROKES: { 1: 2, 2: 2, 3: 3 } as Record<number, number>,
      BLOTS: [5, 11] as [number, number],
    },
    /** The Riddle Door (§6.12), by act: how many of the six faces lie, and how many are `SILENT` until
     * asked. `OPEN` is the fewest and most keepers their first words leave possible. */
    FACES: {
      LIARS: { 1: 2, 2: 2, 3: 3 } as Record<number, number>,
      SILENT: { 1: 1, 2: 2, 3: 2 } as Record<number, number>,
      OPEN: [3, 5] as [number, number],
    },
  },

  /** Treasure rooms, The Stolen Cup (§19). The bag starts with `CALM` pale stones; lifting a piece
   * adds its `NOISE` in dark ones (double on a slip), a snapping chest `BITE`, a botched look or tune
   * `SLIP`, and a good tune takes out `HUSH`. `WAKES` dark draws wake the sleeper. A hero carries
   * `HANDS` pieces. The finest is `PRIZE_STEP` rarity steps up, and is come for `HUNT_FLOORS` later. */
  HOARD: {
    WIDTH: 9,
    HEIGHT: 5,
    CALM: 10,
    NOISE: { vial: 1, coins: 2, chest: 2, embers: 2, prize: 4 },
    BITE: 4,
    SLIP: 1,
    HUSH: 3,
    WAKES: 2,
    HANDS: 2,
    PRIZE_STEP: 1,
    HUNT_FLOORS: 2,
  },
  /** Rest rooms, The Long Watch (§20). The night is `WATCHES` long. What is out there starts `PACES`
   * off, and comes `CREEP` closer each watch by how high the fire is: low, steady, high.
   * The fire burns as many logs as its level, 0 to 2, and a job its `COST` on top. `ENOUGH` watches
   * asleep are a full rest; one mends to `HALF`. A meal is worth `MEAL` temporary hit points and one
   * a level; a thief gets `STOLEN` of the gold; the sleeping are `GROGGY` when a fight starts. */
  CAMP: {
    WIDTH: 10,
    HEIGHT: 5,
    WATCHES: 3,
    ENOUGH: 2,
    LOGS: 5,
    COST: { cook: 2, brew: 2, tale: 1, pray: 1, welcome: 1 },
    PACES: 3,
    CREEP: { beasts: [2, 1, 0], raiders: [0, 1, 2] },
    HALF: 0.5,
    GROGGY: -10,
    MEAL: 3,
    STOLEN: 0.15,
    STRANGER: 0.5,
  },
  /** Marks a party can carry at once. */
  MARKS_MAX: 3,

  /** Blood Altar (docs/core-gameplay-design.md §12.2). Repeatable HP-for-loot: each living PC
   * pays `BASE + pulls * STEP` % of max HP (floored at 1) for one item rolled `RARITY_STEP`
   * tiers above parity. */
  BLOOD_ALTAR: { BASE_HP_PCT: 15, STEP_HP_PCT: 5, RARITY_STEP: 1 },

  /** Assorted §12 room payouts/penalties that were previously inline literals. Grouped here so a
   * tuning pass can see them; the event-table content percentages (`damagePct` etc.) stay
   * inline as authored content. */
  ROOMS: {
    /** Shrine "Mend": heal this fraction of each PC's max HP, party-wide (also lifts one curse). */
    SHRINE_MEND_HP_FRACTION: 0.25,
    /** Stash: gold banked at the Stash is returned at the boss times this (interest). */
    STASH_PAYOUT_MULT: 1.05,
    /** A hired ally takes this fraction of the party's gold when its contract lapses. */
    ALLY_DEPARTURE_GOLD_CUT: 0.1,
    /** Trophy Hall: buff scales one tier per this many lifetime kills, capped at `TROPHY_MAX_TIER`. */
    TROPHY_KILLS_PER_TIER: 12,
    TROPHY_MAX_TIER: 3,
    /** Collapsing Cavern: successes needed before `COLLAPSE_ROUNDS` assignments run out. */
    COLLAPSE_SUCCESSES: 4,
    COLLAPSE_ROUNDS: 5,
    /** Collapsing Cavern timeout: every living PC loses this fraction of max HP (min 1, non-lethal)
     * and the party is dropped a floor. */
    COLLAPSE_TIMEOUT_HP_FRACTION: 0.12,
    /** Collapsing Cavern prize: item rolled this many rarity steps above parity. */
    COLLAPSE_PRIZE_RARITY_STEP: 1,
  },

  /**
   * Burden: the opt-in difficulty ladder. Each level adds these fractions to monster damage and
   * the encounter budget, and to the Echoes the run pays.
   */
  BURDEN: { MAX: 8, DAMAGE: 0.06, BUDGET: 0.05, ECHOES: 0.25 },

  /** The pick-one-of-three after an elite. The purse is worth a bit more than a treasure room. */
  SPOILS: { GOLD_BASE: 40, GOLD_PER_LEVEL_SQ: 4, SCAVENGER_GOLD: 1.25, SCAVENGER_DROP: 0.35 },

  /** Short rests allowed per floor. */
  SHORT_RESTS_PER_FLOOR: 2,

  /** Attuned items the whole party can have equipped at once (5e's three, shared). */
  ATTUNEMENT_CAP: 3,

  /** §12.1 conditional-spawn gates (`game/dungeon/spawnConditions.ts`). A room whose payoff
   * assumes spare resources only keeps its identity when the party can afford it. */
  SPAWN_GATES: {
    /** Gold the party must hold for the "you can afford to spend" rooms (Stash, Cartographer). */
    GOLD: 300,
    /** Party average current-HP fraction for the "you can afford to bleed" rooms (Blood Altar). */
    HP_FRACTION: 0.8,
  },

  /** A combatant at or below this HP fraction is "bloodied" — the auto-AI plays defensively. */
  BLOODIED_FRACTION: 0.4,

  /** Rounds a Barbarian's Rage lasts (5e: 1 minute = 10 rounds). */
  RAGE_ROUNDS: 10,

  /**
   * The presentational "Peril" meter (`computeDread`, RunScreen). Purely cosmetic — no engine
   * or save state. `raw = WOUND_AVG·(1-avgHP) + WOUND_LOW·(1-lowestHP) + DEPTH·(depth^DEPTH_GAMMA)`,
   * clamped to [0,1]. Gamma > 1 keeps early floors calm (the linear `0.2·depth` had the meter at
   * ~12% on an untouched floor 2); the wound weights are lower than the old 0.5/0.3 so a
   * lightly-scratched party reads amber, not near-red.
   */
  PERIL: { WOUND_AVG: 0.4, WOUND_LOW: 0.25, DEPTH: 0.2, DEPTH_GAMMA: 1.8 },

  /** Probability of an extra cross-connection between same-width floors is unaffected; this
   * biases the room-type bag: a kind not placed on a floor owes one more floor, and its
   * next-floor pick weight is `base * (1 + floorsOwed * ROOM_DEBT_GAIN)`. Placement resets it. */
  ROOM_DEBT_GAIN: 0.6,

  /**
   * Difficulty ramp keyed off *party level* (not floor fraction) — levels and floors drift apart
   * under hybrid leveling. `combat`: easy at/below `easyMaxLevel`, medium at/below
   * `mediumMaxLevel`, else hard. `elite`: one band harder. `boss`: always deadly.
   */
  DIFFICULTY_RAMP: {
    easyMaxLevel: 4,
    mediumMaxLevel: 9,
    hardMaxLevel: 15,
  },
} as const;
