/**
 * The run state machine — a plain class (no React). Owns the party, the dungeon map, and the
 * current phase; exposes `availableActions()` and `execute(action)`. Milestone leveling: every
 * PC levels up when the party advances to a new floor. Combat is currently auto-resolved via a
 * single `resolveCombat` action; Phase 8's UI replaces that with per-turn actions.
 *
 * @module game/state/GameStateManager
 */

import { Party } from '../party/Party';
import { resolveLevelUp } from '../../engine/characterBuilder';
import { hydrateSpellcasting } from '../progression/hydrateSpellcasting';
import { applyClassFeatures } from '../progression/classFeatures';
import { TUNING } from '../config/tuning';
import {
  rollShop,
  rollTreasure,
  rollOneItem,
  awardItem,
  crafterDiscount,
  reforgePool,
  magicItemToInventoryFields,
  type ShopEntry,
} from '../loot/generate';
import { consumeFromParty, applyConsumable } from '../loot/consumables';
import { MAGIC_ITEMS, itemValue, type MagicItem, type Rarity } from '../loot/magicItems';
import {
  armorClass,
  equipBlocker,
  equipGear,
  gearSlot,
  giveGear,
  settleGear,
  unequipGear,
  withArmorClass,
  inHeavyArmor,
} from '../loot/equipment';
import type { Ability, Character, Trait } from '../../engine/character';
import { srdFinders } from '../../data/srdFinders';
import {
  actOf,
  eventById,
  eventView,
  pickEvent,
  resolveEventOption,
  type DungeonEventView,
  type OathKind,
} from '../rooms/events';
import {
  angeredBy,
  buildGodTrial,
  godById,
  godThematic,
  pickGod,
  type GodId,
  type GodView,
} from '../rooms/pantheon';
import {
  blessingById,
  blessingsForGod,
  blessingView,
  defaultRunModifiers,
  greaterBlessings,
  lesserBlessings,
  offerBlessings,
  type BlessingView,
  type RunModifiers,
} from '../rooms/blessings';
import { offerRelics, relicById, relicView, type RelicView } from '../rooms/relics';
import {
  bestFitPcName,
  dcFor,
  displayCheckModifier,
  isSkillProficient,
  resolveAssignedCheck,
  resolveSoloCheck,
  SKILL_ABILITY,
  type ChallengeResult,
  type CheckResultView,
  type Obstacle,
} from '../rooms/skillCheck';
import { buildDark } from '../rooms/darkHall';
import { buildTome } from '../rooms/cursedTome';
import { buildFaces } from '../rooms/stoneFaces';
import {
  buildPuzzleObstacles,
  pickPuzzleVariant,
  actsOf,
  boardOf,
  boardSpec,
  pickRiddle,
  puzzleById,
  puzzleView,
  type BoardAct,
  type PendingPuzzle,
  type PuzzleVariant,
  type PuzzleView,
} from '../rooms/puzzles';
import { buildSpan } from '../rooms/collapsingSpan';
import { buildLock } from '../rooms/sigilLock';
import { buildVault } from '../rooms/codeVault';
import { buildHall } from '../rooms/mirrorHall';
import { buildFloor } from '../rooms/pressureFloor';
import { Seed } from '../rng/seed';
import { roomLabel } from '../dungeon/types';
import type { DungeonMap, RoomKind, RoomNode } from '../dungeon/types';
import { floorDifficulty } from '../dungeon/config';
import { KIN_TYPES, buildCamp, isDawn, passWatch, sleepIn, type Camp } from '../rooms/camp';
import {
  addFinishes,
  buildForge,
  clearWork,
  finishText,
  finishesOf,
  isDone,
  kindOf,
  layIndex,
  layWork,
  passHeat,
  type Finish,
  type Forge,
  type LayAct,
  type Work,
} from '../rooms/forge';
import {
  buildMarket,
  goodsOf,
  isOpen,
  passBell,
  type Good,
  type Market,
  type MarketEvent,
} from '../rooms/market';
import { buildHoard, isAwake, tookPrize, type Hoard, type Prize } from '../rooms/hoard';
import { isConditionalSpecial, specialPreconditionMet } from '../dungeon/spawnConditions';
import { buildEncounter, type BuiltEncounter } from '../dungeon/encounterBuilder';
import { GridEncounter } from '../combat/GridEncounter';
import type { Theme } from '../dungeon/themes';
import { makeBattlefield } from '../combat/battlefieldArchetypes';
import type { HazardKind } from '../combat/hazards';
import { Monster } from '../combat/Monster';
import { loadStatBlock, type SrdStatBlock } from '../../data/monsterSource';
import { characterToStatBlock } from '../combat/characterToStatBlock';
import type { CombatEvent } from '../combat/events';
import {
  CombatSession,
  type CombatChoice,
  type CombatOptions,
  type HeirloomCharge,
  type HeirloomCharges,
  type MonsterIntent,
} from '../combat/CombatSession';
import { loadSpellbook } from '../combat/spellbook';
import { GEAR_PHASES, type ActionResult, type GameAction, type GamePhase } from './actions';

/** One of the three things on offer after an elite. */
export type Spoil =
  | { kind: 'item'; item: MagicItem }
  | { kind: 'purse'; gold: number; emberstone: number };

/** Something the party did that the dungeon will answer. */
export interface Mark {
  /** Hunted for what was taken, or wanted for trying. */
  kind: 'hunted' | 'wanted';
  /** Who is coming. */
  slug: string;
  name: string;
  /** The first fight from this floor on has them in it. */
  due: number;
}

export interface RunOptions {
  shortRestsPerFloor?: number;
  burden?: number;
  heirlooms?: string[];
}

export interface RunStats {
  roomsCleared: number;
  monstersDefeated: number;
  /** Absent on saves from before it was counted. */
  elitesDefeated?: number;
  xpEarned: number;
  floorsCleared: number;
}

export interface RunSnapshot {
  seed: string;
  phase: GamePhase;
  floor: number;
  currentRoomId: string;
  shortRestsRemaining: number;
  stats: RunStats;
  pendingEncounter: BuiltEncounter | null;
  gold: number;
  /** The active event room's offer (null unless `phase === 'event'`). */
  event: DungeonEventView | null;
  /** The active god trial (null unless `phase === 'god'`). */
  god: GodView | null;
  /** The active shrine's options (null unless `phase === 'shrine'`). */
  shrine: ShrineView | null;
  /** Run-scoped Favor currency. */
  favor: number;
  /** Blessings held this run. */
  blessings: BlessingView[];
  /** Curse names currently afflicting the party. */
  curses: string[];
  /** The active Oath Stone oath, or null. */
  oath: { kind: OathKind; label: string } | null;
  /** What will come for the party, and from which floor. */
  marks: Mark[];
  /** Run-scoped Emberstone currency (Forge Rooms). */
  emberstone: number;
  /** The active forge's menu (null unless `phase === 'forge'`). */
  forge: ForgeView | null;
  /** The in-flight puzzle challenge (null unless `phase === 'puzzle'`). */
  puzzle: PuzzleView | null;
  /** The locked door the party is standing at (null unless `phase === 'gate'`). */
  gate: GateView | null;
  /** The elite-guarded room the party is deciding on (null unless `phase === 'toll'`). */
  toll: { kind: RoomKind; floor: number; roomId: string } | null;
  /** The Blood Altar's state (null unless `phase === 'bloodAltar'`). */
  bloodAltar: BloodAltarView | null;
  /** Relics held this run. */
  relics: RelicView[];
  /** The Stash's menu (null unless `phase === 'stash'`). */
  stash: StashView | null;
  /** The Reliquary's 3-relic offer (null unless `phase === 'reliquary'`). */
  reliquary: ReliquaryView | null;
  /** The pick-one-of-three after an elite (null unless `phase === 'spoils'`). */
  spoils: Spoil[] | null;
  /** A Fate Token is still unspent. */
  canReroll: boolean;
  burden: number;
  /** The temp ally travelling with the party, if any. */
  ally: AllyView | null;
  /** The Bound Ally room's captive (null unless `phase === 'boundAlly'`). */
  boundAlly: BoundAllyView | null;
  /** The Mercenary Camp's menu (null unless `phase === 'mercCamp'`). */
  mercCamp: MercCampView | null;
  /** The Gauntlet's wave count (null unless `phase === 'gauntlet'`). */
  gauntlet: { wave: number; totalWaves: number } | null;
  /** Living PC names to pick a shade of (null unless `phase === 'arena'`). */
  arena: { pcNames: string[] } | null;
  /** The Collapsing Cavern's live tally (null unless `phase === 'collapsing'`). */
  collapse: { successes: number; needed: number; roundsLeft: number } | null;
  /** The Cartographer's menu (null unless `phase === 'cartographer'`). */
  cartographer: { gold: number; branchCost: number; surveyCost: number } | null;
  /** Shared party level (all PCs advance together) — `min(20, floor + bonusLevels)`. */
  partyLevel: number;
  /** Raw XP still needed for the next bonus level; 0 at level 20. */
  xpToNextLevel: number;
}

export interface ShrineView {
  hasCurse: boolean;
  /** HP each PC pays for the Offering (per-member, based on max HP). */
  offeringHpCost: number;
  offeringGoldCost: number;
  canPayGold: boolean;
}

export interface GateView {
  kind: RoomKind;
  tier: 'easy' | 'medium' | 'hard';
  forceTried: boolean;
  pickTried: boolean;
  /** Both attempts spent and still shut — only a Skeleton Key opens it now. */
  sealed: boolean;
  /** The party carries a Skeleton Key. */
  hasKey: boolean;
  forceDc: number;
  pickDc: number;
  /** The Keeper's Passkey is active (locks auto-open on entry — informational here). */
  freeOpen: boolean;
}

export interface BloodAltarView {
  /** Pulls already taken this visit. */
  pulls: number;
  /** % of max HP each living PC pays for the next pull. */
  hpCostPct: number;
  /** Every living PC would keep ≥ 1 HP after the next pull. */
  canAfford: boolean;
}

export interface StashView {
  /** Gold already banked this run (pays out +5% at the boss). */
  banked: number;
  gold: number;
  /** Deposit buckets the party can currently afford. */
  buckets: number[];
}

export interface ReliquaryView {
  offer: RelicView[];
}

/** The current temp ally, surfaced on every snapshot while one is in tow. */
export interface AllyView {
  name: string;
  floorsLeft: number;
}

export interface BoundAllyView {
  captiveName: string;
  tier: 'easy' | 'medium' | 'hard';
  forceTried: boolean;
  pickTried: boolean;
  sealed: boolean;
  forceDc: number;
  pickDc: number;
}

export interface MercCampView {
  gold: number;
  hasAlly: boolean;
  aPcIsDead: boolean;
  guardCost: number;
  veteranCost: number;
  recruitCost: number;
}

export interface ForgeUpgradeCandidate {
  pcName: string;
  itemName: string;
  slot: 'weapon' | 'armor' | 'shield';
  currentPlus: 1 | 2;
  nextPlus: 2 | 3;
  emberCost: number;
  goldCost: number;
  canAfford: boolean;
}

export interface ForgeReforgeCandidate {
  pcName: string;
  itemName: string;
  rarity: Rarity;
  equipped: boolean;
  emberCost: number;
  poolSize: number;
  canAfford: boolean;
}

export interface ForgeView {
  emberstone: number;
  gold: number;
  enhance: ForgeUpgradeCandidate[];
  reforge: ForgeReforgeCandidate[];
  temper: { available: boolean; alreadyTempered: boolean; emberCost: number; damage: number };
}

const SHORT_RESTS_PER_FLOOR = TUNING.SHORT_RESTS_PER_FLOOR;

/** Non-god curse ids (from events) → display label. God curses are `curse:<godId>`. */
const GENERIC_CURSE_LABELS: Record<string, string> = {
  reliquary: "the Reliquary's Hunger",
  oathbreaker: "the Oathbreaker's Shame",
};

/** An oath sworn at an Oath Stone (docs/core-gameplay-design.md §12.2). One active at a time. */
export interface OathState {
  kind: OathKind;
  /** Floor the oath was sworn on (for the "no long rest for 2 floors" window). */
  floorSworn: number;
  /** Act the oath was sworn in (for the "no shop this act" window). */
  actSworn: number;
}

const OATH_LABELS: Record<OathKind, string> = {
  'no-long-rest': 'no long rest for two floors',
  'no-shop': 'buy nothing this act',
  'melee-only': 'melee only, next battle',
};

/** What a creature looks like, for a UI that draws it: read straight off its stat block. */
export interface CreatureLook {
  name: string;
  type: string;
  size: string;
  flies: boolean;
  /** Its action names; some are weapons it should be holding. */
  actions: string[];
}
/** The most dangerous of them. */
const leaderOf = ({ monsters }: BuiltEncounter) =>
  monsters.reduce((a, b) => (b.block.challenge_rating > a.block.challenge_rating ? b : a));
const lookOf = (b: SrdStatBlock): CreatureLook => ({
  name: b.name,
  type: b.type,
  size: b.size ?? 'Medium',
  flies: !!b.speed?.fly,
  actions: (b.actions ?? []).map((a) => a.name),
});

/** Whether a hero has any of these traits, by name or by how its name starts. */
const hasTrait = (m: Character, names: string[] = []) =>
  m.traits.some((t) => names.some((n) => t.name.startsWith(n)));

/** A synthetic fallback ally when an SRD slug isn't in the vendored cache. */
function fallbackAllyBlock(name: string): SrdStatBlock {
  return {
    index: `ally-${name.toLowerCase()}`,
    name,
    type: 'humanoid',
    hit_points: 22,
    armor_class: [{ type: 'armor', value: 15 }],
    challenge_rating: 1,
    xp: 200,
    dexterity: 12,
    strength: 13,
    speed: { walk: '30 ft.' },
    actions: [
      {
        name: 'Blade',
        attack_bonus: 4,
        damage: [{ damage_dice: '1d8+2', damage_type: { name: 'slashing' } }],
      },
    ],
  } as SrdStatBlock;
}

async function loadAllyBlock(slug: string): Promise<SrdStatBlock> {
  return (await loadStatBlock(slug)) ?? fallbackAllyBlock(slug[0].toUpperCase() + slug.slice(1));
}

/** Banked (display-scaled) XP the bank must reach for the next bonus level at the party's
 * current level. Combat feeds this `round(rawXp * XP_DISPLAY_SCALE)`; events feed flat
 * `EVENT_XP_ON_SUCCESS`. */
export function bonusLevelCost(level: number): number {
  return Math.round(TUNING.BONUS_LEVEL_XP_BASE * (1 + level * TUNING.BONUS_LEVEL_XP_SLOPE));
}

export class GameStateManager {
  readonly party: Party;
  readonly map: DungeonMap;
  readonly seed: string;

  private phase: GamePhase = 'exploration';
  private currentRoomId: string;
  private floor = 1;
  private shortRestsUsed = 0;
  private stats: RunStats = { roomsCleared: 0, monstersDefeated: 0, xpEarned: 0, floorsCleared: 0 };
  private pendingEncounter: BuiltEncounter | null = null;
  private combat: CombatSession | null = null;
  private shopStock: ShopEntry[] = [];
  /** id of the event offered in the current `event` room, if any. */
  private pendingEventId: string | null = null;

  /** The in-progress Divine Trial for the current `god` room — the per-obstacle assignment
   *  loop, parallel to `pendingPuzzle`. Transient; `canSave()` blocks the whole `god` phase. */
  private pendingGodTrial: {
    godId: GodId;
    /** `buildGodTrial` output — obstacles already `dcDelta`-stamped. */
    obstacles: Obstacle[];
    cursor: number;
    successes: number;
    failures: number;
    successesNeeded: number;
    failuresAllowed: number;
    steps: CheckResultView[];
    /** `${this.seed}:${roomId}:god` — the per-obstacle roll seed base. */
    seed: string;
  } | null = null;

  /** The resolved god trial for the current `god` room, if any. */
  private pendingGod: {
    godId: GodId;
    result: ChallengeResult;
    angered: boolean;
    offer: string[];
    favorOffer: number;
  } | null = null;

  /** God Rooms & Blessings. `mods` is rebuilt from `blessingIds` on restore, never serialized. */
  private favor = 0;
  private blessingIds: string[] = [];
  private curseIds: string[] = [];
  private mods: RunModifiers = defaultRunModifiers();

  /** Forge Rooms & Emberstone. `tempered` tells `wake` to strip the synthetic trait;
   * `forgeOps` seeds Reforge rolls so they stay deterministic across a mid-forge save. */
  private emberstone = 0;
  private tempered = false;
  private forgeOps = 0;

  /** Shrine of the Fallen: banked "the next PC to drop auto-stabilizes" charges. */
  private autoStabilizeCharges = 0;

  /** Oath Stone (§12.2): the party's one active self-restriction, or null. */
  private oath: OathState | null = null;
  /** What the dungeon remembers of the party, and when it comes due. */
  private marks: Mark[] = [];

  /** Meta rooms (§12.6). `relicIds` feed `mods` like blessings (rebuilt on restore); `stashedGold`
   * pays out at the boss; `pendingReliquary` is the current room's 3-relic offer. */
  private relicIds: string[] = [];
  private stashedGold = 0;
  private pendingReliquary: string[] = [];

  /** Temp party combatant (Bound Ally / Mercenary Camp) — an AI Monster for `floorsLeft` floors. */
  private pendingAlly: { block: SrdStatBlock; label: string; floorsLeft: number } | null = null;
  /** The interactive Bound Ally room's captive offer, if the room is active. */
  private pendingCaptive: {
    block: SrdStatBlock;
    label: string;
    tier: 'easy' | 'medium' | 'hard';
    forceTried: boolean;
    pickTried: boolean;
  } | null = null;

  /** Combat-variant rooms (§12.5). All transient — the run isn't savable mid-sequence. */
  private pendingGauntlet: { wave: number } | null = null;
  private gauntletActive = false;
  private trappedTreasurePending = false;
  private arenaPc: string | null = null;
  /** Collapsing Cavern: a timed X-successes-in-Y-rounds challenge. Transient. */
  private pendingCollapse: {
    obstacles: Obstacle[];
    cursor: number;
    successes: number;
    needed: number;
    roundsLeft: number;
  } | null = null;

  /** The in-flight puzzle for the current `puzzle` room. Transient — an interactive challenge is
   * mid-resolution like combat, so it is never serialized (the pre-room autosave is recovery). */
  private pendingPuzzle: PendingPuzzle | null = null;
  /** The camp an ambush broke up: dawn comes once it is beaten. */
  private night: Camp | null = null;

  /** The locked room the party is standing at the door of (`phase === 'gate'`). The lock state
   * itself lives on `map.rooms[id].lock` and serializes with the map. */
  private pendingGateRoomId: string | null = null;

  /** Elite toll (§9.2). `pendingTollRoomId`: the guarded room the party is deciding on
   * (`phase === 'toll'`). `tollTarget`: transient — set once the toll fight is won so the
   * re-entering `move()` walks through instead of re-prompting. Neither is serialized (`'toll'`
   * is not a saveable phase). */
  private pendingTollRoomId: string | null = null;
  private tollTarget: string | null = null;

  /** Blood Altar visit state — just the escalating pull count. */
  private pendingBloodAltar: { pulls: number } | null = null;

  /** Hybrid leveling: extra levels earned from banked XP, on top of the per-floor milestone. */
  private bonusLevels = 0;
  /** Raw encounter/event XP accumulated toward the next bonus level. */
  private xpBanked = 0;

  private shortRestsPerFloor: number;
  /** Opt-in difficulty level for this run (see `TUNING.BURDEN`). */
  private burden: number;
  /** Heirlooms carried into this run, and what is left of their once-per-run uses. */
  private heirlooms: string[];
  private charges: HeirloomCharges;
  private pendingSpoils: Spoil[] = [];

  constructor(party: Party, map: DungeonMap, seed: string, opts?: RunOptions) {
    this.party = party;
    party.members.forEach(settleGear);
    this.map = map;
    this.seed = seed;
    this.shortRestsPerFloor = opts?.shortRestsPerFloor ?? SHORT_RESTS_PER_FLOOR;
    this.burden = opts?.burden ?? 0;
    this.heirlooms = opts?.heirlooms ?? [];
    this.charges = {
      gambit: this.heirlooms.includes('opening-gambit') ? 1 : 0,
      reposition: this.heirlooms.includes('tactical-reposition') ? 1 : 0,
      battery: this.heirlooms.includes('arcane-battery') ? 1 : 0,
      fate: this.heirlooms.includes('fate-token') ? 1 : 0,
    };
    this.currentRoomId = map.entranceId;
    map.rooms[this.currentRoomId].state = 'active';
    this.unlockExits(map.rooms[this.currentRoomId]);
  }

