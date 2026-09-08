---
title: "feat: Combat tactical overlay — movement path, OA telegraph, threat range"
date: 2026-09-07
type: feat
status: ready
origin: docs/brainstorms/2026-09-07-combat-tactical-overlay-requirements.md
depth: deep
---

# feat: Combat tactical overlay — movement path, OA telegraph, threat range

## Summary

Add a readability layer to the combat grid so a 5e player can *see* what the engine already
knows: while the active PC aims a move, the hovered destination draws its real Dijkstra path with
a running feet cost and marks each step that would provoke an opportunity attack; hovering a
standing enemy washes every square that enemy could reach and strike next turn.

The work splits in two. **Phase 1** ships the move-mode layer (path + cost + per-square /
per-step OA telegraph) and lands *both* new `combatView()` DTO carriers in one revision — the
per-reachable-square provoke/cost data (rendered now) and the per-enemy threat-range field
(rendered in Phase 2). **Phase 2** wires the threat-wash renderer against the field that already
exists.

No combat, AI, movement, or balance change. The only engine-side additions are a behavior-neutral
refactor of `GridEncounter.move()` (extracting its provoke math into a pure helper) and read-only
fields on the DTO. `RunScreen` stays a pure renderer and gains no new import from
`src/game/combat/` beyond types.

---

## Problem Frame

Combat runs on a real 2D square grid. The engine computes reachable squares, Dijkstra paths that
honor difficult terrain, attack reach, and exactly which enemies a given move provokes
(`GridEncounter.move()` returns `entered: Array<{ sq, provokedBy }>`). The player sees almost none
of it:

- `CombatView` (`src/ui/screens/RunScreen.tsx`) renders `moveChoice.reachable` as one flat
  `reachSet` highlight — no path, no cost, no provoke cue. A move is a blind click; the player
  learns the cost and the OA from the combat log *after* committing.
- The only enemy-threat signal is a small intent badge on the token (`combat.intents` /
  `MonsterIntent`). There is no spatial "where can that thing hit me" layer.

This is the readability gap the grid migration was meant to close. Surfacing reach, path cost, and
provoking movement turns moving from a guess into a real tactical choice and directly serves the
"if you know 5e, you already know how to play" promise (`docs/positioning.md`).

The engine primitives are all present and were verified this session:
`GridEncounter.reachableSquares(id, budgetFt, { dashed })` (returns `ReachEntry { pos, costFt,
path }`), `pathBetween`, `moveBudgetFt`, `lineOfSightPos`, `move()` with per-square provokers,
`CombatSession.intents()`, and the private `CombatSession.threatCellsOf` (1 square / 2 for Reach).

---

## Requirements

Carried from the origin document (`docs/brainstorms/2026-09-07-combat-tactical-overlay-requirements.md`).
IDs are preserved so downstream traceability stays anchored.

### Phase 1 — move-mode layer

| ID | Requirement | Advanced by |
|----|-------------|-------------|
| R1 | In move-mode, pointer over a reachable square draws the actual PC→square path (`pathBetween` / what `move()` would walk). | U2, U10 |
| R2 | The hovered square shows running movement cost in feet, difficult terrain counting double. | U2, U10 |
| R3 | Every reachable square is tinted by whether its shortest path provokes an OA — one "safe" treatment, one distinct "provoke" warning. | U1, U2, U9 |
| R4 | The hovered path's own steps carry the same safe/provoke distinction along their length (where on the path the OA happens). | U1, U2, U10 |
| R5 | The reachable-square set stays visible as the "where can I go" boundary, refined by the R3 tint rather than replaced. | U9 |
| R6 | The move-mode layer shows only in move-mode and clears when the move resolves, is cancelled, or the turn advances (matches the existing `moving` state). | U10 |
| R7 | Dash doubles the reachable set and the layer reflects the dashed budget. | U2, U10 |
| R8 | `combatView()` gains, in Phase 1, both a read-only per-reachable-square OA-provoke/cost carrier (rendered now) and a read-only per-enemy threat-range field (rendered in Phase 2); `RunScreen` renders from these without calling the combat engine. | U2, U4, U7 |

### Phase 2 — enemy threat range

| ID | Requirement | Advanced by |
|----|-------------|-------------|
| R9 | Pointer-over a standing enemy washes every square it could strike next turn: the union of its walk-speed reachable set and its attack reach/range from those squares. Reach melee → 2-square ring; ranged → range + line of sight. | U5, U6, U12 |
| R10 | The threat wash shows for one enemy at a time (the hovered token) and clears when the pointer leaves it. | U12 |
| R11 | Threat wash and move-mode layer can be visible together; their tints stay distinguishable where they overlap a square. | U8, U13 |
| R12 | The Phase-2 renderer wires against the per-enemy threat field added to the DTO in Phase 1; it is computed once per turn state and reused across renders. | U7, U12 |
| R13 | An incapacitated enemy (Stunned / Paralyzed / down) shows no threat wash, matching `intents()`. | U5, U12 |

### Key Flows (from origin)

- **F1 — Aiming a move (Phase 1).** PC's turn → player picks Move → pointer over the grid →
  reachable set highlights → pointer enters a reachable square → its path draws with the running
  cost at the head → each reachable square and each path step shows its safe/provoke tint →
  click to commit or Escape to cancel. Covers R1–R6.
- **F2 — Reading an enemy's threat (Phase 2).** PC's turn → pointer over an enemy token → that
  enemy's next-turn strike envelope washes the grid → pointer leaves → wash clears. If a move is
  being aimed, both overlays coexist. Covers R9, R10, R11, R13.

### Acceptance Examples (from origin)

