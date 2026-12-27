/**
 * Puzzle Rooms (docs/core-gameplay-design.md §6). A puzzle is an *interactive*
 * X-successes-before-Y-failures skill challenge: the player assigns a living PC to each obstacle
 * in turn, sees the roll, and repeats until the challenge resolves. Outcome scales the reward
 * (full → a magic item a rarity step above treasure parity; partial → gold + a consumable;
 * zero → gold but every PC takes a bite of damage).
 *
 * Every variant is met first as a board (§6.5 to §6.12), whose rules live in a module of their own
 * and are adapted by `boardOf`. The skill challenge is what is left for a party that forces it.
 *
 * Mirrors `pantheon.ts`: a static catalog of variants, a seeded picker, and a pure builder that
 * turns a variant + act into the `Obstacle[]` the challenge runs on. The `PendingPuzzle` struct
 * is transient GSM state (never serialized — like an in-flight combat), and `puzzleView`
 * projects it to a functions-free shape for the UI.
 *
 * @module game/rooms/puzzles
 */

import { Seed } from '../rng/seed';
import { weightedPick } from '../../utils/weightedPick';
import { TUNING } from '../config/tuning';
import type { Act } from './events';
import type { MagicItem } from '../loot/magicItems';
import type { Party } from '../party/Party';
import type { Ability, Character } from '../../engine/character';
import {
  DARK_CHECK,
  darkRefusal,
  darkView,
  halfDark,
  tryDark,
  type DarkAct,
  type DarkHall,
  type DarkView,
} from './darkHall';
import {
  CAMP_ACTS,
  CAMP_CHECK,
  campReach,
  campRefusal,
  campView,
  tryCamp,
  type Camp,
  type CampAct,
  type CampView,
} from './camp';
import {
  FORGE_CHECK,
  forgeActs,
  forgeBoardView,
  forgeReach,
  forgeRefusal,
  tryForge,
  type Forge,
  type ForgeAct,
  type ForgeBoardView,
  type Work,
} from './forge';
import {
  MARKET_CHECK,
  marketActs,
  marketReach,
  marketRefusal,
  marketView,
  tryMarket,
  type Market,
  type MarketAct,
  type MarketView,
  type Trade,
} from './market';
import {
  HOARD_CHECK,
  handsFull,
  hoardReach,
  hoardRefusal,
  hoardView,
  tookPrize,
  tryHoard,
  type Hoard,
  type HoardAct,
  type HoardView,
} from './hoard';
import {
  TOME_ACTS,
  TOME_CHECK,
  halfRead,
  tomeRefusal,
  tomeView,
  tryTome,
  type CursedTome,
  type TomeAct,
  type TomeView,
} from './cursedTome';
import {
  FACE_CHECK,
  faceRefusal,
  facesView,
  halfAnswered,
  tryFace,
  type FaceAct,
  type FacesView,
  type StoneFaces,
} from './stoneFaces';
import {
  SPAN_CHECK,
  isAcross,
  someAcross,
  spanRefusal,
  spanView,
  trySpan,
  waysOf,
  type CollapsingSpan,
  type SpanAct,
  type SpanView,
} from './collapsingSpan';
import {
  RING_CHECK,
  halfOpen,
  lockRefusal,
  lockView,
  tryRing,
  type LockView,
  type RingAct,
  type SigilLock,
} from './sigilLock';
import {
  VAULT_ACTS,
  VAULT_CHECK,
  halfCracked,
  tryVault,
  vaultRefusal,
  vaultView,
  type CodeVault,
  type VaultAct,
  type VaultView,
} from './codeVault';
import {
  MIRROR_CHECK,
  halfLit,
  hallView,
  mirrorRefusal,
  tryMirror,
  type HallView,
  type MirrorAct,
  type MirrorHall,
} from './mirrorHall';
import {
  PLATE_CHECK,
  dartPct,
  floorView,
  halfway,
  reachOf,
  refusal,
  spikePct,
  tryPlate,
  type BoardEvent,
  type BoardHero,
  type FloorView,
  type PlateAct,
  type PressureFloor,
} from './pressureFloor';
import {
  SKILL_ABILITY,
  checkOdds,
  dcFor,
  displayCheckModifier,
  isSkillProficient,
  type CheckResultView,
  type CheckSpec,
  type Obstacle,
} from './skillCheck';

