---
date: 2026-09-07
topic: fresh-dice-seeded-world
---

# Seeded world, fresh dice — decouple combat & skill rolls from the run seed

## Summary

Keep world generation fully reproducible from the run seed (dungeon layout, encounters, loot,
blessings, events, riddles), but make combat and skill-check dice non-deterministic — rolled
fresh each session instead of derived from the seed. Fold in a fix for skill-check roll
clustering: skill checks stop creating a per-check PRNG and roll through the same shared dice
source as combat.

---

## Problem Frame

Two problems, one root cause in how dice RNG is wired.

**Skill checks cluster.** Every skill check (`resolveSoloCheck` / `resolveAssignedCheck` /
`resolvePartyCheck` in `src/game/rooms/skillCheck.ts`) constructs a fresh `new Seed(...)` from a
short structured string (e.g. `<seed>:<roomId>:trap:solo`) via `withSeededDice`, and reads only
that generator's *first* output. Consecutive rooms yield near-identical seed strings, and one
round of the Mulberry32 mixing in `Seed.next()` does not fully decorrelate near-adjacent seeds,
so runs of skill checks across nearby rooms can come out correlated — several failures (or
successes) in a row that don't feel evenly distributed. Combat rolls do not have this problem:
they advance one shared stream (`wireDiceToSeededRng` → `getRNG().nextFloat()`).

**Reproducibility is broader than wanted.** Today a run seed pins *everything*, including every
attack and save. Reloading a save re-runs `initializeRNG(gsm.seed)` and restarts the dice stream
from position 0, so reloading in place can reproduce the same bad roll. The desired behavior is a
seed that reproduces the *world* — so a seed is still worth sharing or re-rolling for a better
dungeon — while each playthrough's dice are its own.

---

## Key Decisions

- **Layout seeded, dice fresh.** World generation stays a pure function of the run seed. Combat
  dice and skill-check dice are drawn from a non-deterministic source in normal play.
- **Skill checks use the shared dice source.** Remove the per-check `new Seed(...)` /
  `withSeededDice` machinery; skill checks roll through the same engine dice path as combat.
  This fixes the clustering regardless of whether that path is seeded (sim) or random (play).
- **Seeded dice becomes an explicit test/sim opt-in.** `tests/playthrough.sim.test.ts` and
  `tests/helpers/simRun.ts` keep wiring dice to a seeded RNG so the 24-seed balance run stays a
  deterministic regression guard. Live `startRun` / `continueRun` no longer wire dice to the
  seeded RNG.
- **Ability-score rolls and combatant starting positions stay seeded.** They are part of the
  reproducible world a shared seed should pin — the starting party and the battlefield shape are
  deterministic; what you roll on that battlefield is not.
- **Reloading re-randomizes upcoming rolls.** A mid-run reload does not reproduce pending combat
  or skill-check outcomes. This removes reload-based save-scumming and is intended.

---

## Requirements

### What stays seeded (unchanged)

- R1. Dungeon generation, floor/room graph, and room kinds remain a pure function of the run
  seed.
- R2. Encounter composition, loot/treasure/shop stock, blessings offered, relics, riddles,
  events, elite tolls, captives, and item drops remain reproducible from the run seed and their
  stable per-room sub-seeds.
- R3. Battlefield archetype selection, hazard placement, and combatant starting positions remain
  seeded.
- R4. Ability-score rolls at party creation remain seeded (a seed reproduces the same starting
  party).
- R5. Every seeded system stays a pure function of `(run seed, stable id)` — reproducible across
  a save/reload regardless of when it is first evaluated. It must not depend on a shared RNG
  stream position.

### What becomes fresh (non-deterministic)

- R6. In normal play, combat dice — attack rolls, damage, saving throws, initiative, opportunity
  attacks, and any monster-AI dice — are drawn from a non-deterministic source, not the run
  seed.
- R7. In normal play, all skill-check dice are drawn from that same non-deterministic source.
- R8. `startRun` and `continueRun` do not route the engine dice source through the seeded RNG.
- R9. A mid-run save/reload does not reproduce pending combat or skill-check results; upcoming
  rolls differ from what they would have been before the reload.

### Skill-check RNG fix

- R10. Skill-check resolution no longer constructs a per-check generator or uses `withSeededDice`;
  each check rolls through the shared engine dice path.
- R11. Consecutive skill checks are statistically independent — no correlation between checks in
  adjacent rooms or in the same challenge.

### Tests and balance sim

- R12. The balance sim and any test that asserts on specific roll outcomes explicitly opts into a
  seeded dice source; that opt-in is the only path that makes dice deterministic.
- R13. With the seeded-dice opt-in active, a full run is reproducible end to end, dice included —
  the same guarantee the sim relies on today.

---

## Key Flows

- F1. Re-rolling a seed for a better world
  - **Trigger:** the player enters or regenerates a seed on the title screen.
  - **Steps:** the dungeon, encounters, and loot are identical for that seed every time → the
    player starts a run → their fights and skill checks play out differently than any prior
    attempt on that seed.
  - **Outcome:** a seed is still meaningful to share or re-roll, but it does not hand out a
    scripted playthrough.
  - **Covers:** R1, R2, R6, R7.

- F2. Reloading after a bad fight
  - **Trigger:** the player reloads a save taken just before or during a combat.
  - **Steps:** the encounter, board, and enemies are the same (seeded) → the dice from that
    point forward are freshly random → the fight resolves differently.
  - **Outcome:** no reload-scumming a specific roll; the tactical situation is stable, the
    outcome is not.
  - **Covers:** R3, R9.

---

## Acceptance Examples

- AE1. **Covers R1, R2.** Two runs started on seed `abcd1234` present the identical dungeon
  layout, the identical monsters in each room, and the identical shop inventory.