  snapshot(): RunSnapshot {
    return {
      seed: this.seed,
      phase: this.phase,
      floor: this.floor,
      currentRoomId: this.currentRoomId,
      shortRestsRemaining: Math.max(0, this.shortRestsPerFloor - this.shortRestsUsed),
      stats: { ...this.stats },
      pendingEncounter: this.pendingEncounter,
      gold: this.party.gold,
      event:
        this.phase === 'event' && this.pendingEventId
          ? eventView(eventById(this.pendingEventId)!, this.party)
          : null,
      god:
        this.phase !== 'god'
          ? null
          : this.pendingGodTrial
            ? this.godTrialViewOf(this.pendingGodTrial)
            : this.pendingGod
              ? this.godViewOf(this.pendingGod)
              : null,
      shrine: this.phase === 'shrine' ? this.shrineView() : null,
      emberstone: this.emberstone,
      forge: this.phase === 'forge' ? this.forgeView() : null,
      puzzle:
        ['puzzle', 'rest', 'forge', 'shop'].includes(this.phase) && this.pendingPuzzle
          ? puzzleView(this.pendingPuzzle, this.party, this.partyLevel())
          : null,
      gate: this.phase === 'gate' ? this.gateView() : null,
      toll: this.phase === 'toll' ? this.tollView() : null,
      bloodAltar: this.phase === 'bloodAltar' ? this.bloodAltarView() : null,
      relics: this.relicIds
        .map((id) => relicById(id))
        .filter((r): r is NonNullable<typeof r> => !!r)
        .map(relicView),
      stash: this.phase === 'stash' ? this.stashView() : null,
      reliquary:
        this.phase === 'reliquary'
          ? {
              offer: this.pendingReliquary
                .map((id) => relicById(id))
                .filter((r): r is NonNullable<typeof r> => !!r)
                .map(relicView),
            }
          : null,
      spoils: this.phase === 'spoils' ? this.pendingSpoils : null,
      canReroll: this.charges.fate > 0,
      burden: this.burden,
      ally: this.pendingAlly
        ? { name: this.pendingAlly.label, floorsLeft: this.pendingAlly.floorsLeft }
        : null,
      boundAlly: this.phase === 'boundAlly' ? this.boundAllyView() : null,
      mercCamp: this.phase === 'mercCamp' ? this.mercCampView() : null,
      gauntlet:
        this.phase === 'gauntlet' && this.pendingGauntlet
          ? { wave: this.pendingGauntlet.wave, totalWaves: 3 }
          : null,
      arena:
        this.phase === 'arena'
          ? {
              pcNames: this.party.members.filter((m) => m.hp > 0 && !m.isDead()).map((m) => m.name),
            }
          : null,
      collapse:
        this.phase === 'collapsing' && this.pendingCollapse
          ? {
              successes: this.pendingCollapse.successes,
              needed: this.pendingCollapse.needed,
              roundsLeft: this.pendingCollapse.roundsLeft,
            }
          : null,
      cartographer:
        this.phase === 'cartographer'
          ? { gold: this.party.gold, branchCost: 80, surveyCost: 200 }
          : null,
      favor: this.favor,
      blessings: this.blessingIds
        .map((id) => blessingById(id))
        .filter((b): b is NonNullable<typeof b> => !!b)
        .map(blessingView),
      curses: this.curseIds.map((id) => this.curseName(id)),
      marks: [...this.marks],
      oath: this.oath ? { kind: this.oath.kind, label: OATH_LABELS[this.oath.kind] } : null,
      partyLevel: this.partyLevel(),
      xpToNextLevel:
        this.partyLevel() >= 20
          ? 0
          : Math.max(0, bonusLevelCost(this.partyLevel()) - this.xpBanked),
    };
  }

  /** In-progress trial → the `stage: 'trial'` view: current obstacle, running tally, and one
   *  candidate row per PC (mirrors `puzzleView`). */
  private godTrialViewOf(t: NonNullable<GameStateManager['pendingGodTrial']>): GodView {
    const god = godById(t.godId);
    const L = this.partyLevel();
    const ob: Obstacle | undefined =
      t.cursor < t.obstacles.length ? t.obstacles[t.cursor] : undefined;
    const abilityOf = (o: Obstacle): Ability =>
      o.ability ?? (o.skill ? SKILL_ABILITY[o.skill] : undefined) ?? 'wis';
    return {
      stage: 'trial',
      id: god.id,
      name: god.name,
      domain: god.domain,
      blurb: god.blurb,
      current: ob
        ? {
            skill: ob.skill,
            ability: abilityOf(ob),
            dc: Math.max(5, dcFor(ob.tier, L) + (ob.dcDelta ?? 0)),
            index: t.cursor,
          }
        : undefined,
      tally: {
        successes: t.successes,
        successesNeeded: t.successesNeeded,
        failures: t.failures,
        failuresAllowed: t.failuresAllowed,
      },
      steps: t.steps.map((s) => ({
        who: s.who,
        skill: s.skill,
        ability: s.ability,
        dc: s.dc,
        total: s.roll.total,
        success: s.success,
      })),
      candidates: ob
        ? this.party.members.map((m) => ({
            name: m.name,
            modifier: displayCheckModifier(m, abilityOf(ob), ob.skill),
            proficient: isSkillProficient(m, ob.skill),
            downed: m.hp <= 0 || m.isDead(),
          }))
        : [],
    };
  }

  private godViewOf(p: NonNullable<GameStateManager['pendingGod']>): GodView {
    const god = godById(p.godId);
    return {
      stage: 'choice',
      id: god.id,
      name: god.name,
      domain: god.domain,
      blurb: god.blurb,
      outcome: p.result.outcome,
      angered: p.angered,
      atCap: p.offer.length === 0,
      steps: p.result.steps.map((s) => ({
        who: s.who,
        skill: s.skill,
        ability: s.ability,
        dc: s.dc,
        total: s.roll.total,
        success: s.success,
      })),
      offer: p.offer
        .map((id) => blessingById(id))
        .filter((b): b is NonNullable<typeof b> => !!b)
        .map(blessingView),
      favorOffer: p.favorOffer,
      canPetition: this.favor >= TUNING.GOD_PETITION_FAVOR,
    };
  }

  private shrineView(): ShrineView {
    const hpCost = Math.max(
      1,
      Math.ceil(((this.party.members[0]?.maxHP ?? 1) * TUNING.SHRINE_OFFERING_HP_PCT) / 100),
    );
    return {
      hasCurse: this.curseIds.length > 0,
      offeringHpCost: hpCost,
      offeringGoldCost: TUNING.SHRINE_OFFERING_GOLD,
      canPayGold: this.party.gold >= TUNING.SHRINE_OFFERING_GOLD,
    };
  }

  private curseName(curseId: string): string {
    const s = curseId.replace(/^curse:/, '');
    if (GENERIC_CURSE_LABELS[s]) return `Curse: ${GENERIC_CURSE_LABELS[s]}`;
    return `Curse: ${godById(s as GodId).name}'s Displeasure`;
  }

  /** True if any member is carrying a Skeleton Key. */
  private partyHasKey(): boolean {
    return this.party.members.some((m) => m.inventory.some((i) => i.name === 'Skeleton Key'));
  }

  private gateView(): GateView | null {
    const room = this.pendingGateRoomId ? this.map.rooms[this.pendingGateRoomId] : null;
    const lock = room?.lock;
    if (!room || !lock) return null;
    const L = this.partyLevel();
    return {
      kind: room.kind,
      tier: lock.tier,
      forceTried: !!lock.forceTried,
      pickTried: !!lock.pickTried,
      sealed: !!lock.forceTried && !!lock.pickTried && !lock.opened,
      hasKey: this.partyHasKey(),
      forceDc: dcFor(lock.tier, L),
      pickDc: dcFor(lock.tier, L),
      freeOpen: this.mods.freeLockOpen,
    };
  }

  /** The elite-toll prompt (`phase === 'toll'`). Fully re-derivable, but `'toll'` isn't saveable
   * anyway. */
  private tollView(): { kind: RoomKind; floor: number; roomId: string } | null {
    const room = this.pendingTollRoomId ? this.map.rooms[this.pendingTollRoomId] : null;
    return room ? { kind: room.kind, floor: room.floor, roomId: room.id } : null;
  }

  private bloodAltarView(): BloodAltarView {
    const pulls = this.pendingBloodAltar?.pulls ?? 0;
    const hpCostPct = TUNING.BLOOD_ALTAR.BASE_HP_PCT + pulls * TUNING.BLOOD_ALTAR.STEP_HP_PCT;
    const living = this.party.members.filter((m) => m.hp > 0 && !m.isDead());
    const canAfford =
      living.length > 0 && living.every((m) => m.hp - Math.ceil((m.maxHP * hpCostPct) / 100) >= 1);
    return { pulls, hpCostPct, canAfford };
  }

  private stashView(): StashView {
    const gold = this.party.gold;
    const buckets = [50, 100, 250].filter((b) => b <= gold);
    if (gold > 0 && !buckets.includes(gold)) buckets.push(gold); // "all"
    return { banked: this.stashedGold, gold, buckets };
  }

  /** Replay every held Relic's `apply` into `mods` (called after `rebuildModifiers` on restore). */
  private rebuildRelics(): void {
    for (const id of this.relicIds) {
      relicById(id)?.apply({ party: this.party, mods: this.mods });
    }
  }

  private boundAllyView(): BoundAllyView | null {
    const c = this.pendingCaptive;
    if (!c) return null;
    const L = this.partyLevel();
    return {
      captiveName: c.label,
      tier: c.tier,
      forceTried: c.forceTried,
      pickTried: c.pickTried,
      sealed: c.forceTried && c.pickTried,
      forceDc: dcFor(c.tier, L),
      pickDc: dcFor(c.tier, L),
    };
  }

  private mercCampView(): MercCampView {
    return {
      gold: this.party.gold,
      hasAlly: !!this.pendingAlly,
      aPcIsDead: this.party.members.some((m) => m.isDead()),
      guardCost: 150,
      veteranCost: 400,
      recruitCost: 250,
    };
  }

  /** ✦ regex for an enhanceable "+1 …" / "+2 …" line. */
  private static readonly PLUS_RE = /^\+([12]) /;

  private forgeView(): ForgeView {
    const enhance: ForgeUpgradeCandidate[] = [];
    const reforge: ForgeReforgeCandidate[] = [];
    for (const m of this.party.members) {
      for (const it of m.inventory) {
        const plusM = GameStateManager.PLUS_RE.exec(it.name);
        if (
          it.equipped &&
          plusM &&
          (it.slot === 'weapon' || it.slot === 'armor' || it.slot === 'shield')
        ) {
          const currentPlus = Number(plusM[1]) as 1 | 2;
          const nextPlus = (currentPlus + 1) as 2 | 3;
          const emberCost = TUNING.FORGE.ENHANCE_EMBER[nextPlus];
          const goldCost = TUNING.FORGE.ENHANCE_GOLD[nextPlus];
          enhance.push({
            pcName: m.name,
            itemName: it.name,
            slot: it.slot,
            currentPlus,
            nextPlus,
            emberCost,
            goldCost,
            canAfford: this.emberstone >= emberCost && this.party.gold >= goldCost,
          });
        }
        const cat = MAGIC_ITEMS.find((mi) => mi.name === it.name);
        if (cat && cat.slot) {
          const poolSize = reforgePool(this.avgLevel(), cat).length;
          reforge.push({
            pcName: m.name,
            itemName: it.name,
            rarity: cat.rarity,
            equipped: it.equipped,
            emberCost: TUNING.FORGE.REFORGE_EMBER,
            poolSize,
            canAfford: this.emberstone >= TUNING.FORGE.REFORGE_EMBER && poolSize > 0,
          });
        }
      }
    }
    return {
      emberstone: this.emberstone,
      gold: this.party.gold,
      enhance,
      reforge,
      temper: {
        available: this.emberstone >= TUNING.FORGE.TEMPER_EMBER,
        alreadyTempered: this.tempered,
        emberCost: TUNING.FORGE.TEMPER_EMBER,
        damage: TUNING.FORGE.TEMPER_DAMAGE,
      },
    };
  }

  /** The shared party level — all PCs advance together. */
  partyLevel(): number {
    return this.party.members[0]?.level ?? 1;
  }

  /** Combat-view data for the UI: whose turn, the running log, the battlefield, and every token's square. */
  combatView(): {
    events: CombatEvent[];
    turn: {
      actorId: string;
      isPC: boolean;
      round: number;
      actionLeft: boolean;
      bonusLeft: boolean;
      feetLeft: number;
    } | null;
    choices: CombatChoice[];
    intents: MonsterIntent[];
    /** Per standing enemy, the squares it could reach and strike next turn at full walk speed
     *  (the theoretical danger zone), flattened to `y * width + x`. Rendered by the Phase-2
     *  threat-wash overlay; see `CombatSession.threatEnvelopes`. */
    threats: Array<{ id: string; squares: number[] }>;
    /** Every combatant in initiative order (highest first), for the turn-order strip. */
    order: Array<{
      id: string;
      side: 'party' | 'monsters';
      down: boolean;
      art?: string;
      img?: string;
    }>;
    /** The board: flat `y * width + x` index arrays the UI paints as tile layers. */
    battlefield: {
      width: number;
      height: number;
      walls: number[];
      difficult: number[];
      halfCover: number[];
      /** Environmental hazard squares, each flattened to `y * width + x` with its kind. */
      hazards: Array<{ index: number; kind: HazardKind }>;
      /** What sort of place the room is, when it is anywhere in particular. */
      theme?: Theme['id'];
      /** Ground height per square in 5-ft steps. Absent when the board is flat. */
      elevation?: number[];
    };
    tokens: Array<{
      id: string;
      side: 'party' | 'monsters';
      x: number;
      y: number;
      /** Squares per side the token occupies (Large = 2, Huge = 3, Gargantuan = 4; else 1). */
      size: number;
      hp: number;
      maxHp: number;
      down: boolean;
      /** Class (party) or monster stat-block slug — used to resolve art. */
      art?: string;
      /** Body and build, for everything that has a stat block. */
      look?: CreatureLook;
      /** Raw stat-block `image` path, monsters only. */
      img?: string;
      /** Active condition names (5e conditions + engine riders like "Raging", "Blessed"). */
      conditions: string[];
      /** What makes this foe more than its attacks, one sentence each. Monsters only. */
      traits?: string[];
    }>;
  } | null {
    if (!this.combat) return null;
    const t = this.combat.turnState();
    const enc = this.combat.enc;
    const posOf = (id: string): { x: number; y: number } => {
      try {
        return enc.posOf(id);
      } catch (err) {
        // Should never happen now that the token list is sourced from `enc` itself. Warn
        // loudly rather than silently stacking a token at the origin.
        console.warn(`combatView: no grid position for "${id}"`, err);
        return { x: 0, y: 0 };
      }
    };
    const tokens = [
      ...this.party.members.map((m) => ({
        id: m.name,
        side: 'party' as const,
        ...posOf(m.name),
        size: 1,
        hp: Math.max(0, m.hp),
        maxHp: m.maxHP,
        down: m.hp <= 0,
        art: m.characterClass,
        look: undefined as CreatureLook | undefined,
        img: undefined as string | undefined,
        conditions: m.conditions.map((c) => c.name),
      })),
      ...enc.allies.map((ally) => ({
        id: ally.name,
        side: 'party' as const,
        ...posOf(ally.name),
        size: ally.footprint,
        hp: Math.max(0, ally.hp),
        maxHp: ally.maxHp,
        down: ally.isDown(),
        art: ally.block.index,
        look: lookOf(ally.block),
        img: ally.block.image,
        conditions: ally.conditions.map((c) => c.name),
      })),
      ...enc.monsters.map((mon) => ({
        id: mon.name,
        side: 'monsters' as const,
        ...posOf(mon.name),
        size: mon.footprint,
        hp: Math.max(0, mon.hp),
        maxHp: mon.maxHp,
        down: mon.isDown(),
        art: mon.block.index,
        look: lookOf(mon.block),
        img: mon.block.image,
        conditions: mon.conditions.map((c) => c.name),
        traits: this.combat!.foeTraits(mon),
      })),
    ];
    const byId = new Map(tokens.map((b) => [b.id, b]));
    const order = enc
      .initiativeOrder()
      .map((name) => byId.get(name))
      .filter((b): b is (typeof tokens)[number] => !!b)
      .map((b) => ({ id: b.id, side: b.side, down: b.down, art: b.art, img: b.img }));
    const bf = enc.battlefield;
    const indices = (pred: (i: number) => boolean): number[] => {
      const out: number[] = [];
      for (let i = 0; i < bf.width * bf.height; i++) if (pred(i)) out.push(i);
      return out;
    };
    return {
      events: [...this.combat.log.events],
      turn: this.combat.isOver()
        ? null
        : {
            actorId: t.actorId,
            isPC: t.isPC,
            round: t.round,
            actionLeft: !t.hasActed || t.attacksLeft > 0,
            bonusLeft: !t.bonusUsed,
            feetLeft: t.feetLeft,
          },
      choices: this.combat.choices(),
      intents: this.combat.intents(),
      threats: this.combat.threatEnvelopes().map((e) => ({
        id: e.id,
        squares: e.squares.map((c) => c.y * bf.width + c.x),
      })),
      order,
      battlefield: {
        width: bf.width,
        height: bf.height,
        walls: indices((i) => bf.wall[i] === true),
        difficult: indices((i) => bf.terrain[i] === 'difficult'),
        halfCover: indices((i) => bf.halfCover[i] === true),
        hazards: (bf.hazards ?? []).flatMap((z) =>
          z.squares.map((s) => ({ index: s.y * bf.width + s.x, kind: z.kind })),
        ),
        theme: this.pendingEncounter?.theme?.id,
        elevation: bf.elevation && [...bf.elevation],
      },
      tokens,
    };
  }

  /** Live AoE aim preview for the combat reticle — where a templated spell lands if aimed at
   *  `aimCell` now, whether that's legal, and who it catches. Read-only; null off a PC turn. */
  aoePreview(spellSlug: string, aimCell: { x: number; y: number }) {
    return this.combat?.aoePreview(spellSlug, aimCell) ?? null;
  }

  /** Live aim preview for the fixed 15-ft Breath Weapon cone. Read-only. */
  breathPreview(aimCell: { x: number; y: number }) {
    return this.combat?.breathPreview(aimCell) ?? null;
  }

  currentRoom(): RoomNode {
    return this.map.rooms[this.currentRoomId];
  }