| ID | Example | Enforced in |
|----|---------|-------------|
| AE1 | A path crossing two difficult squares to a tile 4 away reports 30 ft, not 20 ft. | U2 tests / U11 (browser) |
| AE2 | PC adjacent to an enemy hovers a square two tiles away across open ground: the path's first step (leaving reach) shows the provoke tint; later steps show safe. | U1 / U2 tests |
| AE3 | After the PC takes Disengage, no reachable square and no path step shows the provoke tint. | U1 / U2 tests |
| AE4 | The overlay is gone the instant the move resolves; it does not linger into the next combatant's turn. | U10 tests / U11 (browser) |
| AE5 | Hovering a 30-ft-speed, 5-ft-reach monster washes squares up to 7 tiles away (6 move + 1 strike); a Reach weapon washes 8. | U5 tests / U12 (render) |
| AE6 | Hovering a monster whose only attack is ranged washes its line-of-sight range footprint, not a movement ring. | U6 tests / U12 (render) |
| AE7 | A square that is both a provoking move step and inside the hovered enemy's threat wash is readable as both — neither tint fully hides the other. | U8 / U13 tests |

### Success Criteria (from origin)

- A player can answer "what does this move cost and does it provoke" without moving and reading the log.
- The board does not read as cluttered at ~10 tokens; tokens and the reachable boundary stay findable.
- No numeric hit-chance or damage-forecast text appears anywhere in the overlay.
- No perceptible hover input lag at encounter scale — per-square and per-enemy computations are
  memoized per turn state, not recomputed per render.
- `RunScreen` gains no new import from `src/game/combat/` beyond types.

---

## Key Technical Decisions

### KTD1 — Extract `move()`'s provoke math into a pure `GridEncounter` helper

`GridEncounter.move()` computes, per square entered, which enemies' reach the mover leaves (the
OA) — but only as a side effect of mutating `slot.pos` square by square. The telegraph needs the
same answer for a *hypothetical* path without committing it.

Add a pure method — `provokedAlong(id, path, opts?: { disengaged?: boolean; threatCellsOf?:
(enemyId: string) => number }): Array<{ sq: Coord; provokedBy: string[] }>` — that runs the
existing gap-to-footprint / `threatOf` / incapacitated filter over `path` without touching
`slot.pos`. Refactor `move()` to call it, forwarding its own `opts.threatCellsOf`, then just walk
the committed positions. Behavior-neutral: `move()`'s returned `entered` array is byte-identical;
only the internal factoring changes. This keeps one code path for "does this step provoke" instead
of a parallel reimplementation that could drift.

