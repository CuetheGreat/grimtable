/**
 * Combat-board archetypes: hand-authored structural layouts (open cavern, pillared hall,
 * chokepoint corridor, chasm split, ledge, dais, sunken pit) that stamp walls / difficult terrain /
 * half-cover / height into a
 * {@link Battlefield}, the encounter-feature derivation the selector keys off, the seeded
 * weighted picker, the flood-fill connectivity guarantee, and the typed hazard overlay.
 *
 * @module game/combat/battlefieldArchetypes
 */

import { ckey, inBounds, neighbors8, type Coord } from './grid';
import {
  blankBattlefield,
  columnBand,
  isWallAt,
  type Battlefield,
  type BattlefieldKind,
} from './battlefield';
import type { Monster } from './Monster';
import { HAZARDS, type HazardKind } from './hazards';
import { Seed } from '../rng/seed';
import { TUNING } from '../config/tuning';

/**
 * Options that shape a generated board to the fight. `monsters` / `partyLevel` steer archetype
 * selection and act-scaled hazards; the hazard fields gate and bias the overlay pass.
 */
export interface MakeBattlefieldOpts {
  /** The drawn monster set — lets the generator pick an archetype suited to the pack. */
  monsters?: Monster[];
  /** Party level, for act-scaled hazard damage / save DCs. */
  partyLevel?: number;
  /** Hazard-overlay toggle; when unset the generator falls back to `TUNING.BOARD.HAZARDS_ENABLED`. */
  hazards?: boolean;
  /** Archetype weights to use in place of the room kind's own. */
  layouts?: Record<string, number>;
  /** Hazard regions the encounter/pack always gets, one per entry, whatever the archetype's affinity. */
  hazardRequest?: readonly HazardKind[];
  /** Hazard kinds the encounter/pack forbids. */
  hazardForbid?: readonly HazardKind[];
}

/**
 * The run act (1 | 2 | 3), derived from party level rather than floor. `makeBattlefield` is handed
 * party level, and hybrid leveling drifts floor and level apart — so this deliberately does NOT
 * reuse the floor-based `actOf()` in `game/rooms/events.ts`. Bands come from the existing
 * `TUNING.DIFFICULTY_RAMP` level thresholds (4 / 9).
 */
export function actFromPartyLevel(partyLevel: number): 1 | 2 | 3 {
  if (partyLevel <= TUNING.DIFFICULTY_RAMP.easyMaxLevel) return 1;
  if (partyLevel <= TUNING.DIFFICULTY_RAMP.mediumMaxLevel) return 2;
  return 3;
}

/** What the archetype selector and the hazard overlay read to shape a board to the fight. */
export interface EncounterFeatures {
  roomKind: BattlefieldKind;
  monsterCount: number;
  /** Largest single-creature footprint (1 = Medium, 2 = Large, 3 = Huge, 4 = Gargantuan). */
  maxFootprint: number;
  /** Fraction of monsters with at least one ranged attack profile, 0..1. */
  rangedFraction: number;
  act: 1 | 2 | 3;
}

export interface Archetype {
  id: string;
  /** Stamp walls / difficult terrain / half-cover into `bf` (a blank board). Deterministic in `rng`. */
  stamp(bf: Battlefield, rng: Seed, features: EncounterFeatures): void;
  /** The squares `assignStartPositions` fills per side for this layout. */
  startBands(bf: Battlefield): { party: Coord[]; monsters: Coord[] };
  /** Hazard kinds that suit this layout — the overlay draws from these (plus any pack request). */
  hazardAffinity: HazardKind[];
}

/* -------------------------------------------------------------------------- */
/*  Stamp helpers                                                             */
/* -------------------------------------------------------------------------- */

// x,y-arity local helpers: the stamp loops call these thousands of times, so they take bare
// coords rather than allocating a `Coord` per call the way `grid.ts` `inBounds` does.
const bidx = (bf: Battlefield, x: number, y: number): number => y * bf.width + x;
const inb = (bf: Battlefield, x: number, y: number): boolean =>
  x >= 0 && y >= 0 && x < bf.width && y < bf.height;

