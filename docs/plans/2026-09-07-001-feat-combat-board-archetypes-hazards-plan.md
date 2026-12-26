---
date: 2026-09-07
type: feat
origin: docs/brainstorms/2026-09-07-combat-board-archetypes-and-hazards-requirements.md
---

# feat: Combat board archetypes & environmental hazards

## Summary

Replace the near-empty scatter in `makeBattlefield` with a two-pass generator: a
structural-archetype pass (open cavern, pillared hall, chokepoint corridor, chasm split) that
stamps walls, difficult terrain, and cover, then a hazard-overlay pass that lays a small fixed set
of typed hazards (ember vent, spike pit, briar, noxious gas). Archetype selection is seeded per
encounter and weighted by room kind and monster composition. Hazards resolve per-square in the
turn loop, interleaved with opportunity attacks. Delivered in two phases: Phase A ships the
structural archetypes with a `MONSTER_DAMAGE_SCALE` re-fit; Phase B adds hazards with a second
re-fit. A toggle keeps the two balance passes bisectable.

---

## Problem Frame

Combat moved to a real 2D grid over commits R5–R7. The geometry core — line of sight, the 5e
corner cover rule, Dijkstra movement honoring `entryCostFt`, footprint math — is built and tested,
but almost nothing exercises it. `makeBattlefield` scatters 2–4 half-cover squares and 1–2 tiny
difficult patches; only boss rooms differ, with two hardcoded pillars. On a near-empty field
position collapses to "distance to the nearest enemy," so the grid migration is not yet paying
off. `src/game/combat/battlefield.ts` names the gap directly ("obstacle density is deliberately
light for now… populated more aggressively by the tactical-depth phase, gated on the balance
sim"), and `docs/core-gameplay-design.md` lists that phase as the next combat step. The origin
brainstorm also wants environmental hazards so the room itself is a threat, not just varied
ground.

---

## Requirements

Traceability to the origin document (`see origin:` for detail). Each R-ID is advanced by the
implementation units noted.

### Board generation

- R1. `makeBattlefield` becomes a two-pass pipeline — structural stamp, then hazard overlay —
  with the overlay independently disableable. → U1, U4, U7
- R2. v1 structural archetype roster is four layouts: open cavern, pillared hall, chokepoint
  corridor, chasm split; chokepoint and chasm use line-of-sight-blocking walls. → U2
- R3. Archetype selection is seeded per encounter and weighted by room kind and monster
  composition (lone Large+ → pillared hall; numerous low-CR pack → chokepoint; majority-ranged →
  a difficult-terrain belt between deployment bands as a modifier). → U1, U4
- R4. Every generated board is path-connected between the deployment bands and to every non-wall
  square; generation retries or repairs a failing layout. → U3
- R5. Chokepoint and chasm gaps and crossings are at least two squares wide, and monster
  deployment is never walled off from all crossings. → U2, U4
- R6. Boss encounters draw from the same generator; the hardcoded two-pillar boss room is
  removed; boss boards may use denser geometry. → U4
- R7. Each archetype defines its own start bands; column fill and seed jitter within a band are
  retained. → U2, U5

### Environmental hazards

- R8. Hazards are a small fixed set of typed kinds with baked-in behavior: ember vent (fire
  damage on enter or turn start), spike pit (Dexterity save on enter or Prone + act-scaled
  damage, remaining on the square, no relocation), briar (difficult terrain + 1 damage on entry),
  noxious gas (Constitution save on enter or Poisoned until leaving). → U7, U8
- R9. Hazard damage scales by act (party-level tier). → U7
- R10. The overlay places zero or more hazards suited to the archetype and room tier; `elite` and
  `boss` get a larger budget; a `combat` board may have none. → U7
- R11. The encounter or monster pack can request or forbid specific hazard kinds. → U7
- R12. Hazards are placed outside both deployment bands and never on the only crossing of a chasm
  archetype. → U7
- R13. Hazards affect every combatant identically; monster AI is unchanged and monsters path
  through hazards. → U8 (Superseded 2026-12: monsters avoid hazards, see design doc §17.)

### Combat integration

- R14. Hazard effects resolve on entering a hazard square and on starting a turn in one, via a
  turn-loop hook; each square resolves on-enter as the mover steps into it, mid-move, interleaved
  with opportunity attacks; a pass-through without stopping triggers the on-enter effect once. →
  U8
- R15. Hazard squares render as a distinct terrain class in `CombatView`, legible at 35px,
  reusing the terrain-glyph system. → U9
- R16. `suggest()` and `runMonsterTurn` reach a terminal state on every archetype-and-hazard
  combination without stalling or looping; headless sim runs stay deterministic per seed. → U10

### Balance

- R17. Developed against `tests/playthrough.sim.test.ts`; `MONSTER_DAMAGE_SCALE` re-fit in the
  same work so the 24-seed naive win rate stays in [0.55, 0.78] with no TPK before floor 4. → U6,
  U10
- R18. The hazard overlay is toggleable so a balance regression can be bisected between
  structural archetypes and hazards. → U6 (KTD3)

### Success criteria (origin)

- Sim stays in the win band after each re-fit; TPKs no earlier than floor 4; median win level
  15–20. → U6, U10
- A meaningful share of fights show the party using cover, holding a chokepoint, or routing
  around terrain/hazards. → U10 (headless fuzz) + manual `/run`
- Every archetype × hazard combination renders legibly and resolves headless. → U9, U10
- The structural layer can ship and be tuned with the overlay disabled. → U6

---

## Key Technical Decisions

- KTD1. **Archetypes are imperative `stamp` functions in a keyed registry**, not declarative
  templates. Mirrors the current imperative `makeBattlefield`, keeps `blankBattlefield()` as the
  substrate, and is trivial to unit-test by inspecting the resulting layer arrays. Declarative
  templates are deferred — no payoff below ~10 archetypes.

- KTD2. **Hazard effects resolve in `CombatSession`, not `GridEncounter`.** `GridEncounter.move`
  stays geometry but its return contract changes: today it returns one whole-move
  `provokedBy: string[]` computed from the `from`/`to` anchors; it now returns
  `entered: Array<{ sq: Coord; provokedBy: string[] }>` — the ordered squares stepped into, each
  tagged with the enemies whose reach the mover exits *at that step*. This is a behavior change to
  `move()`, not a purely additive field: `mv.provokedBy` is relocated into `entered`, so the two
  existing call sites in `CombatSession` and the `mv.provokedBy` assertions in
  `tests/game/gridEncounter.test.ts` / `tests/game/combatSession.test.ts` are updated with it.
  `CombatSession` then owns damage, saves, conditions, the log, and downed/defeat handling, and
  loops `entered` resolving the square's hazard then its opportunity attacks — R14's interleave.

- KTD3. **Hazard toggle: a `makeBattlefield` option `hazards?: boolean` (default `true`),
  mirrored by a `TUNING` flag the sim flips.** Lets U6 re-fit structure-only, then U10 re-fit
  with hazards, and lets a future regression be bisected (R18).

- KTD4. **Connectivity: flood-fill over non-wall squares at generation time**, re-roll the
  archetype stamp up to K times on failure with a fresh sub-seed, fall back to open cavern. Pure,
  deterministic, cheap. The in-combat `stepToward` stall fallback stays as the runtime backstop.

- KTD5. **`makeBattlefield` signature is extended, not replaced:**
  `makeBattlefield(kind, seed, opts?: { monsters?; partyLevel?; hazards?; hazardRequest?:
  HazardKind[]; hazardForbid?: HazardKind[] })`. The `hazardRequest` / `hazardForbid` fields
  (added in U7 for R11) are the single declared route for pack hazard preferences — not a separate
  `encounterBuilder` path. Both call sites in `src/game/state/GameStateManager.ts` pass
  `monsters` + `partyLevel`; callers using `blankBattlefield()` (test helpers) are unaffected.

- KTD6. **Boss geometry comes from the same generator** with boss-weighted archetype selection
  and a denser parameter set; the `if (kind === 'boss')` two-pillar block is deleted (R6).

- KTD7. **Start bands ride on `Battlefield` as an optional
  `startBands?: { party: Coord[]; monsters: Coord[] }`**, populated by `makeBattlefield`, consumed
  by `GridEncounter.assignStartPositions`. Absent on `blankBattlefield()`, so direct construction
  and tests keep current column placement.

- KTD8. **Hazard placement RNG is a sub-seed of the encounter seed**
  (`new Seed(\`${seed}:hazards\`)`), so `tests/playthrough.sim.test.ts` stays reproducible.

---

## High-Level Technical Design

### Generation pipeline

```mermaid
flowchart TB
  GSM["GameStateManager: buildEncounter returns monsters<br/>then calls makeBattlefield(kind, seed, {monsters, partyLevel})"]
  GSM --> F["battlefieldArchetypes: deriveFeatures(monsters, partyLevel, kind)<br/>-> {roomKind, monsterCount, maxFootprint, rangedFraction, act}"]
  F --> W["seeded weighted pick from the archetype registry"]
  W --> S["archetype.stamp(bf, rng, features)<br/>walls / difficult / cover into blankBattlefield()"]
  S --> C{"flood-fill connectivity<br/>bands + all non-wall squares reachable?"}
  C -->|no, tries left| W
  C -->|no, tries exhausted| OC["fall back to open cavern"]
  C -->|yes| RB["majority-ranged modifier (once):<br/>difficult-terrain belt between bands"]
  OC --> RB
  RB --> H["hazard overlay (skipped if hazards disabled):<br/>budget by tier, kinds by archetype affinity x pack request/forbid,<br/>place off bands and off the sole chasm crossing"]
  H --> BF["Battlefield { wall, terrain, halfCover, hazards?, startBands? }"]
  BF --> GE["GridEncounter: assignStartPositions consumes startBands"]
```

### Per-move hazard + opportunity resolution (CombatSession)

```mermaid
sequenceDiagram
  participant CS as CombatSession (moveTo / runMonsterTurn)
  participant GE as GridEncounter.move
  CS->>GE: move(id, path)
  GE-->>CS: { from, to, entered: [{ sq, provokedBy }, ...] }
  loop for each entry in entered (in order)
    CS->>CS: resolve hazard at entry.sq (damage / save / condition), log
    CS->>CS: if downed/defeated/isOver -> stop walking remaining path
    CS->>CS: resolve opportunity attacks for entry.provokedBy
  end
  Note over CS: start-of-turn: beginTurn (PC) / top of runMonsterTurn (monster)<br/>if actor's square is a hazard, resolve onTurnStart effect
```

---

## Output Structure

```
src/game/combat/
  battlefield.ts            (modified: two-pass makeBattlefield, Battlefield += hazards?/startBands?)
  battlefieldArchetypes.ts  (new: Archetype type, registry, deriveFeatures, weighted select)
  battlefieldConnectivity.ts(new: flood-fill guarantee + repair; may live in battlefieldArchetypes.ts)
  hazards.ts                (new: HazardKind union, typed catalog, resolveHazard)
  GridEncounter.ts          (modified: move() returns entered[{sq,provokedBy}]; assignStartPositions reads startBands)
  CombatSession.ts          (modified: per-square hazard loop in moveTo / runMonsterTurn; start-of-turn tick)
src/game/state/GameStateManager.ts   (modified: pass monsters/partyLevel to makeBattlefield; combatView hazards)
src/ui/screens/RunScreen.tsx         (modified: CombatView renders hazard tiles)
src/ui/art/TerrainGlyph.tsx          (modified: hazard glyph kinds + labels)
src/game/config/tuning.ts            (modified: MONSTER_DAMAGE_SCALE re-fits, hazard toggle + dice)
```

The per-unit `**Files:**` lists are authoritative; the implementer may collapse
`battlefieldConnectivity.ts` into `battlefieldArchetypes.ts` if it stays small.

---

## Implementation Units

Phase A (U1–U6) is independently shippable with hazards disabled. Phase B (U7–U10) adds hazards.

### U1. Archetype scaffold, feature derivation, and `makeBattlefield` opts

**Goal:** Introduce the archetype abstraction and encounter-feature derivation without changing
generator output yet.

**Requirements:** R1, R3 (partial). **Dependencies:** none.

**Files:**
- `src/game/combat/battlefieldArchetypes.ts` (new)
- `src/game/combat/battlefield.ts` (extend `makeBattlefield` signature per KTD5; no behavior change yet)
- `tests/game/battlefieldArchetypes.test.ts` (new)

**Approach:** Define `interface Archetype { id: string; stamp(bf, rng, f: EncounterFeatures): void; startBands(bf): { party: Coord[]; monsters: Coord[] } }` and an empty keyed `ARCHETYPES` registry. Define `EncounterFeatures = { roomKind: BattlefieldKind; monsterCount: number; maxFootprint: number; rangedFraction: number; act: 1 | 2 | 3 }` and `deriveFeatures(monsters: Monster[], partyLevel: number, kind)`. `rangedFraction` = share of monsters whose `attackProfiles()` include a `ranged` profile; `maxFootprint` from `Monster.footprint`; `act` from party level off the existing `TUNING.DIFFICULTY_RAMP` level bands — `act = pl <= DIFFICULTY_RAMP.easyMaxLevel ? 1 : pl <= DIFFICULTY_RAMP.mediumMaxLevel ? 2 : 3` (bands 4 / 9). This deliberately diverges from the floor-based `actOf(floor, totalFloors)` in `src/game/rooms/events.ts` because `makeBattlefield` is handed party level, not floor, and hybrid leveling drifts the two apart. Extend `makeBattlefield(kind, seed, opts?)` to accept the KTD5 opts shape (`{ monsters?; partyLevel?; hazards?; hazardRequest?; hazardForbid? }`) and thread nothing yet (still runs the current body).

**Patterns to follow:** `src/game/combat/battlefield.ts` imperative style and `new Seed(...)` usage; `src/game/combat/Monster.ts` `attackProfiles()` / `footprint`.

**Test scenarios:**
- `deriveFeatures` on a set of 4 goblins + 1 ogre reports `monsterCount 5`, `maxFootprint 2`, `rangedFraction` matching the goblins' shortbow profile share.
- `deriveFeatures` maps party level 4 → act 1, level 9 → act 2, level 10 → act 3, level 20 → act 3 (the `easyMaxLevel` / `mediumMaxLevel` boundaries).
- `makeBattlefield('combat', seed)` with no `opts` returns the same board it does today (snapshot the layer arrays for a fixed seed before/after).

**Verification:** New module compiles and is exercised by tests; `makeBattlefield` callers unchanged; `npm run typecheck` clean.

---

### U2. The four structural archetypes

**Goal:** Implement open cavern, pillared hall, chokepoint corridor, and chasm split as `stamp`
functions with per-archetype start bands.

**Requirements:** R2, R5, R7. **Dependencies:** U1.

**Files:**
- `src/game/combat/battlefieldArchetypes.ts`
- `src/game/combat/battlefield.ts` (add optional `startBands?` to `Battlefield` per KTD7)
- `tests/game/battlefieldArchetypes.test.ts`

**Approach:** Each archetype stamps into a `blankBattlefield()`:
- **open cavern** — the current scatter (2–4 cover, 1–2 difficult patches); bands = left cols `[1,2,3]` / right cols mirrored, matching today.
- **pillared hall** — 3–5 pillars (1×1 or 2×2 walls) across the mid-field, a little cover beside them; left/right bands.
- **chokepoint corridor** — two wall blocks from top and bottom leaving a central gap **≥2 wide**; difficult terrain flanking the mouth; left/right bands, both clear of walls.
- **chasm split** — a vertical impassable wall band with one or two **≥2-wide** crossings; party band on the left of the divide, monster band on the right, each adjacent to a crossing (R5).
All wall/terrain writes clamp to board bounds and never touch a start-band square.

**Patterns to follow:** existing `makeBattlefield` boss-pillar and difficult-patch loops; `blankBattlefield()`.

**Test scenarios:**
- Each archetype: expected structure holds — pillared hall has ≥3 disconnected wall clusters; chokepoint has a contiguous vertical wall run with a gap whose width ≥2; chasm has a full-height wall band with 1–2 gaps each width ≥2.
- `startBands` for every archetype contain only non-wall, in-bounds squares; chasm party/monster bands sit on opposite sides of the divide, each within one square of a crossing.
- No archetype writes a wall or hazard-eligible obstacle into its own start bands.
- Determinism: same seed + features → identical layer arrays.

**Verification:** `ARCHETYPES` has four entries; each stamp is covered; typecheck clean.

---

### U3. Connectivity guarantee and repair

**Goal:** R4 — guarantee every board is path-connected between bands and to all non-wall squares;
retry then fall back.

**Requirements:** R4 (Covers AE6). **Dependencies:** U2.

**Files:**
- `src/game/combat/battlefieldArchetypes.ts` (or `src/game/combat/battlefieldConnectivity.ts` new)
- `tests/game/battlefieldArchetypes.test.ts`

**Approach:** `isFullyConnected(bf): boolean` — flood-fill (BFS over 8-neighbours) from an
arbitrary party-band square across all non-wall squares; return `true` iff every non-wall square
and every monster-band square is visited. Wrap archetype application in
`stampWithConnectivity(archetype, bf, seed, features)`: run `stamp`, check; on failure re-run with
`new Seed(\`${seed}:retry${n}\`)` up to K = 5; on exhaustion, stamp open cavern instead. Pure —
no combatants, walls only.

**Patterns to follow:** `src/game/combat/grid.ts` `neighbors8`, `inBounds`, `ckey`.

**Test scenarios:**
- A synthetic layout that fully walls off a region is reported not connected.
- A valid chasm layout (walls with ≥2-wide crossings) is reported connected.
- Covers AE6. Injecting a stamp that always isolates the monster band causes fallback to open cavern after K retries; the returned board is connected.
- `stampWithConnectivity` is deterministic for a fixed seed (same retry path).

**Verification:** Every archetype run through `stampWithConnectivity` yields a connected board across a seed sweep in the test.

---

### U4. Seeded weighted selection and two-pass `makeBattlefield`

**Goal:** R1, R3, R6 — pick an archetype by seeded weight from room kind + features, wire the
two-pass pipeline, retire the hardcoded boss pillars.

**Requirements:** R1, R3, R5, R6. **Dependencies:** U1, U2, U3.

**Files:**
- `src/game/combat/battlefield.ts` (`makeBattlefield` body → derive features → weighted pick →
  `stampWithConnectivity` → ranged-belt modifier → hazard pass placeholder (no-op until U7))
- `src/game/combat/battlefieldArchetypes.ts` (weight table + `selectArchetype(features, rng)`)
- `src/game/state/GameStateManager.ts` (pass `{ monsters, partyLevel }` at both `makeBattlefield`
  call sites — the room-entry site and the combat-variant `startCombat` site)
- `tests/game/battlefieldArchetypes.test.ts`, `tests/game/gridEncounter.test.ts` (regression)

**Approach:** Base weights keyed by `roomKind`. Feature modifiers: `maxFootprint >= 2 &&
monsterCount <= 2` boosts pillared hall; `monsterCount >= 4 && low average CR` boosts chokepoint;
`rangedFraction >= threshold` does **not** pick its own archetype but, after stamping, adds a
1–2-square difficult-terrain belt between the two bands (a modifier). Boss weights favour pillared
hall / chasm with a denser param set; delete `if (kind === 'boss') { ...pillars... }`.
`GameStateManager` passes `this.pendingEncounter.monsters` and `this.partyLevel()` (room-entry) /
`enc.monsters` and party level (variant). Populate `Battlefield.startBands` from the chosen
archetype.

**Patterns to follow:** `src/game/dungeon/generator.ts` weighted-bag style (`rng.choice` /
weighted pick); the existing `makeBattlefield` seed-namespacing.

**Test scenarios:**
- Covers AE1. A 6-goblin `combat` encounter picks chokepoint corridor more often than open cavern across a seed sweep; a lone ogre picks pillared hall more often.
- Covers AE2. A majority-ranged pack on any archetype adds a difficult-terrain belt between the bands; the belt squares are `terrain === 'difficult'`, not hazards.
- `makeBattlefield('boss', seed, {monsters, partyLevel})` returns a non-trivial board (walls present) and no longer depends on the removed pillar constant.
- Determinism: identical `(kind, seed, features)` → identical board.
- Regression: `gridEncounter.test.ts` cases that build a board still pass (or are updated for the new structure with the same intent).

**Verification:** Both `GameStateManager` call sites compile with the new args; `npm run test:run` green for combat/grid suites; typecheck clean.

---

### U5. `assignStartPositions` consumes archetype start bands

**Goal:** R7 — deployment fits the layout; keep column fill + jitter within a band.

**Requirements:** R7. **Dependencies:** U4 (needs `Battlefield.startBands` populated).

**Files:**
- `src/game/combat/GridEncounter.ts` (`assignStartPositions`)
- `tests/game/gridEncounter.test.ts`

**Approach:** In `assignStartPositions`, if `this.battlefield.startBands` is present, use
`startBands.party` / `startBands.monsters` as the ordered `free` cell list per side instead of
`columnSquares([1,2,3])` and the derived monster columns. Keep the footprint-free search, the
column-widen fallback, and the `rng.shuffle` jitter over the band prefix. When `startBands` is
absent (blank battlefield, direct construction), fall back to the current column logic unchanged.
`TUNING.GRID.START_SEPARATION` still governs the open-cavern band spacing.

**Patterns to follow:** the existing `place(refs, cols, overrides)` closure in
`assignStartPositions`; the `partyStart` / `monsterStart` override path is untouched.

**Test scenarios:**
- On a chasm board, party tokens land left of the divide and monster tokens right, each side
  adjacent to a crossing.
- On a chokepoint board no token starts on a wall square.
- Existing "deterministic seed-based start placement" and seed-jitter tests still pass (open
  cavern path unchanged).
- A `blankBattlefield()` encounter with no `startBands` places exactly as before.

**Verification:** `gridEncounter.test.ts` green; a fixed-seed chasm layout produces a stable,
side-correct placement.

---

### U6. Balance re-fit for the structural layer (hazards disabled)

**Goal:** R17, R18 — sim back in band with structural archetypes live and the hazard overlay off.

**Requirements:** R17, R18. **Dependencies:** U4, U5.

**Files:**
- `src/game/config/tuning.ts` (`MONSTER_DAMAGE_SCALE`; add the hazard toggle per KTD3, e.g.
  `BOARD: { HAZARDS_ENABLED: true }`, and have `makeBattlefield` read it when `opts.hazards` is
  unset)
- `tests/playthrough.sim.test.ts` (re-run; assertions unchanged)

**Approach:** Land the toggle defaulting to hazards **on**, but for this unit run the 24-seed sim
with hazards forced off (toggle or `opts.hazards: false` in `simRun`'s battlefield construction if
needed) to isolate the structural delta. Denser boards slow the auto-player's straight-line
advance and make chokepoints favour the party; observe the win-rate shift and adjust
`MONSTER_DAMAGE_SCALE` to bring naive play back to ~0.65 within [0.55, 0.78], TPKs ≥ floor 4,
median win level 15–20. Update the `MONSTER_DAMAGE_SCALE` doc comment with the new history line.

**Execution note:** Measurement plus a constant change — no new behavior in this unit.

**Test scenarios:** `Test expectation: none` for new behavior. Verification is that
`tests/playthrough.sim.test.ts` passes all five existing assertions with the re-fit value.

**Verification:** `npx vitest run tests/playthrough.sim.test.ts` green; `MONSTER_DAMAGE_SCALE`
comment updated.

---

### U7. Hazard model: typed catalog, overlay placement, `Battlefield` wiring

**Goal:** R1 (second pass), R8–R12 — a fixed typed hazard set plus the overlay pass.

**Requirements:** R1, R8, R9, R10, R11, R12. **Dependencies:** U4.

**Files:**
- `src/game/combat/hazards.ts` (new: `HazardKind = 'emberVent' | 'spikePit' | 'briar' | 'noxiousGas'`;
  `HAZARDS: Record<HazardKind, { onEnter?; onTurnStart?; damageByAct?: [string,string,string];
  save?: { ability; effect; dcByAct: [number,number,number] }; countsAsDifficult?: boolean }>` —
  **data only, no resolution here**)
- `src/game/combat/battlefield.ts` (`Battlefield += hazards?: Array<{ squares: Coord[]; kind:
  HazardKind; act: 1 | 2 | 3 }>` — `act` captured at generation time from `EncounterFeatures.act`
  so resolution needs no party-level accessor; the hazard-overlay pass in `makeBattlefield`, gated
  on the effective `hazards` flag)
- `src/game/combat/battlefieldArchetypes.ts` (per-archetype `hazardAffinity: HazardKind[]`)
- `tests/game/hazards.test.ts` (new)

Pack hazard preferences arrive via the `makeBattlefield` `opts` (`hazardRequest` / `hazardForbid`,
KTD5) — no `encounterBuilder` path.

**Approach:** Overlay runs after `stampWithConnectivity` and the ranged-belt modifier, using
`new Seed(\`${seed}:hazards\`)` (KTD8). Budget by tier: `combat` 0–1, `elite` 1–2, `boss` 2–3.
Kind pool = archetype `hazardAffinity` ∪ `hazardRequest`, minus `hazardForbid`. Place small
clusters (1–3 squares) outside both `startBands` and, for chasm, off the sole crossing; briar
squares also set `terrain = 'difficult'`. Each placed hazard element stores `act` (from
`EncounterFeatures.act`); `resolveHazard` (U8) reads `HAZARDS[kind].damageByAct[act - 1]` (R9) and
`HAZARDS[kind].save.dcByAct[act - 1]`. Starting save DCs: 12 / 13 / 14 by act, tuned against the
sim in U10 alongside `damageByAct`.

**Patterns to follow:** the difficult-patch placement loop in `makeBattlefield`; `EncounterFeatures.act` from U1.

**Test scenarios:**
- Hazard squares never fall inside `startBands.party` or `startBands.monsters`.
- A chasm board's sole crossing has no hazard square.
- `hazardForbid: ['emberVent']` yields no ember vent even when the archetype's affinity lists it;
  `hazardRequest: ['noxiousGas']` places one even if affinity does not.
- A `combat`/open-cavern board can generate with zero hazards; an `elite` board generates ≥1.
- Ember-vent damage for act 2 equals `damageByAct[1]`; a placed spike pit on an act-2 board
  stores `act: 2`, so `resolveHazard` later reads `dcByAct[1]` (13).
- With the toggle off (`opts.hazards: false`), `Battlefield.hazards` is empty/undefined.
- Determinism: fixed seed + features → identical `hazards` array.

**Verification:** `hazards.ts` catalog typechecks; overlay covered across a seed sweep; no hazard
in a band across the sweep.

---

### U8. Hazard resolution in the turn loop

**Goal:** R13, R14 — resolve on enter (per square, mid-move, interleaved with OAs) and on turn
start; monsters affected identically.

**Requirements:** R13, R14. **Dependencies:** U7.

**Files:**
- `src/game/combat/GridEncounter.ts` (`move()` return contract change per KTD2:
  `entered: Array<{ sq: Coord; provokedBy: string[] }>` — the ordered squares stepped into, each
  tagged with the enemies whose reach the mover exits *at that step*; `provokedBy` is relocated
  from the whole-move return into these entries. Also `hazardAt(c): { kind: HazardKind; act: 1 | 2
  | 3 } | null` reading `battlefield.hazards`)
- `src/game/combat/CombatSession.ts` (`moveTo` handler and `runMonsterTurn` close-in: loop
  `mv.entered` — resolve the square's hazard, then `resolveOpportunity(actorId, entry.provokedBy)`,
  then a downed/`isOver` guard that truncates the walk; `beginTurn` for PCs and the top of
  `runMonsterTurn` for monsters: resolve `onTurnStart` if the actor's square is a hazard)
- `src/game/combat/hazards.ts` (`resolveHazard(enc, actorId, hazard: { kind; act }, phase, log)` —
  reads `HAZARDS[hazard.kind]`, applies damage via `takeDamage` using
  `damageByAct[hazard.act - 1]`, saves via `targetSave` with `save.dcByAct[hazard.act - 1]`,
  conditions via `applyCondition`)
- `tests/game/hazards.test.ts`, `tests/game/combatSession.test.ts`, `tests/game/gridEncounter.test.ts`
  (update `mv.provokedBy` assertions to read `mv.entered[i].provokedBy`)

**Approach:** `GridEncounter.move` already iterates `path` and already computes provokers from the
`from`/`to` anchors — extend that walk to record, per entered square, the enemies whose threatened
ring the mover *leaves at that square*, and return the ordered `entered` list (KTD2 — this
replaces the whole-move `provokedBy`, so the two `CombatSession` call sites and the affected test
assertions move with it). In `CombatSession`, replace the single
`resolveOpportunity(actorId, mv.provokedBy)` call with a loop over `mv.entered`:
`resolveHazard(enc, actorId, haz, 'onEnter', log)` for `hazardAt(entry.sq)`, then
`resolveOpportunity(actorId, entry.provokedBy)`, then a downed/`isOver` guard that stops the walk.
`feetLeft` accounting is unchanged (already computed from the clipped `path`). Start-of-turn:
`resolveHazard(..., 'onTurnStart')` before the actor acts.

Spike-pit `onEnter` failure → `applyCondition(actorId, 'Prone')` + damage, no position change
(R8). Noxious-gas `onEnter` failure applies `Poisoned` tagged with its hazard kind (a
`Condition.source` or a session-side set keyed by actor); "until leaving" is enforced by a sweep
after every move and at start of turn — for each actor holding a hazard-tagged condition, clear it
when the actor's square is not a matching hazard (R8; the engine's `tickConditions` never removes
a location-tied condition on its own). Reuse `save` / `condition` / `downed` / `defeated` events —
no new `CombatEvent` kind; the `effect` string carries the hazard name.

**Patterns to follow:** `resolveOpportunity` loop and the `moveTo` handler in `CombatSession.ts`;
`applyCondition` / `targetSave` in `src/game/combat/spellDamage.ts` and `resolveSpell.ts`;
`Monster.savingThrow` / `Character` save handling for resistance.

**Test scenarios:**
- Covers AE4. A straight 4-square move whose middle two squares are ember vents applies the
  on-enter fire effect twice, once per square.
- Covers AE5. A PC that entered noxious gas last turn and stays there rolls the Constitution save
  again at the start of this turn.
- A PC that failed the noxious-gas save and then walks off the gas square has `Poisoned` cleared
  by the post-move sweep; a PC that stays on it keeps `Poisoned`.
- Spike-pit / noxious-gas saves use `save.dcByAct[act - 1]` for the square's stored `act` (act 1
  board → DC 12).