export type PuzzleVariantId =
  | 'pressure-floor'
  | 'sigil-lock'
  | 'mirror-hall'
  | 'cursed-tome'
  | 'collapsing-span'
  | 'riddle'
  | 'vault'
  | 'hall-of-darkness'
  | 'stolen-cup'
  | 'long-watch'
  | 'smiths-wager'
  | 'goblin-market';

/** A per-obstacle rider applied to the *assigned* PC when they fail. */
export type PuzzleRider = 'damage8' | 'frightened';

export interface PuzzleVariant {
  id: PuzzleVariantId;
  title: string;
  blurb: string;
  weight: (act: Act) => number;
  /** Obstacle ability/skill specs; the tier is act-derived and the list is cycled to length.
   * `tags` route skill-check gear; `bypassTags` let a matching consumable auto-clear it. */
  obstacles: Array<Pick<Obstacle, 'ability' | 'skill' | 'tags' | 'bypassTags'>>;
  size: 'standard' | 'setpiece';
  /** Rider applied to the assigned PC on a failed obstacle. */
  onFail?: PuzzleRider;
  /** PCs of these classes attempt every obstacle with advantage. */
  advantageClass?: string[];
  /** With `advantageClass`, a PC *not* of those classes attempts with disadvantage. */
  penaltyIfNotClass?: boolean;
  /** PCs whose trait name matches (exact or prefix) one of these attempt with advantage. */
  advantageTrait?: string[];
  /** A PC with NONE of these traits attempts every obstacle at disadvantage (Hall of Darkness:
   * no Darkvision → you're groping in the black). */
  nonsenseWithoutTrait?: string[];
  /** A held item that turns the set-piece from "keyless" (every DC +VAULT_NO_KEY_DC_DELTA) to
   * normal, and is consumed on a full success. */
  requires?: { item: string };
}