const setWall = (bf: Battlefield, x: number, y: number): void => {
  if (inb(bf, x, y)) bf.wall[bidx(bf, x, y)] = true;
};
const setDifficult = (bf: Battlefield, x: number, y: number): void => {
  if (inb(bf, x, y) && !bf.wall[bidx(bf, x, y)]) bf.terrain[bidx(bf, x, y)] = 'difficult';
};
const setCover = (bf: Battlefield, x: number, y: number): void => {
  if (inb(bf, x, y) && !bf.wall[bidx(bf, x, y)]) bf.halfCover[bidx(bf, x, y)] = true;
};

/** Raise (or sink) a w x h block to `steps` of 5 ft. */
const setHeight = (
  bf: Battlefield,
  x0: number,
  y0: number,
  w: number,
  h: number,
  steps: number,
): void => {
  bf.elevation ??= new Int8Array(bf.width * bf.height);
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) if (inb(bf, x, y)) bf.elevation[bidx(bf, x, y)] = steps;
};

const midRow = (bf: Battlefield): number => Math.floor(bf.height / 2);

const clampCol = (bf: Battlefield, x: number): number => Math.max(1, Math.min(bf.width - 2, x));

/** The default left/right deployment bands (open cavern, pillared hall). */
function edgeBands(bf: Battlefield): { party: Coord[]; monsters: Coord[] } {
  const sep = Math.max(2, TUNING.GRID.START_SEPARATION);
  const partyCols = [1, 2, 3];
  const monsterCols = [partyCols[2] + sep, partyCols[1] + sep, partyCols[0] + sep].map((x) =>
    clampCol(bf, x),
  );
  return { party: columnBand(bf, partyCols), monsters: columnBand(bf, monsterCols) };
}

/** A light scatter of low cover and one or two rough patches across the mid-field. */
function scatterLight(bf: Battlefield, rng: Seed, kind: BattlefieldKind): void {
  const mx = () => rng.nextInt(5, bf.width - 6);
  const my = () => rng.nextInt(1, bf.height - 2);
  const coverCount = kind === 'boss' ? 5 : rng.nextInt(2, 4);
  for (let i = 0; i < coverCount; i++) setCover(bf, mx(), my());
  const patches = kind === 'boss' ? 2 : rng.nextInt(1, 2);
  for (let p = 0; p < patches; p++) {
    const ax = mx();
    const ay = my();
    for (let k = 0; k < 3; k++) setDifficult(bf, ax + (k % 2), ay + (k < 2 ? 0 : 1));
  }
}

/* -------------------------------------------------------------------------- */
/*  Archetypes                                                                */
/* -------------------------------------------------------------------------- */

/** Near-empty ground — the current default. Position barely matters; the low-variety baseline. */
const openCavern: Archetype = {
  id: 'openCavern',
  stamp(bf, rng, features) {
    scatterLight(bf, rng, features.roomKind);
  },
  startBands: (bf) => edgeBands(bf),
  hazardAffinity: ['briar', 'noxiousGas'],
};

/** Solid pillars across the mid-field break sightlines and give a lone apex a chokepoint to hold. */
const pillaredHall: Archetype = {
  id: 'pillaredHall',
  stamp(bf, rng) {
    const count = rng.nextInt(3, 5);
    for (let i = 0; i < count; i++) {
      const px = rng.nextInt(6, bf.width - 7);
      const py = rng.nextInt(2, bf.height - 4);
      const big = rng.nextInt(0, 2) === 0; // ~1 in 3 pillars are 2x2
      for (let dy = 0; dy <= (big ? 1 : 0); dy++)
        for (let dx = 0; dx <= (big ? 1 : 0); dx++) setWall(bf, px + dx, py + dy);
      // A dab of cover beside the pillar.
      setCover(bf, px - 1, py + (big ? 2 : 1));
    }
  },
  startBands: (bf) => edgeBands(bf),
  hazardAffinity: ['emberVent', 'noxiousGas'],
};

/** The column the chokepoint wall occupies — left of centre so the party actually holds the gap
 *  and the monsters (placed to its right by `chokepointBands`) must funnel through it. */
const chokepointWallX = (bf: Battlefield): number => Math.floor(bf.width * 0.4);

/** Party at the left edge; monsters just right of the wall so they have to come through the gap. */
function chokepointBands(bf: Battlefield): { party: Coord[]; monsters: Coord[] } {
  const wx = chokepointWallX(bf);
  return {
    party: columnBand(bf, [1, 2, 3]),
    monsters: columnBand(bf, [wx + 2, wx + 3, wx + 4].map((x) => clampCol(bf, x))),
  };
}

