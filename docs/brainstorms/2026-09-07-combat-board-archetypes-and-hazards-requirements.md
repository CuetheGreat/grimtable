---
date: 2026-09-07
topic: combat-board-archetypes-and-hazards
---

# Combat Board Archetypes & Environmental Hazards

## Summary

Replace the near-empty scatter generator in `makeBattlefield` with a two-pass pipeline: a
structural-archetype pass (v1: open cavern, pillared hall, chokepoint corridor, chasm split) that
places walls, difficult terrain, and cover, followed by a hazard-overlay pass that lays a small
fixed set of typed environmental hazards (ember vent, spike pit, briar, noxious gas) suited to the
archetype and room tier. Selection is seeded per encounter and weighted by room kind and monster
composition. The feature is developed against the balance sim with a `MONSTER_DAMAGE_SCALE` re-fit
in the same change.

---

## Problem Frame

Combat moved from the abstract band model to a real 2D grid over commits R5–R7. The geometry core
is strong and tested — line of sight, the 5e corner cover rule, Dijkstra movement honoring
`entryCostFt`, footprint-aware distance. Almost nothing exercises it. `makeBattlefield` scatters
2–4 half-cover squares and 1–2 tiny difficult-terrain patches; only boss rooms differ, with two
hardcoded pillars.

On a near-empty field, position collapses to "distance to the nearest enemy." Cover, sightlines,
chokepoints, and terrain routing never come into play, so the grid migration is not yet paying for
itself. `battlefield.ts` names this gap directly — obstacle density is "deliberately light for
now… populated more aggressively by the tactical-depth phase, gated on the balance sim" — and
`docs/core-gameplay-design.md` lists that phase as the next combat step. The north star is
encounters that feel *alive*: varied ground the party has to read, plus hazards that make the room
itself a threat.

---

## Key Decisions

- **Layered generator, not one board catalog.** Structure and hazards are separate passes so each
  tunes independently and the hazard overlay can be switched off. Chosen over a parametric
  feature-emitter generator (harder to art-direct and balance) and over a catalog of fully
  hand-authored set-piece boards (least variety, most authoring per board).

- **Fixed typed hazards, not a parameterized zone system.** Around four named hazard kinds with
  baked-in behavior are legible and quick to balance. The concentration-owned persistent
  spell-zone system (Grease, Web, Wall of Fire) is a separate later build. The two may converge,
  but this feature does not depend on it.

- **No monster-AI change.** Monsters keep `feetLeft = 0` and their single close-in step, and path
  straight through hazards. The party's routing advantage is a deliberate lever, absorbed in the
  `MONSTER_DAMAGE_SCALE` re-fit against the sim.

- **Chokepoint geometry is constrained, not AI-solved.** Gaps and crossings stay at least two
  squares wide and monster deployment is never walled off from all crossings, so back-rank
  monsters cannot stall out of the fight. True one-wide corridors wait for a monster move budget.

- **Four archetypes for v1.** Enough that position matters every fight; small enough to
  balance-test and keep path-connected. Ruin and ritual-circle archetypes are a fast follow.

- **Bosses use the generator.** The bespoke two-pillar boss room becomes an archetype; boss boards
  may use denser or nastier geometry than `combat` boards.

---

## Requirements

### Board generation

- R1. `makeBattlefield` becomes a two-pass pipeline: a structural-archetype pass places walls,
  difficult terrain, and half-cover; a hazard-overlay pass places typed hazards. The passes are
  independently invocable so the overlay can be disabled.
- R2. The v1 structural archetype roster is four layouts: open cavern (low density, close to
  current behavior), pillared hall (line-of-sight-blocking pillars across the mid-field),
  chokepoint corridor (a wall gap the party can hold), and chasm split (an impassable divide with
  one or two crossings). Chokepoint and chasm use line-of-sight-blocking walls.
- R3. Archetype selection is seeded per encounter and weighted by room kind (`combat` / `elite` /
  `boss`) and monster composition: a lone Large-or-bigger creature biases toward pillared hall; a
  numerous low-CR pack biases toward chokepoint corridor; a majority-ranged pack adds a
  difficult-terrain belt between the deployment bands as a modifier on whichever archetype was
  chosen.
- R4. Every generated board is path-connected: from each party start square there is a legal path
  to each monster start square and to every non-wall square a combatant could be moved to.
  Generation retries or repairs a layout that fails this check.
- R5. Chokepoint and chasm archetypes keep every gap or crossing at least two squares wide and
  place monster deployment so the pack is not walled off from all crossings.
- R6. Boss encounters draw from the same generator. The current hardcoded two-pillar boss room is
  replaced by an archetype selected for boss kind; boss boards may use denser geometry than
  `combat` boards.
- R7. Each archetype defines its own start bands — the squares `GridEncounter.assignStartPositions`
  fills — so deployment fits the layout. The existing column fill and seed jitter within a band
  are retained.

### Environmental hazards

