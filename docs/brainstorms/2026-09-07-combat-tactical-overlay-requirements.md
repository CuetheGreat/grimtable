---
date: 2026-09-07
topic: combat-tactical-overlay
---

# Combat Tactical Overlay — movement path, OA telegraph, threat range

## Summary

Add a readability layer to the combat grid in `src/ui/screens/RunScreen.tsx`. While the active PC
is aiming a move, the hovered destination draws its real path with a running feet cost and marks
any step that would provoke an opportunity attack. Hovering an enemy token washes the squares it
could reach and strike next turn. Phase 1 ships the move-mode layer (path + cost + OA telegraph);
the enemy threat-range wash is a fast follow. No combat behavior or balance change — the only
engine-side addition is read-only fields on the `combatView()` DTO.

---

## Problem Frame

Combat is on a real 2D grid: the engine computes reachable squares, Dijkstra paths honoring
difficult terrain, reach, and which enemies a move provokes. The player sees almost none of it.
The battlemap shows reachable squares as one undifferentiated highlight (`reachSet` in
`CombatView`), a move is a blind click, and the only enemy-threat signal is a small intent badge
on the token (`combat.intents` / `MonsterIntent`). A 5e player expects to see reach and provoking
movement before committing a step; here they guess and find out from the combat log. This is the
gap the grid migration was supposed to close and hasn't.

---

## Key Decisions

- **Hover-gated, not always-on (overlay model B).** The enemy threat wash renders only for the
  token under the pointer; the movement path and its OA tint render only while a move is being
  aimed. Layering all signals for every monster at once (model A) was rejected as too busy;
  dropping the reachable-square highlight entirely (model D) loses the "where can I even go" cue.

- **Threat wash is the theoretical danger zone.** It shows a monster's full walk-speed
  move-then-strike envelope, like XCOM's red zone — not the narrower set its current 0-budget AI
  would actually reach. Over-warning is the safe failure, and the overlay stays correct if
  monster movement gets smarter (a separate deferred idea).

- **Overlay data is computed engine-side into the `combatView()` DTO.** The telegraph needs to
  know, per reachable square, whether the shortest path there leaves an enemy's threatened ring —
  which `GridEncounter.move()` only computes as a side effect of actually moving. Rather than add
  a query the UI calls, the DTO gains read-only fields so `RunScreen` stays a pure renderer.
  **Both** the per-square provoke field and the per-enemy threat-range field land in phase 1 (one
  DTO revision); phase 2 wires the threat renderer against a field that already exists.

- **No numeric forecasts.** No to-hit %, no damage prediction on the overlay. A to-hit preview
  was explicitly rejected in the ideation pass; grimtable's voice is grim and terse
  (`docs/positioning.md`), and a percentage HUD reads as a different game. The existing intent
  badge already gives a damage *range*, which is enough.

---

## Requirements

### Phase 1 — move-mode layer

- R1. While the active PC is in move-mode and the pointer is over a reachable square, the grid
  draws the actual path from the PC to that square — the same path `GridEncounter.pathBetween`
  produces and `move()` would walk.
- R2. The hovered square shows the running movement cost in feet to reach it, accounting for
  difficult terrain costing double.
- R3. Every reachable square is tinted by whether the shortest path to it provokes an opportunity
  attack: one treatment for "no OA", a distinct warning treatment for "this step draws an OA".
- R4. The hovered path's own steps carry the same safe/provoke distinction along its length, so
  the player can see *where* on the path the OA happens, not just that it does.
- R5. The reachable-square set stays visible as the "where can I go" boundary (the current
  highlight), refined by the R3 tint rather than replaced.
- R6. The move-mode layer appears only in move-mode and clears when the move resolves, is
  cancelled, or the turn advances — matching the existing `moving` / pending-action state.
- R7. Dash doubles the reachable set and the layer reflects the dashed budget.
- R8. The `combatView()` DTO gains, in phase 1, both a read-only per-reachable-square OA-provoke
  field (rendered now) and a read-only per-enemy threat-range field (rendered in phase 2);
  `RunScreen` renders from these without calling into the combat engine.

### Phase 2 — enemy threat range

- R9. Hovering (pointer-over) a standing enemy token washes every square that enemy could strike
  next turn: the union of its walk-speed reachable set and its attack reach/range from those
  squares. A Reach melee profile extends the ring to 2 squares; a ranged profile uses its range
  and line of sight.
- R10. The threat wash shows for one enemy at a time — whichever token the pointer is over — and
  clears when the pointer leaves it.
- R11. The threat wash and the move-mode layer can be visible together (hovering an enemy while a
  move is aimed); their tints must stay distinguishable when they overlap a square.
- R12. The phase-2 renderer wires against the per-enemy threat field added to the DTO in phase 1;
  it is computed once per turn state and reused across renders.
- R13. An incapacitated enemy (Stunned / Paralyzed / down) shows no threat wash, matching how
  `intents()` already skips them.

---

## Key Flows

- F1. Aiming a move (Phase 1)
  - **Trigger:** PC's turn, player picks the Move action, pointer moves over the grid.
  - **Steps:** the reachable set highlights → pointer enters a reachable square → its path draws
    with the running cost at the head → each reachable square and each path step shows its
    safe/provoke tint → player clicks to commit or presses Escape to cancel.
  - **Outcome:** the player commits a move knowing its cost and whether it provokes, before it
    resolves.
  - **Covers:** R1, R2, R3, R4, R5, R6.