  availableActions(): GameAction[] {
    switch (this.phase) {
      case 'exploration': {
        const hasKey = this.partyHasKey();
        return [
          ...this.currentRoom()
            .exits.filter((id) => {
              const lk = this.map.rooms[id].lock;
              // A sealed door (both attempts spent, still shut) is only enterable with a key.
              return !(lk && !lk.opened && lk.forceTried && lk.pickTried && !hasKey);
            })
            .map((roomId) => ({ type: 'move' as const, roomId })),
          ...(this.currentRoom().shortcut ?? []).map((roomId) => ({
            type: 'shortcutDrop' as const,
            roomId,
          })),
          ...this.heldConsumables()
            .filter((c) => c.kind !== 'bypass')
            .map((c) => ({ type: 'useConsumable' as const, itemName: c.name })),
          ...this.gearActions(),
        ];
      }
      case 'combat': {
        const choices = this.combat?.choices() ?? [];
        return [
          ...choices.map((choice) => ({ type: 'combatChoice' as const, choice })),
          { type: 'resolveCombat' as const },
        ];
      }
      case 'rest':
        return [
          ...(this.pendingPuzzle ? this.boardActions(this.pendingPuzzle) : []),
          { type: 'passWatch' },
          { type: 'shortRest' },
          { type: 'leaveRest' },
          ...this.gearActions(),
        ];
      case 'shop':
        return [
          ...(this.pendingPuzzle ? this.boardActions(this.pendingPuzzle) : []),
          ...(this.pendingPuzzle?.market && isOpen(this.pendingPuzzle.market.state)
            ? [{ type: 'passBell' as const }]
            : []),
          { type: 'leaveShop' as const },
        ];
      case 'event': {
        const ev = this.pendingEventId ? eventById(this.pendingEventId) : undefined;
        if (!ev) return [{ type: 'leaveEvent' as const }];
        return [
          ...ev.options.map((_, index) => ({ type: 'eventChoose' as const, index })),
          { type: 'leaveEvent' as const },
        ];
      }
      case 'god': {
        if (this.pendingGodTrial) {
          const up = this.party.members.filter((m) => m.hp > 0 && !m.isDead());
          const acts: GameAction[] = up.map((m) => ({
            type: 'godAssign' as const,
            pcName: m.name,
          }));
          acts.push({ type: 'godResolveTrial' as const });
          return acts;
        }
        if (!this.pendingGod) return [{ type: 'leaveGod' as const }];
        const acts: GameAction[] = this.pendingGod.offer.map((_, index) => ({
          type: 'godChoose' as const,
          index,
        }));
        if (this.pendingGod.favorOffer > 0 || this.pendingGod.offer.length === 0) {
          acts.push({ type: 'godTakeFavor' as const });
        }
        if (
          this.favor >= TUNING.GOD_PETITION_FAVOR &&
          this.blessingIds.length < TUNING.BLESSING_CAP_PER_RUN &&
          blessingsForGod(this.pendingGod.godId).some(
            (b) => b.rarity === 'lesser' && !this.blessingIds.includes(b.id),
          )
        ) {
          acts.push({ type: 'godPetition' as const });
        }
        acts.push({ type: 'leaveGod' as const });
        return acts;
      }
      case 'shrine': {
        const acts: GameAction[] = [
          { type: 'shrineChoose', choice: 'mend' },
          { type: 'shrineChoose', choice: 'offering', pay: 'hp' },
        ];
        if (this.party.gold >= TUNING.SHRINE_OFFERING_GOLD) {
          acts.push({ type: 'shrineChoose', choice: 'offering', pay: 'gold' });
        }
        acts.push({ type: 'leaveShrine' });
        return acts;
      }
      case 'forge': {
        const p = this.pendingPuzzle;
        const acts: GameAction[] = p ? this.boardActions(p) : [];
        if (p?.forge?.state.work) return [...acts, { type: 'passHeat' }, { type: 'quench' }];
        acts.push({ type: 'leaveForge' });
        return acts;
      }
      case 'puzzle': {
        const p = this.pendingPuzzle;
        if (!p) return [{ type: 'leavePuzzle' as const }];
        if (p.stage === 'riddle' && p.riddle) {
          return [
            ...p.riddle.answers.map((_, index) => ({ type: 'puzzleAnswer' as const, index })),
            { type: 'leavePuzzle' as const },
          ];
        }
        if (p.stage === 'reward') {
          const acts: GameAction[] = p.reward?.choices?.length
            ? p.reward.choices.map((_, index) => ({ type: 'puzzleClaim' as const, index }))
            : [{ type: 'puzzleClaim' as const }];
          acts.push({ type: 'leavePuzzle' as const });
          return acts;
        }
        const board = boardOf(p);
        if (board && p.stage === 'board') {
          return [
            ...this.boardActions(p),
            ...(board.forced ? [{ type: 'puzzleForce' as const }] : []),
            { type: 'leavePuzzle' as const },
          ];
        }
        // challenge stage — one assignment per living PC, plus any bypass consumable that fits.
        const acts: GameAction[] = this.party.members
          .filter((m) => m.hp > 0 && !m.isDead())
          .map((m) => ({ type: 'puzzleAssign' as const, pcName: m.name }));
        const ob = p.obstacles[p.cursor];
        if (ob?.bypassTags?.length) {
          for (const c of this.heldConsumables()) {
            if (c.kind !== 'bypass') continue;
            const cat = MAGIC_ITEMS.find((x) => x.name === c.name);
            if (cat?.bypassTags?.some((t) => ob.bypassTags!.includes(t))) {
              acts.push({ type: 'puzzleBypass' as const, itemName: c.name });
            }
          }
        }
        acts.push({ type: 'leavePuzzle' as const });
        return acts;
      }
      case 'gate': {
        const g = this.gateView();
        if (!g) return [{ type: 'gateLeave' as const }];
        const acts: GameAction[] = [];
        if (g.hasKey) acts.push({ type: 'gateUnlock', method: 'key' });
        if (!g.forceTried) acts.push({ type: 'gateUnlock', method: 'force' });
        if (!g.pickTried) acts.push({ type: 'gateUnlock', method: 'pick' });
        acts.push({ type: 'gateLeave' });
        return acts;
      }
      case 'toll':
        return this.pendingTollRoomId
          ? [
              { type: 'guardedMove' as const, roomId: this.pendingTollRoomId },
              { type: 'tollLeave' as const },
            ]
          : [{ type: 'tollLeave' as const }];
      case 'bloodAltar': {
        const acts: GameAction[] = [];
        if (this.bloodAltarView().canAfford) acts.push({ type: 'altarPull' });
        acts.push({ type: 'leaveAltar' });
        return acts;
      }
      case 'quietRoom':
        return [{ type: 'quietRest' }, { type: 'leaveQuiet' }];
      case 'stash': {
        const acts: GameAction[] = this.stashView().buckets.map((amount) => ({
          type: 'stashDeposit' as const,
          amount,
        }));
        acts.push({ type: 'leaveStash' });
        return acts;
      }
      case 'spoils':
        return [
          ...this.pendingSpoils.map((_, index) => ({ type: 'spoilsChoose' as const, index })),
          ...(this.charges.fate > 0 ? [{ type: 'fateReroll' as const }] : []),
        ];
      case 'reliquary': {
        const acts: GameAction[] = this.pendingReliquary.map((_, index) => ({
          type: 'reliquaryChoose' as const,
          index,
        }));
        acts.push({ type: 'leaveReliquary' });
        return acts;
      }
      case 'boundAlly': {
        const v = this.boundAllyView();
        const acts: GameAction[] = [];
        if (v && !v.forceTried) acts.push({ type: 'allyFree', method: 'force' });
        if (v && !v.pickTried) acts.push({ type: 'allyFree', method: 'pick' });
        acts.push({ type: 'leaveBoundAlly' });
        return acts;
      }
      case 'mercCamp': {
        const v = this.mercCampView();
        const acts: GameAction[] = [];
        if (!v.hasAlly && v.gold >= v.guardCost) acts.push({ type: 'mercHire', tier: 'guard' });
        if (!v.hasAlly && v.gold >= v.veteranCost) acts.push({ type: 'mercHire', tier: 'veteran' });
        if (!v.hasAlly && v.aPcIsDead && v.gold >= v.recruitCost) {
          acts.push({ type: 'mercRecruit' });
        }
        acts.push({ type: 'leaveMerc' });
        return acts;
      }
      case 'gauntlet': {
        const acts: GameAction[] = [{ type: 'gauntletFight' }];
        if ((this.pendingGauntlet?.wave ?? 0) === 0) acts.push({ type: 'leaveGauntlet' });
        return acts;
      }
      case 'trapped':
        return [{ type: 'trappedProbe' }, { type: 'trappedRush' }];
      case 'arena': {
        const acts: GameAction[] = this.party.members
          .filter((m) => m.hp > 0 && !m.isDead())
          .map((m) => ({ type: 'arenaChoose' as const, pcName: m.name }));
        acts.push({ type: 'leaveArena' });
        return acts;
      }
      case 'collapsing':
        return this.party.members
          .filter((m) => m.hp > 0 && !m.isDead())
          .map((m) => ({ type: 'collapseAssign' as const, pcName: m.name }));
      case 'cartographer': {
        const acts: GameAction[] = [];
        if (this.party.gold >= 80) acts.push({ type: 'mapBuy', scope: 'branch' });
        if (this.party.gold >= 200) acts.push({ type: 'mapBuy', scope: 'survey' });
        acts.push({ type: 'leaveCartographer' });
        return acts;
      }
      default:
        return [];
    }
  }

  async execute(action: GameAction): Promise<ActionResult> {
    switch (action.type) {
      case 'move':
        return this.move(action.roomId);
      case 'combatChoice':
        return this.combatChoice(action.choice);
      case 'resolveCombat':
        return this.resolveCombat();
      case 'passWatch':
        return this.passWatch();
      case 'shortRest':
        return this.doShortRest(action.pcNames);
      case 'leaveRest':
        this.pendingPuzzle = null;
        this.phase = 'exploration';
        return { ok: true };
      case 'passBell':
        return this.passBell();
      case 'leaveShop':
        this.pendingPuzzle = null;
        this.phase = 'exploration';
        this.shopStock = [];
        return { ok: true };
      case 'eventChoose':
        return this.eventChoose(action.index);
      case 'leaveEvent':
        this.phase = 'exploration';
        this.pendingEventId = null;
        return { ok: true, notes: ['You move on.'] };
      case 'godAssign':
        return this.godAssign(action.pcName);
      case 'godResolveTrial':
        return this.godResolveTrial();
      case 'godChoose':
        return this.godChoose(action.index);
      case 'godTakeFavor':
        return this.godTakeFavor();
      case 'godPetition':
        return this.godPetition();
      case 'leaveGod':
        this.phase = 'exploration';
        this.pendingGod = null;
        this.pendingGodTrial = null;
        return { ok: true, notes: ['You leave the chamber.'] };
      case 'shrineChoose':
        return this.shrineChoose(action.choice, action.pay);
      case 'leaveShrine':
        this.phase = 'exploration';
        return { ok: true, notes: ['You move on.'] };
      case 'passHeat':
        return this.passHeat();
      case 'quench':
        return this.quench();
      case 'leaveForge':
        if (this.pendingPuzzle?.forge?.state.work)
          return { ok: false, error: 'there is work on the anvil' };
        this.pendingPuzzle = null;
        this.phase = 'exploration';
        return { ok: true, notes: ['You bank the forge-fire and move on.'] };
      case 'puzzleAnswer':
        return this.puzzleAnswer(action.index);
      case 'puzzleTry':
        return this.puzzleTry(action.pcName, action.act, action.square);
      case 'puzzleForce':
        return this.puzzleForce();
      case 'puzzleAssign':
        return this.puzzleAssign(action.pcName);
      case 'puzzleClaim':
        return this.puzzleClaim(action.index);
      case 'puzzleBypass':
        return this.puzzleBypass(action.itemName);
      case 'leavePuzzle':
        return this.leavePuzzle();
      case 'equipItem':
      case 'unequipItem':
      case 'giveItem':
        return this.changeGear(action);
      case 'useConsumable':
        return this.doUseConsumable(action.itemName, action.pcName);
      case 'gateUnlock':
        return this.gateUnlock(action.method);
      case 'gateLeave':
        this.phase = 'exploration';
        this.pendingGateRoomId = null;
        return { ok: true, notes: ['You leave the door and move on.'] };
      case 'guardedMove':
        return this.payToll();
      case 'tollLeave':
        this.phase = 'exploration';
        this.pendingTollRoomId = null;
        return { ok: true, notes: ['You pull back from the elite and take the safer way.'] };
      case 'shortcutDrop':
        return this.shortcutDrop(action.roomId);
      case 'altarPull':
        return this.altarPull();
      case 'leaveAltar':
        this.phase = 'exploration';
        this.pendingBloodAltar = null;
        return { ok: true, notes: ['You step away from the altar.'] };
      case 'quietRest':
        return this.quietRest();
      case 'leaveQuiet':
        this.phase = 'exploration';
        return { ok: true, notes: ['You move on.'] };
      case 'stashDeposit':
        return this.stashDeposit(action.amount);
      case 'leaveStash':
        this.phase = 'exploration';
        return { ok: true, notes: ['You lock the strongbox and move on.'] };
      case 'spoilsChoose':
        return this.spoilsChoose(action.index);
      case 'fateReroll':
        return this.fateReroll();
      case 'reliquaryChoose':
        return this.reliquaryChoose(action.index);
      case 'leaveReliquary':
        this.phase = 'exploration';
        this.pendingReliquary = [];
        return { ok: true, notes: ['You leave the relics to their dust.'] };
      case 'allyFree':
        return this.allyFree(action.method);
      case 'leaveBoundAlly':
        this.phase = 'exploration';
        this.pendingCaptive = null;
        return { ok: true, notes: ['You leave the prisoner to their fate.'] };
      case 'mercHire':
        return this.mercHire(action.tier);
      case 'mercRecruit':
        return this.mercRecruit();
      case 'leaveMerc':
        this.phase = 'exploration';
        return { ok: true, notes: ['You move past the campfire.'] };
      case 'gauntletFight':
        return this.gauntletFight();
      case 'leaveGauntlet':
        this.phase = 'exploration';
        this.pendingGauntlet = null;
        return { ok: true, notes: ['You back out before the gate drops.'] };
      case 'trappedProbe':
        return this.trappedEnter(true);
      case 'trappedRush':
        return this.trappedEnter(false);
      case 'arenaChoose':
        return this.arenaChoose(action.pcName);
      case 'leaveArena':
        this.phase = 'exploration';
        return { ok: true, notes: ['You turn from the glass ring.'] };
      case 'collapseAssign':
        return this.collapseAssign(action.pcName);
      case 'mapBuy':
        return this.mapBuy(action.scope);
      case 'leaveCartographer':
        this.phase = 'exploration';
        return { ok: true, notes: ['You thank the cartographer and move on.'] };
      default:
        return { ok: false, error: 'unknown action' };
    }
  }

  private unlockExits(room: RoomNode): void {
    for (const id of room.exits) {
      const r = this.map.rooms[id];
      if (r.state === 'locked') r.state = 'available';
    }
  }

  private async move(roomId: string): Promise<ActionResult> {
    if (this.phase !== 'exploration')
      return { ok: false, error: `cannot move during ${this.phase}` };
    const room = this.currentRoom();
    if (!room.exits.includes(roomId))
      return { ok: false, error: 'not an exit of the current room' };

    // A locked landmark: stop at the door (nothing cleared / levelled yet) unless the Keeper's
    // Passkey is active, in which case it just opens.
    const target = this.map.rooms[roomId];
    if (target.lock && !target.lock.opened) {
      if (this.mods.freeLockOpen) {
        target.lock.opened = true;
      } else {
        this.pendingGateRoomId = roomId;
        this.phase = 'gate';
        return { ok: true, notes: [`The way to the ${roomLabel(target.kind)} is locked.`] };
      }
    }

    // An elite toll (§9.2): the edge into this branch is guarded. Stop and offer the fight
    // unless we're re-entering after already winning it (`tollTarget`).
    if (room.guardedExits?.includes(roomId) && this.tollTarget !== roomId) {
      this.pendingTollRoomId = roomId;
      this.phase = 'toll';
      return {
        ok: true,
        notes: [`An elite warband holds the way to the ${roomLabel(target.kind)}.`],
      };
    }
    this.tollTarget = null;

    room.state = 'cleared';
    this.stats.roomsCleared += 1;
    const next = this.map.rooms[roomId];
    this.currentRoomId = roomId;
    next.state = 'active';
    this.unlockExits(next);

    const notes: string[] = [];

    // Milestone leveling on floor advance — party level is at least the floor number (a no-op
    // when banked XP has already pushed it ahead).
    if (next.floor > this.floor) {
      this.floor = next.floor;
      this.stats.floorsCleared = next.floor - 1;
      this.shortRestsUsed = 0;
      await this.levelPartyTo(Math.min(20, next.floor + this.bonusLevels));
      notes.push(`Descended to floor ${this.floor}; the party is level ${this.partyLevel()}.`);
      if (this.pendingAlly) {
        this.pendingAlly.floorsLeft -= 1;
        if (this.pendingAlly.floorsLeft <= 0) {
          notes.push(`${this.pendingAlly.label} takes a cut of the gold and parts ways.`);
          this.party.spendGold(Math.round(this.party.gold * TUNING.ROOMS.ALLY_DEPARTURE_GOLD_CUT));
          this.pendingAlly = null;
        }
      }
      notes.push(...this.expireOathIfFulfilled());
    }

    // §12.1 conditional spawns: a special whose precondition the live party doesn't meet
    // collapses to a normal fight (the map glyph updates on the next snapshot).
    if (isConditionalSpecial(next.kind) && !specialPreconditionMet(next.kind, this.party)) {
      next.kind = 'combat';
      next.variant = undefined;
    }

    // Room content.
    if (next.kind === 'combat' || next.kind === 'elite' || next.kind === 'boss') {
      // A mark that has come due: it leads an ordinary fight, or joins a harder one.
      const hunt = this.marks.find((m) => m.due <= next.floor);
      if (hunt) {
        this.marks = this.marks.filter((m) => m !== hunt);
        notes.push(
          hunt.kind === 'wanted'
            ? `${hunt.name} has found you. The market does not forget a thief.`
            : `${hunt.name} has found you. It wants back what you took.`,
        );
      }
      const target = floorDifficulty(
        this.partyLevel(),
        hunt && next.kind === 'combat' ? 'elite' : next.kind,
      );
      this.pendingEncounter = await this.buildFoes(
        target,
        { seed: `${this.seed}:${roomId}`, kind: next.kind, lead: hunt?.slug },
      );
      next.hydrated = true;
      const settled = await this.startCombat(this.pendingEncounter, {
        kind: next.kind,
        seed: `${this.seed}:${roomId}`,
      });
      if (settled) return { ok: true, notes: [...notes, ...(settled.notes ?? [])] };
      notes.push(
        `${next.kind === 'boss' ? 'The boss chamber' : (this.pendingEncounter.theme?.name ?? 'A hostile room')}: ${this.pendingEncounter.monsters
          .map((m) => m.name)
          .join(', ')} (${this.pendingEncounter.achievedDifficulty}).`,
      );
    } else if (next.kind === 'rest') {
      this.enterCamp();
      notes.push('A place to camp. Something is out there in the dark.');
    } else if (next.kind === 'treasure') {
      next.hydrated = true;
      notes.push(...(await this.enterTreasure(next, roomId)));
    } else if (next.kind === 'shop') {
      next.hydrated = true;
      this.shopStock = crafterDiscount(
        rollShop(`${this.seed}:${roomId}`, this.avgLevel()),
        this.party,
      );
      this.enterMarket();
      const haggled = this.party.members.some((m) => (m.feats ?? []).includes('Crafter'));
      notes.push(
        'A goblin market. The counter buys and sells. The stalls have better, and you are not the only one looking.' +
          (haggled ? ' Your Crafter talks every price down (−20%).' : ''),
      );
    } else if (next.kind === 'shrine') {
      next.hydrated = true;
      this.phase = 'shrine';
      notes.push('An old shrine. Mend the party, or make an Offering for Favor.');
    } else if (next.kind === 'forge') {
      next.hydrated = true;
      this.forgeOps = 0;
      this.enterForge();
      notes.push('A working forge, and no smith. Something is moving in the chimney.');
    } else if (next.kind === 'god') {
      next.hydrated = true;
      const seed = `${this.seed}:${roomId}:god`;
      const god = pickGod(seed, actOf(next.floor, this.map.floors.length));
      const trial = buildGodTrial(god, this.partyLevel(), this.mods.checkDcDelta);
      // The trial is now stepped — the player assigns a PC per obstacle. `finalizeGodTrial`
      // (via godAssign / godResolveTrial) builds `pendingGod` from the outcome.
      this.pendingGodTrial = {
        godId: god.id,
        obstacles: trial.obstacles,
        cursor: 0,
        successes: 0,
        failures: 0,
        successesNeeded: trial.successesNeeded,
        failuresAllowed: trial.failuresAllowed,
        steps: [],
        seed,
      };
      this.phase = 'god';
      notes.push(`${god.name} — ${god.blurb} The trial begins: 3 successes before 3 failures.`);
    } else if (next.kind === 'event') {
      next.hydrated = true;
      const ev = pickEvent(
        `${this.seed}:${roomId}:event`,
        actOf(next.floor, this.map.floors.length),
      );
      this.pendingEventId = ev.id;
      this.phase = 'event';
      notes.push(`${ev.title} — ${ev.body}`);
    } else if (next.kind === 'puzzle') {
      next.hydrated = true;
      notes.push(...this.enterPuzzle(next, roomId));
    } else if (next.kind === 'bloodAltar') {
      next.hydrated = true;
      this.pendingBloodAltar = { pulls: 0 };
      this.phase = 'bloodAltar';
      notes.push('An altar slick with old blood. It trades power for pain — again and again.');
    } else if (next.kind === 'quietRoom') {
      next.hydrated = true;
      this.phase = 'quietRoom';
      notes.push('A hushed vault. Rest here and your magic returns — but not your wounds.');
    } else if (next.kind === 'stash') {
      next.hydrated = true;
      this.phase = 'stash';
      notes.push(
        'A strongbox bolted to the bedrock. Bank gold now — it comes back with interest at the end.',
      );
    } else if (next.kind === 'reliquary') {
      next.hydrated = true;
      this.pendingReliquary = offerRelics(`${this.seed}:${roomId}:reliquary`, this.relicIds).map(
        (r) => r.id,
      );
      this.phase = 'reliquary';
      notes.push('A shelf of strange relics under dust. Take one — no god will weigh you for it.');
    } else if (next.kind === 'boundAlly') {
      next.hydrated = true;
      const seed = new Seed(`${this.seed}:${roomId}:captive`);
      const slug = seed.choice(['scout', 'guard', 'acolyte']);
      const block = await loadAllyBlock(slug);
      const act = actOf(next.floor, this.map.floors.length);
      this.pendingCaptive = {
        block,
        label: `Freed ${block.name}`,
        tier: (['easy', 'medium', 'hard'] as const)[act - 1],
        forceTried: false,
        pickTried: false,
      };
      this.phase = 'boundAlly';
      notes.push(
        'A prisoner in a rusted cage. Cut them loose and they will fight at your side a while.',
      );
    } else if (next.kind === 'mercCamp') {
      next.hydrated = true;
      this.phase = 'mercCamp';
      notes.push('A campfire ring of sellswords. Coin buys a blade for a few floors.');
    } else if (next.kind === 'gauntlet') {
      next.hydrated = true;
      this.pendingGauntlet = { wave: 0 };
      this.phase = 'gauntlet';
      notes.push('A blocked arena. Three waves, no rest between — a reward if you last.');
    } else if (next.kind === 'trappedCorridor') {
      next.hydrated = true;
      this.phase = 'trapped';
      notes.push('A promising corridor lined with old chests — and, most likely, a trap.');
    } else if (next.kind === 'arenaEchoes') {
      next.hydrated = true;
      this.phase = 'arena';
      notes.push('A ring of black glass. Choose a champion and face their own shade.');
    } else if (next.kind === 'cartographer') {
      next.hydrated = true;
      this.phase = 'cartographer';
      notes.push(
        'A cartographer bent over a half-drawn chart. Coin buys a look at what lies ahead.',
      );
    } else if (next.kind === 'collapsingCavern') {
      next.hydrated = true;
      const tier = (['easy', 'medium', 'hard'] as const)[
        actOf(next.floor, this.map.floors.length) - 1
      ];
      const specs: Array<Pick<Obstacle, 'ability' | 'skill'>> = [
        { skill: 'Athletics' },
        { skill: 'Acrobatics' },
        { skill: 'Survival' },
        { ability: 'con' },
      ];
      this.pendingCollapse = {
        obstacles: Array.from({ length: 6 }, (_, i) => ({
          ...specs[i % specs.length],
          tier,
        })),
        cursor: 0,
        successes: 0,
        needed: TUNING.ROOMS.COLLAPSE_SUCCESSES,
        roundsLeft: TUNING.ROOMS.COLLAPSE_ROUNDS,
      };
      this.phase = 'collapsing';
      notes.push(
        'The roof is coming down. Brace and clear a path — fast — or be buried and dropped.',
      );
    } else {
      next.hydrated = true;
      notes.push(`Entered a ${roomLabel(next.kind)} room. Nothing of note.`);
    }

    if (this.phase === 'exploration') notes.push(...this.maybeRevealShortcut(roomId));
    return { ok: true, notes };
  }