- R8. Hazards are a small fixed set of typed kinds, each with baked-in behavior. v1 kinds: ember
  vent (fire damage on entering the square or starting a turn in it); spike pit (Dexterity save on
  entering or be knocked Prone and take act-scaled damage, remaining on the square — models a fall
  with no elevation system and no forced relocation); briar (counts as difficult terrain and deals
  1 damage on entry); noxious gas (Constitution save on entering or become Poisoned until leaving
  the square).
- R9. Hazard damage scales by act (party-level tier), matching how encounter difficulty already
  ramps.
- R10. The hazard-overlay pass places zero or more hazards chosen to suit the archetype and room
  tier. `elite` and `boss` boards get a larger hazard budget than `combat`. A `combat` board may
  have no hazards.
- R11. The encounter or monster pack can request or forbid specific hazard kinds, so a hazard can
  express encounter identity (a fire creature on an ember-vent board) rather than only symmetric
  terrain.
- R12. Hazards are placed outside both deployment bands and never on the only crossing of a chasm
  archetype.
- R13. Hazards affect every combatant identically. Monster AI is unchanged: monsters path through
  hazards.

### Combat integration

- R14. Hazard effects resolve when a combatant enters a hazard square and when a combatant starts
  its turn in one, via a hook in the combat turn loop. Each hazard square resolves its on-enter
  effect as the mover steps into that square, mid-move, so hazard effects and opportunity attacks
  interleave square by square. A single move passing through a hazard square without stopping
  triggers that square's on-enter effect once.
- R15. Hazard squares render as a distinct terrain class in `CombatView`, visually separable from
  walls, difficult terrain, and cover at 35px tiles, reusing the existing terrain-glyph system.
- R16. The auto-player (`suggest()` and `runMonsterTurn`) reaches a terminal combat state on every
  archetype-and-hazard combination without stalling or looping, and headless sim runs stay
  deterministic per seed.

### Balance

- R17. The feature is developed against `tests/playthrough.sim.test.ts`. `TUNING.MONSTER_DAMAGE_SCALE`
  is re-fit in the same change so the 24-seed naive win rate stays within the asserted
  [0.55, 0.78] band and no TPK occurs before floor 4.
- R18. The hazard-overlay pass is toggleable (a tuning flag or generator option) so a balance
  regression can be bisected between structural archetypes and hazards.

---

## Key Flows

- F1. Board generation (encounter-build time)
  - **Trigger:** an encounter is built for a room.
  - **Steps:** derive features (room kind, monster count, size spread, ranged fraction, act) →
    seeded weighted pick of a structural archetype → stamp walls / difficult / cover and set start
    bands → hazard-overlay pass stamps 0–N typed hazards, honoring pack request/forbid and the
    band and crossing exclusions → connectivity check, retry or repair on failure → return the
    `Battlefield`.
  - **Outcome:** a `Battlefield` carrying archetype structure, optional hazards, and per-archetype
    start bands.
  - **Covered by:** R1, R2, R3, R4, R5, R7, R10, R11, R12.

- F2. Hazard resolution (per turn)
  - **Trigger:** a combatant enters a hazard square, or starts its turn in one.
  - **Steps:** the turn-loop hook reads the hazard kind for that square → applies the kind's baked
    effect (damage, save-or-condition, or save-or-Prone) → logs it → downed and defeated handling
    flow through existing paths.
  - **Outcome:** the effect applies once per entered hazard square during a move, and once at turn
    start.
  - **Covered by:** R8, R9, R13, R14.

```mermaid
flowchart TB
  E[Encounter built] --> D[Derive features:<br/>room kind, monster count,<br/>size spread, ranged fraction, act]
  D --> P1[Pass 1: pick structural archetype<br/>seeded + weighted]
  P1 --> S[Stamp walls / difficult / cover<br/>set start bands]
  S --> P2[Pass 2: hazard overlay<br/>0..N typed hazards]
  P2 --> C{Path-connected?}
  C -->|no| P1
  C -->|yes| B[Battlefield returned]
  B --> T[Combat: turn-loop hook resolves<br/>hazards on enter / on turn start]
```

---

## Acceptance Examples

- AE1. **Covers R3.** A `combat` encounter of six goblins is more likely to roll a chokepoint
  corridor than an open cavern; a single ogre is more likely to roll a pillared hall.
- AE2. **Covers R3, R10.** A majority-ranged pack on any archetype adds a difficult-terrain belt
  between the deployment bands; the belt is difficult terrain, not a hazard.
- AE3. **Covers R5, R16.** On a chokepoint board the auto-player resolves the fight to victory or
  defeat with no infinite loop, even when some monsters cannot reach a PC for several rounds.
- AE4. **Covers R14.** A PC moves four squares in a straight line whose middle two squares are
  ember vents; the on-enter fire effect fires once for each of those two squares, not once for the
  whole move.
- AE5. **Covers R14.** A PC that entered a noxious-gas square last turn and stays there rolls the
  Constitution save again at the start of this turn.