- Covers AE7. A failed spike-pit save knocks the mover Prone, deals act-scaled damage, and leaves
  it on the pit square; a poison-resistant PC entering gas still rolls the save and takes reduced
  or no effect via existing resistance handling.
- A pass-through move that does not stop on a hazard square triggers its on-enter effect exactly
  once.
- A monster stepping through a briar square takes 1 damage and pays the difficult-terrain move
  cost.
- A hazard hit that drops the mover to 0 HP mid-path halts the remaining movement and the
  post-square OA loop for subsequent squares.
- Regression: `combatSession.test.ts` / `gridEncounter.test.ts` cases that asserted
  `mv.provokedBy` now assert the equivalent `mv.entered[i].provokedBy`, and OA behaviour is
  unchanged for a straight move with no hazards.

**Verification:** `npx vitest run tests/game/hazards.test.ts tests/game/combatSession.test.ts
tests/game/gridEncounter.test.ts` green; typecheck clean.

---

### U9. Hazard rendering in `CombatView`

**Goal:** R15 — hazard squares visually distinct at 35px, reusing the terrain-glyph system.

**Requirements:** R15. **Dependencies:** U7, U8.

**Files:**
- `src/game/state/GameStateManager.ts` (`combatView()` battlefield DTO `+= hazards: Array<{ index:
  number; kind: string }>`, built from `bf.hazards` via the same `y*width+x` flatten)