/** Two wall blocks leave a central gap (>= 2 wide) the party can hold; rough ground at the mouth. */
const chokepointCorridor: Archetype = {
  id: 'chokepointCorridor',
  stamp(bf, rng) {
    const wx = chokepointWallX(bf);
    const gapTop = midRow(bf) - 1; // a 2-wide gap centred on the mid row
    const gapBot = gapTop + 1;
    for (let y = 0; y < bf.height; y++) {
      if (y >= gapTop && y <= gapBot) continue;
      setWall(bf, wx, y);
      if (rng.nextInt(0, 1) === 0) setWall(bf, wx + (y < gapTop ? -1 : 1), y); // a slight jog
    }
    // Rough ground fanning out from the mouth on both sides.
    for (const dx of [-2, -1, 1, 2]) {
      setDifficult(bf, wx + dx, gapTop - 1);
      setDifficult(bf, wx + dx, gapBot + 1);
    }
  },
  startBands: (bf) => chokepointBands(bf),
  hazardAffinity: ['emberVent', 'spikePit', 'briar'],
};

/** The column the chasm divide occupies — fixed (not seeded) so `stamp` and `startBands` agree. */
const chasmDivideX = (bf: Battlefield): number => Math.floor(bf.width / 2);

/** Deployment either side of a feature in the middle five columns. */
function facingBands(bf: Battlefield): { party: Coord[]; monsters: Coord[] } {
  const mid = chasmDivideX(bf);
  const cols = (...at: number[]) => columnBand(bf, at.map((x) => clampCol(bf, x)));
  return { party: cols(mid - 5, mid - 4, mid - 3), monsters: cols(mid + 3, mid + 4, mid + 5) };
}

/** An impassable divide with one or two >= 2-wide crossings; the sides deploy opposite each other. */
const chasmSplit: Archetype = {
  id: 'chasmSplit',
  stamp(bf, rng) {
    const wx = chasmDivideX(bf);
    const mid = midRow(bf);
    // A 2-wide crossing near the mid row, plus (50%) a second one higher or lower.
    const crossings: number[] = [mid - 1];
    if (rng.nextInt(0, 1) === 0) crossings.push(rng.nextInt(0, 1) === 0 ? 2 : bf.height - 4);
    const open = new Set<number>();
    for (const gy of crossings) {
      open.add(gy);
      open.add(gy + 1);
    }
    for (let y = 0; y < bf.height; y++) if (!open.has(y)) setWall(bf, wx, y);
  },
  // Clear of the divide on each side; `stampConnected` guarantees a path through a crossing.
  startBands: (bf) => facingBands(bf),
  hazardAffinity: ['spikePit', 'emberVent'],
};

/* Height. Neighbouring squares never differ by more than 10 ft, so the slowest walker (15 ft) can
 * always make the climb; every layout also has gentler 5 ft steps up. */

/** High ground along one long side, with two sets of steps: whoever spends the time gets it. */
const ledge: Archetype = {
  id: 'ledge',
  stamp(bf, rng, features) {
    const deep = rng.nextInt(3, 4);
    const north = rng.nextInt(0, 1) === 0;
    setHeight(bf, 0, north ? 0 : bf.height - deep, bf.width, deep, 2);
    const foot = north ? deep : bf.height - deep - 1;
    const mid = chasmDivideX(bf);
    for (const x of [mid - 4 - rng.nextInt(0, 2), mid + 3 + rng.nextInt(0, 2)])
      setHeight(bf, x, foot, 2, 1, 1);
    scatterLight(bf, rng, features.roomKind);
  },
  startBands: (bf) => facingBands(bf),
  hazardAffinity: ['briar', 'spikePit'],
};

/** A stepped platform between the lines: the side that takes the top holds the room. */
const dais: Archetype = {
  id: 'dais',
  stamp(bf, rng) {
    const x = chasmDivideX(bf) - 2;
    const h = rng.nextInt(5, 7);
    const y = midRow(bf) - Math.floor(h / 2);
    setHeight(bf, x, y, 5, h, 1);
    setHeight(bf, x + 1, y + 1, 3, h - 2, 2);
    for (const cy of [y + 1, y + h - 2]) if (rng.nextInt(0, 1) === 0) setCover(bf, x + 2, cy);
    for (const cy of [y - 2, y + h + 1]) setCover(bf, x + rng.nextInt(0, 4), cy);
  },
  startBands: (bf) => facingBands(bf),
  hazardAffinity: ['emberVent', 'noxiousGas'],
};