export const PUZZLE_VARIANTS: PuzzleVariant[] = [
  {
    id: 'pressure-floor',
    title: 'The Pressure Floor',
    blurb:
      'The flagstones click and sink underfoot. Some path across them is safe; the rest drop onto spikes.',
    weight: (a) => [0, 3, 6, 6][a],
    obstacles: [
      { skill: 'Acrobatics', tags: ['agility'], bypassTags: ['agility'] },
      { skill: 'Athletics', tags: ['might'] },
      { ability: 'dex', tags: ['agility'] },
      { skill: 'Perception', tags: ['perception'] },
    ],
    size: 'standard',
    onFail: 'damage8',
  },
  {
    id: 'sigil-lock',
    title: 'The Arcane Sigil Lock',
    blurb:
      'A ring of glowing sigils rotates over a sealed door, rearranging itself whenever you look away.',
    weight: (a) => [0, 2, 5, 5][a],
    obstacles: [
      { skill: 'Arcana', tags: ['arcana', 'lore'] },
      { skill: 'Investigation', tags: ['lore'] },
      { skill: 'History', tags: ['lore'] },
      { ability: 'int', tags: ['arcana', 'lore'] },
    ],
    size: 'standard',
    advantageClass: ['Wizard', 'Sorcerer'],
    penaltyIfNotClass: true,
  },
  {
    id: 'mirror-hall',
    title: 'The Hall of Mirrors',
    blurb:
      'A corridor of silvered glass throws back a dozen of each of you. Only one reflection ever tells the truth.',
    weight: (a) => [0, 2, 5, 5][a],
    obstacles: [
      { skill: 'Perception', tags: ['perception'], bypassTags: ['light'] },
      { skill: 'Investigation', tags: ['perception', 'lore'] },
      { skill: 'Insight', tags: ['perception'] },
      { skill: 'Acrobatics', tags: ['agility'] },
    ],
    size: 'standard',
    advantageTrait: ['Keen Senses', 'Darkvision'],
  },
  {
    id: 'cursed-tome',
    title: 'The Cursed Tome',
    blurb:
      'A chained book lies open on a lectern. Its pages turn themselves, and the room grows colder as they do.',
    weight: (a) => [0, 2, 4, 5][a],
    obstacles: [
      { skill: 'Religion', tags: ['lore'] },
      { skill: 'Insight', tags: ['lore'] },
      { skill: 'Arcana', tags: ['arcana', 'lore'] },
      { skill: 'Persuasion', tags: ['social'] },
    ],
    size: 'standard',
    onFail: 'frightened',
  },
  {
    id: 'collapsing-span',
    title: 'The Collapsing Span',
    blurb: 'A stone bridge over a black drop sheds a chunk of itself with every step you take.',
    weight: (a) => [0, 3, 5, 6][a],
    obstacles: [
      { skill: 'Athletics', tags: ['might'] },
      { skill: 'Acrobatics', tags: ['agility'], bypassTags: ['climb-aid'] },
      { ability: 'con', tags: ['might'] },
      { ability: 'str', tags: ['might'] },
    ],
    size: 'standard',
    onFail: 'damage8',
  },
  {
    id: 'riddle',
    title: 'The Riddle Door',
    blurb: 'A carved face fills the doorway. "Answer me true," it says, "and I need not test your hands."',
    weight: (a) => [0, 3, 4, 3][a],
    obstacles: [
      { skill: 'History', tags: ['lore'] },
      { skill: 'Persuasion', tags: ['social'] },
      { skill: 'Investigation', tags: ['lore'] },
      { ability: 'int', tags: ['lore'] },
    ],
    size: 'standard',
    // A correct riddle answer grants advantage on every obstacle (applied in GameStateManager).
  },
  {
    id: 'vault',
    title: 'The Sealed Vault',
    blurb:
      'A blast door of banded adamantine, its lock a nest of tumblers and wards. Something valuable waits behind it.',
    weight: (a) => [0, 0, 2, 3][a],
    obstacles: [
      { skill: 'Sleight of Hand', tags: ['lockpick'] },
      { skill: 'Arcana', tags: ['arcana', 'lore'] },
      { skill: 'Athletics', tags: ['might'] },
      { skill: 'Investigation', tags: ['lore'] },
    ],
    size: 'setpiece',
    requires: { item: 'Vault Key' },
  },
  {
    id: 'hall-of-darkness',
    title: 'The Hall of Darkness',
    blurb:
      'The torchlight dies at the threshold. Beyond is a black so complete it swallows sound. ' +
      'Anyone without darksight is groping blind.',
    weight: (a) => [0, 0, 4, 4][a],
    obstacles: [
      { skill: 'Perception', tags: ['perception'], bypassTags: ['light'] },
      { skill: 'Investigation', tags: ['perception'] },
      { skill: 'Survival', tags: ['survival', 'perception'] },
      { ability: 'wis', tags: ['perception'] },
    ],
    size: 'standard',
    nonsenseWithoutTrait: ['Darkvision', 'Superior Darkvision', 'Keen Senses'],
  },
  {
    // What every treasure room is: played on the same boards, but never drawn for a puzzle room.
    id: 'stolen-cup',
    title: 'The Stolen Cup',
    blurb: 'Treasure, heaped round something asleep.',
    weight: () => 0,
    obstacles: [{ skill: 'Sleight of Hand', tags: ['agility'] }],
    size: 'standard',
  },
  {
    // What every rest room is, likewise.
    id: 'long-watch',
    title: 'The Long Watch',
    blurb: 'A place to sleep, and eyes in the dark.',
    weight: () => 0,
    obstacles: [{ skill: 'Survival', tags: ['survival'] }],
    size: 'standard',
  },
  {
    // And every forge.
    id: 'smiths-wager',
    title: "The Smith's Wager",
    blurb: 'A cold smith, a hot fire, and something in the chimney.',
    weight: () => 0,
    obstacles: [{ skill: 'Athletics', tags: ['might'] }],
    size: 'standard',
  },
  {
    // And every shop.
    id: 'goblin-market',
    title: 'The Goblin Market',
    blurb: 'Lanterns, striped awnings, and somebody else after the same things.',
    weight: () => 0,
    obstacles: [{ skill: 'Persuasion', tags: ['social'] }],
    size: 'standard',
  },
];