  private async eventChoose(index: number): Promise<ActionResult> {
    if (this.phase !== 'event' || !this.pendingEventId)
      return { ok: false, error: 'not at an event' };
    const ev = eventById(this.pendingEventId);
    if (!ev) {
      this.phase = 'exploration';
      this.pendingEventId = null;
      return { ok: false, error: 'unknown event' };
    }
    const { notes, xp, emberstone, runEffects } = resolveEventOption(
      this.party,
      ev,
      index,
      `${this.seed}:${this.currentRoomId}:event`,
      this.partyLevel(),
    );
    this.phase = 'exploration';
    this.pendingEventId = null;
    if (emberstone) this.emberstone += emberstone; // note text produced by resolveEventOption
    for (const re of runEffects) {
      if (re.kind === 'curse') {
        this.applyRunCurse(re.id);
        notes.push(`A curse settles: ${this.curseName(`curse:${re.id}`)}.`);
      } else if (re.kind === 'grantGreaterBlessing') {
        const pool = greaterBlessings().filter((b) => !this.blessingIds.includes(b.id));
        const pick = pool.length
          ? new Seed(`${this.seed}:${this.currentRoomId}:tithe`).choice(pool)
          : null;
        const name = pick ? this.grantBlessing(pick.id) : null;
        notes.push(
          name ? `A greater blessing takes hold: ${name}.` : 'The blessing finds no purchase.',
        );
      } else if (re.kind === 'grantAutoStabilize') {
        this.autoStabilizeCharges += 1;
        notes.push('The dead mark one of you — the next to fall this run will not stay down.');
      } else if (re.kind === 'swearOath') {
        if (this.oath) {
          notes.push('The stone stays cold — you are already bound by an oath.');
        } else {
          this.oath = {
            kind: re.oath,
            floorSworn: this.floor,
            actSworn: actOf(this.floor, this.map.floors.length),
          };
          const pool = lesserBlessings().filter((b) => !this.blessingIds.includes(b.id));
          const pick = pool.length
            ? new Seed(`${this.seed}:${this.currentRoomId}:oath`).choice(pool)
            : null;
          const name = pick ? this.grantBlessing(pick.id) : null;
          notes.push(
            `You swear: ${OATH_LABELS[re.oath]}.` +
              (name
                ? ` The stone answers — a blessing takes hold: ${name}.`
                : ' The stone is silent.'),
          );
        }
      } else if (re.kind === 'trophyBuff') {
        // trophyBuff — scaled off lifetime kills.
        const n = Math.min(
          TUNING.ROOMS.TROPHY_MAX_TIER,
          Math.floor(this.stats.monstersDefeated / TUNING.ROOMS.TROPHY_KILLS_PER_TIER),
        );
        for (const m of this.party.members) {
          if (m.isDead()) continue;
          if (m.traits.some((t) => t.name === 'Trophy')) m.removeTrait('Trophy');
          m.addTrait({
            name: 'Trophy',
            source: 'feat',
            attackBonus: n >= 2 ? 1 : 0,
            damageBonus: n,
          });
        }
        notes.push(
          n > 0
            ? `You claim a trophy of ${this.stats.monstersDefeated} kills — +${n} damage${n >= 2 ? ', +1 to hit' : ''}, party-wide.`
            : 'The gallery is bare — come back with more kills.',
        );
        if (n > 0) notes.push(...(await this.bankXp(n * TUNING.EVENT_XP_ON_SUCCESS)));
      }
    }
    const levelNotes = xp > 0 ? await this.bankXp(xp) : [];
    if (xp > 0) notes.push(`+${xp} XP.`);
    return { ok: true, notes: [...notes, ...levelNotes] };
  }

  /* -- God Rooms & Blessings -- */

  /** Apply a Blessing to the run (idempotent `apply` + one-time `onGrant`), then record it. */
  private grantBlessing(id: string): string | null {
    if (this.blessingIds.includes(id)) return null;
    if (this.blessingIds.length >= TUNING.BLESSING_CAP_PER_RUN) return null;
    const b = blessingById(id);
    if (!b) return null;
    const ctx = { party: this.party, mods: this.mods };
    b.apply(ctx);
    b.onGrant?.(ctx);
    this.blessingIds.push(id);
    return b.name;
  }

  /** Rebuild `mods` from the stored blessing ids (called on restore; `apply` is idempotent). */
  private rebuildModifiers(): void {
    this.mods = defaultRunModifiers();
    for (const id of this.blessingIds) {
      blessingById(id)?.apply({ party: this.party, mods: this.mods });
    }
  }

  private applyCurse(godId: GodId): void {
    const cid = `curse:${godId}`;
    if (this.curseIds.includes(cid)) return;
    this.curseIds.push(cid);
    const name = this.curseName(cid);
    for (const m of this.party.members) {
      if (m.isDead()) continue;
      if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
      m.addTrait({ name, source: 'feat', savingThrowBonus: -1 });
    }
  }

  /** A non-god curse from an event (e.g. the Cursed Reliquary). Same shape as `applyCurse`. */
  private applyRunCurse(slug: string): void {
    const cid = `curse:${slug}`;
    if (this.curseIds.includes(cid)) return;
    this.curseIds.push(cid);
    const name = this.curseName(cid);
    for (const m of this.party.members) {
      if (m.isDead()) continue;
      if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
      m.addTrait({ name, source: 'feat', savingThrowBonus: -1 });
    }
  }

  private removeOneCurse(): string | null {
    const cid = this.curseIds.pop();
    if (!cid) return null;
    const name = this.curseName(cid);
    for (const m of this.party.members) {
      if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
    }
    return name;
  }

  /** Called when an active oath's terms are violated: clear it and lay the Oathbreaker curse. */
  private breakOath(): string[] {
    if (!this.oath) return [];
    const label = OATH_LABELS[this.oath.kind];
    this.oath = null;
    this.applyRunCurse('oathbreaker');
    return [
      `You break your oath — ${label}. ${this.curseName('curse:oathbreaker')} settles over the party.`,
    ];
  }

  /** Drop an oath whose window has elapsed without a break. Called on floor advance. */
  private expireOathIfFulfilled(): string[] {
    if (!this.oath) return [];
    const N = this.map.floors.length;
    const done =
      (this.oath.kind === 'no-long-rest' && this.floor - this.oath.floorSworn >= 2) ||
      (this.oath.kind === 'no-shop' && actOf(this.floor, N) !== this.oath.actSworn);
    if (!done) return [];
    const label = OATH_LABELS[this.oath.kind];
    this.oath = null;
    return [`Your oath is kept — ${label}.`];
  }

  /* -- Divine Trial (stepped) ------------------------------------------------ */

  private godTrialDone(t: NonNullable<GameStateManager['pendingGodTrial']>): boolean {
    // `failures > failuresAllowed` mirrors resolveSkillChallenge's guard exactly, so the
    // stepped and auto paths walk the same number of obstacles for a given seed.
    return (
      t.successes >= t.successesNeeded ||
      t.failures > t.failuresAllowed ||
      t.cursor >= t.obstacles.length
    );
  }

  /** Resolve the current obstacle for `pcName` (player-assigned or auto-picked) and advance the
   *  cursor. Returns the one-line log note. Assumes the caller has a live trial + valid PC. */
  private stepGodTrial(
    t: NonNullable<GameStateManager['pendingGodTrial']>,
    pcName: string,
  ): string[] {
    const ob = t.obstacles[t.cursor];
    const pc = this.party.members.find((m) => m.name === pcName)!;
    const thematic = godThematic(t.godId, pc, ob) ?? ob.thematic;
    const step = resolveAssignedCheck(
      this.party,
      {
        ability: ob.ability,
        skill: ob.skill,
        tier: ob.tier,
        thematic,
        dcDelta: ob.dcDelta,
        tags: ob.tags,
      },
      pcName,
      this.partyLevel(),
    );
    t.steps.push(step);
    t.cursor += 1;
    if (step.success) t.successes += 1;
    else t.failures += 1;
    return [
      `${step.who} — ${step.skill ?? step.ability} ${step.roll.total} vs DC ${step.dc}: ${
        step.success ? 'clear' : 'fail'
      }.`,
    ];
  }

  private resultFromSteps(t: NonNullable<GameStateManager['pendingGodTrial']>): ChallengeResult {
    const outcome: ChallengeResult['outcome'] =
      t.successes >= t.successesNeeded ? 'full' : t.successes > 0 ? 'partial' : 'zero';
    return {
      successes: t.successes,
      failures: t.failures,
      successesNeeded: t.successesNeeded,
      failuresAllowed: t.failuresAllowed,
      outcome,
      steps: t.steps,
    };
  }

  /** Player assigns a living PC to the current obstacle. */
  private godAssign(pcName: string): ActionResult {
    const t = this.pendingGodTrial;
    if (this.phase !== 'god' || !t) return { ok: false, error: 'not at a god trial' };
    const pc = this.party.members.find((m) => m.name === pcName);
    if (!pc || pc.hp <= 0 || pc.isDead())
      return { ok: false, error: 'that PC cannot face the trial' };
    const notes = this.stepGodTrial(t, pcName);
    if (this.godTrialDone(t)) notes.push(...this.finalizeGodTrial(this.resultFromSteps(t)));
    return { ok: true, notes };
  }

  /** Auto-resolve the remaining obstacles with best-fit picks — the "resolve automatically"
   *  control, and the soft-lock guard (R7) when no PC is left standing. */
  private godResolveTrial(): ActionResult {
    const t = this.pendingGodTrial;
    if (this.phase !== 'god' || !t) return { ok: false, error: 'not at a god trial' };
    const notes: string[] = [];
    while (!this.godTrialDone(t)) {
      const pick = bestFitPcName(this.party, t.obstacles[t.cursor]);
      if (!pick) break; // whole party down — finalize with whatever we have
      notes.push(...this.stepGodTrial(t, pick));
    }
    notes.push(...this.finalizeGodTrial(this.resultFromSteps(t)));
    return { ok: true, notes };
  }

  /** Turn a finished trial into the blessing / Favor / petition offer (the block that used to
   *  live inline in `move()`), and hand off to the existing `pendingGod` chooser. */
  private finalizeGodTrial(result: ChallengeResult): string[] {
    const t = this.pendingGodTrial!;
    const god = godById(t.godId);
    const angered = angeredBy(result);
    const atCap = this.blessingIds.length >= TUNING.BLESSING_CAP_PER_RUN;
    const offer = atCap
      ? []
      : offerBlessings(god.id, result.outcome, this.blessingIds, t.seed).map((b) => b.id);
    // Favor payout by outcome; always at least 1 when there is no Blessing to give.
    const favorOffer =
      result.outcome === 'full' ? 2 : result.outcome === 'partial' ? 1 : offer.length === 0 ? 1 : 0;
    if (angered) this.applyCurse(god.id);
    this.pendingGod = { godId: god.id, result, angered, offer, favorOffer };
    this.pendingGodTrial = null;
    return [
      `${god.name}'s trial: ${result.successes}/${result.successesNeeded} ` +
        `(${result.outcome}${angered ? ', angered' : ''}).`,
    ];
  }

  private async godChoose(index: number): Promise<ActionResult> {
    if (this.phase !== 'god' || !this.pendingGod) return { ok: false, error: 'not at a god room' };
    const id = this.pendingGod.offer[index];
    if (!id) return { ok: false, error: 'no such blessing' };
    const name = this.grantBlessing(id);
    const outcome = this.pendingGod.result.outcome;
    this.pendingGod = null;
    this.phase = 'exploration';
    const notes = [name ? `Blessing gained: ${name}.` : 'The blessing slips away.'];
    if (name && (outcome === 'full' || outcome === 'partial')) {
      notes.push(...(await this.bankXp(TUNING.EVENT_XP_ON_SUCCESS)));
    }
    return { ok: true, notes };
  }

  private godTakeFavor(): ActionResult {
    if (this.phase !== 'god' || !this.pendingGod) return { ok: false, error: 'not at a god room' };
    const gained = this.pendingGod.favorOffer;
    this.favor += gained;
    this.pendingGod = null;
    this.phase = 'exploration';
    return { ok: true, notes: [`+${gained} Favor (${this.favor} total).`] };
  }

  private godPetition(): ActionResult {
    if (this.phase !== 'god' || !this.pendingGod) return { ok: false, error: 'not at a god room' };
    if (this.favor < TUNING.GOD_PETITION_FAVOR) return { ok: false, error: 'not enough Favor' };
    const godId = this.pendingGod.godId;
    const pool = blessingsForGod(godId).filter(
      (b) => b.rarity === 'lesser' && !this.blessingIds.includes(b.id),
    );
    if (pool.length === 0) return { ok: false, error: 'nothing left to petition for' };
    const pick = new Seed(`${this.seed}:${this.currentRoomId}:petition`).choice(pool);
    const name = this.grantBlessing(pick.id);
    if (!name) return { ok: false, error: 'the blessing cap is full' }; // Favor not spent
    this.favor -= TUNING.GOD_PETITION_FAVOR;
    this.pendingGod = null;
    this.phase = 'exploration';
    return {
      ok: true,
      notes: [`Petition granted: ${name}. (−${TUNING.GOD_PETITION_FAVOR} Favor)`],
    };
  }

  private shrineChoose(choice: 'mend' | 'offering', pay?: 'hp' | 'gold'): ActionResult {
    if (this.phase !== 'shrine') return { ok: false, error: 'not at a shrine' };
    const notes: string[] = [];
    if (choice === 'mend') {
      const mendFrac = TUNING.ROOMS.SHRINE_MEND_HP_FRACTION;
      for (const m of this.party.members) if (!m.isDead()) m.heal(Math.floor(m.maxHP * mendFrac));
      notes.push(`The shrine restores the party (+${Math.round(mendFrac * 100)}% HP).`);
      const lifted = this.removeOneCurse();
      if (lifted) notes.push(`${lifted} is lifted.`);
    } else if (pay === 'gold') {
      if (!this.party.spendGold(TUNING.SHRINE_OFFERING_GOLD))
        return { ok: false, error: 'not enough gold' };
      this.favor += 1;
      notes.push(`Offering made (−${TUNING.SHRINE_OFFERING_GOLD} gp). +1 Favor (${this.favor}).`);
    } else {
      for (const m of this.party.members) {
        if (m.isDead()) continue;
        const cost = Math.max(1, Math.ceil((m.maxHP * TUNING.SHRINE_OFFERING_HP_PCT) / 100));
        m.hp = Math.max(1, m.hp - cost);
      }
      this.favor += 1;
      notes.push(`Offering made in blood. +1 Favor (${this.favor}).`);
    }
    this.phase = 'exploration';
    return { ok: true, notes };
  }

  /* -- Forge Rooms & Emberstone -- */

  /** Light the forge, or go back to it as it was saved. */
  private enterForge(saved?: Forge): void {
    this.pendingPuzzle = {
      ...this.plainBoard('smiths-wager', 1), // the pressure is the metal and the imp, not the rolls
      forge: {
        state:
          saved ??
          buildForge(
            `${this.seed}:${this.currentRoomId}:forge`,
            this.party.members.filter((m) => !m.isDead()).map((m) => m.name),
          ),
        works: [],
        stones: 0,
      },
    };
    this.phase = 'forge';
    this.stockForge();
  }

  /** Bring what can be made, and what the imp can steal, up to date. */
  private stockForge(): void {
    const forge = this.pendingPuzzle?.forge;
    if (!forge) return;
    const { enhance, reforge, temper } = this.forgeView();
    const short = (ember: number, gold: number) =>
      this.emberstone < ember
        ? 'Not enough Emberstone.'
        : this.party.gold < gold
          ? 'Not enough gold.'
          : undefined;
    forge.stones = this.emberstone;
    forge.works = [
      ...enhance.map((c): Work => ({
        op: 'enhance',
        pcName: c.pcName,
        itemName: c.itemName,
        kind: kindOf(c.slot),
        label: `Enhance ${c.itemName}`,
        gives: `It becomes +${c.nextPlus}.`,
        ember: c.emberCost,
        gold: c.goldCost,
        no: short(c.emberCost, c.goldCost),
      })),
      ...reforge.map((c): Work => ({
        op: 'reforge',
        pcName: c.pcName,
        itemName: c.itemName,
        kind: kindOf(MAGIC_ITEMS.find((i) => i.name === c.itemName)!.slot),
        label: `Reforge ${c.itemName}`,
        gives: `It becomes something else ${c.rarity} of its sort, rid of any flaws.`,
        ember: c.emberCost,
        gold: 0,
        no: c.poolSize ? short(c.emberCost, 0) : 'There is nothing else it could be.',
      })),
      {
        op: 'temper',
        kind: 'weapon',
        label: "Temper everyone's weapons",
        gives: `+${temper.damage} damage for everyone until the next long rest.`,
        ember: temper.emberCost,
        gold: 0,
        no: temper.alreadyTempered ? 'They are tempered already.' : short(temper.emberCost, 0),
      },
    ];
  }