/** A 10 ft hole between the lines: go round, climb through, or be shoved in. */
const sunkenPit: Archetype = {
  id: 'sunkenPit',
  stamp(bf, rng) {
    const x = chasmDivideX(bf) - 2;
    const h = rng.nextInt(5, 8);
    const y = midRow(bf) - Math.floor(h / 2);
    setHeight(bf, x, y, 5, h, -2);
    // Steps down from each side, not always opposite each other.
    setHeight(bf, x, y + rng.nextInt(1, h - 3), 1, 2, -1);
    setHeight(bf, x + 4, y + rng.nextInt(1, h - 3), 1, 2, -1);
    for (const cy of [y - 2, y + h + 1]) setCover(bf, x + rng.nextInt(0, 4), cy);
  },
  startBands: (bf) => facingBands(bf),
  hazardAffinity: ['spikePit', 'noxiousGas'],
};

/** Registered structural archetypes, keyed by id. */
export const ARCHETYPES: Record<string, Archetype> = {
  openCavern,
  pillaredHall,
  chokepointCorridor,
  chasmSplit,
  ledge,
  dais,
  sunkenPit,
};

/* -------------------------------------------------------------------------- */
/*  Selection                                                                 */
/* -------------------------------------------------------------------------- */

/** Base archetype weights by room kind. Feature modifiers are applied on top in `selectArchetype`. */
const BASE_WEIGHTS: Record<BattlefieldKind, Record<string, number>> = {
  combat: {
    openCavern: 4,
    pillaredHall: 2,
    chokepointCorridor: 2,
    chasmSplit: 1,
    ledge: 3,
    dais: 2,
    sunkenPit: 2,
  },
  elite: {
    openCavern: 2,
    pillaredHall: 3,
    chokepointCorridor: 2,
    chasmSplit: 2,
    ledge: 2,
    dais: 2,
    sunkenPit: 2,
  },
  boss: {
    openCavern: 1,
    pillaredHall: 3,
    chokepointCorridor: 1,
    chasmSplit: 3,
    ledge: 1,
    dais: 3,
    sunkenPit: 2,
  },
};

/** At or above this ranged fraction, `makeBattlefield` lays a difficult-terrain belt between bands. */
export const RANGED_BELT_THRESHOLD = 0.5;

/** A numerous pack (this many monsters or more) biases toward a holdable chokepoint. */
const NUMEROUS_PACK = 4;

/** Seeded weighted archetype pick, keyed off room kind and monster composition. Takes a seed
 *  string and builds its own `Seed`, matching `stampConnected` / `applyHazardOverlay`. */
export function selectArchetype(
  features: EncounterFeatures,
  seed: string,
  layouts: Record<string, number> = BASE_WEIGHTS[features.roomKind],
): Archetype {
  const rng = new Seed(seed);
  const w: Record<string, number> = { ...layouts };
  if (features.maxFootprint >= 2 && features.monsterCount <= 2 && w.pillaredHall)
    w.pillaredHall *= 3;
  if (features.monsterCount >= NUMEROUS_PACK && w.chokepointCorridor) w.chokepointCorridor *= 3;

  const ids = Object.keys(w);
  const total = ids.reduce((s, id) => s + w[id], 0);
  let r = rng.nextFloat() * total;
  for (const id of ids) {
    r -= w[id];
    if (r < 0) return ARCHETYPES[id];
  }
  return ARCHETYPES[ids[ids.length - 1]];
}

/**
 * Lay a ragged vertical belt of difficult terrain roughly midway between the two deployment
 * bands — the majority-ranged modifier. Difficult terrain only (never walls), so it slows the
 * approach without affecting line of sight or the connectivity guarantee.
 */