export function puzzleById(id: PuzzleVariantId): PuzzleVariant {
  const v = PUZZLE_VARIANTS.find((x) => x.id === id);
  if (!v) throw new Error(`unknown puzzle variant: ${id}`);
  return v;
}

/** Seeded variant pick for a room, weighted by act. One draw, pure — never touches run RNG. */
export function pickPuzzleVariant(seed: string, act: Act): PuzzleVariant {
  return weightedPick(
    PUZZLE_VARIANTS.map((v) => [v, Math.max(0, v.weight(act))] as [PuzzleVariant, number]),
    { nextFloat: () => new Seed(seed).nextFloat() },
  );
}

/**
 * Expand a variant into the obstacle list the challenge runs on: `successesNeeded +
 * failuresAllowed` entries, cycling `variant.obstacles`, each stamped with the act-derived tier
 * (or `VAULT_TIER` for a set-piece) and the caller's `dcDelta` (Blessing easing + keyless-vault
 * penalty).
 */
export function buildPuzzleObstacles(variant: PuzzleVariant, act: Act, dcDelta: number): Obstacle[] {
  const tier = variant.size === 'setpiece' ? TUNING.PUZZLE.VAULT_TIER : TUNING.PUZZLE.TIER_BY_ACT[act];
  const [need, allowed] = TUNING.PUZZLE.SIZE[variant.size];
  const count = need + allowed;
  const out: Obstacle[] = [];
  for (let i = 0; i < count; i++) {
    const spec = variant.obstacles[i % variant.obstacles.length];
    out.push({
      ability: spec.ability,
      skill: spec.skill,
      tier,
      dcDelta,
      tags: spec.tags,
      bypassTags: spec.bypassTags,
    });
  }
  return out;
}

export interface Riddle {
  prompt: string;
  answers: [string, string, string];
  correct: 0 | 1 | 2;
}

export const RIDDLES: Riddle[] = [
  {
    prompt: 'The more of them you take, the more you leave behind. What are they?',
    answers: ['Footsteps', 'Breaths', 'Coins'],
    correct: 0,
  },
  {
    prompt: 'I have no voice yet I answer you, no body yet I match your every move. What am I?',
    answers: ['A shadow', 'A reflection', 'An echo'],
    correct: 1,
  },
  {
    prompt: 'The one who makes it sells it. The one who buys it never uses it. The one who uses it never knows. What is it?',
    answers: ['A key', 'A coffin', 'A map'],
    correct: 1,
  },
  {
    prompt: 'Feed me and I live; give me water and I die. What am I?',
    answers: ['A seed', 'A torch flame', 'A river'],
    correct: 1,
  },
  {
    prompt: 'I am always in front of you but cannot be seen. What am I?',
    answers: ['The dark', 'The future', 'The air'],
    correct: 1,
  },
  {
    prompt: 'You can stand on me but never inside me. Cross me and you have left one place for another. What am I?',
    answers: ['A threshold', 'A bridge', 'A shadow'],
    correct: 0,
  },
  {
    prompt: 'The taller I grow, the shorter I stand. What am I?',
    answers: ['A tree', 'A candle', 'A tower'],
    correct: 1,
  },
];

export function pickRiddle(seed: string): Riddle {
  return new Seed(seed).choice(RIDDLES);
}

/* -- transient state + UI projection -- */

