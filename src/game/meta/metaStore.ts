/**
 * Cross-run meta progression: a currency earned per run and permanent boons bought with it.
 * Stored under its own localStorage key so wiping a run save never touches it.
 *
 * @module game/meta/metaStore
 */

const META_KEY = 'grimtable_meta';

export interface MetaState {
  version: 1;
  /** "Echoes" — the meta currency. */
  currency: number;
  /** boon id -> ranks purchased. */
  boons: Record<string, number>;
  runsCompleted: number;
  runsWon: number;
  bestFloor: number;
}

export interface Boon {
  id: string;
  name: string;
  desc: string;
  /** Cost of the next rank. */
  cost: number;
  /** Max ranks. */
  max: number;
}

/** The boon catalogue. Effects are applied at run start in GameStateManager. */
export const BOONS: Boon[] = [
  {
    id: 'veteran',
    name: "Veteran's Purse",
    desc: '+150 starting gold per rank.',
    cost: 120,
    max: 3,
  },
  {
    id: 'field-kit',
    name: 'Field Kit',
    desc: 'Each PC starts with a Potion of Healing (one per rank).',
    cost: 150,
    max: 2,
  },
  {
    id: 'hardy',
    name: 'Hardy',
    desc: '+2 max HP per PC per character level, per rank.',
    cost: 200,
    max: 3,
  },
  {
    id: 'second-breath',
    name: 'Second Breath',
    desc: '+1 short rest allowed per floor, per rank.',
    cost: 180,
    max: 2,
  },
  {
    id: 'armored',
    name: 'Quartermaster',
    desc: 'The party starts with a +1 Weapon and a +1 Shield.',
    cost: 300,
    max: 1,
  },
  {
    id: 'lucky-start',
    name: 'Auspicious Start',
    desc: '+1 ability-score reroll per PC during creation, per rank.',
    cost: 100,
    max: 3,
  },
];

const DEFAULT: MetaState = {
  version: 1,
  currency: 0,
  boons: {},
  runsCompleted: 0,
  runsWon: 0,
  bestFloor: 0,
};

let store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = (() => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
})();

export function __setMetaStore(s: typeof store): void {
  store = s;
}

export function loadMeta(): MetaState {
  try {
    const raw = store?.getItem(META_KEY);
    if (!raw) return { ...DEFAULT };
    const parsed = JSON.parse(raw) as Partial<MetaState>;
    return { ...DEFAULT, ...parsed, boons: { ...parsed.boons } };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveMeta(state: MetaState): void {
  try {
    store?.setItem(META_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function resetMeta(): void {
  try {
    store?.removeItem(META_KEY);
  } catch {
    /* ignore */
  }
}

export function boonRank(state: MetaState, id: string): number {
  return state.boons[id] ?? 0;
}

/** Buy the next rank of a boon if affordable and below max. Returns the new state (unchanged on failure). */
export function buyBoon(state: MetaState, id: string): { state: MetaState; ok: boolean } {
  const boon = BOONS.find((b) => b.id === id);
  if (!boon) return { state, ok: false };
  const rank = boonRank(state, id);
  if (rank >= boon.max || state.currency < boon.cost) return { state, ok: false };
  return {
    state: {
      ...state,
      currency: state.currency - boon.cost,
      boons: { ...state.boons, [id]: rank + 1 },
    },
    ok: true,
  };
}

export interface RunResult {
  floorsCleared: number;
  won: boolean;
  level: number;
}

/** Credit currency + stats for a finished run. Returns the updated state and how much was earned. */
export function awardRunRewards(
  state: MetaState,
  result: RunResult,
): { state: MetaState; earned: number } {
  const earned = result.floorsCleared * 12 + (result.won ? 250 : 0) + result.level * 6;
  return {
    state: {
      ...state,
      currency: state.currency + earned,
      runsCompleted: state.runsCompleted + 1,
      runsWon: state.runsWon + (result.won ? 1 : 0),
      bestFloor: Math.max(state.bestFloor, result.floorsCleared + (result.won ? 1 : 0)),
    },
    earned,
  };
}