export function applyRangedBelt(
  bf: Battlefield,
  bands: { party: Coord[]; monsters: Coord[] },
  avoidX = -1,
): void {
  if (bands.party.length === 0 || bands.monsters.length === 0) return;
  const maxP = Math.max(...bands.party.map((c) => c.x));
  const minM = Math.min(...bands.monsters.map((c) => c.x));
  if (minM - maxP < 4) return; // no clear ground between the lines
  let beltX = Math.floor((maxP + minM) / 2);
  // Never lay the belt on a chasm's sole crossing column (`avoidX`) — nudge it toward the party.
  if (beltX === avoidX || beltX + 1 === avoidX) beltX = Math.max(maxP + 1, avoidX - 2);
  for (let y = 0; y < bf.height; y++) {
    setDifficult(bf, beltX, y);
    if (y % 2 === 0 && beltX + 1 !== avoidX) setDifficult(bf, beltX + 1, y);
  }
}

/* -------------------------------------------------------------------------- */
/*  Hazard overlay                                                            */
/* -------------------------------------------------------------------------- */

/** How many hazard regions the overlay may place, by room tier. */
const HAZARD_BUDGET: Record<BattlefieldKind, [number, number]> = {
  combat: [0, 1],
  elite: [1, 2],
  boss: [2, 3],
};

/**
 * Lay 0–N typed hazard regions onto a stamped board, suited to `archetype` and the room tier.
 * Regions never fall inside a deployment band (or adjacent to one), never sit on a chasm's sole
 * divide column, and honour the pack's `request` / `forbid`. Briar regions also mark their
 * squares difficult. Each region records `features.act` so the resolver needs no party level.
 */
export function applyHazardOverlay(
  bf: Battlefield,
  archetype: Archetype,
  features: EncounterFeatures,
  seed: string,
  opts: { request?: readonly HazardKind[]; forbid?: readonly HazardKind[] } = {},
): void {
  const rng = new Seed(seed);
  const [lo, hi] = HAZARD_BUDGET[features.roomKind];
  const allowed = (k: HazardKind) => !(opts.forbid ?? []).includes(k);
  const request = (opts.request ?? []).filter(allowed);
  const budget = Math.max(rng.nextInt(lo, hi), request.length);
  if (budget <= 0) return;

  const pool = [...new Set([...archetype.hazardAffinity, ...request])].filter(allowed);
  if (pool.length === 0) return;

  // Off-limits squares: a footprint-sized ring around every deployment square (so a Large+
  // monster's *body*, not just its anchor, ends up clear of a hazard on deployment), and a
  // chasm's divide column.
  const bands = archetype.startBands(bf);
  const pad = Math.max(1, features.maxFootprint);
  const blocked = new Set<string>();
  for (const c of [...bands.party, ...bands.monsters])
    for (let dy = -pad; dy <= pad; dy++)
      for (let dx = -pad; dx <= pad; dx++) blocked.add(ckey({ x: c.x + dx, y: c.y + dy }));
  const divideX = archetype.id === 'chasmSplit' ? chasmDivideX(bf) : -1;

  // Anchor zone: the mid-field, off the two deployment edges. The party advances east and the
  // monsters west through this whole band, so a hazard anywhere in it is fought over — the
  // padded band rings above are what keep hazards off the deployment squares themselves.
  const zoneLo = 5;
  const zoneHi = bf.width - 6;

  const free = (x: number, y: number): boolean =>
    inb(bf, x, y) &&
    !isWallAt(bf, { x, y }) &&
    x >= zoneLo &&
    x <= zoneHi &&
    y >= 1 &&
    y <= bf.height - 2 &&
    x !== divideX &&
    !blocked.has(ckey({ x, y }));

  bf.hazards ??= [];
  for (let i = 0; i < budget; i++) {
    const kind = request[i] ?? pool[rng.nextInt(0, pool.length - 1)];
    // Find a free anchor, then grow a 1–3 square cluster around it.
    let anchor: Coord | null = null;
    for (let tries = 0; tries < 80 && !anchor; tries++) {
      const c = { x: rng.nextInt(zoneLo, zoneHi), y: rng.nextInt(1, bf.height - 2) };
      if (free(c.x, c.y)) anchor = c;
    }
    if (!anchor) continue;
    const squares: Coord[] = [anchor];
    const extra = rng.nextInt(0, 2);
    for (const nb of rng.shuffle(neighbors8(anchor)).slice(0, extra))
      if (free(nb.x, nb.y)) squares.push(nb);
    if (HAZARDS[kind].countsAsDifficult) for (const s of squares) setDifficult(bf, s.x, s.y);
    bf.hazards.push({ squares, kind, act: features.act });
  }
  if (bf.hazards.length === 0) bf.hazards = undefined;
}