/** In-flight puzzle state. Lives on the GameStateManager only; never serialized (an interactive
 * challenge is mid-resolution like combat — the pre-room autosave is the recovery point). */
export interface PendingPuzzle {
  variant: PuzzleVariantId;
  stage: 'riddle' | 'board' | 'challenge' | 'reward';
  /** The room's board, when it has one; gone once the player forces the room. */
  floor?: PressureFloor;
  hall?: MirrorHall;
  span?: CollapsingSpan;
  lock?: SigilLock;
  vault?: CodeVault;
  dark?: DarkHall;
  tome?: CursedTome;
  faces?: StoneFaces;
  /** A treasure room rather than a puzzle: it pays out as it goes. */
  hoard?: Hoard;
  /** A rest room rather than a puzzle: it pays out at dawn. */
  camp?: Camp;
  /** A forge, with what could be made there and the Emberstone the imp is after. */
  forge?: { state: Forge; works: Work[]; stones: number };
  /** A market, with what the counter has, what the party could part with, and its gold. */
  market?: Trade & { state: Market };
  /** Forced past its board: a full solve pays a plainer item. */
  forced?: boolean;
  riddle?: Riddle;
  answerCorrect?: boolean;
  obstacles: Obstacle[];
  /** Index of the obstacle the next assignment resolves. */
  cursor: number;
  successes: number;
  failures: number;
  successesNeeded: number;
  failuresAllowed: number;
  steps: CheckResultView[];
  hasKey: boolean;
  keyConsumed: boolean;
  reward?: {
    outcome: 'full' | 'partial' | 'zero';
    text: string;
    /** Set-piece full success: the player claims one of these; the rest are discarded. */
    choices?: MagicItem[];
  };
}

export interface PuzzleCandidateView {
  pcName: string;
  ability: string;
  skill?: string;
  modifier: number;
  proficient: boolean;
  down: boolean;
}

export interface PuzzleStepView {
  who: string;
  skill?: string;
  ability: string;
  dc: number;
  total: number;
  success: boolean;
}

export interface PuzzleView {
  variant: PuzzleVariantId;
  title: string;
  blurb: string;
  stage: 'riddle' | 'board' | 'challenge' | 'reward';
  floor?: FloorView;
  hall?: HallView;
  span?: SpanView;
  lock?: LockView;
  vault?: VaultView;
  dark?: DarkView;
  tome?: TomeView;
  faces?: FacesView;
  hoard?: HoardView;
  camp?: CampView;
  forge?: ForgeBoardView;
  market?: MarketView;
  progress: {
    successes: number;
    successesNeeded: number;
    failures: number;
    failuresAllowed: number;
  };
  riddle?: { prompt: string; answers: string[] };
  currentObstacle?: { ability: string; skill?: string; dc: number };
  candidates: PuzzleCandidateView[];
  steps: PuzzleStepView[];
  reward?: {
    outcome: 'full' | 'partial' | 'zero';
    text: string;
    choices?: Array<{ name: string; rarity: string; note: string }>;
  };
  hasKey: boolean;
}

function rewardChoiceView(items: MagicItem[]): Array<{ name: string; rarity: string; note: string }> {
  return items.map((i) => ({ name: i.name, rarity: i.rarity, note: i.note }));
}

function abilityOfObstacle(ob: Obstacle): Ability {
  if (ob.ability) return ob.ability;
  if (ob.skill && SKILL_ABILITY[ob.skill]) return SKILL_ABILITY[ob.skill];
  return 'wis';
}

function candidateFor(m: Character, ob: Obstacle): PuzzleCandidateView {
  const ability = abilityOfObstacle(ob);
  const down = m.hp <= 0 || m.isDead();
  return {
    pcName: m.name,
    ability,
    skill: ob.skill,
    modifier: displayCheckModifier(m, ability, ob.skill),
    proficient: isSkillProficient(m, ob.skill),
    down,
  };
}