**The `threatCellsOf` callback is required, not optional in practice.** `GridEncounter` has no
knowledge of weapon reach — `move()` only knows a Reach weapon or a 10-ft-reach monster threatens
the 2-square ring because `CombatSession.walkMove` passes `threatCellsOf: (eid) =>
this.threatCellsOf(eid)` into it. Every read path (`move()` and the DTO builder) must thread the
same callback or Reach threats silently collapse to `threatOf = 1`. `CombatSession.threatCellsOf`
is promoted from `private` for this (also needed by U5's threat envelope).

*Rejected:* a UI-callable `enc.willProvoke(...)` query. The origin decision is that `RunScreen`
does not call into the engine at all — the data rides the DTO (see origin: KTD "Overlay data is
computed engine-side").

### KTD2 — Enrich the existing `move` choice's `reachable`, not a parallel DTO field

`CombatSession.choices()` already emits `{ kind: 'move'; reachable: Coord[]; feetLeft }`, and
`CombatView` already reads `moveChoice.reachable`. Widen each entry to
`{ pos: Coord; costFt: number; path: Coord[]; provokes: boolean; provokeSteps: number[] }`:

- `costFt`, `path` — straight from the `ReachEntry` that `reachableSquares` already returns (R1, R2).
- `provokes` — `provokedAlong(actorId, entry.path, { disengaged, threatCellsOf: (eid) =>
  this.threatCellsOf(eid) })` is non-empty (R3). The `threatCellsOf` arg is mandatory so a
  polearm PC / 10-ft-reach monster telegraphs the same 2-square ring the real OA uses.
- `provokeSteps` — indices into `path` where a provoke occurs, so the UI can tint the hovered
  path step by step (R4) without re-deriving anything.

This threads through `combatView()` for free (it returns `this.combat.choices()` verbatim). The
cost: `reachable`'s element type is referenced by `suggest()` / `moveTowardChoice` and existing
tests; those call sites read `.pos` and must be updated to the new shape (mechanical).

*Rejected:* a new `battlefield`-parallel `moveOverlay` field. It would duplicate the reachable
set already on the choice and force the UI to correlate two arrays by coordinate.

### KTD3 — Per-enemy threat field: flat index arrays, one per standing enemy

Add `threats: Array<{ id: string; squares: number[] }>` to the `combatView()` DTO (sibling of
`intents`). Each `squares` entry is a `y * width + x` flat index, matching the existing
`battlefield.walls` / `difficult` / `hazards` convention the UI already unpacks into `Set`s.

**Flatten ownership:** the `CombatSession` method returns `Coord[]` per enemy
(`threatEnvelopes(): Array<{ id: string; squares: Coord[] }>`) — `CombatSession` has no
`battlefield.width` in scope for a clean flatten. `combatView()` does the `Coord → y*width+x`
conversion, exactly as it already does for `hazards` (line ~895). Only the DTO layer knows the
flat-index convention.

Per enemy, the envelope is the **theoretical full-walk-speed** move-then-strike set (origin
decision: "Threat wash is the theoretical danger zone" — like XCOM's red zone, correct even if
monster AI gets smarter later):

- **Melee:** `reachableSquares(id, moveBudgetFt(id))` — note `moveBudgetFt` returns the monster's
  full walk speed, not `turn.feetLeft` — then dilate every reachable square (and the enemy's
  current footprint) by `threatCellsOf(id)` Chebyshev squares (1, or 2 for a 10-ft reach).
- **Ranged-only:** every square within the profile's `rangeFeet[1]` (long range) of the enemy's
  footprint that also has `lineOfSightPos` to it — no movement ring (AE6).
- **Mixed profiles:** union of the melee and ranged envelopes.
- **Incapacitated / down:** omitted entirely (R13). Mirror `intents()`'s *actual* predicate —
  its inline filter is `mon.isDown() || mon.hasCondition('Stunned') || mon.hasCondition('Paralyzed')`,
  **not** `Monster.isIncapacitated()` (which also matches Incapacitated / Unconscious / Petrified).
  Use the same three-part inline check so the threat wash and the intent badge appear and
  disappear together. If a broader predicate is wanted later, change both call sites at once.

### KTD4 — Overlay decisions are pure functions exported from `RunScreen`, tested without rendering

`RunScreen.tsx` already exports `groupByAction`, `pxToCell`, `snapToToken`, `tokenCenterPx` as
pure helpers pinned by `tests/ui/*.test.ts` without mounting `CombatView`. Follow that pattern:
the tint-precedence resolver (safe vs. provoke vs. threat vs. existing wall/hazard/difficult) and
the "which path/steps to draw for the hovered cell" selector become exported pure functions.
`CombatView` wiring (pointer state, hover cell) stays thin and is covered by light render tests.
The tint-precedence resolver (`tintForCell`) is consumed by both the move-mode renderer (U9, U10)
and the threat-wash renderer (U12, U13) and clearly earns an exported seam; the hovered-path/steps
lookup has one call site — extract it too for testability in line with the existing pattern, but
inlining it in `CombatView` is an acceptable alternative if the export surface feels heavy. Both
helpers are defined and unit-tested in U8 before any renderer wiring.

### KTD5 — No numeric forecasts

No to-hit %, no damage prediction on the overlay (origin decision; a to-hit preview was
explicitly rejected in the ideation pass — see origin: Sources, ideation R1). The running feet
cost is the only number the overlay introduces; the existing intent badge already carries a
damage *range*.

---

## High-Level Technical Design

Data flow — everything the overlay needs is computed engine-side and rides the existing
per-snapshot DTO rebuild:

```mermaid
flowchart LR
  subgraph engine["src/game/combat/ (compute)"]
    RS["reachableSquares()\nReachEntry{pos,costFt,path}"]
    PA["provokedAlong(id, path, {disengaged, threatCellsOf})\n(pure — extracted from move())"]
    TE["threat envelope\nreachableSquares(id, moveBudgetFt) ∪ strike reach\n· LoS for ranged · skip incapacitated"]
  end
  subgraph dto["combatView() DTO (read-only)"]
    MC["move choice.reachable[]\n{pos,costFt,path,provokes,provokeSteps}"]
    TH["threats[]\n{id, squares:number[]}"]
  end
  subgraph ui["RunScreen.tsx CombatView (pure renderer)"]
    P1["Phase 1: move-mode layer\npath draw · cost label · per-square + per-step tint"]
    P2["Phase 2: threat wash\nhovered enemy · coexists with move layer"]
  end
  RS --> MC
  PA --> MC
  TE --> TH
  MC --> P1
  TH --> P2
```

Directional guidance, not an implementation spec. `move()` keeps its exact external contract;
`provokedAlong` is the shared internal.

---

## Phased Delivery

Units are sliced small — each is a single-commit change scoped so an implementer (or a subagent
with a fresh context window) can finish it in roughly 50–75k tokens of work: one or two source
files, one test file, one scoped test run. Group boundaries:

- **Phase 1A — engine: provoke data on the move choice** (U1–U4). No UI change.
- **Phase 1B — engine: threat envelope on the DTO** (U5–U7). No UI change. Independent of 1A.
- **Phase 1C — UI: move-mode layer** (U8–U11). Depends on 1A.
- **Phase 2 — UI: threat wash** (U12–U13). Depends on 1B and 1C.

The deep KTD rationale lives in Key Technical Decisions above; units cite it rather than repeat
it. Balance-sim and `tsc --noEmit` are run in the specific unit that owns the change most likely
to move them, not in every unit.

---

## Implementation Units

### Phase 1A — engine: provoke data on the move choice

### U1. Extract a pure `provokedAlong` helper in `GridEncounter`; refactor `move()`

**Goal:** A non-mutating `provokedAlong(id, path, opts?)` that returns the same per-square
provoker data `move()` produces, so a hypothetical path can be evaluated without committing it.
`move()` is refactored to call it — behavior-neutral.

**Requirements:** R3, R4 (data source); AE2, AE3. See KTD1.

**Dependencies:** none.

**Files:**
- `src/game/combat/GridEncounter.ts` — add `provokedAlong`; refactor `move()`'s per-step loop
  (~547–581) to call it.
- `src/game/combat/CombatSession.ts` — promote `threatCellsOf` from `private` to a public
  method (one-line visibility change; U2 and U5 need it).
- `tests/game/gridEncounter.test.ts` — new coverage.

**Approach:**
- Signature: `provokedAlong(id, path, { disengaged?, threatCellsOf? }): Array<{ sq: Coord;
  provokedBy: string[] }>`. `threatOf` inside is `max(1, threatCellsOf?.(e.id) ?? 1)` — identical
  to `move()` today. Must not assign `slot.pos`.
- `move()` calls `provokedAlong(id, path, { disengaged: opts?.disengaged, threatCellsOf:
  opts?.threatCellsOf })`, then walks `slot.pos` through the committed squares and invokes
  `onEnterSquare`, preserving the early-`'stop'` semantics and the `{ from, to, entered }` shape
  exactly.
- `disengaged` short-circuits to all-empty `provokedBy`. Large-mover footprint math unchanged
  (`gapToFootprint` already handles `n×n`).

**Technical design (directional):**

```
provokedAlong(id, path, { disengaged, threatCellsOf } = {}):
  if disengaged: return path[1..].map(sq => ({ sq, provokedBy: [] }))
  foes = enemiesOf(id).filter(not incapacitated)
  threatOf = e => max(1, threatCellsOf?.(e.id) ?? 1)
  for i in 1..path.length-1:
    prev, cur = path[i-1], path[i]
    provokedBy = foes.filter(e =>
      gapToFootprint(e, prev) <= threatOf(e) && gapToFootprint(e, cur) > threatOf(e)
    ).map(e => e.id)
    emit { sq: cur, provokedBy }
```

**Patterns to follow:** the existing `move()` loop and `moveOptsFor` footprint helper in the
same file.

**Test scenarios:**
- Covers AE2. Mover adjacent to one enemy, path straight away across open ground: exactly the
  first step (leaving reach) carries the enemy id; later steps `provokedBy: []`.
- Covers AE3. Same geometry, `{ disengaged: true }`: every step `provokedBy: []`.
- Parity: for a handful of seeded paths, `provokedAlong(id, path, { threatCellsOf })` equals
  `move(id, path, { threatCellsOf })`'s `entered` (mapped to `{ sq, provokedBy }`). Run with and
  without a Reach enemy so the callback path is exercised.
- Reach enemy, `threatCellsOf` returns 2: with the callback the provoking step is the one
  crossing the 2-square ring; with no callback it falls back to the 1-square ring.
- Large mover (n = 2): a path where only one footprint cell crosses an enemy's ring still
  registers the provoke.
- Incapacitated enemy in reach: never a provoker.
- `move()` still halts on `onEnterSquare` → `'stop'`, leaving `slot.pos` on the last entered
  square.

**Verification:** `gridEncounter.test.ts` green; existing `move()` tests pass unchanged; `grep`
confirms the provoke closure exists in exactly one place.

---

### U2. Widen the `move` `CombatChoice` and build enriched entries in `choices()`

**Goal:** Each `reachable` entry carries `{ pos, costFt, path, provokes, provokeSteps }`,
computed when `choices()` builds the move option. This unit does **not** touch `suggest()`
readers or run the balance sim — U3 owns that.

**Requirements:** R1, R2, R3, R4, R7, R8 (move carrier); AE1, AE2, AE3. See KTD2.

**Dependencies:** U1.

**Files:**
- `src/game/combat/CombatSession.ts` — widen the `move` `CombatChoice` variant (line 73); update
  the `choices()` `reachable` construction (~422–428).
- `tests/game/combatSession.test.ts` — new coverage for the entry shape.

**Approach:**
- New element type: `{ pos: Coord; costFt: number; path: Coord[]; provokes: boolean;
  provokeSteps: number[] }`.
- In `choices()`, iterate `reachableSquares(actorId, this.turn.feetLeft)` **entries** (each
  `ReachEntry` has `costFt` and `path`). Per entry call `this.enc.provokedAlong(actorId,
  entry.path, { disengaged, threatCellsOf: (eid) => this.threatCellsOf(eid) })` where
  `disengaged = this.dodgers.has(\`disengage:${actorId}\`)` (same check `case 'moveTo'` uses at
  line 703). `provokes` = any step non-empty; `provokeSteps` = indices of non-empty steps.
- `feetLeft` stays on the choice.
- Expect `tsc --noEmit` to flag the `.pos` readers in `suggest()` / `moveTowardChoice` /
  `retreat` — leave them for U3 (or add a minimal local cast to keep this unit compiling and
  note it for U3).

**Patterns to follow:** the current `choices()` `reachable` construction; `ReachEntry` in
`src/game/combat/grid.ts`.

**Test scenarios:**
- Covers AE1. Two difficult squares on the shortest path to a tile 4 away → entry `costFt` is
  30, not 20.
- Covers R2. All-open terrain: `costFt` equals `5 × Chebyshev-steps` for a sample of entries.
- Covers R1. Each entry's `path` starts at the actor's square, ends at `pos`, equals
  `pathBetween(actorId, pos)`.
- Covers R3 / AE2. Actor adjacent to an enemy: entries whose shortest path leaves the ring have
  `provokes: true`; entries staying inside or never entering have `provokes: false`.
- Covers R4. For a provoking entry, `provokeSteps` are exactly the path indices where the ring
  is crossed.
- Covers AE3. After `disengage`, every entry `provokes: false`, `provokeSteps: []`.
- Covers R7. After `dash`, the reachable set roughly doubles; far entries carry the larger
  `costFt`.

**Verification:** `combatSession.test.ts` green for the new cases; the file compiles (with the
noted temporary shim if used).

---

### U3. Update `suggest()` / auto-play readers; run the balance sim

**Goal:** The non-UI `reachable` readers move to the new entry shape with identical logic, and
the balance regression guard confirms no behavior or meaningful perf change.

**Requirements:** R8 (no-regression guarantee). See KTD2 "Hot-path cost".

**Dependencies:** U2.

**Files:**
- `src/game/combat/CombatSession.ts` — `suggest()`, `moveTowardChoice`, `retreat`, and any other
  `reachable[].pos` reader: change field access, keep logic identical; remove any U2 temporary
  shim.
- `tests/game/combatSession.test.ts` — a `suggest()` regression case (advance-toward-nearest and
  retreat still return sane `moveTo`s).

**Approach:**
- `grep` for every `.reachable` / `reachable[` reader before editing.
- **Hot-path check:** `choices()` runs inside `suggest()`, which the auto-play loop calls
  multiple times per turn, and `suggest()` never reads `provokes` / `provokeSteps`. If the sim
  wall-clock is materially slower than baseline, apply the lazy-compute fallback from KTD2 —
  compute `provokes` / `provokeSteps` only in the `combatView()` DTO build (after `choices()`),
  or behind a `turnState`-keyed memo. `costFt` / `path` stay eager (free from `ReachEntry`).

**Patterns to follow:** existing `suggest()` structure; the `turnState`-keyed memo idea in U5.

**Test scenarios:**
- Regression: `suggest()` returns a sane `moveTo` for "advance toward nearest enemy" and
  "retreat" after the shape change.
- `tests/playthrough.sim.test.ts` win-rate band and progression assertions unchanged.

**Verification:** `combatSession.test.ts` green; `npx tsc --noEmit` clean; `npx vitest run
tests/playthrough.sim.test.ts` passes with the win-rate band intact and wall-clock not
materially above the pre-change baseline.

---

### U4. Surface the enriched `move` choice on the `combatView()` DTO

**Goal:** Confirm the widened `move` choice reaches `RunScreen` through the type system with no
`combatView()` change, and pin the shape with a DTO test.

**Requirements:** R8 (move carrier reaches the UI). See KTD2.

**Dependencies:** U2 (U3 not required — this is type/DTO surface only).

**Files:**
- `src/game/state/GameStateManager.ts` — verify `combatView()` returns `this.combat.choices()`
  verbatim and its return-type annotation does not re-declare the `move` choice shape (adjust
  only if it does).
- `tests/game/gsmCombatView.test.ts` — assert the enriched entries on the DTO.

**Approach:**
- `combatView()` should need no logic change. Confirm `src/ui/context/GameContext.tsx` derives
  `type CombatView = NonNullable<ReturnType<GameStateManager['combatView']>>` (no re-declared
  shape) so the widened fields propagate automatically.

**Test scenarios:**
- The `move` choice on `combatView()` exposes entries with all five fields (`pos`, `costFt`,
  `path`, `provokes`, `provokeSteps`), well-typed, every coord in board range.
- `path` on a sample entry is non-empty and ends at `pos`.

**Verification:** `gsmCombatView.test.ts` green; `npx tsc --noEmit` clean end-to-end (proves the
type reaches `RunScreen`).

---

### Phase 1B — engine: threat envelope on the DTO

### U5. `threatEnvelopes()` — melee branch

**Goal:** A public `CombatSession.threatEnvelopes(): Array<{ id: string; squares: Coord[] }>`
covering the melee case: full-walk-speed reachable set dilated by attack reach, per standing
enemy. Ranged/mixed come in U6.

**Requirements:** R9 (melee), R13; AE5. See KTD3.

**Dependencies:** U1 (`threatCellsOf` public).

**Files:**
- `src/game/combat/CombatSession.ts` — new method, melee branch + the standing-enemy filter.
- `tests/game/combatSession.test.ts` — melee coverage.

**Approach:**
- Standing filter mirrors `intents()`'s **actual** inline predicate: `mon.isDown() ||
  mon.hasCondition('Stunned') || mon.hasCondition('Paralyzed')` (not `Monster.isIncapacitated()`
  — see KTD3).
- `attackProfiles().length === 0` → empty `squares` (spellcaster / utility blocks).
- Melee: `reachableSquares(id, moveBudgetFt(id))` (full walk speed) ∪ the enemy's own footprint,
  each dilated by `threatCellsOf(id)` Chebyshev squares, minus walls / off-board. De-dup per
  enemy; return `Coord[]`.

**Patterns to follow:** `intents()` per-monster loop and its filter; `threatCellsOf` at ~1207.

**Test scenarios:**
- Covers AE5. 30-ft speed, 5-ft reach, open board → `squares` reaches Chebyshev 7 (6 move + 1
  strike), not 8; a 10-ft-reach sibling reaches 8.
- Covers R13. Stunned / Paralyzed / downed enemy → no entry. Same enemy set that `intents()`
  emits for also gets a threat entry (filters agree).
- `attackProfiles().length === 0` standing monster → entry with empty `squares` (no phantom
  ring).
- Walls / off-board never appear in `squares`.
- Large (n = 2): dilation runs from every footprint cell, not just the anchor.
- Two standing enemies → two entries; overlap is fine (no merge).

**Verification:** `combatSession.test.ts` green; `tsc --noEmit` clean.

---

### U6. `threatEnvelopes()` — ranged and mixed branches

**Goal:** Extend `threatEnvelopes()` to the ranged-only and mixed-profile cases.

**Requirements:** R9 (ranged / mixed); AE6. See KTD3.

**Dependencies:** U5.

**Files:**
- `src/game/combat/CombatSession.ts` — ranged + mixed branches.
- `tests/game/combatSession.test.ts` — ranged / mixed coverage.

**Approach:**
- **Ranged** (`attackProfiles().some(p => p.ranged)` and no *usable melee*, where usable melee =
  `attackProfiles().some(p => !p.ranged)`): every on-board non-wall square within `rangeFeet[1]`
  (Chebyshev feet) of the enemy footprint with `lineOfSightPos(enemyCell, square)` true — no
  movement ring. For Large+, `enemyCell` = nearest footprint cell to each candidate square.
- **Mixed:** union of the U5 melee envelope and the ranged envelope.

**Patterns to follow:** `lineOfSightPos` usage in `resolveSpell.ts`; the "nearest cells" idea in
`GridEncounter.canReach`.

**Test scenarios:**
- Covers AE6. Ranged-only monster (e.g. shortbow 80/320): `squares` is the LoS-limited range
  footprint centered on the monster, no 6-square movement ring; a wall between monster and a
  square in range excludes that square.
- Mixed-profile monster: `squares` = union of melee ring and ranged footprint.
- Large (n = 2) ranged: range and LoS measured from the nearest footprint cell.

**Verification:** `combatSession.test.ts` green; `tsc --noEmit` clean.

---

### U7. Add `threats` to the `combatView()` DTO

**Goal:** `combatView()` carries `threats: Array<{ id: string; squares: number[] }>`, flattening
each `threatEnvelopes()` `Coord` to `y * width + x`.

**Requirements:** R8 (threat carrier), R12. See KTD3 "Flatten ownership".

**Dependencies:** U5 (U6 optional — the field wires the same either way).

**Files:**
- `src/game/state/GameStateManager.ts` — add `threats` to the `combatView()` return type;
  populate from `this.combat.threatEnvelopes()`, flattening each `Coord` the way `hazards` is
  flattened (line ~895).
- `tests/game/gsmCombatView.test.ts` — DTO-shape coverage.

**Approach:**
- Flatten lives only in `combatView()` (the DTO layer owns the flat-index convention; see KTD3).
- `combatView()` already rebuilds once per snapshot, so the compute is once-per-snapshot by
  construction (R12).

**Test scenarios:**
- `combatView().threats` is an array of `{ id, squares }`; every index in `[0, width*height)`;
  every `id` matches a standing monster token.
- It updates between snapshots as a monster moves.
- An elite board returns a populated `threats` array.

**Verification:** `gsmCombatView.test.ts` green; `tsc --noEmit` clean.

---

### Phase 1C — UI: move-mode layer

### U8. Exported pure overlay helpers (no `CombatView` wiring)

**Goal:** Add and unit-test the pure functions the renderers will use — a tint-precedence
resolver and a hovered-path/steps selector — without changing `CombatView` behavior yet.

**Requirements:** R3, R4, R11 (data-shaping); AE7 (helper level). See KTD4.

**Dependencies:** U2 (needs the enriched `reachable` element type for the selector's input
type). Can start in parallel with U4–U7.

**Files:**
- `src/ui/screens/RunScreen.tsx` — export `tintForCell(...)` (resolves safe / provoke /
  threat-wash / hovered-path-step against the existing wall/hazard/difficult/cover precedence)
  and `hoveredPath(reachByIndex, hoveredIndex)` (returns `{ path, provokeSteps }` or null).
- `tests/ui/tacticalOverlay.test.ts` — new file, pure-helper coverage.

**Approach:**
- Mirror the `groupByAction` / `pxToCell` exported-pure-helper pattern already pinned by
  `tests/ui/*.test.ts` without mounting `CombatView`.
- `tintForCell` precedence: `wall > hazard > difficult > cover` stays; overlay tints compose on
  top so a provoke tint stays visible over difficult terrain; where a cell is both on the
  hovered path and carries its own R3 tint, the R4 hovered-path-step classification wins;
  threat-wash + provoke-step compose so neither is fully occluded (R11 / AE7).

**Test scenarios:**
- `(provoke step) over (difficult)` → both cues distinguishable; `(safe) over (open)` → safe;
  `wall` / `hazard` still win.
- `{ provokeStep: true, threat: true }` → composed treatment; a test can assert both markers
  present (AE7).
- `hoveredPath`: valid reachable index → that entry's `path` + `provokeSteps`; non-reachable
  index → null.

**Verification:** `tacticalOverlay.test.ts` green; `tsc --noEmit` + lint clean; no `CombatView`
render behavior changed (existing UI tests unaffected).

---

### U9. Per-square safe/provoke tint on the reachable set

**Goal:** In move-mode, every reachable cell is tinted safe or provoke from the enriched
`reachable`, and the existing reachable-boundary outline is preserved.

**Requirements:** R3, R5. See KTD4.

**Dependencies:** U2, U8.

**Files:**
- `src/ui/screens/RunScreen.tsx` — `CombatView`: build `reachByIndex: Map<number, Entry>` from
  `moveChoice.reachable` (replacing the flat `reachSet` index set; keep a derived `Set` for the
  boundary outline); feed each reachable cell through `tintForCell`.
- `tests/ui/tacticalOverlay.test.ts` — render coverage.

**Approach:**
- Touch only the reachable-cell tint path in the tile-grid `bg` construction (~711–900). No
  hovered-path, no cost chip, no pointer state yet.

**Test scenarios:**
- Render: with a `move` choice whose entries mix `provokes: true` / `false`, the corresponding
  cells get the provoke vs. safe treatment.
- Covers R5. The boundary outline still renders for every reachable cell when a tint is applied.

**Verification:** UI tests green; `tsc --noEmit` + lint clean; manual spot-check that the
reachable set still reads as a bounded region.

---

### U10. Latched hovered-cell state, path draw, per-step tint, cost chip

**Goal:** Hovering a reachable square draws its path (per-step safe/provoke tint) with a running
`costFt` chip at the head; the layer latches so it survives the pointer moving onto a token; it
clears on the existing `moving` lifecycle.

**Requirements:** R1, R2, R4, R6, R7; F1; AE4. See KTD4.

**Dependencies:** U8, U9.

**Files:**
- `src/ui/screens/RunScreen.tsx` — `CombatView`: hovered-cell state on `onPointerMove` (via
  `readLocal` + `pxToCell`), latch semantics, path trail + per-step tint via `hoveredPath` +
  `tintForCell`, cost chip.
- `src/ui/art/TerrainGlyph.tsx` — only if the cost chip needs a new small text style (prefer
  reusing one).
- `tests/ui/tacticalOverlay.test.ts` — render coverage.

**Approach:**
- **Latch, don't chase:** keep the last *reachable* hovered cell in state; replace it only when
  the pointer moves onto another reachable cell. Moving onto a token / non-reachable cell does
  not clear it (this is what lets U12's wash coexist — F2). Clear only on the `moving` lifecycle
  events (move resolves, Escape, turn advances — the existing `actorId !== seenActor` guard and
  Escape handler already reset `moving`; the latched cell resets with them) and on
  `onPointerLeave` of the grid.
- Do not disturb the `aimKind` reticle path (`aimKind` is already `null` when `moving`).
- Draw the hovered entry's `path` as a connected trail (per-cell tint or an SVG polyline over
  the grid, following `PointerAim`); tint each path cell by membership in `provokeSteps`.
- Cost chip: `costFt` + "ft" at the head cell, with a default offset plus a flip/clamp when the
  head is on the top row / a board edge / under the initiative strip or action tray.
- R7: no special handling — `moveChoice.reachable` already reflects the dashed budget from U2.

**Patterns to follow:** `PointerAim` for px↔cell math and the SVG-overlay approach; the reticle's
`onPointerMove` / `onPointerLeave` wiring.

**Test scenarios:**
- Cost label: entry with `costFt: 30` → head-cell chip renders "30 ft"; a top-row and an edge
  destination still render the chip on-screen (clamp).
- Latch: hover reachable A (path A shown) → pointer onto a token / non-reachable cell → path A
  stays → pointer onto reachable B → switches to path B.
- Covers R4. The hovered path's steps show the safe/provoke split at the right indices.
- Covers AE4 / R6 (render). Enter move-mode, hover a reachable cell (overlay visible), dispatch
  the move → overlay gone next render, absent on the following combatant's turn. Pressing
  Escape in move-mode also clears it.
- No numeric text other than the "N ft" chip appears in the overlay (KTD5 guard).

**Verification:** UI tests green; `npm run lint` + `tsc --noEmit` clean.

---

### U11. Phase 1 browser verification

**Goal:** Confirm the move-mode layer reads correctly on the live board at `CELL = 35` before
Phase 2 builds on it.

**Requirements:** F1; AE1–AE4 (visual confirmation).

**Dependencies:** U10.

**Files:** none (verification unit) — small follow-up fixes to
`src/ui/screens/RunScreen.tsx` / `src/ui/art/TerrainGlyph.tsx` only if the browser check
surfaces a defect.

**Approach:**
- Run the app, enter a combat encounter, pick Move, and check: the reachable set still reads as
  a bounded region; hovering a square past an adjacent enemy shows the first step as provoking
  and the rest safe; the cost chip is legible and stays on-screen at board edges; the overlay
  clears the instant the move resolves and does not bleed into the next turn.

**Test scenarios:** `Test expectation: none` — verification-only; automated coverage lives in
U9/U10. Any fix made here carries its own regression test.

**Verification:** manual browser pass documented (a screenshot or a short note per check);
`npm run lint` + `tsc --noEmit` + `npx vitest run tests/ui` still clean if any fix was applied.

---

### Phase 2 — UI: threat wash

### U12. Threat-wash state and renderer

**Goal:** Pointer-over a standing enemy token (on the active PC's turn) washes that enemy's
`threats` squares; it clears when the pointer leaves the token.

**Requirements:** R9, R10, R12, R13; AE5, AE6 (render). See KTD3, KTD4.

**Dependencies:** U7, U10.

**Files:**
- `src/ui/screens/RunScreen.tsx` — `CombatView` / `Token`: `threatByEnemy: Map<string,
  Set<number>>` from `combat.threats`; `hoveredEnemyId` state via `onPointerEnter` /
  `onPointerLeave` on enemy tokens; render the wash fill.
- `tests/ui/tacticalOverlay.test.ts` — render coverage.

**Approach:**
- Arm the hover only when `combat.turn?.isPC` and `side === 'monsters'` (mirrors the move-mode
  gating; keeps the wash from flashing mid-monster-turn or on the end screen — F2's trigger is
  "PC's turn").
- `hoveredEnemyId` is a single value: entering another enemy replaces it; leaving clears it (R10).
- No recompute on hover — the set is read straight from the memoized DTO field (R12).
- Wash is a distinct fill (visually different from the provoke tint) on every cell in the hovered
  enemy's set; the renderer does not distinguish melee vs. ranged, it just paints `squares`.
- Incapacitated enemies have no `threats` entry, so they wash nothing (R13) — no extra guard.

**Patterns to follow:** U8's `tintForCell`; the `Token` `intent` prop wiring; `hazardMap` /
`zoneSet` set-of-index rendering in `CombatView`.

**Test scenarios:**
- Covers R9 / AE5 (render). Mocked `threats` entry for a melee enemy → hovering its token washes
  exactly those indices; count matches the DTO.
- Covers AE6 (render). Ranged enemy's `threats` set washes as a footprint, same treatment.
- Covers R10. Hover A → A's wash; pointer to B → B's wash only; pointer off → none.
- Turn gating: `combat.turn?.isPC` false or combat over → hovering an enemy produces no wash.
- Covers R13. Incapacitated enemy → no entry → hovering washes nothing, no throw.

**Verification:** UI tests green; `npm run lint` + `tsc --noEmit` clean.

---

### U13. Overlap composition, coexistence, and Phase 2 browser verification

**Goal:** A cell that is both a provoking move step and inside the hovered enemy's wash reads as
both; the move-mode layer and the wash are visible together; the board stays readable at ~10
tokens.

**Requirements:** R11; F2; AE7.

**Dependencies:** U12.

**Files:**
- `src/ui/screens/RunScreen.tsx` — extend `tintForCell` (U8) for the threat-wash + provoke-step
  composite if U8's version needs tuning against the live board.
- `tests/ui/tacticalOverlay.test.ts` — composite + coexistence coverage.

**Approach:**
- Confirm the U8 `tintForCell` composite (threat fill + provoke hatch, or a split treatment)
  survives contact with the real palette; adjust and re-pin the helper test if not.
- Coexistence works for free via U10's latch — verify it end to end rather than add wiring.

**Test scenarios:**
- Covers R11 / AE7. `tintForCell` for `{ provokeStep: true, threat: true }` → both markers
  assertable, neither dropped.
- Covers F2 (render). Move-mode active AND an enemy hovered → both layers render; the move path
  is still visible over the wash.

**Verification:** UI tests green; `npm run lint` + `tsc --noEmit` clean; manual browser pass at
`CELL = 35` with a ~10-token elite encounter — hover each enemy, confirm tokens and the reachable
boundary stay findable and the wash + move path stay distinct where they overlap.

---

## Scope Boundaries

### Deferred for later (from origin)

- Keyboard-focus and touch parity for hovering enemies / aiming moves — desktop pointer-hover
  only for now.
- Pinning or locking an inspected enemy's threat wash so it persists while the pointer moves.
- A combined "danger heatmap" of all enemies' threat at once (overlay model A).

### Outside this feature's identity (from origin)

- To-hit percentage, damage forecast, or any probability HUD on the overlay.
- Cover / advantage / flanking indicators on the target picker — a separate readability concern.
- AoE and spell-range preview — already handled by the free-aim reticle (`PointerAim`).
- Any change to combat resolution, monster AI, movement rules, or balance tuning.

### Deferred to follow-up work (plan-local)

- A `turnState`-keyed memo cache inside `CombatSession` for `threatEnvelopes()` — only if
  profiling after U7/U12 shows per-snapshot recompute is too costly at encounter scale. Not
  built speculatively.
- Reconsidering the threat envelope if monster movement AI later gains a real movement budget
  (origin notes this is a separate deferred idea) — the theoretical-zone choice stays correct
  either way, so no action now.

---

## Open Questions (deferred to implementation)

Carried from the origin document; each is a visual/wiring call to settle while building the UI
units (U8–U13), not a blocker:

- **Exact tint treatments** (fill vs. outline vs. hatch) for safe path, provoking step, and
  threat wash, and how overlapping tints compose (R7 / R11 / AE7). The directional sketch
  (`/tmp/.../overlay-options.html`, model B) uses a hatch for provoke and an area fill for
  threat; finalize against the live board at `CELL = 35`.
- **Path rendering primitive** — per-cell tint of the `path` cells vs. an SVG polyline over the
  grid (the `PointerAim` overlay already establishes an SVG layer to extend).
- **Running-cost label style** — reuse an existing small-text style or add a dedicated chip in
  `TerrainGlyph.tsx` / `RunScreen` styles. (The edge/HUD-collision placement rule is now
  specified in U10, not open.)
- **Where per-snapshot memoization of the threat envelope lives** if it turns out to matter —
  inside `combatView()` vs. a `CombatSession` cache keyed by turn + positions (see Deferred to
  follow-up).

---

## Risks & Dependencies

| Risk | Impact | Mitigation |
|------|--------|------------|
| The `move()` refactor (U1) subtly changes provoke output — a real balance/behavior change slips in under "presentation only". | High — violates the core "no engine change" criterion. | U1's parity test asserts `provokedAlong` output equals `move()`'s `entered` for seeded paths; the full `combatSession` suite must pass unchanged, and the balance sim is run explicitly in U3 before any UI unit starts. |
| Updating `suggest()` / auto-play `.pos` readers (U3) changes auto-play behavior or the per-`choices()` cost enough to move the balance sim. | Medium — sim is the balance regression guard. | Enumerate readers with `grep`; U3 runs `tests/playthrough.sim.test.ts` and checks wall-clock vs. baseline, with the KTD2 lazy-compute fallback ready. |
| Per-enemy `reachableSquares` at full walk speed (U5/U6) is heavier than the `feetLeft`-clipped call and adds hover lag at ~10 tokens. | Medium — Success Criteria calls out "no perceptible input lag". | Computed once per snapshot in `combatView()` (U7), not per render or per hover; U7 verification includes an informal timing check on an elite board; the `turnState`-keyed cache is the ready fallback. |
| Overlay clutter — three signals (reach outline, provoke tint, threat wash) on one board read as noise. | Medium — Success Criteria: board stays readable at ~10 tokens. | Model B hover-gating (only the hovered enemy, path only in move-mode) is already the design; U11 and U13 manual checks explicitly verify token/boundary findability; `tintForCell` is a tested pure helper. |
| `threatCellsOf` is currently `private` on `CombatSession` and is now needed by U1 (provoke callback), U2, and U5. | Low. | U1 promotes it to a public method; no external contract affected. |

**Dependencies / assumptions (verified this session):**

- `GridEncounter.reachableSquares(id, budgetFt, { dashed })` returns `ReachEntry { pos, costFt,
  path }`; `pathBetween`, `moveBudgetFt` (full walk speed for monsters), `lineOfSightPos` all
  present in `src/game/combat/GridEncounter.ts`.
- `move()` returns `{ from, to, entered: Array<{ sq, provokedBy }> }` and the provoke math is a
  self-contained loop body.
- `combatView()` rebuilds its DTO every snapshot and returns `this.combat.choices()` verbatim,
  so a widened `move` choice surfaces with no extra plumbing (`src/game/state/GameStateManager.ts`).
  `src/ui/context/GameContext.tsx` derives its `CombatView` type as
  `NonNullable<ReturnType<GameStateManager['combatView']>>` — no re-declared shape, so the
  widened fields flow to `RunScreen` through the type system automatically (`tsc --noEmit`
  confirms).
- `CombatView` already has `moving` state, an Escape handler, a turn-advance reset guard, and
  `readLocal` / `pxToCell` / `snapToToken` / `tokenCenterPx` for pointer↔cell math
  (`src/ui/screens/RunScreen.tsx`).
- `disengaged` state per actor is `this.dodgers.has(\`disengage:${actorId}\`)`.

---

## Sources & Research

- `src/ui/screens/RunScreen.tsx` — `CombatView` (`reachSet`, `moving`, `moveChoice.reachable`,
  `hazardMap`, the tile-grid `bg`/tint construction, `readLocal`), `PointerAim`, `pxToCell` /
  `snapToToken` / `tokenCenterPx`, `groupByAction` (exported-pure-helper + test pattern),
  `CELL = 35`.
- `src/game/combat/GridEncounter.ts` — `reachableSquares`, `pathBetween`, `moveBudgetFt`,
  `lineOfSightPos`, `move()` and its per-step provoke loop (~547–581), `hazardAt`.
- `src/game/combat/grid.ts` — `ReachEntry { pos, costFt, path }`, `reachable()` Dijkstra,
  `lineOfSight`, `within`.
- `src/game/combat/CombatSession.ts` — `choices()` `move` construction (~422–428), the `move`
  `CombatChoice` variant (line 73), `intents()` / `MonsterIntent` and its incapacitated filter,
  `threatCellsOf` (~1207), `suggest()` / `moveTowardChoice` / retreat, `case 'moveTo'`
  `disengaged` lookup (line 703).
- `src/game/state/GameStateManager.ts` — `combatView()` DTO (~779–901): `battlefield` flat
  index arrays, `hazards` flatten, `intents`, `tokens`, `order`.
- `src/game/combat/Monster.ts` — `attackProfiles()` / `AttackProfile.rangeFeet`.
- `tests/ui/pointerAim.test.ts`, `tests/ui/runScreenTray.test.ts` — the pure-helper-without-render
  test pattern to follow for U8–U13.
- `tests/game/gsmCombatView.test.ts` — existing DTO-shape assertions to extend (U4, U7).
- `tests/playthrough.sim.test.ts` — balance regression guard; run explicitly in U3 and must stay
  green before any UI unit starts.
- `docs/brainstorms/2026-09-07-combat-tactical-overlay-requirements.md` — origin document
  (problem frame, R1–R13, F1/F2, AE1–AE7, key decisions).
- `docs/positioning.md` — grim / terse voice; no game-y calculator surfaces (basis for KTD5).
- `docs/ideation/2026-09-07-combat-and-battlemap-improvements-ideation.html` — origin idea #2 and
  the rejected to-hit-% idea.
- Prior art (from origin, not re-researched): XCOM 2 blue/yellow move tiles + red danger zone,
  Divinity: Original Sin 2 AoO warning, tabletop VTT reach overlays.