/* -------------------------------------------------------------------------- */
/*  Connectivity guarantee                                                    */
/* -------------------------------------------------------------------------- */

const CONNECTIVITY_RETRIES = 5;

/**
 * True when every non-wall square is reachable from `from` via 8-way movement. `from` must itself
 * be non-wall. Pure — walls only, no combatants.
 */
export function isConnected(bf: Battlefield, from: Coord): boolean {
  if (isWallAt(bf, from)) return false;
  const total = bf.wall.reduce((n, w) => n + (w ? 0 : 1), 0);
  const seen = new Set<string>([ckey(from)]);
  const stack: Coord[] = [from];
  while (stack.length) {
    const c = stack.pop() as Coord;
    for (const nb of neighbors8(c)) {
      if (!inBounds(nb, bf) || isWallAt(bf, nb) || seen.has(ckey(nb))) continue;
      seen.add(ckey(nb));
      stack.push(nb);
    }
  }
  return seen.size === total;
}

/**
 * Stamp `archetype` into a fresh board, re-rolling the seed up to {@link CONNECTIVITY_RETRIES}
 * times until the board is fully path-connected (bands → all non-wall squares). On exhaustion,
 * falls back to open cavern, which is always connected. Returns the board and the id that
 * actually produced it.
 */
export function stampConnected(
  archetype: Archetype,
  seed: string,
  features: EncounterFeatures,
): { bf: Battlefield; archetypeId: string } {
  for (let n = 0; n <= CONNECTIVITY_RETRIES; n++) {
    const bf = blankBattlefield();
    archetype.stamp(bf, new Seed(n === 0 ? seed : `${seed}:retry${n}`), features);
    const anchor = archetype.startBands(bf).party[0];
    if (anchor && isConnected(bf, anchor)) return { bf, archetypeId: archetype.id };
  }
  const bf = blankBattlefield();
  openCavern.stamp(bf, new Seed(`${seed}:fallback`), features);
  return { bf, archetypeId: openCavern.id };
}

/** Derive the features the generator keys off, from the drawn monster set and the party's level. */
export function deriveFeatures(
  monsters: Monster[],
  partyLevel: number,
  roomKind: BattlefieldKind,
): EncounterFeatures {
  const monsterCount = monsters.length;
  const maxFootprint = monsters.reduce((m, mon) => Math.max(m, mon.footprint), 1);
  const ranged = monsters.filter((mon) => mon.attackProfiles().some((p) => p.ranged)).length;
  return {
    roomKind,
    monsterCount,
    maxFootprint,
    rangedFraction: monsterCount > 0 ? ranged / monsterCount : 0,
    act: actFromPartyLevel(partyLevel),
  };
}

/* -------------------------------------------------------------------------- */
/*  The generator                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A battlefield for a procedural encounter. Deterministic in `seed`. Three passes: a structural
 * archetype (see {@link ARCHETYPES}) stamps walls / difficult terrain / cover / height and sets the deployment bands (guaranteed path-connected — see
 * {@link stampConnected}); a majority-ranged pack adds a difficult-terrain belt between the
 * lines; the hazard overlay lays 0–N typed hazard regions. `opts.monsters` / `opts.partyLevel`
 * steer archetype selection; with neither, a low-variety open cavern results.
 */
export function makeBattlefield(
  kind: BattlefieldKind,
  seed: string,
  opts: MakeBattlefieldOpts = {},
): Battlefield {
  const base = `${seed}:battlefield:${kind}`;
  const features = deriveFeatures(opts.monsters ?? [], opts.partyLevel ?? 1, kind);
  const selected = selectArchetype(features, `${base}:select`, opts.layouts);
  const { bf, archetypeId } = stampConnected(selected, `${base}:stamp`, features);
  const archetype = ARCHETYPES[archetypeId];
  const bands = archetype.startBands(bf);
  if (features.rangedFraction >= RANGED_BELT_THRESHOLD) {
    applyRangedBelt(bf, bands, archetype.id === 'chasmSplit' ? chasmDivideX(bf) : -1);
  }
  bf.startBands = bands;

  if (opts.hazards ?? TUNING.BOARD.HAZARDS_ENABLED) {
    applyHazardOverlay(bf, archetype, features, `${base}:hazards`, {
      request: opts.hazardRequest,
      forbid: opts.hazardForbid,
    });
  }
  return bf;
}