export type BoardAct =
  | PlateAct
  | MirrorAct
  | SpanAct
  | RingAct
  | VaultAct
  | DarkAct
  | TomeAct
  | FaceAct
  | HoardAct
  | CampAct
  | ForgeAct
  | MarketAct;

/** What the game manager needs of a room's board, whichever it is. */
export interface Board {
  at: Record<string, number>;
  danger: number;
  /** Added to the DC of everything rolled on it. */
  ease?: number;
  /** Everything that can be done, when some of it never rolls. */
  acts?: BoardAct[];
  /** What each approach rolls. */
  checks: Record<string, { skill?: string; ability?: Ability; tags: string[]; dcDelta?: number }>;
  /** Whether a hero has done their part and can do no more. */
  spent: (who: string) => boolean;
  /** Squares worth trying something on. */
  squares: (free: string[]) => number[];
  refuse: (who: string, act: BoardAct, square: number, free: string[]) => string | null;
  attempt: (
    who: string,
    act: BoardAct,
    square: number,
    free: string[],
    check: () => CheckResultView,
  ) => BoardEvent;
  /** Whether giving up now still earns something. */
  half: () => boolean;
  /** What is said when the party stops thinking and runs for it, where it can. */
  forced?: string;
}

export function boardOf(p: PendingPuzzle): Board | null {
  const { floor, hall, span, lock, vault, dark, tome, faces, hoard, camp, forge, market } = p;
  if (floor)
    return {
      ...floor,
      checks: PLATE_CHECK,
      spent: (who) => floor.holding.includes(who),
      squares: () => reachOf(floor),
      refuse: (who, act, i, free) => refusal(floor, who, act as PlateAct, i, free),
      attempt: (who, act, i, _, check) => tryPlate(floor, who, act as PlateAct, i, check),
      half: () => halfway(floor),
      forced: 'You stop counting plates and run for it.',
    };
  if (hall)
    return {
      ...hall,
      checks: MIRROR_CHECK,
      spent: () => false,
      squares: () => [...hall.mirrors.keys()],
      refuse: (who, act, i, free) => mirrorRefusal(hall, who, act as MirrorAct, i, free),
      attempt: (who, act, i, _, check) => tryMirror(hall, who, act as MirrorAct, i, check),
      half: () => halfLit(hall),
      forced: 'You leave the light alone and feel your way along the glass.',
    };
  if (span)
    return {
      at: span.at,
      danger: 0,
      checks: SPAN_CHECK,
      spent: (who) => isAcross(span, who),
      squares: (free) => [
        ...new Set(free.flatMap((n) => Object.keys(waysOf(span, n, free)).map(Number))),
      ],
      refuse: (who, act, i, free) => spanRefusal(span, who, act as SpanAct, i, free),
      attempt: (who, act, i, free, check) => trySpan(span, who, act as SpanAct, i, free, check),
      half: () => someAcross(span),
      forced: 'You stop testing the stone and run for it.',
    };
  if (lock)
    return {
      at: lock.at,
      danger: 0,
      checks: RING_CHECK,
      spent: () => false,
      squares: () => lockView(lock, []).reach,
      refuse: (who, act, i, free) => lockRefusal(lock, who, act as RingAct, i, free),
      attempt: (who, act, i, _, check) => tryRing(lock, who, act as RingAct, i, check),
      half: () => halfOpen(lock),
      forced: 'You let the rings be and go at the seal itself.',
    };
  if (vault)
    return {
      at: vault.at,
      danger: 0,
      ease: TUNING.PUZZLE.VAULT.EASE,
      acts: VAULT_ACTS,
      checks: VAULT_CHECK,
      spent: () => false,
      squares: () => vaultView(vault, []).reach,
      refuse: (who, act, i, free) => vaultRefusal(vault, who, act as VaultAct, i, free),
      attempt: (who, act, i, _, check) => tryVault(vault, who, act as VaultAct, i, check),
      half: () => halfCracked(vault),
      forced: 'You leave the dials and set about the door itself.',
    };
  if (dark)
    return {
      at: dark.at,
      danger: dark.danger,
      checks: DARK_CHECK,
      spent: () => false,
      squares: () => darkView(dark, []).reach,
      refuse: (who, act, i, free) => darkRefusal(dark, who, act as DarkAct, i, free),
      attempt: (who, act, i, _, check) => tryDark(dark, who, act as DarkAct, i, check),
      half: () => halfDark(dark),
      forced: 'You give up on quiet, link hands and blunder through.',
    };
  if (tome)
    return {
      at: tome.at,
      danger: tome.danger,
      acts: TOME_ACTS,
      checks: TOME_CHECK,
      spent: (who) => tome.shaken === who,
      squares: () => tomeView(tome, []).reach,
      refuse: (who, act, i, free) => tomeRefusal(tome, who, act as TomeAct, i, free),
      attempt: (who, act, i, free, check) => tryTome(tome, who, act as TomeAct, i, free, check),
      half: () => halfRead(tome),
      forced: 'You put the quill down and tear at the chain instead.',
    };
  if (faces)
    return {
      at: faces.at,
      danger: faces.danger,
      checks: FACE_CHECK,
      spent: () => false,
      squares: () => facesView(faces, []).reach,
      refuse: (who, act, i, free) => faceRefusal(faces, who, act as FaceAct, i, free),
      attempt: (who, act, i, _, check) => tryFace(faces, who, act as FaceAct, i, check),
      half: () => halfAnswered(faces),
      forced: 'You stop weighing their words. The door itself has an older question.',
    };
  if (hoard)
    return {
      at: hoard.at,
      danger: hoard.danger,
      checks: HOARD_CHECK,
      spent: (who) => handsFull(hoard, who),
      squares: () => hoardReach(hoard),
      refuse: (who, act, i, free) => hoardRefusal(hoard, who, act as HoardAct, i, free),
      attempt: (who, act, i, _, check) => tryHoard(hoard, who, act as HoardAct, i, check),
      half: () => tookPrize(hoard),
    };
  if (forge) {
    const { state, works } = forge;
    return {
      at: state.at,
      danger: 0,
      acts: forgeActs(works),
      checks: FORGE_CHECK,
      spent: () => false, // the tired can still say what goes on the anvil
      squares: () => forgeReach(state),
      refuse: (who, act, i, free) => forgeRefusal(state, works, who, act as ForgeAct, i, free),
      attempt: (who, act, i, _, check) => tryForge(state, works, who, act as ForgeAct, i, check),
      half: () => false,
    };
  }
  if (market) {
    const { state } = market;
    return {
      at: state.at,
      danger: 0,
      acts: marketActs(market),
      checks: MARKET_CHECK,
      spent: () => false, // the counter serves anybody, any time
      squares: () => marketReach(state),
      refuse: (who, act, i) => marketRefusal({ ...state, ...market }, who, act as MarketAct, i),
      attempt: (who, act, i, _, check) =>
        tryMarket(state, market, who, act as MarketAct, i, check),
      half: () => false,
    };
  }
  if (camp)
    return {
      at: camp.at,
      danger: 0,
      acts: CAMP_ACTS,
      checks: CAMP_CHECK,
      spent: () => false, // whoever is up can still see to the fire
      squares: () => campReach(camp),
      refuse: (who, act, i, free) => campRefusal(camp, who, act as CampAct, i, free),
      attempt: (who, act, i, _, check) => tryCamp(camp, who, act as CampAct, i, check),
      half: () => false,
    };
  return null;
}