- AE2. **Covers R6, R7.** Those same two runs produce different attack rolls, different damage,
  and different skill-check results.
- AE3. **Covers R9.** Saving before a boss, losing, reloading, and re-fighting yields a different
  sequence of rolls — the boss and arena are unchanged.
- AE4. **Covers R11.** Across a run, the pass/fail results of trap-spot checks in consecutive
  corridors show no correlation — long identical streaks occur only at the rate independent rolls
  would produce.
- AE5. **Covers R12, R13.** `tests/playthrough.sim.test.ts` still produces byte-identical run
  outcomes across repeated executions on the same seed list, because it opts into seeded dice.
- AE6. **Covers R5.** Rolling a room's loot, quitting before the drop is shown, reloading, and
  re-entering the room yields the same loot (it is keyed on `(seed, roomId)`, not stream
  position).

---

## Success Criteria

- A player who fails several skill checks in a row can attribute it to variance, not to a run
  that "already decided" — reloading changes the outcome, and streaks match independent-roll
  frequency.
- Sharing or re-rolling a seed still gets a player the same dungeon to explore.
- The balance sim remains a deterministic regression guard with no flakiness introduced by this
  change.
- `withSeededDice` and per-check `new Seed(...)` are gone from skill-check resolution.

---

## Scope Boundaries

### Deferred for later

- A dedicated "seeded run" / daily-challenge mode that pins dice too, for leaderboards or shared
  challenges — possible later via the same test opt-in, not built now.

### Outside this feature's scope

- Tuning the DC ladder, ability modifiers, proficiency, or advantage sources — this brainstorm is
  about roll *distribution and determinism*, not how hard checks are.
- Replacing the Mulberry32 PRNG or the `Seed.hashString` hash used for world generation.
- Combat-AI *decision* logic that is not a dice roll (targeting priority, movement choice) —
  deterministic and unaffected.
- Cryptographic-grade randomness — `Math.random` is sufficient for gameplay dice.
- Relabeling or redesigning the title-screen seed field.

---

## Dependencies / Assumptions

- The engine dice source is already pluggable: `src/engine/dice.ts` `setDiceRng` / `getDiceRng` /
  `resetDiceRng`, defaulting to `Math.random`. Making play non-deterministic is largely *not*
  calling `wireDiceToSeededRng()` and removing `withSeededDice`, not new infrastructure.
- All world-gen randomness already flows through explicit sub-seeds
  (`new Seed(`${seed}:dungeon`)`, `${seed}:${roomId}:drop`, `${runSeed}:pc${i}:${rerollCount}`,
  etc.) rather than the shared stream, so R5 is close to already-true; verify no world-gen path
  relies on `getRNG()` stream position.
- The balance sim wires seeded dice itself (`tests/helpers/simRun.ts`), so R12 is an inversion of
  the current default, not a rewrite.
- `continueRun` currently calls `initializeRNG(gsm.seed)` on load; this must remain for seeded
  world systems while no longer implying seeded dice.

---

## Outstanding Questions

### Deferred to planning

- Non-deterministic source shape: leave the engine dice at its `Math.random` default, or install
  a per-session `Seed` (random seed at run start) so a single session's rolls are at least
  internally inspectable/loggable. Both satisfy R6/R7.
- The exact opt-in surface for seeded dice in tests — a helper the sim calls, an env flag, or a
  `GameStateManager` option — so R12 is unambiguous and hard to forget.
- Whether any non-sim tests currently depend on deterministic combat/skill dice and need the
  opt-in added.
- Whether `continueRun` should also re-seed world systems that were already evaluated (it should
  not need to, given R5 — confirm during planning).

---

## Sources / Research

- `src/game/rng/seed.ts` — `Seed` (Mulberry32 variant), `Seed.hashString`, `initializeRNG`,
  `getRNG`, `isRNGInitialized`, `wireDiceToSeededRng` (routes `engine/dice` through the global
  seeded RNG, falls back to `Math.random` when uninitialized), the `roll*` helpers.
- `src/engine/dice.ts` — pluggable `rng` (default `Math.random`), `setDiceRng` / `getDiceRng` /
  `resetDiceRng`, `rollDie` / `rollD20` / `rollDamage` / `rollNotation` / `roll4d6DropLowest` /
  `generateInitiativeList`.
- `src/game/rooms/skillCheck.ts` — `withSeededDice`, and `resolveSoloCheck` / `resolveAssignedCheck`
  / `resolvePartyCheck` each building `new Seed(`${seed}:solo` | `:assigned` | `:pc${i}`)` and
  reading its first draw; `dcFor` DC ladder.
- `src/ui/context/GameContext.tsx` — `startRun` / `continueRun` calling `initializeRNG(seed)` +
  `wireDiceToSeededRng()`.
- `src/game/state/GameStateManager.ts` — skill-check call sites passing `${this.seed}:${roomId}:…`
  strings; the many `new Seed(`${this.seed}:${roomId}:…`)` world-gen sub-seeds (drop, tithe,
  oath, petition, shortcut, captive).
- `src/game/combat/GridEncounter.ts` — `new Seed(`${seed}:positions`)` for combatant starting
  positions (kept seeded, R3).
- `src/game/progression/rollScores.ts` — `new Seed(`${runSeed}:pc${i}:${rerollCount}`)` for
  ability scores (kept seeded, R4).
- `tests/playthrough.sim.test.ts`, `tests/helpers/simRun.ts` — the 24-seed balance regression run
  that must keep deterministic dice via the opt-in (R12, R13).
- `src/App.tsx` — title-screen seed input; blank falls back to
  `Math.random().toString(36).slice(2, 10)`.