- `src/ui/screens/RunScreen.tsx` (`CombatView`: `hazardMap` from `bf.hazards`; terrain-class
  precedence `wall > hazard > difficult > cover > open`, with briar as the one exception (below);
  tile background + glyph + `title`)
- `src/ui/art/TerrainGlyph.tsx` (extend `TerrainGlyphKind`, `PATHS`, `LABELS` with **one distinct
  glyph per hazard kind** — four new glyphs (ember vent, spike pit, briar, noxious gas). Tint only
  reinforces the glyph; it is not the sole differentiator.)
- `public/styles.css` (hazard tile tint tokens if not done inline)
- `tests/ui/combatView.test.ts` (new or extend) — DTO-level assertion

**Approach:** Mirror the existing wall/difficult/cover tile path in `CombatView`. Each hazard kind
gets its own glyph so the square is legible even when `CombatView` overrides the tile background —
which it already does for a square in a spell-AoE zone (`inZone`) or the reachable-move set, i.e.
exactly when a player is planning a move through the hazard, so tint alone would vanish there.
Tint is secondary reinforcement (ember warm, gas sickly green, spike hard grey, briar earthen).
**Briar exception:** briar sets `terrain = 'difficult'`, so its tile renders the `difficult`
glyph plus the briar tint rather than being fully masked by the hazard class — the
double-movement-cost affordance stays visible. Add `hazardLabel(kind)` for the tooltip. Keep
hazard tiles enterable (they are terrain, not walls) — only the glyph/tint changes, not the
click/move handlers.