export const actsOf = (b: Board) => b.acts ?? (Object.keys(b.checks) as BoardAct[]);

/** The act sets how hard every roll on a board is. */
export const boardSpec = (p: PendingPuzzle, act: BoardAct): CheckSpec => ({
  ...boardOf(p)!.checks[act],
  // The boards themselves get harder by act, and are laid out for rolls made about half the time.
  tier: p.obstacles[0].tier === 'hard' ? 'medium' : p.obstacles[0].tier,
  dcDelta:
    (p.obstacles[0].dcDelta ?? 0) +
    (boardOf(p)!.ease ?? 0) +
    (boardOf(p)!.checks[act].dcDelta ?? 0),
});

/** Everyone on the board, with their odds at each of its approaches. */
function boardHeroes<A extends BoardAct>(p: PendingPuzzle, party: Party, L: number): BoardHero<A>[] {
  const board = boardOf(p)!;
  return party.members
    .filter((m) => m.name in board.at)
    .map((m) => ({
      name: m.name,
      square: board.at[m.name],
      hp: m.hp,
      maxHp: m.maxHP,
      down: m.hp <= 0 || m.isDead(),
      holding: board.spent(m.name),
      odds: Object.fromEntries(
        (Object.keys(board.checks) as A[]).map((a) => [a, checkOdds(m, boardSpec(p, a), L)]),
      ) as Record<A, number>,
      spikes: Math.ceil((m.maxHP * spikePct(board.danger)) / 100),
      dart: Math.ceil((m.maxHP * dartPct) / 100),
    }));
}