  private payForWork(forge: NonNullable<PendingPuzzle['forge']>, act: LayAct): void {
    const work = forge.works[layIndex(act)];
    this.emberstone -= work.ember;
    if (work.gold) this.party.spendGold(work.gold);
    const item = this.party.members
      .find((m) => m.name === work.pcName)
      ?.inventory.find((i) => i.name === work.itemName);
    // What is reforged comes out as something new, with nothing on it.
    layWork(forge.state, work, work.op === 'reforge' ? [] : item?.forged);
    this.stockForge();
  }

  private passHeat(): ActionResult {
    const state = this.pendingPuzzle?.forge?.state;
    if (this.phase !== 'forge' || !state?.work) return { ok: false, error: 'nothing on the anvil' };
    const { stolen, text } = passHeat(state, this.emberstone);
    if (stolen) this.emberstone -= 1;
    this.stockForge();
    return { ok: true, notes: [text] };
  }

  /** Take the work off the anvil: finished if it is, and the Emberstone back if it is not. */
  private quench(): ActionResult {
    const state = this.pendingPuzzle?.forge?.state;
    const work = state?.work;
    if (this.phase !== 'forge' || !state || !work)
      return { ok: false, error: 'nothing on the anvil' };
    const finishes = finishesOf(state);
    const done = isDone(state);
    let note: string;
    if (!done) {
      this.emberstone += work.ember;
      note = `You let it go cold, unfinished. ${work.ember} Emberstone back${work.gold ? `, but not the ${work.gold} gp` : ''}.`;
    } else {
      const made =
        work.op === 'temper'
          ? this.temper(finishes)
          : this.finishItem(work as Work & { pcName: string; itemName: string }, finishes);
      this.forgeOps += 1;
      note = `${made}${finishes.length ? ` ${finishes.map(finishText).join(', ')}.` : ''}`;
    }
    clearWork(state, note);
    this.stockForge();
    return { ok: true, notes: [note] };
  }

  private finishItem(
    { op, pcName, itemName }: Work & { pcName: string; itemName: string },
    finishes: Finish[],
  ): string {
    const member = this.party.members.find((m) => m.name === pcName)!;
    let item = member.inventory.find(
      (i) => i.name === itemName && (op === 'reforge' || i.equipped),
    )!;
    let made: string;
    if (op === 'enhance') {
      made = `${itemName} → ${member.upgradeEquipped(itemName)!.newName}.`;
    } else {
      const pick = new Seed(
        `${this.seed}:${this.currentRoomId}:forge:reforge:${this.forgeOps}`,
      ).choice(reforgePool(this.avgLevel(), MAGIC_ITEMS.find((mi) => mi.name === itemName)!));
      const wasEquipped = item.equipped;
      withArmorClass(member, () => member.removeItem(itemName));
      member.addItem({ name: pick.name, ...magicItemToInventoryFields(pick) });
      item = member.inventory[member.inventory.length - 1];
      if (wasEquipped && !equipBlocker(this.party, member, item)) equipGear(member, pick.name);
      made = `Reforged ${itemName} → ${pick.name} (${pick.rarity}).`;
    }
    addFinishes(item, finishes);
    if (finishes.length) item.forged = [...(item.forged ?? []), ...finishes.map(finishText)];
    return made;
  }

  private temper(finishes: Finish[]): string {
    for (const m of this.party.members) {
      if (m.isDead()) continue;
      if (m.traits.some((t) => t.name === 'Tempered')) m.removeTrait('Tempered');
      const trait: Trait = {
        name: 'Tempered',
        source: 'feat',
        damageBonus: TUNING.FORGE.TEMPER_DAMAGE,
      };
      addFinishes(trait, finishes);
      m.addTrait(trait);
    }
    this.tempered = true;
    return `The party's weapons are tempered (+${TUNING.FORGE.TEMPER_DAMAGE} damage until the next long rest).`;
  }

  /* -- Puzzle Rooms (docs/core-gameplay-design.md §6) -- */

  /** Set up the in-flight puzzle for `next` and switch to the `puzzle` phase. */
  private enterPuzzle(next: RoomNode, roomId: string): string[] {
    const seed = `${this.seed}:${roomId}:puzzle`;
    const act = actOf(next.floor, this.map.floors.length);
    const variant: PuzzleVariant = next.variant
      ? puzzleById(next.variant as PuzzleVariant['id'])
      : pickPuzzleVariant(seed, act);
    const hasKey = this.party.members.some((m) =>
      m.inventory.some((i) => i.name === (variant.requires?.item ?? 'Vault Key')),
    );
    const keyless = !!variant.requires && !hasKey;
    const dcDelta = this.mods.checkDcDelta + (keyless ? TUNING.PUZZLE.VAULT_NO_KEY_DC_DELTA : 0);
    const obstacles = buildPuzzleObstacles(variant, act, dcDelta);
    const [need, allowed] = TUNING.PUZZLE.SIZE[variant.size];
    const riddle = variant.id === 'riddle' ? pickRiddle(`${seed}:riddle`) : undefined;

    const living = this.party.members.filter((m) => !m.isDead());
    const heroes = living.map((m) => m.name);
    const floor =
      variant.id === 'pressure-floor' ? buildFloor(`${seed}:floor`, act, heroes) : undefined;
    const hall = variant.id === 'mirror-hall' ? buildHall(`${seed}:hall`, act, heroes) : undefined;
    const span =
      variant.id === 'collapsing-span'
        ? buildSpan(
            `${seed}:span`,
            act,
            Object.fromEntries(living.map((m) => [m.name, inHeavyArmor(m) ? 2 : 1])),
          )
        : undefined;
    const lock = variant.id === 'sigil-lock' ? buildLock(`${seed}:lock`, act, heroes) : undefined;
    const vault =
      variant.id === 'vault' ? buildVault(`${seed}:vault`, act, heroes, hasKey) : undefined;
    const sighted = living.filter((m) => hasTrait(m, variant.nonsenseWithoutTrait));
    const dark =
      variant.id === 'hall-of-darkness'
        ? buildDark(
            `${seed}:dark`,
            act,
            heroes,
            sighted.map((m) => m.name),
          )
        : undefined;
    const tome = variant.id === 'cursed-tome' ? buildTome(`${seed}:tome`, act, heroes) : undefined;
    const faces = riddle && buildFaces(`${seed}:faces`, act, heroes);

    this.pendingPuzzle = {
      variant: variant.id,
      stage: 'board',
      floor,
      hall,
      span,
      lock,
      vault,
      dark,
      tome,
      faces,
      riddle,
      obstacles,
      cursor: 0,
      successes: 0,
      failures: 0,
      successesNeeded: need,
      failuresAllowed: allowed,
      steps: [],
      hasKey,
      keyConsumed: false,
    };
    this.phase = 'puzzle';
    const keyNote = variant.requires
      ? hasKey
        ? ` Your ${variant.requires.item} hums in answer.`
        : ' Without a key, the locks fight you (every DC is higher).'
      : '';
    return [`${variant.title} — ${variant.blurb}${keyNote}`];
  }

  /** What a room played on a board needs when nothing in it can be forced. */
  private plainBoard(id: PuzzleVariant['id'], act: 1 | 2 | 3): PendingPuzzle {
    return {
      variant: id,
      stage: 'board',
      obstacles: buildPuzzleObstacles(puzzleById(id), act, this.mods.checkDcDelta),
      cursor: 0,
      successes: 0,
      failures: 0,
      successesNeeded: 0,
      failuresAllowed: 0,
      steps: [],
      hasKey: false,
      keyConsumed: false,
    };
  }

  /** Make camp, or go back to the one that was saved. */
  private enterCamp(saved?: Camp): void {
    const { id } = this.currentRoom();
    this.pendingPuzzle = {
      ...this.plainBoard('long-watch', 1), // the jobs get no harder: what is out there does
      camp:
        saved ??
        buildCamp(
          `${this.seed}:${id}:camp`,
          this.party.members.map((m) => m.name), // the fallen too: a night's rest brings them round
          this.curseIds.length > 0,
        ),
    };
    this.phase = 'rest';
  }

  /** Bring somebody to at least what `watches` asleep are worth in hit points. */
  private mend(m: Character, watches: number): void {
    const { ENOUGH, HALF } = TUNING.CAMP;
    m.heal(Math.max(0, Math.ceil(m.maxHP * (watches >= ENOUGH ? 1 : HALF)) - m.hp));
  }

  /** Let one watch of the night go by. */
  private async passWatch(): Promise<ActionResult> {
    const camp = this.pendingPuzzle?.camp;
    if (this.phase !== 'rest' || !camp) return { ok: false, error: 'no camp here' };
    const { attacked, awake, text } = passWatch(camp);
    if (!attacked) {
      // They mend as they sleep, so the fallen are up in time to take a turn.
      for (const m of this.party.members)
        if (camp.slept[m.name] && !awake.includes(m.name)) this.mend(m, camp.slept[m.name]);
      return { ok: true, notes: isDawn(camp) ? [text, ...this.dawn(camp)] : [text] };
    }
    this.pendingPuzzle = null;
    this.night = camp;
    const foes = await this.buildFoes(floorDifficulty(this.partyLevel(), 'combat'), {
      seed: camp.seed,
      kind: 'combat',
      types: KIN_TYPES[camp.kin],
    });
    const settled = await this.startCombat(foes, {
      initiativeOf: Object.fromEntries(
        Object.keys(camp.slept)
          .filter((n) => !awake.includes(n))
          .map((n) => [n, TUNING.CAMP.GROGGY]),
      ),
    });
    return { ok: true, notes: [text, ...(settled?.notes ?? [])] };
  }

  /** The night is over: everyone is as rested as they slept, and every job pays. */
  private dawn({ seed, done, stranger, slept, alone }: Camp): string[] {
    this.pendingPuzzle = null;
    const notes = this.wake(slept);
    const heroes = this.party.members.filter((m) => !m.isDead());
    if ('cook' in done) {
      const full = TUNING.CAMP.MEAL + this.partyLevel();
      const hp = done.cook ? full : Math.floor(full / 2);
      for (const m of heroes)
        m.addTempHP(hp, { source: 'A hot meal', expiresIn: { rest: 'longRest' } });
      notes.push(`A hot meal: ${hp} temporary hit points each.`);
    }
    if ('brew' in done) {
      const item = done.brew
        ? rollOneItem(`${seed}:brew`, this.avgLevel(), { consumable: true, rarityStep: 1 })
        : MAGIC_ITEMS.find((i) => i.name === 'Potion of Healing')!;
      const { recipient } = awardItem(this.party, item);
      notes.push(`${item.name} (${item.rarity}) → ${recipient}.`);
    }
    if (done.tale) {
      for (const m of heroes) m.grantInspiration();
      notes.push('The tale stays with you: everyone has Inspiration.');
    }
    if (done.pray) {
      const lifted = this.removeOneCurse();
      if (lifted) notes.push(`${lifted} is lifted.`);
    }
    if (done.welcome && stranger) {
      if (stranger.kind === 'pilgrim') {
        this.favor += 1;
        notes.push('The stranger was a pilgrim, and leaves a blessing: +1 Favor.');
      } else if (stranger.kind === 'mapmaker') {
        this.revealFloors(this.floor + 3);
        notes.push('The stranger was a mapmaker, and leaves a sketch of the floors ahead.');
      } else if (!alone) {
        const item = rollOneItem(`${seed}:thief`, this.avgLevel(), { gear: true });
        const { recipient, equipped } = awardItem(this.party, item);
        notes.push(
          'The stranger was a thief. Somebody was awake to catch them at it, and they ran without their bag.',
          `${item.name} (${item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`,
        );
      } else {
        const lost = Math.round(this.party.gold * TUNING.CAMP.STOLEN);
        this.party.spendGold(lost);
        notes.push(`The stranger was a thief, and is gone, with ${lost} gp of yours.`);
      }
    }
    return notes;
  }

  /** Lay out a treasure room, and choose what is asleep in it. */
  private async enterTreasure(next: RoomNode, roomId: string): Promise<string[]> {
    const seed = `${this.seed}:${roomId}`;
    const rarityStep = this.mods.treasureRarityStep;
    const avg = this.avgLevel();
    const gold = Math.round(
      rollTreasure(seed, avg, { hoard: next.hoard }).gold * this.mods.goldMult,
    );
    const { block, footprint } = leaderOf(await this.sleepersIn(roomId));
    const find = (key: string, opts: Parameters<typeof rollOneItem>[2]) => ({
      item: rollOneItem(`${seed}:${key}`, avg, opts),
    });
    const act = actOf(next.floor, this.map.floors.length);
    this.pendingPuzzle = {
      ...this.plainBoard('stolen-cup', act),
      hoard: buildHoard(
        `${seed}:hoard`,
        act,
        this.party.members.filter((m) => !m.isDead()).map((m) => m.name),
        { slug: block.index, name: block.name, look: lookOf(block), size: Math.min(2, footprint) },
        Math.min(next.floor + TUNING.HOARD.HUNT_FLOORS, this.map.floors.length),
        [
          {
            kind: 'prize',
            prize: find('prize', { rarityStep: rarityStep + TUNING.HOARD.PRIZE_STEP, gear: true }),
          },
          { kind: 'coins', prize: { gold: Math.ceil(gold / 2) } },
          { kind: 'coins', prize: { gold: Math.floor(gold / 2) } },
          { kind: 'vial', prize: find('vial', { rarityStep, consumable: true }) },
          { kind: 'chest', prize: find('chest', { rarityStep, gear: true }) },
          { kind: 'chest', prize: find('chest2', { rarityStep }) },
          { kind: 'chest', prize: null },
          ...(next.hoard
            ? [{ kind: 'embers' as const, prize: { embers: TUNING.FORGE.EMBER_PER_HOARD } }]
            : []),
        ],
      ),
    };
    this.phase = 'puzzle';
    return [`${next.hoard ? 'A hoard' : 'Treasure'}, heaped round something asleep: ${block.name}.`];
  }

  /** What the party would have to fight if the sleeper in this room woke. */
  private sleepersIn(roomId: string): Promise<BuiltEncounter> {
    return this.buildFoes(floorDifficulty(this.partyLevel(), 'elite'), {
      seed: `${this.seed}:${roomId}:sleeper`,
      kind: 'combat',
    });
  }

  /** Hand over what was just lifted from the hoard. */
  private takeLoot({ gold = 0, item, embers = 0 }: Prize): string {
    this.party.addGold(gold);
    this.emberstone += embers;
    if (!item) return gold ? `${gold} gp.` : `+${embers} Emberstone.`;
    const { recipient, equipped } = awardItem(this.party, item);
    return `${item.name} (${item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`;
  }

  /** Walk out on the sleeper, or, if it is awake, fight it. */
  private async leaveHoard(hoard: Hoard): Promise<ActionResult> {
    this.pendingPuzzle = null;
    if (isAwake(hoard))
      return (
        (await this.startCombat(await this.sleepersIn(this.currentRoomId))) ?? {
          ok: true,
          notes: [`${hoard.sleeper.name} is on its feet. What you took is yours.`],
        }
      );
    this.phase = 'exploration';
    const notes = [`You leave ${hoard.sleeper.name} to its dreams.`];
    if (tookPrize(hoard) && this.marks.length < TUNING.MARKS_MAX) {
      const { slug, name } = hoard.sleeper;
      this.marks.push({ kind: 'hunted', slug, name, due: hoard.due });
      notes.push(`It will miss its prize. From floor ${hoard.due} on, it hunts you.`);
    }
    return { ok: true, notes: [...notes, ...this.maybeRevealShortcut(this.currentRoomId)] };
  }

  /** How well an assigned PC fits the current obstacle, folding in variant/riddle riders. */
  private puzzleThematic(
    variant: PuzzleVariant,
    pc: Character,
    p: PendingPuzzle,
  ): 'perfect' | 'nonsense' | undefined {
    if (p.riddle && p.answerCorrect) return 'perfect'; // a true answer eases every hand-check
    if (variant.advantageClass) {
      if (variant.advantageClass.includes(pc.characterClass ?? '')) return 'perfect';
      if (variant.penaltyIfNotClass) return 'nonsense';
    }
    if (variant.advantageTrait) {
      if (hasTrait(pc, variant.advantageTrait)) return 'perfect';
    }
    if (variant.nonsenseWithoutTrait && !hasTrait(pc, variant.nonsenseWithoutTrait))
      return 'nonsense'; // groping in the black
    return undefined;
  }

  private puzzleAnswer(index: number): ActionResult {
    const p = this.pendingPuzzle;
    if (this.phase !== 'puzzle' || !p) return { ok: false, error: 'not at a puzzle' };
    if (p.stage !== 'riddle' || !p.riddle) return { ok: false, error: 'no riddle to answer' };
    p.answerCorrect = index === p.riddle.correct;
    p.stage = 'challenge';
    return {
      ok: true,
      notes: [
        p.answerCorrect
          ? 'The face smiles. "Then your hands need only confirm it." (advantage on every step)'
          : 'The face frowns. "Prove it the hard way, then."',
      ],
    };
  }

  private async puzzleAssign(pcName: string): Promise<ActionResult> {
    const p = this.pendingPuzzle;
    if (this.phase !== 'puzzle' || !p) return { ok: false, error: 'not at a puzzle' };
    if (p.stage !== 'challenge') return { ok: false, error: 'not resolving obstacles' };
    const pc = this.party.members.find((m) => m.name === pcName);
    if (!pc || pc.hp <= 0 || pc.isDead()) return { ok: false, error: 'that PC cannot act' };
    const variant = puzzleById(p.variant);
    const ob = p.obstacles[p.cursor];
    const thematic = this.puzzleThematic(variant, pc, p) ?? ob.thematic;
    const step = resolveAssignedCheck(
      this.party,
      { ability: ob.ability, skill: ob.skill, tier: ob.tier, thematic, dcDelta: ob.dcDelta },
      pcName,
      this.partyLevel(),
    );
    p.steps.push(step);
    p.cursor += 1;
    const notes: string[] = [
      `${step.who} — ${step.skill ?? step.ability} ${step.roll.total} vs DC ${step.dc}: ${
        step.success ? 'clear' : 'fail'
      }.`,
    ];
    if (step.success) {
      p.successes += 1;
    } else {
      p.failures += 1;
      notes.push(...this.applyPuzzleRider(pcName, variant.onFail));
    }

    const done =
      p.successes >= p.successesNeeded ||
      p.failures > p.failuresAllowed ||
      p.cursor >= p.obstacles.length;
    if (done) notes.push(...(await this.finalizePuzzle(p, variant)));
    return { ok: true, notes };
  }

  /** Heroes who can still do something on the room's board. */
  private freeOnBoard(p: PendingPuzzle): string[] {
    const { at, spent } = boardOf(p)!;
    return this.party.members
      .filter((m) => m.name in at && m.hp > 0 && !m.isDead() && !spent(m.name))
      .map((m) => m.name);
  }

  /** Everything somebody could do on the board right now. */
  private boardActions(p: PendingPuzzle): GameAction[] {
    const board = boardOf(p)!;
    const free = this.freeOnBoard(p);
    return free.flatMap((pcName) =>
      board.squares(free).flatMap((square) =>
        actsOf(board)
          .filter((act) => !board.refuse(pcName, act, square, free))
          .map((act) => ({ type: 'puzzleTry' as const, pcName, act, square })),
      ),
    );
  }