**Patterns to follow:** the `terrain` const + `TerrainGlyph` block in `CombatView`
(`RunScreen.tsx` around the tile map); `terrainLabel` in `TerrainGlyph.tsx`.

**Test scenarios:**
- `combatView()` for an encounter whose board has an ember vent at `(x, y)` emits
  `{ index: y*width + x, kind: 'emberVent' }` in `battlefield.hazards`.
- A board with no hazards emits an empty `hazards` array.
- Existing `tests/ui/pointerAim.test.ts` and any terrain-rendering test remain green (no change to
  `pxToCell` / `snapToToken` / token geometry).

**Verification:** `combatView` DTO test green; manual `/run` shows each hazard family as a
distinct, readable tile at 35px; `npm run typecheck` clean.

---

### U10. Balance re-fit with hazards enabled + headless combo coverage

**Goal:** R16, R17 — auto-player resolves on every archetype × hazard combo, headless and
deterministic; final `MONSTER_DAMAGE_SCALE` re-fit with hazards on.

**Requirements:** R16, R17. **Dependencies:** U8, U9, U6.

**Files:**
- `src/game/config/tuning.ts` (final `MONSTER_DAMAGE_SCALE`; hazard `damageByAct` dice if tuning
  moves them)
- `tests/playthrough.sim.test.ts` (re-run; assertions unchanged)
- `tests/game/battlefieldGeneration.test.ts` (new — headless fuzz)