- F2. Reading an enemy's threat (Phase 2)
  - **Trigger:** PC's turn, pointer moves over an enemy token.
  - **Steps:** that enemy's next-turn strike envelope washes the grid → pointer leaves the token
    → the wash clears. If a move is being aimed, the move-mode layer stays and the two overlays
    coexist.
  - **Outcome:** the player can check "if I stand there, can that thing reach me and hit me" as
    part of choosing a destination.
  - **Covers:** R9, R10, R11, R13.

---

## Acceptance Examples

- AE1. **Covers R2.** A path that crosses two difficult-terrain squares to a square 4 tiles away
  reports 30 ft, not 20 ft.
- AE2. **Covers R3, R4.** A PC adjacent to an enemy hovers a square two tiles away on the far
  side of open ground: the path's first step (leaving the enemy's reach) shows the provoke tint;
  later steps show the safe tint.
- AE3. **Covers R3.** After the PC takes the Disengage action, no reachable square and no path
  step shows the provoke tint.
- AE4. **Covers R6.** The overlay is gone the instant the move resolves and does not linger into
  the next combatant's turn.
- AE5. **Covers R9.** Hovering a monster with a 30 ft speed and a 5 ft melee reach washes squares
  up to 7 tiles from it (6 to move + 1 to strike); hovering one with a Reach weapon washes 8.
- AE6. **Covers R9.** Hovering a monster whose only attack is ranged (e.g. a shortbow) washes its
  line-of-sight range footprint, not a movement ring.
- AE7. **Covers R11.** A square that is both a provoking move step and inside the hovered enemy's
  threat wash is still readable as both — neither tint fully hides the other.

---

## Success Criteria

- A player can answer "what does this move cost and does it provoke" without moving and reading
  the log.
- The board does not read as cluttered at a typical encounter size (up to ~10 tokens); a
  bystander glancing at it can still find the tokens and the reachable boundary.
- No numeric hit-chance or damage-forecast text appears anywhere in the overlay.
- The overlay adds no perceptible input lag on hover at encounter scale — the per-square and
  per-enemy computations are memoized per turn state, not recomputed per render.
- `RunScreen` gains no new import from `src/game/combat/` beyond types — all new data arrives on
  the `combatView()` DTO.

---

## Scope Boundaries

### Deferred for later

- Enemy threat range (Phase 2 of this same feature) — scoped here, shipped after Phase 1.
- Keyboard-focus and touch parity for hovering enemies / aiming moves — desktop pointer-hover
  only for now.
- Pinning or locking an inspected enemy's threat wash so it stays while the pointer moves.
- A combined "danger heatmap" of all enemies' threat at once (overlay model A).

### Outside this feature's identity

- To-hit percentage, damage forecast, or any probability HUD on the overlay.
- Cover / advantage / flanking indicators on the target picker — a separate readability concern.
- AoE and spell-range preview — already handled by the free-aim reticle (`PointerAim`).
- Any change to combat resolution, monster AI, movement rules, or balance tuning.

---

## Dependencies / Assumptions

- Assumes `GridEncounter` exposes `reachableSquares(id, budget, { dashed })`, `pathBetween(id,
  dest)`, `moveBudgetFt(id)`, and that `move()` returns per-square provokers
  (`entered: { sq, provokedBy }[]`). Verified present in `src/game/combat/GridEncounter.ts` this
  session.
- Assumes `combatView()` rebuilds its DTO on every snapshot and already carries per-monster
  `intents`; the new provoke/threat fields ride the same rebuild. Verified in
  `src/game/state/GameStateManager.ts`.
- Assumes the reachable highlight, `moving` state, and Escape-to-cancel already exist in
  `CombatView`, and that `pxToCell` / `snapToToken` / `tokenCenterPx` (from the `PointerAim`
  reticle) give the pointer→cell math to reuse. Verified in `src/ui/screens/RunScreen.tsx`.
- Assumes monsters carry `feetLeft = 0` and take a single pre-attack close-in step; the threat
  envelope deliberately ignores this and uses full walk speed. Verified in
  `src/game/combat/CombatSession.ts`.

---

## Outstanding Questions

### Deferred to planning

- Exact tint treatments (fill vs. outline vs. hatch) for safe path, provoking step, and threat
  wash, and how overlapping tints compose (R7 / AE7) — a visual-polish call once the data path
  exists.
- Where the per-turn memoization of the reachable-provoke computation lives (in `combatView()`,
  or a cache keyed by turn + actor position).
- Whether the running-cost label reuses an existing small-text style or needs its own.

---

## Sources / Research

- `src/ui/screens/RunScreen.tsx` — `CombatView` (`reachSet`, `moving`, `moveChoice.reachable`,
  the tile grid), `PointerAim`, `pxToCell` / `snapToToken` / `tokenCenterPx`, the `Token` intent
  badge.
- `src/game/combat/GridEncounter.ts` — `reachableSquares`, `pathBetween`, `moveBudgetFt`,
  `move()` returning `entered: { sq, provokedBy }[]`, `threatCellsOf` usage.
- `src/game/combat/CombatSession.ts` — `MonsterIntent` / `intents()` (`willMove`, `dmgLo/Hi`,
  `ranged`), `threatCellsOf`, monster `feetLeft = 0` in `beginTurn`.
- `src/game/state/GameStateManager.ts` — `combatView()` DTO (`battlefield`, `tokens`, `intents`,
  `choices`).
- `docs/positioning.md` — grim / terse voice; no game-y calculator surfaces.
- `docs/ideation/2026-09-07-combat-and-battlemap-improvements-ideation.html` — origin idea #2,
  and the rejected to-hit-% idea (R1 in its rejection table).