  private async puzzleTry(pcName: string, act: BoardAct, square: number): Promise<ActionResult> {
    const p = this.pendingPuzzle;
    if (!p || !['puzzle', 'rest', 'forge', 'shop'].includes(this.phase))
      return { ok: false, error: 'not at a puzzle' };
    const board = boardOf(p);
    if (!board || p.stage !== 'board') return { ok: false, error: 'not on a board' };
    const free = this.freeOnBoard(p);
    const no =
      actsOf(board).includes(act)
        ? board.refuse(pcName, act, square, free)
        : 'that cannot be done here';
    if (no) return { ok: false, error: no };
    const event = board.attempt(pcName, act, square, free, () =>
      resolveAssignedCheck(this.party, boardSpec(p, act), pcName, this.partyLevel()),
    );
    const notes = [event.text];
    if (p.forge && act.startsWith('lay:')) this.payForWork(p.forge, act as LayAct);
    if (p.market) notes.push(...(await this.settleDeal(event as MarketEvent)));
    if (event.hurtPct) {
      const pc = this.party.members.find((m) => m.name === pcName)!;
      // The last hero able to act is hurt but never dropped: the room always has a way on.
      const least = free.length > 1 ? 0 : 1;
      const hp = Math.max(least, pc.hp - Math.ceil((pc.maxHP * event.hurtPct) / 100));
      event.damage = pc.hp - hp;
      pc.hp = hp;
      notes.push(`${pcName} takes ${event.damage} damage${hp ? '' : ' and goes down'}.`);
    }
    if (p.hoard) {
      const got = p.hoard.loot.find((l) => l.gone && l.square === square);
      if (act === 'take' && got?.prize) notes.push(this.takeLoot(got.prize));
      if (event.crossed) {
        p.stage = 'reward';
        p.reward = { outcome: 'zero', text: 'What you took is yours. The rest is lost in the fight.' };
      }
    } else if (event.crossed) {
      p.successes = p.successesNeeded;
      notes.push(...(await this.finalizePuzzle(p, puzzleById(p.variant))));
    }
    return { ok: true, notes };
  }

  /** Give up on the board and roll through the room the plain way, for a lesser reward. */
  private puzzleForce(): ActionResult {
    const p = this.pendingPuzzle;
    if (this.phase !== 'puzzle' || !p) return { ok: false, error: 'not at a puzzle' };
    const board = boardOf(p);
    if (!board?.forced || p.stage !== 'board') return { ok: false, error: 'nothing to force' };
    p.stage = p.riddle ? 'riddle' : 'challenge';
    p.floor = p.hall = p.span = p.lock = p.vault = p.dark = p.tome = p.faces = undefined;
    p.forced = true;
    return { ok: true, notes: [board.forced] };
  }

  /** Per-obstacle failure rider on the assigned PC. Guards a missing / dead PC. */
  private applyPuzzleRider(pcName: string, rider?: PuzzleVariant['onFail']): string[] {
    if (!rider) return [];
    const pc = this.party.members.find((m) => m.name === pcName);
    if (!pc || pc.isDead()) return [];
    if (rider === 'damage8') {
      if (pc.hp <= 0) return [];
      const hit = Math.ceil((pc.maxHP * TUNING.PUZZLE.PRESSURE_FAIL_DAMAGE_PCT) / 100);
      pc.hp = Math.max(0, pc.hp - hit);
      return [`${pc.name} takes ${hit} damage.`];
    }
    if (rider === 'frightened' && pc.hp > 0) {
      if (!pc.hasCondition('Frightened')) pc.addCondition('Frightened');
      return [`${pc.name} is Frightened.`];
    }
    return [];
  }

  /** Score the challenge, dispense the outcome-scaled reward, and move to the `reward` stage. */
  private async finalizePuzzle(p: PendingPuzzle, variant: PuzzleVariant): Promise<string[]> {
    const outcome: 'full' | 'partial' | 'zero' =
      p.successes >= p.successesNeeded ? 'full' : p.successes > 0 ? 'partial' : 'zero';
    const notes: string[] = [];
    const rseed = `${this.seed}:${this.currentRoomId}:puzzle:reward`;
    const avg = this.avgLevel();

    if (outcome === 'full') {
      if (variant.size === 'setpiece') {
        const choices = [0, 1, 2].map((i) =>
          rollOneItem(`${rseed}:c${i}`, avg, {
            rarityStep: p.forced ? 0 : TUNING.PUZZLE.FULL_RARITY_STEP,
            gear: !!boardOf(p),
          }),
        );
        p.reward = { outcome, text: 'The vault swings open. Take one:', choices };
        if (p.hasKey) {
          const holder = this.party.members.find((m) =>
            m.inventory.some((i) => i.name === (variant.requires?.item ?? 'Vault Key')),
          );
          if (holder) {
            holder.removeItem(variant.requires?.item ?? 'Vault Key');
            p.keyConsumed = true;
            notes.push(`The ${variant.requires?.item ?? 'Vault Key'} crumbles to grit.`);
          }
        }
      } else {
        const item = rollOneItem(rseed, avg, {
          rarityStep: p.forced ? 0 : TUNING.PUZZLE.FULL_RARITY_STEP,
          gear: !!boardOf(p), // worked out rather than rolled through: always something to wear or wield
        });
        const { recipient, equipped } = awardItem(this.party, item);
        p.reward = {
          outcome,
          text: `Solved. ${item.name} (${item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`,
        };
      }
      notes.push(...(await this.bankXp(TUNING.EVENT_XP_ON_SUCCESS)));
    } else if (outcome === 'partial') {
      const { gold } = rollTreasure(`${rseed}:gold`, avg, {});
      this.party.addGold(gold);
      const item = rollOneItem(`${rseed}:consol`, avg, { consumable: true });
      const { recipient } = awardItem(this.party, item);
      p.reward = {
        outcome,
        text: `You force it half-open. ${gold} gp and ${item.name} → ${recipient}.`,
      };
      notes.push(
        ...(await this.bankXp(
          Math.round(TUNING.EVENT_XP_ON_SUCCESS * TUNING.PUZZLE.PARTIAL_XP_FRACTION),
        )),
      );
    } else {
      const { gold } = rollTreasure(`${rseed}:gold`, avg, {});
      this.party.addGold(gold);
      for (const m of this.party.members) {
        if (m.hp <= 0 || m.isDead()) continue;
        m.hp = Math.max(
          0,
          m.hp - Math.ceil((m.maxHP * TUNING.PUZZLE.CONSOLATION_DAMAGE_PCT) / 100),
        );
      }
      p.reward = {
        outcome,
        text: `The mechanism beats you. You salvage ${gold} gp on the way out — everyone is battered.`,
      };
    }
    p.stage = 'reward';
    return notes;
  }

  private async puzzleClaim(index?: number): Promise<ActionResult> {
    const p = this.pendingPuzzle;
    if (this.phase !== 'puzzle' || !p) return { ok: false, error: 'not at a puzzle' };
    if (p.stage !== 'reward') return { ok: false, error: 'nothing to claim yet' };
    if (p.hoard) return this.leaveHoard(p.hoard);
    const notes: string[] = [];
    if (p.reward?.choices?.length) {
      const item = p.reward.choices[index ?? 0] ?? p.reward.choices[0];
      const { recipient, equipped } = awardItem(this.party, item);
      notes.push(`${item.name} (${item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`);
    }
    this.pendingPuzzle = null;
    this.phase = 'exploration';
    return { ok: true, notes: notes.length ? notes : ['You move on.'] };
  }

  private async leavePuzzle(): Promise<ActionResult> {
    const p = this.pendingPuzzle;
    if (this.phase !== 'puzzle' || !p) {
      this.phase = 'exploration';
      return { ok: true };
    }
    if (p.hoard) return this.leaveHoard(p.hoard);
    const notes: string[] = [];
    if (p.stage !== 'reward') {
      if (boardOf(p)?.half()) p.successes = 1;
      notes.push('You stop trying — the door grinds open regardless.');
      notes.push(...(await this.finalizePuzzle(p, puzzleById(p.variant))));
    }
    this.pendingPuzzle = null;
    this.phase = 'exploration';
    return { ok: true, notes };
  }

  private avgLevel(): number {
    return Math.round(
      this.party.members.reduce((a, m) => a + (m.level ?? 1), 0) / this.party.members.length,
    );
  }

  /** Combat auras contributed by the party's *equipped* gear — recomputed each fight, never
   * serialized. Any one bearer arms a party-wide aura; the strongest value wins. */
  private combatAura(): CombatOptions['aura'] {
    let regenPerRound = 0;
    let attackBonusRound1 = 0;
    for (const m of this.party.members) {
      for (const it of m.inventory) {
        if (!it.equipped) continue;
        regenPerRound = Math.max(regenPerRound, it.auraRegenPerRound ?? 0);
        attackBonusRound1 = Math.max(attackBonusRound1, it.auraAttackBonusRound1 ?? 0);
      }
    }
    return regenPerRound || attackBonusRound1 ? { regenPerRound, attackBonusRound1 } : undefined;
  }

  /* -- worn gear (see game/loot/equipment) -- */

  private gearActions(): GameAction[] {
    return this.party.members.flatMap((pc) =>
      pc.inventory
        .filter((it) => gearSlot(it) && (it.equipped || !equipBlocker(this.party, pc, it)))
        .map((it) => ({
          type: it.equipped ? ('unequipItem' as const) : ('equipItem' as const),
          pcName: pc.name,
          itemName: it.name,
        })),
    );
  }

  private changeGear(
    a: Extract<GameAction, { type: 'equipItem' | 'unequipItem' | 'giveItem' }>,
  ): ActionResult {
    if (!GEAR_PHASES.includes(this.phase)) {
      return { ok: false, error: 'Gear can only be changed between rooms or at rest.' };
    }
    const pc = this.party.member(a.pcName);
    const copies = pc?.inventory.filter((i) => i.name === a.itemName) ?? [];
    if (!pc || copies.length === 0) {
      return { ok: false, error: `${a.pcName} is not carrying ${a.itemName}.` };
    }
    if (a.type === 'giveItem') {
      const to = this.party.member(a.toName);
      if (!to || to === pc) return { ok: false, error: `${a.toName} cannot take that.` };
      if (to.isDead()) return { ok: false, error: `${to.name} is dead.` };
      giveGear(pc, to, a.itemName);
      return { ok: true, notes: [`${pc.name} hands ${a.itemName} to ${to.name}.`] };
    }
    const item = copies.find((i) => i.equipped === (a.type === 'unequipItem'));
    if (!item) {
      const state = a.type === 'equipItem' ? 'already on' : 'not on';
      return { ok: false, error: `${a.itemName} is ${state}.` };
    }
    if (a.type === 'unequipItem') {
      unequipGear(pc, a.itemName);
      return { ok: true, notes: [`${pc.name} takes off ${a.itemName}.`] };
    }
    const blocked = equipBlocker(this.party, pc, item);
    if (blocked) return { ok: false, error: blocked };
    const off = equipGear(pc, a.itemName);
    const setAside = off.length > 0 ? ` ${off.join(' and ')} went back in the pack.` : '';
    return { ok: true, notes: [`${pc.name} equips ${a.itemName}.${setAside}`] };
  }

  /* -- consumables (see game/loot/consumables) -- */

  /** Distinct consumable names the party is carrying, with what each does. */
  private heldConsumables(): Array<{
    name: string;
    kind: NonNullable<(typeof MAGIC_ITEMS)[number]['consumable']>;
  }> {
    const seen = new Set<string>();
    const out: Array<{
      name: string;
      kind: NonNullable<(typeof MAGIC_ITEMS)[number]['consumable']>;
    }> = [];
    for (const m of this.party.members) {
      for (const it of m.inventory) {
        if (seen.has(it.name)) continue;
        const cat = MAGIC_ITEMS.find((x) => x.name === it.name);
        if (!cat?.consumable) continue;
        seen.add(it.name);
        out.push({ name: it.name, kind: cat.consumable });
      }
    }
    return out;
  }

  private doUseConsumable(itemName: string, pcName?: string): ActionResult {
    if (this.phase !== 'exploration') {
      return { ok: false, error: `can't use items during ${this.phase}` };
    }
    const cat = MAGIC_ITEMS.find((m) => m.name === itemName);
    if (cat?.consumable === 'scout') {
      if (!consumeFromParty(this.party, itemName)) {
        return { ok: false, error: `no ${itemName} to use` };
      }
      const n = this.revealFloors(this.floor + 2);
      return {
        ok: true,
        notes: [
          `You unfold the ${itemName} — ${n} room${n === 1 ? '' : 's'} on the way ahead come into focus.`,
        ],
      };
    }
    const r = applyConsumable(this.party, itemName, { pcName });
    return { ok: r.ok, notes: r.notes, ...(r.ok ? {} : { error: r.notes[0] }) };
  }

  private async puzzleBypass(itemName: string): Promise<ActionResult> {
    const p = this.pendingPuzzle;
    if (this.phase !== 'puzzle' || !p) return { ok: false, error: 'not at a puzzle' };
    if (p.stage !== 'challenge') return { ok: false, error: 'not resolving obstacles' };
    const ob = p.obstacles[p.cursor];
    const cat = MAGIC_ITEMS.find((x) => x.name === itemName);
    const matches =
      cat?.consumable === 'bypass' &&
      !!ob.bypassTags?.length &&
      !!cat.bypassTags?.some((t) => ob.bypassTags!.includes(t));
    if (!matches) return { ok: false, error: `${itemName} won't help with this obstacle` };
    if (!consumeFromParty(this.party, itemName)) {
      return { ok: false, error: `nobody is carrying a ${itemName}` };
    }
    p.steps.push({
      who: itemName,
      ability: 'wis',
      skill: undefined,
      proficient: false,
      dc: 0,
      roll: {
        rolls: [0],
        chosen: 0,
        modifier: 0,
        total: 0,
        mode: 'normal',
        isCriticalHit: false,
        isCriticalMiss: false,
      },
      success: true,
    });
    p.successes += 1;
    p.cursor += 1;
    const notes = [`You spend the ${itemName} and slip past the obstacle.`];
    const done =
      p.successes >= p.successesNeeded ||
      p.failures > p.failuresAllowed ||
      p.cursor >= p.obstacles.length;
    if (done) notes.push(...(await this.finalizePuzzle(p, puzzleById(p.variant))));
    return { ok: true, notes };
  }

  /* -- Locked doors (docs/core-gameplay-design.md §9) -- */

  private async gateUnlock(method: 'force' | 'pick' | 'key'): Promise<ActionResult> {
    if (this.phase !== 'gate' || !this.pendingGateRoomId) {
      return { ok: false, error: 'not at a locked door' };
    }
    const gid = this.pendingGateRoomId;
    const lock = this.map.rooms[gid].lock;
    if (!lock) return { ok: false, error: 'that door is not locked' };

    let unlockNote = '';
    if (method === 'key') {
      if (!consumeFromParty(this.party, 'Skeleton Key')) {
        return { ok: false, error: 'no Skeleton Key' };
      }
      lock.opened = true;
      unlockNote = 'The Skeleton Key reshapes itself and turns; the door swings wide.';
    } else {
      const isForce = method === 'force';
      if (isForce && lock.forceTried) return { ok: false, error: 'already forced' };
      if (!isForce && lock.pickTried) return { ok: false, error: 'already picked' };
      if (isForce) lock.forceTried = true;
      else lock.pickTried = true;
      const spec = isForce
        ? ({ skill: 'Athletics', ability: 'str', tier: lock.tier } as const)
        : ({ skill: 'Sleight of Hand', ability: 'dex', tier: lock.tier } as const);
      const r = resolveSoloCheck(
        this.party,
        spec,
        this.partyLevel(),
      );
      if (r.success) {
        lock.opened = true;
        unlockNote = `${r.who} ${isForce ? 'shoulders the door open' : 'trips the last tumbler'}. (${r.roll.total} vs DC ${r.dc})`;
      } else {
        const sealed = !!lock.forceTried && !!lock.pickTried;
        return {
          ok: true,
          notes: [
            `${r.who} can't crack it. (${r.roll.total} vs DC ${r.dc})` +
              (sealed ? ' — the mechanism jams for good. Sealed.' : ''),
          ],
        };
      }
    }

    // Opened — enter the room via the normal content path.
    this.phase = 'exploration';
    this.pendingGateRoomId = null;
    const res = await this.move(gid);
    return { ...res, notes: [unlockNote, ...(res.notes ?? [])] };
  }

  /* -- Elite toll (docs/core-gameplay-design.md §9.2) -- */

  private async payToll(): Promise<ActionResult> {
    if (this.phase !== 'toll' || !this.pendingTollRoomId) {
      return { ok: false, error: 'not at an elite toll' };
    }
    const gid = this.pendingTollRoomId;
    this.pendingTollRoomId = null;
    this.tollTarget = gid; // so the post-fight re-entry into move() walks straight through
    const enc = await this.buildFoes(
      'hard',
      { seed: `${this.seed}:${gid}:toll`, kind: 'elite' },
    );
    return (await this.startCombat(enc)) ?? { ok: true, notes: ['The warband bars the way.'] };
  }

  /** One-way shortcut (§9.2): a cleared room has a seeded ~15% chance to reveal candidate
   * landing rooms on the next floor. Idempotent; no shortcut on the floor before the boss. */
  private maybeRevealShortcut(fromRoomId: string): string[] {
    const room = this.map.rooms[fromRoomId];
    const N = this.map.floors.length;
    if (room.shortcut || room.floor >= N - 1) return [];
    if (!new Seed(`${this.seed}:${fromRoomId}:shortcut`).chance(0.15)) return [];
    const cands = (this.map.floors[room.floor]?.roomIds ?? []).filter(
      (id) => this.map.rooms[id].kind !== 'boss',
    );
    if (cands.length === 0) return [];
    room.shortcut = cands;
    for (const id of cands) this.map.rooms[id].revealed = true;
    return ['A collapsed stair opens below — a one-way drop to the next floor, if you want it.'];
  }

  private async shortcutDrop(roomId: string): Promise<ActionResult> {
    if (this.phase !== 'exploration') return { ok: false, error: 'cannot take a shortcut now' };
    if (!this.currentRoom().shortcut?.includes(roomId)) {
      return { ok: false, error: 'no shortcut to that room' };
    }
    return { ok: true, notes: await this.dropToNextFloor(roomId) };
  }

  /* -- Blood Altar (docs/core-gameplay-design.md §12.2) -- */

  private altarPull(): ActionResult {
    if (this.phase !== 'bloodAltar' || !this.pendingBloodAltar) {
      return { ok: false, error: 'not at a blood altar' };
    }
    const v = this.bloodAltarView();
    if (!v.canAfford) return { ok: false, error: 'the party is too weak to bleed further' };
    for (const m of this.party.members) {
      if (m.hp <= 0 || m.isDead()) continue;
      m.hp = Math.max(1, m.hp - Math.ceil((m.maxHP * v.hpCostPct) / 100));
    }
    const item = rollOneItem(
      `${this.seed}:${this.currentRoomId}:altar:${this.pendingBloodAltar.pulls}`,
      this.avgLevel(),
      { rarityStep: TUNING.BLOOD_ALTAR.RARITY_STEP },
    );
    const { recipient, equipped } = awardItem(this.party, item);
    this.pendingBloodAltar.pulls += 1;
    const next = this.bloodAltarView();
    return {
      ok: true,
      notes: [
        `The altar drinks — ${v.hpCostPct}% HP each. ${item.name} (${item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`,
        next.canAfford
          ? `The next pull will cost ${next.hpCostPct}%.`
          : 'You have nothing left to give it.',
      ],
    };
  }

  /* -- Meta rooms (docs/core-gameplay-design.md §12.6) -- */

  private quietRest(): ActionResult {
    if (this.phase !== 'quietRoom') return { ok: false, error: 'not in a quiet room' };
    for (const m of this.party.members) {
      if (m.isDead()) continue;
      m.restoreAllSlots();
      for (const r of m.resources) r.current = r.max;
    }
    this.phase = 'exploration';
    return {
      ok: true,
      notes: ['The quiet settles into you — spell slots and class resources restored (no HP).'],
    };
  }

  private stashDeposit(amount: number): ActionResult {
    if (this.phase !== 'stash') return { ok: false, error: 'not at a stash' };
    if (amount <= 0 || !this.party.spendGold(amount)) {
      return { ok: false, error: 'not enough gold' };
    }
    this.stashedGold += amount;
    return {
      ok: true,
      notes: [`Banked ${amount} gp (${this.stashedGold} gp stashed — pays out +5% at the boss).`],
    };
  }

  private grantRelic(id: string): string | null {
    if (this.relicIds.includes(id)) return null;
    const r = relicById(id);
    if (!r) return null;
    r.apply({ party: this.party, mods: this.mods });
    this.relicIds.push(id);
    return r.name;
  }

  private reliquaryChoose(index: number): ActionResult {
    if (this.phase !== 'reliquary') return { ok: false, error: 'not at a reliquary' };
    const id = this.pendingReliquary[index];
    if (!id) return { ok: false, error: 'no such relic' };
    const name = this.grantRelic(id);
    this.pendingReliquary = [];
    this.phase = 'exploration';
    return {
      ok: true,
      notes: [name ? `Relic taken: ${name}.` : 'The relic crumbles at your touch.'],
    };
  }