**Approach:** With hazards on by default, run the 24-seed sim and re-fit `MONSTER_DAMAGE_SCALE` to
hold [0.55, 0.78], TPKs ≥ floor 4, median win level 15–20. Add a headless test that, for each
archetype × {no hazard, each hazard kind}, builds a `CombatSession` via the combat-scenario
helper and asserts `runToEnd()` reaches a terminal state within the step cap — this guards the
chokepoint-stall risk (R5) and R16. Assert two seeds produce identical boards and identical run
outcomes (determinism).

**Execution note:** The re-fit is measurement plus a constant; the headless fuzz test is the
behavioral deliverable.

**Test scenarios:**
- Covers AE3. On a chokepoint board, `runToEnd()` reaches victory or defeat with no infinite loop
  even when some monsters cannot reach a PC for several rounds.
- Every archetype × hazard-kind combination resolves to a terminal state under the step cap.
- Identical seed + party → identical `Battlefield` (layer arrays + `hazards`) and identical
  `RunResult` outcome.
- `tests/playthrough.sim.test.ts` passes all five existing assertions with hazards enabled.

**Verification:** `npx vitest run tests/playthrough.sim.test.ts tests/game/battlefieldGeneration.test.ts`
green; full `npm run test:run` green; `npm run typecheck` clean.