- AE6. **Covers R4.** A chasm-split layout whose seeded walls would isolate the monster band is
  repaired or re-rolled before the board is returned.
- AE7. **Covers R8, R13.** A PC with poison resistance entering noxious gas still rolls the save
  and takes reduced or zero effect through existing resistance handling; a PC that fails a
  spike-pit save is knocked Prone and takes act-scaled damage.

---

## Success Criteria

- The 24-seed naive sim stays in the [0.55, 0.78] win band after the re-fit, with TPKs no earlier
  than floor 4 and median win level unchanged (15–20).
- Across a sampled run, a meaningful share of fights show the party using cover, holding a
  chokepoint, or routing around terrain or hazards — position is no longer reducible to "distance
  to the nearest enemy."
- Every archetype-and-hazard combination renders legibly at 35px tiles and resolves headless.
- The structural-archetype layer can ship and be tuned with the hazard overlay disabled.

---

## Scope Boundaries

### Deferred for later

- Persistent, concentration-owned spell zones (Grease, Web, Spike Growth, Wall of Fire).
- A per-turn monster movement budget and smarter monster targeting or repositioning.
- Pre-combat deployment — the player placing their own tokens before initiative.
- Shoving or pushing enemies into hazard squares.
- Ruin and ritual-circle structural archetypes.
- A map-node telegraph marking a room as hazardous before entry.
- Elevation and high ground (`Battlefield.elevation` stays inert).

### Outside this feature's identity

- Destructible or interactive terrain (cuttable bridges, levers, movable cover).
- Per-square lighting or vision.
- Changing the plain-Chebyshev diagonal movement rule.

---

## Dependencies / Assumptions

- Assumes the geometry in `src/game/combat/grid.ts` (`lineOfSight`, `coverBetween`,
  `reachable` / `pathTo` / `stepToward` honoring `entryCostFt`) is correct and already covers
  walled boards. Verified present and tested (`tests/game/grid.test.ts`,
  `tests/game/gridEncounter.test.ts`).
- Assumes `Battlefield.zones` and `zonesAt` exist but are unconsumed in combat resolution today, so
  the hazard tick is net-new wiring rather than a change to an existing consumer. Verified in
  `src/game/combat/battlefield.ts` and `src/game/combat/GridEncounter.ts`.
- Assumes `CombatSession` has per-turn seams suitable for a hazard tick (`onRoundStart`, and
  `endTurn` calling `tickConditions`). Verified present.
- Assumes monster turns use `feetLeft = 0` and a single pre-attack close-in step. Verified in
  `CombatSession.beginTurn` and `runMonsterTurn`.
- Depends on `tests/playthrough.sim.test.ts` and its `tests/helpers/simRun.ts` helper remaining the
  balance gate.

---

## Outstanding Questions

### Deferred to planning

- Where the hazard tick lives: inside `GridEncounter.move` (which already walks the path and knows
  each entered square) or in a `CombatSession` wrapper around it. R14 fixes the observable
  ordering (per-square, interleaved with opportunity attacks); this is the implementation seam.
- Exact archetype weighting numbers and the feature-derivation thresholds (ranged-fraction cutoff,
  "numerous pack" count).
- Hazard damage dice per act.
- Whether the hazard toggle is a `TUNING` field, a `makeBattlefield` option, or both.
- How an archetype is represented (a function that stamps squares vs. a declarative template).
- How the connectivity check is implemented (flood fill at generation vs. a test-only assert).

---

## Sources / Research

- `src/game/combat/battlefield.ts` — `makeBattlefield`, `Battlefield`, `Zone`, `zonesAt`,
  `entryCostFt`; module doc on deferred obstacle density.
- `src/game/combat/grid.ts` — geometry primitives the boards feed (`lineOfSight`, `coverBetween`,
  `reachable`, `pathTo`, `stepToward`, `templateSquares`).
- `src/game/combat/GridEncounter.ts` — `assignStartPositions`, `zonesAt`, footprint math.
- `src/game/combat/CombatSession.ts` — `beginTurn` (monster `feetLeft = 0`), `runMonsterTurn`,
  `onRoundStart`, `endTurn`.
- `src/game/config/tuning.ts` — `MONSTER_DAMAGE_SCALE` (1.15), `GRID.START_SEPARATION` (6).
- `tests/playthrough.sim.test.ts` — the 24-seed [0.55, 0.78] naive win-rate band.
- `src/ui/screens/RunScreen.tsx` — `CombatView` terrain rendering and `TerrainGlyph`.
- `docs/plans/2026-09-05-001-grid-combat-wiring-fixes.md` — "Not in scope" notes: `zones` /
  `elevation` deliberately inert, no walls beyond the boss pillars.
- `docs/core-gameplay-design.md` — names the tactical-depth phase as the next combat step.
- `docs/ideation/2026-09-07-combat-and-battlemap-improvements-ideation.html` — origin idea.