  /* -- Temp party combatants (docs/core-gameplay-design.md §12.4) -- */

  private allyFree(method: 'force' | 'pick'): ActionResult {
    if (this.phase !== 'boundAlly' || !this.pendingCaptive) {
      return { ok: false, error: 'no one to free here' };
    }
    const c = this.pendingCaptive;
    const isForce = method === 'force';
    if (isForce && c.forceTried) return { ok: false, error: 'already forced' };
    if (!isForce && c.pickTried) return { ok: false, error: 'already picked' };
    if (isForce) c.forceTried = true;
    else c.pickTried = true;
    const spec = isForce
      ? ({ skill: 'Athletics', ability: 'str', tier: c.tier } as const)
      : ({ skill: 'Sleight of Hand', ability: 'dex', tier: c.tier } as const);
    const r = resolveSoloCheck(
      this.party,
      spec,
      this.partyLevel(),
    );
    if (!r.success) {
      const sealed = c.forceTried && c.pickTried;
      return {
        ok: true,
        notes: [
          `${r.who} can't work the lock. (${r.roll.total} vs DC ${r.dc})` +
            (sealed ? ' — the cage holds. The prisoner is lost.' : ''),
        ],
      };
    }
    this.pendingAlly = { block: c.block, label: c.label, floorsLeft: 3 };
    this.pendingCaptive = null;
    this.phase = 'exploration';
    return {
      ok: true,
      notes: [`${c.label} steps free and falls in beside you — for the next three floors.`],
    };
  }

  private async mercHire(tier: 'guard' | 'veteran'): Promise<ActionResult> {
    if (this.phase !== 'mercCamp') return { ok: false, error: 'not at a camp' };
    if (this.pendingAlly) return { ok: false, error: 'you already travel with a hireling' };
    const cost = tier === 'guard' ? 150 : 400;
    if (!this.party.spendGold(cost)) return { ok: false, error: 'not enough gold' };
    const block = await loadAllyBlock(tier === 'guard' ? 'guard' : 'veteran');
    this.pendingAlly = {
      block,
      label: `Hired ${block.name}`,
      floorsLeft: tier === 'guard' ? 3 : 4,
    };
    this.phase = 'exploration';
    return {
      ok: true,
      notes: [`You hire a ${block.name} for ${cost} gp — ${this.pendingAlly.floorsLeft} floors.`],
    };
  }

  private async mercRecruit(): Promise<ActionResult> {
    if (this.phase !== 'mercCamp') return { ok: false, error: 'not at a camp' };
    if (this.pendingAlly) return { ok: false, error: 'you already travel with a hireling' };
    if (!this.party.members.some((m) => m.isDead())) {
      return { ok: false, error: 'no fallen to replace' };
    }
    if (!this.party.spendGold(250)) return { ok: false, error: 'not enough gold' };
    const block = await loadAllyBlock('veteran');
    this.pendingAlly = { block, label: `Recruited ${block.name}`, floorsLeft: 99 };
    this.phase = 'exploration';
    return {
      ok: true,
      notes: [`A ${block.name} takes a fallen comrade's place for the rest of the run (−250 gp).`],
    };
  }

  /* -- Combat-variant rooms (docs/core-gameplay-design.md §12.5) -- */

  /** Spin up a `CombatSession` for `monsters` (already built), threading the run's combat mods
   * and any temp ally. Sets `phase = 'combat'` and settles a one-sided open. */
  private async startCombat(
    enc: BuiltEncounter,
    opts: {
      initiativeBonus?: number;
      initiativeOf?: Record<string, number>;
      kind?: 'combat' | 'elite' | 'boss';
      seed?: string;
    } = {},
  ): Promise<ActionResult | null> {
    this.pendingEncounter = enc;
    const encSeed = opts.seed ?? `${this.seed}:${this.currentRoomId}:variant`;
    const grid = new GridEncounter({
      party: this.party,
      monsters: enc.monsters,
      initiativeBonus: (this.mods.partyInitiativeBonus ?? 0) + (opts.initiativeBonus ?? 0),
      initiativeOf: opts.initiativeOf,
      initiativeAdvantage: this.spendCharge('gambit'),
      allies: this.pendingAlly
        ? [new Monster(this.pendingAlly.block, { instanceLabel: this.pendingAlly.label })]
        : undefined,
      seed: encSeed,
      battlefield: makeBattlefield(opts.kind ?? 'combat', encSeed, {
        ...enc.theme,
        monsters: enc.monsters,
        partyLevel: this.partyLevel(),
      }),
    });
    const spellbook = await loadSpellbook(this.party);
    this.combat = new CombatSession(grid, {
      spellbook,
      startOfCombat: {
        tempHpPerLevel: this.mods.startOfCombatTempHpPerLevel,
        freeRerolls: this.mods.freeRerollPerCombat,
      },
      aura: this.combatAura(),
      autoStabilizeCharges: this.autoStabilizeCharges,
      reactionAuras: this.mods.meleeRetaliationLightning ? ['lightning-retaliation'] : [],
      heirlooms: this.heirlooms,
      charges: this.charges,
    });
    this.phase = 'combat';
    return this.settleCombatIfOver();
  }

  /** Draw monsters for the live party, with the run's difficulty applied. */
  private buildFoes(
    target: BuiltEncounter['targetDifficulty'],
    opts: {
      seed: string;
      kind: 'combat' | 'elite' | 'boss';
      lead?: string;
      types?: readonly string[];
    },
  ): Promise<BuiltEncounter> {
    return buildEncounter(
      this.party.members.map((m) => m.level ?? 1),
      target,
      {
        ...opts,
        budgetMult: 1 + this.burden * TUNING.BURDEN.BUDGET,
        damageMult: 1 + this.burden * TUNING.BURDEN.DAMAGE,
        hpMult: this.heirlooms.includes('mercenary-contract') ? 1.1 : 1,
      },
    );
  }

  /* -- elite spoils and heirloom charges -- */

  private spendCharge(id: HeirloomCharge): boolean {
    if (this.charges[id] <= 0) return false;
    this.charges[id]--;
    return true;
  }

  private rollSpoils(seed: string): Spoil[] {
    const level = this.avgLevel();
    const first = rollOneItem(`${seed}:a`, level, { rarityStep: 1, gear: true });
    // Reseed past a duplicate so the choice is always between two different things.
    let second = first;
    for (let i = 0; second.name === first.name && i < 10; i++) {
      second = rollOneItem(`${seed}:b${i}`, level);
    }
    const { GOLD_BASE, GOLD_PER_LEVEL_SQ, SCAVENGER_GOLD } = TUNING.SPOILS;
    const gold =
      (GOLD_BASE + GOLD_PER_LEVEL_SQ * level * level) *
      this.mods.goldMult *
      (this.heirlooms.includes('scavengers-eye') ? SCAVENGER_GOLD : 1);
    return [
      { kind: 'item', item: first },
      { kind: 'item', item: second },
      { kind: 'purse', gold: Math.round(gold), emberstone: 1 },
    ];
  }

  private spoilsChoose(index: number): ActionResult {
    if (this.phase !== 'spoils') return { ok: false, error: 'nothing to claim' };
    const pick = this.pendingSpoils[index];
    if (!pick) return { ok: false, error: 'no such spoil' };
    this.pendingSpoils = [];
    this.phase = 'exploration';
    if (pick.kind === 'purse') {
      this.party.addGold(pick.gold);
      this.emberstone += pick.emberstone;
      return { ok: true, notes: [`${pick.gold} gp and ${pick.emberstone} Emberstone.`] };
    }
    const { recipient, equipped } = awardItem(this.party, pick.item);
    return {
      ok: true,
      notes: [
        `${pick.item.name} (${pick.item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`,
      ],
    };
  }

  private fateReroll(): ActionResult {
    if (this.phase !== 'spoils' && this.phase !== 'shop') {
      return { ok: false, error: 'nothing here to reroll' };
    }
    if (!this.spendCharge('fate')) return { ok: false, error: 'the token is spent' };
    const seed = `${this.seed}:${this.currentRoomId}:fate`;
    if (this.phase === 'spoils') this.pendingSpoils = this.rollSpoils(seed);
    else {
      this.shopStock = crafterDiscount(rollShop(seed, this.avgLevel()), this.party);
      this.stockMarket();
    }
    return { ok: true, notes: ['The token turns. Something else was here all along.'] };
  }

  private async gauntletFight(): Promise<ActionResult> {
    if (this.phase !== 'gauntlet' || !this.pendingGauntlet) {
      return { ok: false, error: 'not in a gauntlet' };
    }
    const wave = this.pendingGauntlet.wave;
    const diff = (['medium', 'hard', 'deadly'] as const)[wave] ?? 'deadly';
    this.gauntletActive = true;
    const enc = await this.buildFoes(
      diff,
      {
        seed: `${this.seed}:${this.currentRoomId}:gauntlet:${wave}`,
        kind: wave >= 2 ? 'elite' : 'combat',
      },
    );
    const settled = await this.startCombat(enc);
    return settled ?? { ok: true, notes: [`Gauntlet — wave ${wave + 1} of 3 (${diff}).`] };
  }

  private async trappedEnter(probe: boolean): Promise<ActionResult> {
    if (this.phase !== 'trapped') return { ok: false, error: 'not in a trapped corridor' };
    const notes: string[] = [];
    let initiativeBonus = -6; // the ambush gets the jump by default
    if (probe) {
      const r = resolveSoloCheck(
        this.party,
        { skill: 'Perception', ability: 'wis', tier: 'medium', tags: ['perception'] },
        this.partyLevel(),
      );
      notes.push(
        `${r.who} scans the corridor (DC ${r.dc}) — rolled ${r.roll.total}: ${r.success ? 'the trap is spotted' : 'nothing seen'}.`,
      );
      initiativeBonus = r.success ? 10 : -6;
    } else {
      notes.push('You barrel straight in.');
    }
    this.trappedTreasurePending = true;
    const enc = await this.buildFoes(
      floorDifficulty(this.partyLevel(), 'combat'),
      { seed: `${this.seed}:${this.currentRoomId}:trapfight`, kind: 'combat' },
    );
    const settled = await this.startCombat(enc, { initiativeBonus });
    return { ok: true, notes: [...notes, ...(settled?.notes ?? [])] };
  }

  private async arenaChoose(pcName: string): Promise<ActionResult> {
    if (this.phase !== 'arena') return { ok: false, error: 'not at the arena' };
    const pc = this.party.members.find((m) => m.name === pcName);
    if (!pc || pc.hp <= 0 || pc.isDead()) return { ok: false, error: 'that champion cannot fight' };
    const shade = new Monster(characterToStatBlock(pc), { instanceLabel: `Shade of ${pc.name}` });
    this.arenaPc = pcName;
    const enc: BuiltEncounter = {
      monsters: [shade],
      targetDifficulty: 'hard',
      achievedDifficulty: 'hard',
      totalXP: shade.xp,
    };
    const settled = await this.startCombat(enc);
    return (
      settled ?? { ok: true, notes: [`${pc.name} steps into the ring against their own shade.`] }
    );
  }

  private async collapseAssign(pcName: string): Promise<ActionResult> {
    const c = this.pendingCollapse;
    if (this.phase !== 'collapsing' || !c) return { ok: false, error: 'not in a collapse' };
    const ob = c.obstacles[c.cursor % c.obstacles.length];
    const step = resolveAssignedCheck(
      this.party,
      { ability: ob.ability, skill: ob.skill, tier: ob.tier },
      pcName,
      this.partyLevel(),
    );
    c.cursor += 1;
    c.roundsLeft -= 1;
    const notes = [
      `${step.who} — ${step.skill ?? step.ability} ${step.roll.total} vs DC ${step.dc}: ${step.success ? 'a stretch of roof holds' : 'more comes down'}.`,
    ];
    if (step.success) c.successes += 1;

    if (c.successes >= c.needed) {
      this.pendingCollapse = null;
      const item = rollOneItem(
        `${this.seed}:${this.currentRoomId}:collapse:prize`,
        this.avgLevel(),
        { rarityStep: TUNING.ROOMS.COLLAPSE_PRIZE_RARITY_STEP },
      );
      const { recipient } = awardItem(this.party, item);
      this.currentRoom().state = 'cleared';
      this.phase = 'exploration';
      notes.push(`You claw through into open air. ${item.name} (${item.rarity}) → ${recipient}.`);
      return { ok: true, notes };
    }

    if (c.roundsLeft <= 0) {
      this.pendingCollapse = null;
      for (const m of this.party.members) {
        if (m.hp <= 0 || m.isDead()) continue;
        m.hp = Math.max(1, m.hp - Math.ceil(m.maxHP * TUNING.ROOMS.COLLAPSE_TIMEOUT_HP_FRACTION));
      }
      notes.push('The roof gives. You are half-buried, then the floor goes too —');
      notes.push(...(await this.dropToNextFloor()));
      return { ok: true, notes };
    }

    return { ok: true, notes };
  }

  /* -- Cartographer + foresight (docs/core-gameplay-design.md §9.2, §12.4) -- */

  /** Flip `revealed` on every room whose floor is ≤ `uptoFloor`. Returns how many newly flipped. */
  private revealFloors(uptoFloor: number): number {
    let n = 0;
    for (const r of Object.values(this.map.rooms)) {
      if (r.floor <= uptoFloor && !r.revealed && r.floor > this.floor + 1) {
        r.revealed = true;
        n += 1;
      }
    }
    return n;
  }

  private mapBuy(scope: 'branch' | 'survey'): ActionResult {
    if (this.phase !== 'cartographer') return { ok: false, error: 'not at a cartographer' };
    const cost = scope === 'branch' ? 80 : 200;
    if (!this.party.spendGold(cost)) return { ok: false, error: 'not enough gold' };
    const depth = scope === 'branch' ? this.floor + 2 : this.floor + 4;
    const n = this.revealFloors(depth);
    this.phase = 'exploration';
    return {
      ok: true,
      notes: [
        `The chart fills in — ${n} room${n === 1 ? '' : 's'} up to floor ${Math.min(depth, this.map.floors.length)} revealed. (−${cost} gp)`,
      ],
    };
  }

  /** One-way drop: shove the party down to a random room on the next floor, skipping the rest of
   * this floor's content. */
  /** Force the party down to the next floor: a Collapsing-Cavern failure (random landing) or a
   * voluntary one-way shortcut (`landId` picked by the player). Marks this whole floor cleared. */
  private async dropToNextFloor(landId?: string): Promise<string[]> {
    const notes: string[] = [];
    const nextFloor = this.floor + 1;
    const nextIds = (this.map.floors[nextFloor - 1]?.roomIds ?? []).filter(
      (id) => this.map.rooms[id].kind !== 'boss',
    );
    const target =
      landId && nextIds.includes(landId)
        ? landId
        : nextIds.length
          ? new Seed(`${this.seed}:${this.currentRoomId}:drop`).choice(nextIds)
          : this.map.bossId;
    // Everything on this floor is now behind you.
    for (const id of this.map.floors[this.floor - 1]?.roomIds ?? []) {
      if (this.map.rooms[id].state !== 'cleared') this.map.rooms[id].state = 'cleared';
    }
    this.currentRoom().state = 'cleared';
    this.currentRoomId = target;
    this.map.rooms[target].state = 'active';
    this.unlockExits(this.map.rooms[target]);
    if (nextFloor > this.floor) {
      this.floor = nextFloor;
      this.stats.floorsCleared = nextFloor - 1;
      this.shortRestsUsed = 0;
      await this.levelPartyTo(Math.min(20, nextFloor + this.bonusLevels));
    }
    this.phase = 'exploration';
    notes.push(`— and you drop into a ${this.map.rooms[target].kind} on floor ${this.floor}.`);
    return notes;
  }

  /* -- the Goblin Market (docs/core-gameplay-design.md §21) -- */

  /** Set out the stalls, or go back to them as they were saved. */
  private enterMarket(saved?: Market): void {
    const seed = `${this.seed}:${this.currentRoomId}`;
    this.pendingPuzzle = {
      ...this.plainBoard('goblin-market', 1), // the pressure is the rival and the bell, not the rolls
      market: {
        state:
          saved ??
          buildMarket(
            seed,
            this.party.members.filter((m) => !m.isDead()).map((m) => m.name),
            crafterDiscount(this.stallWares(seed), this.party),
            this.partyLevel(),
          ),
        stock: [],
        goods: [],
        gold: 0,
      },
    };
    this.phase = 'shop';
    this.stockMarket();
  }

  /** Three good things to wear or wield, none of them on the shelf as well. */
  private stallWares(seed: string): ShopEntry[] {
    const wares: ShopEntry[] = [];
    for (let k = 0; wares.length < 3 && k < 60; k++) {
      const item = rollOneItem(`${seed}:stall:${k}`, this.avgLevel(), { gear: true });
      if ([...wares, ...this.shopStock].some((w) => w.item.name === item.name)) continue;
      const markup = 0.9 + new Seed(`${seed}:stallprice:${k}`).nextFloat() * 0.4;
      wares.push({ item, price: Math.round(itemValue(item) * markup) });
    }
    return wares;
  }

  /** Bring what can be bought, sold and spent up to date. */
  private stockMarket(): void {
    const market = this.pendingPuzzle?.market;
    if (!market) return;
    market.stock = this.shopStock;
    market.goods = goodsOf(this.party);
    market.gold = this.party.gold;
  }

  /** Move whatever changed hands, and answer for a theft that was seen. */
  private async settleDeal({ deal, caught }: MarketEvent): Promise<string[]> {
    const notes: string[] = [];
    if (deal) {
      const { gold, gets, gives } = deal;
      if (gives) this.handOver(gives);
      if (gold > 0) this.party.addGold(gold);
      else if (gold < 0) this.party.spendGold(-gold);
      if (gets) {
        this.shopStock = this.shopStock.filter((e) => e.item !== gets);
        const { recipient, equipped } = awardItem(this.party, gets);
        notes.push(`${gets.name} → ${recipient}${equipped ? ' [equipped]' : ''}.`);
      }
      const bought = !!gets && (gold < 0 || !!gives); // a thief has bought nothing
      if (
        bought &&
        this.oath?.kind === 'no-shop' &&
        actOf(this.floor, this.map.floors.length) === this.oath.actSworn
      )
        notes.push(...this.breakOath());
    }
    if (caught && this.marks.length < TUNING.MARKS_MAX) {
      const { block } = leaderOf(
        await this.buildFoes(floorDifficulty(this.partyLevel(), 'elite'), {
          seed: `${this.seed}:${this.currentRoomId}:thieftaker`,
          kind: 'combat',
          types: KIN_TYPES.raiders,
        }),
      );
      const due = Math.min(this.floor + TUNING.HOARD.HUNT_FLOORS, this.map.floors.length);
      this.marks.push({ kind: 'wanted', slug: block.index, name: block.name, due });
      notes.push(`There is a price on your heads. From floor ${due} on, ${block.name} hunts you.`);
    }
    this.stockMarket();
    return notes;
  }

  private handOver({ who, name, worn }: Good): void {
    const pc = this.party.members.find((m) => m.name === who)!;
    withArmorClass(pc, () => {
      const k = pc.inventory.findIndex((i) => i.name === name && !!i.equipped === worn);
      pc.inventory.splice(k, 1);
    });
  }

  private passBell(): ActionResult {
    const market = this.pendingPuzzle?.market?.state;
    if (this.phase !== 'shop' || !market || !isOpen(market))
      return { ok: false, error: 'the stalls are shut' };
    return { ok: true, notes: [passBell(market)] };
  }

  /** The final state of the fight a player's order just ended, for a UI that still has its last blow to show. */
  lastFight: ReturnType<GameStateManager['combatView']> = null;

  private async combatChoice(choice: CombatChoice): Promise<ActionResult> {
    if (this.phase !== 'combat' || !this.combat) return { ok: false, error: 'not in combat' };
    this.combat.act(choice);
    if (this.combat.isOver()) this.lastFight = this.combatView();
    return (await this.settleCombatIfOver()) ?? { ok: true };
  }

  private async resolveCombat(): Promise<ActionResult> {
    if (this.phase !== 'combat' || !this.combat) return { ok: false, error: 'not in combat' };
    this.combat.runToEnd();
    return (await this.settleCombatIfOver()) ?? { ok: true, notes: ['The fight continues…'] };
  }