---

## System-Wide Impact

- **`makeBattlefield` signature** — two internal callers in `src/game/state/GameStateManager.ts`
  updated (KTD5); `blankBattlefield()` users (test helpers `tests/helpers/combatScenario.ts`) are
  unaffected.
- **`Battlefield` shape** — gains optional `hazards?` and `startBands?`. Combat is not persisted
  mid-fight (the run save reconstructs encounters; no `Battlefield` `toJSON`/`fromJSON` exists —
  verified by grep, treat as an assumption to reconfirm in U7), so no save-format migration.
- **`GridEncounter.move()` return** — contract change (KTD2): whole-move `provokedBy` is relocated
  into `entered: Array<{ sq, provokedBy }>`. The two `CombatSession` call sites (`moveTo`,
  `runMonsterTurn`) and the `mv.provokedBy` assertions in `tests/game/gridEncounter.test.ts` and
  `tests/game/combatSession.test.ts` are updated with it.
- **`combatView()` DTO** — additive `battlefield.hazards`; the sole consumer is `CombatView`.
- **Balance** — two `MONSTER_DAMAGE_SCALE` re-fits (U6 structure, U10 hazards), each gated by
  `tests/playthrough.sim.test.ts`.
- **Boss rooms** — the hardcoded two-pillar layout is removed; boss boards now vary by seed.