/** Project a `PendingPuzzle` to a functions-free shape for the UI. `L` is the party level, used
 * only to surface the current obstacle's DC. */
export function puzzleView(p: PendingPuzzle, party: Party, L: number): PuzzleView {
  const variant = puzzleById(p.variant);
  const ob: Obstacle | undefined = p.stage === 'challenge' ? p.obstacles[p.cursor] : undefined;

  let currentObstacle: PuzzleView['currentObstacle'];
  let candidates: PuzzleCandidateView[] = [];
  if (ob) {
    const dc = Math.max(5, dcFor(ob.tier, L) + (ob.dcDelta ?? 0));
    currentObstacle = { ability: abilityOfObstacle(ob), skill: ob.skill, dc };
    candidates = party.members.map((m) => candidateFor(m, ob));
  }

  return {
    variant: p.variant,
    title: variant.title,
    blurb: variant.blurb,
    stage: p.stage,
    floor: p.floor && floorView(p.floor, boardHeroes(p, party, L)),
    hall: p.hall && hallView(p.hall, boardHeroes(p, party, L)),
    span: p.span && spanView(p.span, boardHeroes(p, party, L)),
    lock: p.lock && lockView(p.lock, boardHeroes(p, party, L)),
    vault: p.vault && vaultView(p.vault, boardHeroes(p, party, L)),
    dark: p.dark && darkView(p.dark, boardHeroes(p, party, L)),
    tome: p.tome && tomeView(p.tome, boardHeroes(p, party, L)),
    faces: p.faces && facesView(p.faces, boardHeroes(p, party, L)),
    hoard: p.hoard && hoardView(p.hoard, boardHeroes(p, party, L)),
    camp: p.camp && campView(p.camp, boardHeroes(p, party, L)),
    forge:
      p.forge &&
      forgeBoardView(p.forge.state, p.forge.works, p.forge.stones, boardHeroes(p, party, L)),
    market:
      p.market && marketView(p.market.state, p.market, boardHeroes(p, party, L)),
    progress: {
      successes: p.successes,
      successesNeeded: p.successesNeeded,
      failures: p.failures,
      failuresAllowed: p.failuresAllowed,
    },
    // Only once it is asked: the faces come first.
    riddle: p.riddle && p.stage !== 'board' ? { prompt: p.riddle.prompt, answers: [...p.riddle.answers] } : undefined,
    currentObstacle,
    candidates,
    steps: p.steps.map((s) => ({
      who: s.who,
      skill: s.skill,
      ability: s.ability,
      dc: s.dc,
      total: s.roll.total,
      success: s.success,
    })),
    reward: p.reward
      ? {
          outcome: p.reward.outcome,
          text: p.reward.text,
          choices: p.reward.choices ? rewardChoiceView(p.reward.choices) : undefined,
        }
      : undefined,
    hasKey: p.hasKey,
  };
}