  /** If the current fight has ended, bank XP (cosmetic + toward bonus levels), clear it, and set
   * the next phase. Returns the result, or null. */
  private async settleCombatIfOver(): Promise<ActionResult | null> {
    if (!this.combat || !this.combat.isOver()) return null;
    const outcome = this.combat.outcome();
    const rawXp = this.combat.xpEarned();
    const xp = Math.round(rawXp * TUNING.XP_DISPLAY_SCALE);
    this.stats.xpEarned += xp;
    this.stats.monstersDefeated += (this.pendingEncounter?.monsters ?? []).filter((m) =>
      m.isDown(),
    ).length;
    const rounds = this.combat.turnState().round;
    this.autoStabilizeCharges = Math.max(
      0,
      this.autoStabilizeCharges - this.combat.autoStabilizeUsed(),
    );
    // Oath Stone "melee only" — a one-fight oath resolved here, before `this.combat` is dropped.
    const hadMeleeOath = this.oath?.kind === 'melee-only';
    const meleeOathBroke = hadMeleeOath && this.combat.pcUsedRangedOrSpell();
    // A PC that ended the fight standing in noxious gas keeps Poisoned until it's cleared here —
    // there is no out-of-combat tick for it.
    this.combat.endCombatCleanup();
    this.combat = null;
    this.pendingEncounter = null;
    // The round-1 aura buff is combat-scoped — make sure it never rides past the fight.
    for (const m of this.party.members) {
      if (m.traits.some((t) => t.name === 'Vanguard')) m.removeTrait('Vanguard');
    }

    if (outcome === 'party-defeat') {
      this.gauntletActive = false;
      this.pendingGauntlet = null;
      this.trappedTreasurePending = false;
      this.arenaPc = null;
      this.phase = 'game_over';
      return { ok: true, notes: ['The party has fallen.'] };
    }

    // The fight is won — any PC still down stops bleeding out (death saves don't tick between
    // rooms). They stay unconscious at 0 HP until a heal or a rest brings them back.
    const stabilized = this.party.members.filter((m) => m.stabilize());
    const stabilizeNote =
      stabilized.length > 0
        ? [`The wounded are stabilized: ${stabilized.map((m) => m.name).join(', ')}.`]
        : [];

    // Bank the *display-scaled* XP, not the raw DMG sum: `bonusLevelCost` (and the
    // "~4-6 bonus levels over a run" target it's fitted to) are calibrated against the scaled
    // number. Banking `rawXp` here made a single deadly fight worth 1-3 bonus levels and the
    // party hit L20 by floor ~10. See tests/playthrough.sim.test.ts.
    const levelNotes = await this.bankXp(xp);
    levelNotes.unshift(...stabilizeNote);

    if (hadMeleeOath) {
      const oathNotes = meleeOathBroke
        ? this.breakOath()
        : ['Your oath holds — you fought that battle in melee alone.'];
      this.oath = null;
      levelNotes.unshift(...oathNotes);
    }

    // Combat-variant rooms take over the post-fight flow (Gauntlet waves, Trapped payout,
    // Arena buff, elite toll) instead of returning straight to exploration.
    const variant = await this.settleCombatVariant(levelNotes);
    if (variant) return variant;

    // Emberstone faucet: elites and the boss drop it (a wipe grants nothing — handled above).
    const rk = this.currentRoom().kind;
    if (rk === 'elite') {
      this.emberstone += TUNING.FORGE.EMBER_PER_ELITE;
      levelNotes.push(`+${TUNING.FORGE.EMBER_PER_ELITE} Emberstone.`);
    } else if (rk === 'boss') {
      this.emberstone += TUNING.FORGE.EMBER_PER_BOSS;
      levelNotes.push(`+${TUNING.FORGE.EMBER_PER_BOSS} Emberstone.`);
    }

    this.currentRoom().state = 'cleared';
    if (this.currentRoomId === this.map.bossId) {
      if (this.stashedGold > 0) {
        const payout = Math.round(this.stashedGold * TUNING.ROOMS.STASH_PAYOUT_MULT);
        this.party.addGold(payout);
        levelNotes.push(`The Stash pays out: ${payout} gp (${this.stashedGold} banked + 5%).`);
        this.stashedGold = 0;
      }
      this.phase = 'victory';
      return { ok: true, notes: [`The dungeon is cleared. ${xp} XP.`, ...levelNotes] };
    }
    this.phase = 'exploration';
    if (rk === 'elite') {
      const seed = `${this.seed}:${this.currentRoomId}:spoils`;
      this.stats.elitesDefeated = (this.stats.elitesDefeated ?? 0) + 1;
      this.pendingSpoils = this.rollSpoils(seed);
      this.phase = 'spoils';
      if (
        this.heirlooms.includes('scavengers-eye') &&
        new Seed(`${seed}:scavenge`).chance(TUNING.SPOILS.SCAVENGER_DROP)
      ) {
        const find = rollOneItem(`${seed}:find`, this.avgLevel(), { consumable: true });
        awardItem(this.party, find);
        levelNotes.push(`Your eye catches something else: ${find.name}.`);
      }
    }
    const shortcutNote = this.maybeRevealShortcut(this.currentRoomId);
    return {
      ok: true,
      notes: [`Victory. +${xp} XP over ${rounds} rounds.`, ...levelNotes, ...shortcutNote],
    };
  }

  /** Post-fight flow for the §12.5 combat-variant rooms + the §9.2 elite toll. Returns a result
   * (and owns the phase) when a variant is active, else null so `settleCombatIfOver` continues. */
  private async settleCombatVariant(levelNotes: string[]): Promise<ActionResult | null> {
    // Elite toll (§9.2): the guard is down — award the elite Emberstone and walk into the
    // branch it was blocking. `move()` sees `tollTarget` and skips the guard prompt.
    if (this.tollTarget) {
      const gid = this.tollTarget;
      this.emberstone += TUNING.FORGE.EMBER_PER_ELITE;
      this.phase = 'exploration';
      const res = await this.move(gid);
      return {
        ...res,
        notes: [
          'The warband breaks. The way is open.',
          `+${TUNING.FORGE.EMBER_PER_ELITE} Emberstone.`,
          ...levelNotes,
          ...(res.notes ?? []),
        ],
      };
    }

    if (this.night) {
      const camp = sleepIn(this.night);
      this.night = null;
      this.currentRoom().state = 'cleared';
      this.phase = 'exploration';
      return {
        ok: true,
        notes: ['You drive them off, and sleep what is left of the night.', ...levelNotes, ...this.dawn(camp)],
      };
    }

    if (this.gauntletActive && this.pendingGauntlet) {
      this.pendingGauntlet.wave += 1;
      if (this.pendingGauntlet.wave < 3) {
        this.phase = 'gauntlet';
        return {
          ok: true,
          notes: [
            `Wave ${this.pendingGauntlet.wave} down. No rest — the next gate is rising.`,
            ...levelNotes,
          ],
        };
      }
      // Cleared all three.
      this.gauntletActive = false;
      this.pendingGauntlet = null;
      this.emberstone += 3;
      const prize = rollOneItem(
        `${this.seed}:${this.currentRoomId}:gauntlet:prize`,
        this.avgLevel(),
        { rarityStep: 2 },
      );
      const { recipient } = awardItem(this.party, prize);
      this.currentRoom().state = 'cleared';
      this.phase = 'exploration';
      return {
        ok: true,
        notes: [
          `The gauntlet is run. +3 Emberstone, and ${prize.name} (${prize.rarity}) → ${recipient}.`,
          ...levelNotes,
        ],
      };
    }

    if (this.trappedTreasurePending) {
      this.trappedTreasurePending = false;
      const haul = rollTreasure(`${this.seed}:${this.currentRoomId}:trapchest`, this.avgLevel(), {
        rarityStep: this.mods.treasureRarityStep,
      });
      const gold = Math.round(haul.gold * this.mods.goldMult);
      this.party.addGold(gold);
      const itemNotes = haul.items.map((it) => {
        const { recipient } = awardItem(this.party, it);
        return `${it.name} (${it.rarity}) → ${recipient}.`;
      });
      this.currentRoom().state = 'cleared';
      this.phase = 'exploration';
      return {
        ok: true,
        notes: [`Past the trap, the chests are real — ${gold} gp.`, ...itemNotes, ...levelNotes],
      };
    }

    if (this.arenaPc) {
      const pc = this.party.members.find((m) => m.name === this.arenaPc);
      this.arenaPc = null;
      const notes = [...levelNotes];
      if (pc && !pc.isDead()) {
        if (pc.traits.some((t) => t.name === 'Echo-Tempered')) pc.removeTrait('Echo-Tempered');
        pc.addTrait({ name: 'Echo-Tempered', source: 'feat', attackBonus: 1 });
        notes.unshift(
          `${pc.name} beats their shade — Echo-Tempered (+1 to hit) for the rest of the run.`,
        );
      } else {
        notes.unshift('The shade fades, unavenged.');
      }
      this.currentRoom().state = 'cleared';
      this.phase = 'exploration';
      return { ok: true, notes };
    }

    return null;
  }

  /** Add raw XP to the bank and grant bonus levels while it covers `bonusLevelCost`. */
  private async bankXp(rawXp: number): Promise<string[]> {
    this.xpBanked += rawXp;
    const notes: string[] = [];
    while (this.partyLevel() < 20 && this.xpBanked >= bonusLevelCost(this.partyLevel())) {
      this.xpBanked -= bonusLevelCost(this.partyLevel());
      this.bonusLevels += 1;
      await this.levelPartyTo(Math.min(20, this.floor + this.bonusLevels));
      notes.push(`The party's experience tells — everyone reaches level ${this.partyLevel()}.`);
    }
    return notes;
  }

  /** Bring every living PC up to `target` (clamped to 20). Only ever levels up, never down, so a
   * milestone call after banked XP already advanced the party is a no-op. */
  private async levelPartyTo(target: number): Promise<void> {
    const cap = Math.min(20, target);
    for (const member of this.party.members) {
      if (member.isDead()) continue;
      while ((member.level ?? 1) < cap) {
        // A downed (unconscious) member still gains max HP on level-up, but leveling must not
        // revive them — restore their 0 HP + Unconscious after the vendored levelUp bumps `hp`.
        const wasDown = member.hp <= 0;
        const failures = member.deathSaveFailures;
        const successes = member.deathSaveSuccesses;
        const gearAC = armorClass(member);
        await resolveLevelUp(member, { roll: false }, srdFinders);
        member.ac += armorClass(member) - gearAC; // a DEX increase counts toward AC
        if (wasDown) {
          member.hp = 0;
          member.deathSaveFailures = failures;
          member.deathSaveSuccesses = successes;
          member.addCondition('Unconscious');
        }
        await hydrateSpellcasting(member); // refresh slots for the new level
        applyClassFeatures(member);
        // Deep Vigor (Blessing): +N max HP for the level just gained.
        if (this.mods.bonusMaxHpPerLevel > 0) {
          member.maxHP += this.mods.bonusMaxHpPerLevel;
          if (!wasDown) member.hp += this.mods.bonusMaxHpPerLevel;
        }
      }
    }
  }

  /** A long rest for whoever slept enough, half of one for a single watch, and none for no sleep. */
  private wake(slept: Record<string, number>): string[] {
    if (this.tempered) {
      for (const m of this.party.members) {
        if (m.traits.some((t) => t.name === 'Tempered')) m.removeTrait('Tempered');
      }
      this.tempered = false;
    }
    // Blood Sacrifice Shrine's buff also lapses on a long rest.
    for (const m of this.party.members) {
      if (m.traits.some((t) => t.name === 'Blood Rite')) m.removeTrait('Blood Rite');
    }
    const oathNotes =
      this.oath?.kind === 'no-long-rest' && this.floor - this.oath.floorSworn < 2
        ? this.breakOath()
        : [];
    const { ENOUGH } = TUNING.CAMP;
    const heroes = this.party.members;
    const full = heroes.filter((m) => slept[m.name] >= ENOUGH);
    const half = heroes.filter((m) => slept[m.name] === 1);
    const none = heroes.filter((m) => !slept[m.name]);
    this.party.longRestAll(full);
    for (const m of half) {
      this.mend(m, 1);
      m.shortRest();
    }
    for (const m of none) m.addCondition('Exhaustion');
    this.phase = 'exploration';
    const names = (of: typeof heroes) => of.map((m) => m.name).join(', ');
    return [
      ...oathNotes,
      ...(none.length || half.length
        ? [
            full.length && `Fully rested, with HP, slots, and resources restored: ${names(full)}.`,
            half.length && `Half-rested, with half their HP and no spell slots back: ${names(half)}.`,
            none.length && `Exhausted, with no sleep at all: ${names(none)}.`,
          ].filter((n) => typeof n === 'string')
        : ['The party takes a long rest. HP, slots, and resources restored.']),
    ];
  }

  private doShortRest(pcNames?: string[]): ActionResult {
    if (this.shortRestsUsed >= this.shortRestsPerFloor) {
      return { ok: false, error: 'no short rests left on this floor' };
    }
    const members = pcNames
      ? this.party.members.filter((m) => pcNames.includes(m.name))
      : this.party.members;
    for (const m of members) {
      m.shortRest();
      if (m.hitDiceRemaining > 0 && m.hp < m.maxHP)
        m.spendHitDice(1, hitDieFor(m), { roll: false });
      // Rooted Endurance (Blessing): short rests also shed a level of exhaustion.
      if (this.mods.shortRestClearsExhaustion && m.exhaustionLevel() > 0) {
        m.removeCondition('Exhaustion', { levels: 1 });
      }
    }
    this.shortRestsUsed += 1;
    return {
      ok: true,
      notes: [`Short rest (${this.shortRestsPerFloor - this.shortRestsUsed} left this floor).`],
    };
  }

  /* -- persistence -- */

  /** True when the run can be saved (not mid-combat, not mid-god-trial, not mid-puzzle, not on a
   * terminal screen). `'shrine'` is re-derivable so it is safe; `'god'` resolves in one action,
   * like combat; `'puzzle'` is an interactive challenge held only in transient state — both are
   * absent from the allowlist, so the pre-room autosave is their recovery point. `'gate'` is
   * fully re-derivable (`pendingGateRoomId` + the serialized `map.rooms[*].lock`), so it saves. */
  canSave(): boolean {
    return (
      this.phase === 'exploration' ||
      this.phase === 'rest' ||
      this.phase === 'shop' ||
      this.phase === 'event' ||
      this.phase === 'shrine' ||
      this.phase === 'forge' ||
      this.phase === 'gate' ||
      this.phase === 'bloodAltar' ||
      this.phase === 'quietRoom' ||
      this.phase === 'stash' ||
      this.phase === 'reliquary' ||
      this.phase === 'spoils' ||
      this.phase === 'mercCamp' ||
      this.phase === 'cartographer'
    );
  }

  serialize(): RunSave {
    return {
      version: 1,
      seed: this.seed,
      party: this.party.toJSON(),
      map: this.map,
      run: {
        phase: this.phase,
        floor: this.floor,
        currentRoomId: this.currentRoomId,
        shortRestsUsed: this.shortRestsUsed,
        stats: this.stats,
        shopStock: this.shopStock,
        pendingEventId: this.pendingEventId,
        bonusLevels: this.bonusLevels,
        xpBanked: this.xpBanked,
        favor: this.favor,
        blessingIds: this.blessingIds,
        curseIds: this.curseIds,
        emberstone: this.emberstone,
        tempered: this.tempered,
        forgeOps: this.forgeOps,
        pendingGateRoomId: this.pendingGateRoomId,
        bloodAltarPulls: this.pendingBloodAltar?.pulls ?? 0,
        autoStabilizeCharges: this.autoStabilizeCharges,
        relicIds: this.relicIds,
        stashedGold: this.stashedGold,
        pendingReliquary: this.pendingReliquary,
        pendingSpoils: this.pendingSpoils,
        burden: this.burden,
        heirlooms: this.heirlooms,
        charges: this.charges,
        shortRestsPerFloor: this.shortRestsPerFloor,
        pendingAlly: this.pendingAlly,
        oath: this.oath,
        marks: this.marks,
        camp: this.pendingPuzzle?.camp,
        forge: this.pendingPuzzle?.forge?.state,
        market: this.pendingPuzzle?.market?.state,
      },
    };
  }

  static restore(save: RunSave): GameStateManager {
    const party = Party.fromJSON(save.party);
    const gsm = new GameStateManager(party, save.map, save.seed, save.run);
    if (save.run.charges) gsm.charges = { ...save.run.charges };
    gsm.pendingSpoils = save.run.pendingSpoils ?? [];
    gsm.phase = save.run.phase;
    gsm.floor = save.run.floor;
    gsm.currentRoomId = save.run.currentRoomId;
    gsm.shortRestsUsed = save.run.shortRestsUsed;
    gsm.stats = { ...save.run.stats };
    gsm.shopStock = save.run.shopStock ?? [];
    gsm.pendingEventId = save.run.pendingEventId ?? null;
    gsm.bonusLevels = save.run.bonusLevels ?? 0;
    gsm.xpBanked = save.run.xpBanked ?? 0;
    gsm.favor = save.run.favor ?? 0;
    gsm.blessingIds = save.run.blessingIds ?? [];
    gsm.curseIds = save.run.curseIds ?? [];
    gsm.emberstone = save.run.emberstone ?? 0;
    gsm.tempered = save.run.tempered ?? false;
    gsm.forgeOps = save.run.forgeOps ?? 0;
    gsm.pendingGateRoomId = save.run.pendingGateRoomId ?? null;
    gsm.pendingBloodAltar =
      save.run.phase === 'bloodAltar' ? { pulls: save.run.bloodAltarPulls ?? 0 } : null;
    gsm.autoStabilizeCharges = save.run.autoStabilizeCharges ?? 0;
    gsm.relicIds = save.run.relicIds ?? [];
    gsm.stashedGold = save.run.stashedGold ?? 0;
    gsm.pendingReliquary = save.run.pendingReliquary ?? [];
    gsm.pendingAlly = save.run.pendingAlly ?? null;
    gsm.oath = save.run.oath ?? null;
    gsm.marks = save.run.marks ?? [];
    // Blessing/curse/Tempered traits ride along on Party.fromJSON; replay `apply` to rebuild
    // `mods` (idempotent — trait writes remove-then-add, so nothing doubles).
    gsm.rebuildModifiers();
    if (gsm.phase === 'rest') gsm.enterCamp(save.run.camp);
    if (gsm.phase === 'forge') gsm.enterForge(save.run.forge);
    if (gsm.phase === 'shop') gsm.enterMarket(save.run.market);
    gsm.rebuildRelics();
    return gsm;
  }
}

/** The serialized shape of a run. */
export interface RunSave {
  version: 1;
  seed: string;
  party: ReturnType<Party['toJSON']>;
  map: DungeonMap;
  run: {
    phase: GamePhase;
    floor: number;
    currentRoomId: string;
    shortRestsUsed: number;
    stats: RunStats;
    shopStock: ShopEntry[];
    pendingEventId?: string | null;
    bonusLevels?: number;
    xpBanked?: number;
    favor?: number;
    blessingIds?: string[];
    curseIds?: string[];
    emberstone?: number;
    tempered?: boolean;
    forgeOps?: number;
    pendingGateRoomId?: string | null;
    bloodAltarPulls?: number;
    autoStabilizeCharges?: number;
    relicIds?: string[];
    stashedGold?: number;
    pendingReliquary?: string[];
    pendingSpoils?: Spoil[];
    burden?: number;
    heirlooms?: string[];
    charges?: HeirloomCharges;
    shortRestsPerFloor?: number;
    pendingAlly?: { block: SrdStatBlock; label: string; floorsLeft: number } | null;
    oath?: OathState | null;
    marks?: Mark[];
    /** The camp as it stood; absent in saves from before there were any. */
    camp?: Camp;
    /** The forge as it stood, with whatever is on the anvil: that is already paid for. */
    forge?: Forge;
    /** The market as it stood; absent in saves from when a shop was only a list. */
    market?: Market;
  };
}

/** Rough hit-die size by class (matches the SRD class hit dice; used for short-rest healing). */
function hitDieFor(member: { characterClass?: string }): number {
  const d10 = new Set(['Fighter', 'Paladin', 'Ranger']);
  const d12 = new Set(['Barbarian']);
  const d6 = new Set(['Sorcerer', 'Wizard']);
  if (d12.has(member.characterClass ?? '')) return 12;
  if (d10.has(member.characterClass ?? '')) return 10;
  if (d6.has(member.characterClass ?? '')) return 6;
  return 8;
}