---

## Risks & Mitigations

- **Chokepoint stall despite ≥2-wide gaps.** Monsters with `feetLeft = 0` could still leave back
  ranks unable to engage. Mitigation: U2/U4 place monster deployment adjacent to a crossing; U10's
  headless fuzz asserts `runToEnd()` terminates on every archetype.
- **Balance thrash across the two re-fits.** Mitigation: the KTD3 toggle isolates the structural
  and hazard deltas; `tests/playthrough.sim.test.ts` is the gate for both.
- **A 4th terrain class illegible at 35px.** Mitigation: one distinct glyph per hazard kind
  (U9), legible even when the tile background is overridden by an AoE-zone or reachable-move
  highlight; tint is secondary; DTO test + manual `/run` check.
- **`move()` contract change ripples wider than expected.** Relocating `provokedBy` into `entered`
  touches both `CombatSession` movement paths and two test files. Mitigation: U8 lists the exact
  call sites and asserts OA behaviour is unchanged for a straight no-hazard move.
- **Non-determinism in the sim.** Hazard placement RNG must be a sub-seed of the encounter seed
  (KTD8); U10 asserts seed-stable boards and outcomes.
- **Walled boards breaking pathfinding.** Mitigation: U3 flood-fill guarantee with re-roll and
  open-cavern fallback; `stepToward`'s existing stall fallback is the runtime backstop.

---

## Scope Boundaries

### Deferred for later (origin)

- Persistent, concentration-owned spell zones (Grease, Web, Spike Growth, Wall of Fire).
- A per-turn monster movement budget and smarter monster targeting/repositioning.
- Pre-combat deployment — the player placing their own tokens before initiative.
- Shoving or pushing enemies into hazard squares.
- Ruin and ritual-circle structural archetypes.
- A map-node telegraph marking a room as hazardous before entry.
- Elevation / high ground (`Battlefield.elevation` stays inert).

### Outside this feature's identity (origin)

- Destructible or interactive terrain (cuttable bridges, levers, movable cover).
- Per-square lighting or vision.
- Changing the plain-Chebyshev diagonal movement rule.

### Deferred to Follow-Up Work (plan-local)

- Tuning archetype selection weights and per-act hazard dice beyond the sim-passing starting
  values chosen in U4/U7.
- Declarative archetype templates (KTD1 keeps imperative `stamp` functions for now).
- A 5th+ structural archetype.

---

## Open Questions (deferred to implementation)

- Exact archetype selection weights and feature thresholds (`rangedFraction` cutoff, "numerous
  pack" count) — U4 sets starting values, tuned against the sim in U6/U10.
- Per-act hazard damage dice (e.g. ember vent `1d6 / 2d6 / 3d6` by act) and save DCs (starting
  `12 / 13 / 14`) — U7 sets starting values, tuned in U10.
- Confirm `Battlefield` is never serialized (no save-format impact) — U7 (grep already shows no
  `toJSON`/`fromJSON`).
- The exact glyph line-work and tint per hazard kind — U9 (four glyphs are committed; only the
  drawing is polish).
- Whether `battlefieldConnectivity` stays its own module or folds into `battlefieldArchetypes.ts`
  — implementer's call based on size.

---

## Sources & Research

- `src/game/combat/battlefield.ts` — `makeBattlefield`, `Battlefield`, `Zone`, `zonesAt`,
  `entryCostFt`, `blankBattlefield`; module doc on deferred obstacle density.
- `src/game/combat/grid.ts` — `lineOfSight`, `coverBetween`, `reachable` / `pathTo` /
  `stepToward` (honor `entryCostFt`), `neighbors8`, `inBounds`, `flanking`.
- `src/game/combat/GridEncounter.ts` — `assignStartPositions` (bands from `columnSquares` +
  `START_SEPARATION`), `move()` returning `{ from, to, provokedBy }`, `moveOptsFor`, `zonesAt`.
- `src/game/combat/CombatSession.ts` — `moveTo` handler, `resolveOpportunity`, `runMonsterTurn`
  close-in step, `beginTurn` (monster `feetLeft = 0`), `onRoundStart`, `endTurn`.
- `src/game/combat/Monster.ts` — `footprint`, `attackProfiles()` (`ranged` flag), `cr`,
  `savingThrow`.
- `src/game/combat/events.ts` — `CombatEvent` union (`save`, `condition`, `downed`, `defeated`
  reused for hazards).
- `src/game/dungeon/encounterBuilder.ts` — `buildEncounter` returns `BuiltEncounter { monsters,
  achievedDifficulty, ... }` before `makeBattlefield` is called.
- `src/game/state/GameStateManager.ts` — `makeBattlefield` call sites (~L1381 room entry, ~L2609
  `startCombat` variant); `combatView()` battlefield DTO (`walls` / `difficult` / `halfCover`
  index arrays, ~L886).
- `src/ui/screens/RunScreen.tsx` — `CombatView` tile rendering, terrain class precedence,
  `TerrainGlyph` usage.
- `src/ui/art/TerrainGlyph.tsx` — `TerrainGlyphKind`, `PATHS`, `LABELS`, `terrainLabel`.
- `src/game/config/tuning.ts` — `MONSTER_DAMAGE_SCALE` (1.15), `GRID.START_SEPARATION` (6),
  `DIFFICULTY_RAMP` act thirds.
- `tests/playthrough.sim.test.ts` — 24-seed [0.55, 0.78] naive win-rate band; `tests/helpers/simRun.ts`,
  `tests/helpers/combatScenario.ts` (`scenario`, `goblins`, `MonsterSpec`).
- `docs/plans/2026-09-05-001-grid-combat-wiring-fixes.md` — "Not in scope": `Zone` per-turn hooks
  and `elevation` deliberately inert, no walls beyond the boss pillars.
- `docs/core-gameplay-design.md` — names the tactical-depth phase as the next combat step.
- Origin: `docs/brainstorms/2026-09-07-combat-board-archetypes-and-hazards-requirements.md`.
