---
title: "refactor: Seeded world, fresh dice — decouple combat & skill rolls from the run seed"
date: 2026-09-08
type: refactor
status: ready
origin: docs/brainstorms/2026-09-07-fresh-dice-seeded-world-requirements.md
depth: standard
---

# refactor: Seeded world, fresh dice — decouple combat & skill rolls from the run seed

## Summary

World generation stays a pure function of the run seed (dungeon, encounters, loot, blessings,
riddles, ability scores, battlefield shape and start positions). Combat dice and skill-check
dice become non-deterministic in normal play — drawn from the engine's `Math.random` default
instead of the seeded stream — so a reload re-randomizes upcoming rolls and a shared seed no
longer hands out a scripted playthrough. The skill-check clustering bug is fixed in the same
pass: the per-check `new Seed(...)` / `withSeededDice` machinery is removed and every check rolls
through the shared engine dice path. A small test opt-in re-enables seeded dice for the 24-seed
balance sim and the skill-check unit tests so they stay deterministic regression guards.

Research finding: the only production wiring of seeded dice is two `wireDiceToSeededRng()` calls
at run start/continue; no code in `src/` reads the shared RNG stream (`getRNG()` / `rollInt` /
`rollFloat`) outside `seed.ts` itself, and ability-score rolls already roll off their own
sub-seed. The core change is a two-line deletion plus the skill-check rewrite; the larger surface
is test fallout.

---

## Problem Frame

Two problems, one root cause in how dice RNG is wired (see origin: Problem Frame).

**Skill checks cluster.** `resolveSoloCheck` / `resolveAssignedCheck` / `resolvePartyCheck` /
`resolveSkillChallenge` in `src/game/rooms/skillCheck.ts` each build a fresh `new Seed(...)` from
a short structured string (`<seed>:<roomId>:trap:solo`) via `withSeededDice` and read only that
generator's *first* draw. Consecutive rooms yield near-identical seed strings, and one round of
Mulberry32 mixing in `Seed.next()` does not fully decorrelate near-adjacent seeds — so runs of
skill checks across nearby rooms come out correlated. Combat rolls do not have this problem: they
advance one shared stream.

**Reproducibility is broader than wanted.** A run seed pins *everything*, including every attack
and save. `continueRun` re-runs `initializeRNG(gsm.seed)` and `wireDiceToSeededRng()` on load,
restarting the dice stream from position 0, so reloading in place can reproduce the same bad
roll. The desired behavior is a seed that reproduces the *world* while each playthrough's dice
are its own.

---

## Key Technical Decisions

### KTD1 — Non-deterministic play means *not* wiring dice, not a new random source

In normal play the engine dice source stays at its `Math.random` default (`src/engine/dice.ts`,
`let rng = Math.random`). "Making play non-deterministic" is deleting the two
`wireDiceToSeededRng()` calls in `startRun` / `continueRun` — no new infrastructure.

*Rejected:* installing a fresh per-session `Seed` (random seed captured at run start) so a
session's rolls are internally loggable/inspectable. It adds run-lifetime state, has no current
consumer (there is no roll log), and — if that session seed were ever persisted in the save — it
would reproduce rolls on reload, directly fighting R9. If a roll log is wanted later it can wrap
`setDiceRng` without re-seeding from the run seed (see origin: Outstanding Questions).

### KTD2 — `initializeRNG(seed)` stays in both `startRun` and `continueRun`

It is retained for the seeded world systems and for `generateRandomString`'s
"initialized ⇒ use the seeded generator" fallback. Research confirms no world-gen path depends on
the shared RNG *stream position* — every world sub-seed is `new Seed(`${seed}:<stable-id>`)`,
reconstructed on demand — so keeping `initializeRNG` is belt-and-suspenders, not load-bearing for
determinism. A code comment records this so a future reader does not "clean it up" (see origin:
Dependencies — "`continueRun` currently calls `initializeRNG` … this must remain").

### KTD3 — Skill checks roll straight through the engine dice path; the `seed` param is removed

`withSeededDice` and the three `new Seed(`${seed}:solo` | `:assigned` | `:pc${i}`)` wrappers are
deleted. Each resolver calls `pc.rollAbilityCheck(...)` directly, which already routes through
`src/engine/dice.ts`. The now-dead `seed: string` parameter is **dropped** from
`resolveSoloCheck` / `resolveAssignedCheck` / `resolvePartyCheck` / `resolveSkillChallenge` and
its ~10 call sites in `GameStateManager.ts` / `events.ts` — `tsc` flags every missed one. A
leftover ignored parameter on four core resolvers is exactly the cruft that misleads the next
reader; the call-site edits are mechanical string-argument deletions.

*Rejected:* keeping `seed` as an ignored parameter to minimize churn. Lower diff, worse
interface — the parameter's name would keep implying a determinism guarantee that no longer
exists.

### KTD4 — Seeded dice is a test opt-in via one helper, `enableSeededDice(seed)`

A new `tests/helpers/seededDice.ts` exports `enableSeededDice(seed: string)` and
`disableSeededDice()`. This is the single, named, greppable path that makes dice deterministic
(R12).

- `enableSeededDice(seed)` = `resetRNG(); resetDiceRng(); initializeRNG(seed); wireDiceToSeededRng()`
  — the same ordering `tests/helpers/simRun.ts` uses inline today. `initializeRNG` already does
  `globalRNG = new Seed(seed)` (a fresh generator at stream position 0), so the leading
  `resetRNG()` / `resetDiceRng()` are belt-and-suspenders and symmetry with `disableSeededDice`,
  not load-bearing — but keeping them makes "every call restarts at position 0" true by
  construction, which the paired-comparison technique below relies on.
- `disableSeededDice()` = `resetRNG(); resetDiceRng()` — back to the `Math.random` default.

`tests/helpers/simRun.ts` switches its inline `resetRNG` / `resetDiceRng` / `initializeRNG` /
`wireDiceToSeededRng` to `enableSeededDice`. Because every `enableSeededDice(seed)` call restarts
the generator at stream position 0, a test can call it before each of two paired resolver calls
to get identical draws — the technique `tests/game/checkGear.test.ts` uses today to isolate a
gear bonus delta.

*Rejected:* an env flag (global, easy to forget, hard to scope per-test); a `GameStateManager`
constructor option (works for GSM-driven tests but not for the direct `resolveSoloCheck` calls in
`skillCheck.test.ts` / `checkGear.test.ts`); and a **functional `rng?: () => number` parameter**
threaded through the four resolvers (default: engine dice). The functional param sounds cleaner —
no global mutation — but the resolvers call `pc.rollAbilityCheck(...)`, which reaches `rollD20` /
`rollDamage` deep in `src/engine/dice.ts`; a real injected RNG would have to thread through that
whole call chain, not just the ~10 resolver call sites. The global `setDiceRng` seam is the one
combat already uses (`wireDiceToSeededRng`), so the opt-in reuses proven infrastructure and adds
zero production parameters.

### KTD5 — The balance sim will shift; re-baseline the *guard*, do not fold a balance change into this refactor

Removing `withSeededDice` makes the sim's skill checks draw from the shared seeded stream instead
of per-check seeds. The run stays byte-identical across repeats on one seed list (R13 / AE5), but
absolute outcomes move — the naive-play win rate may leave the current `[0.55, 0.78]` band.

**Default response: adjust the sim's asserted bands (with a comment), not `tuning.ts`.** This
change is scoped to roll *determinism*, and the origin explicitly places combat/check difficulty
tuning out of scope. A `MONSTER_DAMAGE_SCALE` edit ships a balance change felt by every player
inside a PR framed as a determinism fix, where it gets no dedicated balance scrutiny — so it is
**not** the default here. Touch `tuning.ts` only on a deliberate, separately-justified call that
the shipped naive-play difficulty (not just the seeded sim number) has genuinely moved off
target; otherwise widen the band, comment why, and leave a follow-up note for a standalone
balance pass.

**The re-baseline is iterative, not one-shot.** Once skill checks draw from the shared stream,
each check's outcome depends on how many combat/initiative/OA draws preceded it — so any change
that alters combat roll volume (a `MONSTER_DAMAGE_SCALE` nudge included) re-rolls every
downstream check. Re-capture the characterization aggregates after each such change; budget for
2–3 passes if `tuning.ts` is touched at all.

**Check every asserted band, not just win rate.** `tests/playthrough.sim.test.ts` asserts win
rate *and* progression/income bands (TPK-floor spread, level-at-win, fights/run). A knob turn or
band edit that fixes win rate must leave the others in band too; if it cannot, that is a
multi-band re-baseline (or a real balance regression), not a one-line fix.

See `balance-sim-harness` memory: the sim is the tuning regression guard.

*Note:* if decorrelating skill checks moves the aggregate win rate on its own, the old per-check
first-draw seeding was itself biased (checks systematically easier or harder than fair dice) —
worth characterizing before attributing the shift to combat.

---

## High-Level Technical Design

### Where each roll gets its randomness

| Roll category | Today | After this change (normal play) | After this change (sim / test opt-in) |
|---|---|---|---|
| Dungeon graph, room kinds, encounter comp, loot, blessings, riddles, elite tolls, drops | `new Seed(`${seed}:<id>`)` sub-seeds | unchanged — seeded | unchanged — seeded |
| Ability-score rolls (party creation) | `new Seed(`${runSeed}:pc${i}:${rerollCount}`)` | unchanged — seeded | unchanged — seeded |
| Battlefield archetype, hazards, combatant start positions | `new Seed(`${encSeed}:positions`)` etc. | unchanged — seeded | unchanged — seeded |
| Combat dice — attack, damage, saves, initiative, OA, monster-AI dice | engine dice ← seeded stream (`wireDiceToSeededRng`) | engine dice ← `Math.random` | engine dice ← seeded stream (`enableSeededDice`) |
| Skill-check dice | per-check `new Seed(...)` via `withSeededDice` | engine dice ← `Math.random` | engine dice ← seeded stream (`enableSeededDice`) |

### Dice wiring

```mermaid
flowchart TD
  subgraph World["World generation — always seeded (unchanged)"]
    WS["new Seed(`${runSeed}:<stable id>`)"] --> WG[dungeon / loot / encounters / ability scores / positions]
  end

  subgraph Engine["engine/dice.ts — pluggable `rng`, default Math.random"]
    RNG["rng()"] --> RD[rollD20 / rollDamage / rollNotation / initiative]
    RD --> AC[Character.rollAbilityCheck]
  end

  START["startRun / continueRun"] -->|"initializeRNG(seed)  (KEEP — world sub-seeds)"| WS
  START -.->|"wireDiceToSeededRng()  — REMOVED"| RNG

  SC[skillCheck.ts resolvers] -->|"withSeededDice(new Seed(...))  — REMOVED"| RNG
  SC -->|"now: direct call"| AC

  TESTOPTIN["enableSeededDice(seed)  (tests/helpers, opt-in only)"] -->|"initializeRNG + wireDiceToSeededRng"| RNG
```

---

## Implementation Units

### U1. Seeded-dice test opt-in helper

**Goal:** One named, greppable path that makes engine dice deterministic in a test. Nothing else
in the change is a determinism opt-in.

**Requirements:** R12, R13. See KTD4.

**Dependencies:** none.

**Files:**
- `tests/helpers/seededDice.ts` — new: `enableSeededDice(seed: string): void` and
  `disableSeededDice(): void`.
- `tests/helpers/simRun.ts` — replace the inline `resetRNG()` / `resetDiceRng()` /
  `initializeRNG(seed)` / `wireDiceToSeededRng()` block with a single `enableSeededDice(seed)`
  call; behavior is identical (same four calls, same order).

**Approach:**
- `enableSeededDice(seed)` = `resetRNG(); resetDiceRng(); initializeRNG(seed); wireDiceToSeededRng()`
  (see KTD4 — the leading resets are belt-and-suspenders; `initializeRNG` already fresh-Seeds).
  Re-callable: every call restarts the generator at stream position 0.
- `disableSeededDice()` = `resetRNG(); resetDiceRng()` — back to the `Math.random` default.
- No production imports. Pure re-export/compose of existing `src/game/rng/seed.ts` and
  `src/engine/dice.ts` functions.

**Patterns to follow:** the existing `installSrdShims` / `removeSrdShims` pair in
`tests/helpers/simRun.ts` (small paired setup/teardown helpers).

**Test scenarios:** `Test expectation: none — test infrastructure. It is exercised by U2, U4,
and U5; a direct test would only restate its two-line body.`

**Verification:** `tests/playthrough.sim.test.ts` still passes unchanged after `simRun.ts` is
repointed at the helper (same seeded behavior, just routed through one function); `tsc --noEmit`
+ lint clean.

---

### U2. Live runs stop wiring dice to the seeded RNG

**Goal:** In normal play, combat / initiative / opportunity-attack / monster-AI dice come from
`Math.random`, not the run seed. A reload re-randomizes upcoming rolls. The world is still fully
reproducible from the seed.

**Requirements:** R1, R2 (preserved and asserted), R6, R8, R9; F1, F2. See KTD1, KTD2.

**Dependencies:** U1 (the new suite's seeded-opt-in comparison case calls `enableSeededDice`).

**Files:**
- `src/ui/context/GameContext.tsx` — remove the `wireDiceToSeededRng()` call in `startRun` and
  the one in `continueRun`; keep `initializeRNG(seed)` / `initializeRNG(gsm.seed)`; add a comment
  on each noting it is retained for seeded world sub-seeds + `generateRandomString`, not dice.
  Drop `wireDiceToSeededRng` from the import if unused elsewhere in the file.
- `src/game/rng/seed.ts` — reword the `wireDiceToSeededRng` docstring: it is now a test/sim
  opt-in, not a run-start call.
- `tests/game/freshDice.test.ts` — new.

**Approach:**
- Pure deletion in `GameContext.tsx`; `src/engine/dice.ts` needs no change (its default `rng` is
  already `Math.random`).
- The new suite drives `GameStateManager` directly (mirroring `tests/helpers/simRun.ts`) with
  **no** `enableSeededDice` call for the "normal play" cases, and with `enableSeededDice` for the
  "sim opt-in still reproducible" case. `src/engine/dice.ts` `rng` is module-level state that
  persists between tests in a file, so the suite runs `afterEach(() => disableSeededDice())` —
  otherwise the "no opt-in ran ⇒ `getDiceRng()` is `Math.random`" assertion passes or fails on
  test order.

**Patterns to follow:** `tests/helpers/simRun.ts` for building a party + dungeon + `GameStateManager`
without the React layer; `tests/game/saveSystem.test.ts` for save/reload round-tripping.

**Test scenarios:**
- Covers AE1. Two `GameStateManager`s built from the same seed present the identical dungeon
  graph, identical monsters per room, and identical shop stock.
- Covers AE2. Those two managers, played through the first combat, produce a different sequence
  of attack/damage/save results (assert the ordered roll list differs).
- Covers R6. Initiative order for the first encounter differs between two same-seed managers
  (initiative is engine dice).
- Covers AE3 / R9. Serialize a manager mid-combat via the save system, deserialize it twice, run
  the same fight to completion from each — the two roll sequences differ; the encounter roster,
  board, and enemy stats are identical.
- Covers R8. After constructing a manager for a fresh run, `getDiceRng()` is the `Math.random`
  default (not a seeded closure) — assert `getDiceRng() === Math.random` when no opt-in ran.
- With `enableSeededDice(seed)` active, two managers on that seed produce the identical roll
  sequence (the opt-in path still fully reproduces — pre-check for U5 / AE5).

**Verification:** `freshDice.test.ts` green; the existing suite is unaffected (no other test uses
`GameContext`); `tsc --noEmit` + lint clean.

---

### U3. Skill checks roll through the shared engine dice path

**Goal:** No skill-check resolver constructs a per-check generator. Every check rolls through
`src/engine/dice.ts` like combat does, so consecutive checks are statistically independent.

**Requirements:** R7, R10, R11. See KTD3.

**Dependencies:** none (the src change is independent of U2; its test fallout is U4).

**Files:**
- `src/game/rooms/skillCheck.ts` — the four resolvers seed differently today, so remove it in
  three steps:
  (a) In `resolveSoloCheck` / `resolveAssignedCheck` / `resolvePartyCheck`, delete the explicit
      `withSeededDice(new Seed(...), …)` wrapper around the roll block; the body calls
      `pc.rollAbilityCheck(...)` directly.
  (b) In `resolveSkillChallenge`, which has no wrapper, delete the internal `${seed}:ob${j}`
      seed-string composition it passes down per obstacle (see Approach).
  (c) Remove the now-dead `seed: string` parameter from all four exported resolver signatures
      and delete the `withSeededDice` helper + its `Seed` import. Update the module docstring's
      "Determinism:" paragraph.
- `src/game/state/GameStateManager.ts` — drop the seed-string argument at the 7 resolver call
  sites (`resolveSoloCheck` ×3, `resolveAssignedCheck` ×3, plus the manual challenge loop near
  L1758 that mirrors `resolveSkillChallenge`).
- `src/game/rooms/events.ts` — drop the seed argument at the one `resolveSoloCheck` call site.
- `src/game/rooms/pantheon.ts` — verify it only *builds* challenge input; drop a seed argument
  only if it passes one through.
- `src/game/loot/consumables.ts` — fix the stale module-comment reference to `withSeededDice`
  (line ~7) so it no longer describes a removed mechanism.

**Approach:**
- Straight deletions — no behavior added, only the per-check seeding removed. `rollAbilityCheck`
  already funnels through the pluggable engine `rng`, so in play it is `Math.random` and under
  `enableSeededDice` it is the shared seeded stream.
- `resolvePartyCheck`'s per-member loop and `resolveSkillChallenge`'s per-obstacle loop now
  advance the one shared stream in order rather than each drawing a per-index seed's first value.

**Patterns to follow:** how combat resolvers (`resolveAttack` / `resolveSpell`) already call
engine dice with no local seeding.

**Test scenarios:** re-fixtured in U4 (the outcome *values* shift). U3's own bar is a clean
compile: `tsc --noEmit` passes with every call site updated, and `grep -r "withSeededDice"
src/` returns nothing.

**Verification:** `tsc --noEmit` clean; `withSeededDice` and per-check `new Seed(...)` are gone
from `src/game/rooms/skillCheck.ts`; lint clean. (Test suite is expected red here until U4 —
call out in the commit body.)

---

### U4. Re-fixture skill-check tests and assert roll independence

**Goal:** The skill-check tests are deterministic again via the opt-in, with expectations updated
to the shared-stream outcomes, and a new test shows consecutive checks are uncorrelated.

**Requirements:** R5 (asserted via AE6), R11, R12, R13; AE4, AE6. See KTD3, KTD4.

**Dependencies:** U1, U2 (extends `tests/game/freshDice.test.ts`, which U2 creates), U3.

**Files:**
- `tests/game/skillCheck.test.ts` — add `enableSeededDice(...)` / `disableSeededDice()` around
  the deterministic cases; re-record expected pass/fail and roll totals; for the paired
  "same seed ⇒ same result" cases, call `enableSeededDice(seed)` before *each* call so both draw
  from stream position 0; drop the removed `seed` argument everywhere.
- `tests/game/checkGear.test.ts` — same pattern: `enableSeededDice('s')` before each of the two
  `resolveSoloCheck` calls so the face is identical and the only delta is the gear bonus; update
  the comment that says "resolveSoloCheck seeds its own dice".
- `tests/game/pantheon.test.ts` — drop the `seed` argument from the three `resolveSkillChallenge`
  calls; wrap the deterministic assertions in the opt-in; re-record.
- Affected `tests/game/gsm*.test.ts` — sweep every room test that drives a skill check and
  asserts a specific pass/fail or roll value (`gsmEvent`, `gsmGod`, `gsmPuzzle`, `gsmOath`,
  `gsmGate`, `gsmToll`, `events` — confirm by running the suite after U3). Each already wires
  seeded dice via its setup; update the *expected outcome* to the new shared-stream value, or
  re-pick the room/seed in the fixture to land the intended pass/fail.
- `tests/game/freshDice.test.ts` — extend (from U2):
  - **AE4 (deterministic — the real regression guard).** Under `enableSeededDice('ae4-indep')`,
    run 1000 consecutive `resolveSoloCheck` calls at a fixed DC/modifier near 50%. The sequence
    is fully reproducible, so assert `maxStreak <= 15` — a bound the known sequence clears with
    margin, and one that a re-introduced per-check `new Seed(...)` (drawing a first value off
    near-identical strings) would blow past. This is the non-flaky guard.
  - **AE4 (distribution sanity — `Math.random`, loose).** With no opt-in, run 2000 checks;
    assert both outcomes occur and `maxStreak <= 30`. Honest union bound at p≈0.5:
    `~2000 · 2^-29 ≈ 4e-6` per run — rare enough for CI. (Not `~1e-6`; a run of length `k` over
    `n` trials is `~n · 2^-(k-1)`.) If the fixed DC lands off 50%, widen to 32.
  - **AE6** — build a manager, drive it to a treasure room, roll the drop, record it; round-trip
    the manager through the save system (or rebuild from the same seed), re-enter the same room,
    assert the loot is byte-identical — with **no** seeded-dice opt-in, proving loot is keyed on
    `(seed, roomId)` not stream position.

**Approach:**
- The re-fixture is mechanical: run the suite after U3, read the new actual, decide per
  assertion whether the intent was "this specific value" (update it) or "a pass here / a fail
  here" (re-pick the seed string in the fixture to produce it).
- The independence test is deliberately loose — a bound check, not a chi-square — to be a
  regression guard without flaking.

**Patterns to follow:** existing `beforeEach(() => { resetRNG(); resetDiceRng(); })` in
`skillCheck.test.ts` — becomes `disableSeededDice()` (same calls) with per-test
`enableSeededDice(...)` where determinism is asserted.

**Test scenarios:** this unit *is* test work; the scenarios above are its content.

**Verification:** `npx vitest run tests/game/` green; `skillCheck.test.ts`, `checkGear.test.ts`,
`pantheon.test.ts`, and the swept `gsm*` tests pass; the AE4 streak test and AE6 loot test pass;
`tsc --noEmit` + lint clean.

---

### U5. Re-baseline the balance sim guard

**Goal:** The 24-seed sim is still a deterministic regression guard and all its asserted bands
match post-change reality — without folding a player-facing balance change into this refactor.

**Requirements:** R13; AE5. See KTD5.

**Dependencies:** U1, U3.

**Files:**
- `tests/playthrough.sim.test.ts` — re-record the printed aggregates in comments; **widen the
  asserted bands (win rate and any progression/income band that moved) with a comment** citing
  this change as the cause. This is the default and expected edit.
- `src/game/config/tuning.ts` — **not touched by default.** A `MONSTER_DAMAGE_SCALE` change is
  in scope only on a deliberate, separately-recorded decision that the *shipped* naive-play
  difficulty has genuinely moved off target (see KTD5) — not merely to make the seeded sim
  number land where it did before. If that decision is made, it rides its own commit with a
  before/after aggregate table, and the characterization is re-captured after the knob turn
  (skill checks are now coupled to combat roll volume — KTD5).
- `tests/helpers/simRun.ts` — no change beyond U1's helper repoint; confirm it still calls the
  opt-in so the run stays seeded end to end.

**Approach:**
- Run `npx vitest run tests/playthrough.sim.test.ts` twice on the same seed list; confirm
  byte-identical aggregates (AE5 / R13).
- Compare every asserted band (win rate, TPK-floor spread, level-at-win, fights/run) to the
  pre-change characterization. Widen each band that moved, with a comment.
- Only if the *shipped-difficulty* judgment in KTD5 says so: nudge `MONSTER_DAMAGE_SCALE` on a
  separate commit, re-run, re-capture, re-check every band.

**Execution note:** Characterization-first — capture the current sim aggregates *before* U1/U3
land (they are on `main` today) so the "expected shift" is a measured delta. Because the shift is
iterative (KTD5), re-capture after any later `tuning.ts` change rather than reusing the first
measurement.

**Test scenarios:**
- Covers AE5 / R13. Two consecutive executions of the sim on the fixed seed list produce
  identical per-seed outcomes (win/loss, floor, level, fights).
- Every asserted band (win rate, TPK-floor spread, level-at-win, fights/run) passes after the
  band widening — no assertion left failing, none silently removed.

**Verification:** `tests/playthrough.sim.test.ts` green and stable across repeated runs; every
band assertion passes; the diff is band-bound edits plus comments, with **no `tuning.ts` change**
unless the KTD5 shipped-difficulty decision was explicitly made and recorded on its own commit.

---

## Key Flows

- **F1. Re-rolling a seed for a better world** (origin F1; covers R1, R2, R6, R7). The player
  enters or regenerates a seed on the title screen → the dungeon, encounters, and loot are
  identical for that seed every time → their fights and skill checks play out differently than
  any prior attempt on that seed. A seed is still meaningful to share or re-roll; it does not
  hand out a scripted playthrough.
- **F2. Reloading after a bad fight** (origin F2; covers R3, R9). The player reloads a save
  taken just before or during a combat → the encounter, board, and enemies are the same (seeded)
  → the dice from that point forward are freshly random → the fight resolves differently. No
  reload-scumming a specific roll.

---

## Acceptance Examples

| AE | Statement | Unit(s) |
|---|---|---|
| AE1 | Two runs on seed `abcd1234` present the identical dungeon layout, monsters, and shop inventory. | U2 |
| AE2 | Those two runs produce different attack rolls, damage, and skill-check results. | U2 (combat), U4 (skill) |
| AE3 | Saving before a boss, losing, reloading, and re-fighting yields a different sequence of rolls; the boss and arena are unchanged. | U2 |
| AE4 | Across a run, consecutive trap-spot checks show no correlation — long identical streaks occur only at independent-roll frequency. | U4 |
| AE5 | `tests/playthrough.sim.test.ts` still produces byte-identical outcomes across repeated executions, because it opts into seeded dice. | U5 |
| AE6 | Rolling a room's loot, quitting before the drop is shown, reloading, and re-entering yields the same loot (keyed on `(seed, roomId)`). | U4 |

---

## Success Criteria

- A player who fails several skill checks in a row can attribute it to variance — reloading
  changes the outcome, and streaks match independent-roll frequency.
- Sharing or re-rolling a seed still gets a player the same dungeon to explore.
- The balance sim remains a deterministic regression guard with no new flakiness.
- `withSeededDice` and per-check `new Seed(...)` are gone from skill-check resolution;
  `grep -r "withSeededDice" src/` is empty.

---

## Scope Boundaries

### Deferred for later (from origin)

- A dedicated "seeded run" / daily-challenge mode that pins dice too, for leaderboards or shared
  challenges — reachable later via the same test opt-in, not built now.

### Outside this feature's scope (from origin)

- Tuning the DC ladder, ability modifiers, proficiency, advantage sources, or `MONSTER_DAMAGE_SCALE`
  — this is about roll distribution and determinism, not difficulty. U5 re-baselines the sim's
  *asserted bands*; a `tuning.ts` change is out of scope unless a deliberate KTD5 decision brings
  it in on its own commit.
- Replacing the Mulberry32 PRNG or the `Seed.hashString` hash used for world generation.
- Combat-AI *decision* logic that is not a dice roll (targeting priority, movement choice) —
  deterministic and unaffected.
- Cryptographic-grade randomness — `Math.random` is sufficient for gameplay dice.
- Relabeling or redesigning the title-screen seed field.

### Deferred to follow-up work (plan-local)

- A roll log / dice-history inspector (would be the natural home for a per-session seed — see
  KTD1). Not needed for this change.
- Removing `initializeRNG` from the run path entirely once it is proven that nothing — including
  `generateRandomString` and the `rollInt` / `rollFloat` family — needs the global generator in
  play. This plan keeps it (KTD2); a later cleanup could delete it.

---

## Open Questions (deferred to implementation)

- The exact set of `gsm*.test.ts` files that assert on a skill-check outcome and need
  re-fixturing — known only after U3 lands and the suite is run (U4 sweeps them; the list in U4's
  Files is the expected set, to be confirmed).
- How far the balance sim's bands move after the shared-stream switch, and which of them
  (win rate, TPK-floor spread, level-at-win, fights/run) need widening (U5 measures it against the
  characterization capture).
- Whether the *shipped* naive-play difficulty — not just the seeded sim number — actually moved,
  which is the KTD5 gate for touching `tuning.ts` at all. Resolve deliberately, on its own commit.
- The exact numeric bound for the `Math.random` distribution-sanity half of the AE4 test — 30 is
  the honest union-bound starting point (`~4e-6`/run at 2000 samples); widen to ~32 if the fixed
  DC lands off 50%. The deterministic half uses a fixed seed and needs no tuning.

---

## Risks & Dependencies

| Risk | Impact | Mitigation |
|------|--------|------------|
| Removing `withSeededDice` shifts skill-check outcomes in many `gsm*` room tests at once, and a re-fixture that just "updates expected to actual" can paper over a real regression. | Medium — silent behavior change hidden by rubber-stamped expectations. | U4 requires a per-assertion judgment: was the intent "this value" or "a pass/fail here"? Re-pick the fixture seed for the latter. Characterization capture in U5 gives a measured delta for the sim, not a guess. |
| The sim's asserted bands move, and a fix that chases the win rate with `MONSTER_DAMAGE_SCALE` silently ships a player-facing balance change inside a determinism PR (or breaks a secondary band — TPK-floor spread, level-at-win — while fixing win rate). | Medium — an un-scrutinised balance shift, or CI red on a band nobody re-checked. | KTD5: band widening (with a comment) is the **default**; `tuning.ts` is out of scope unless a deliberate, separately-committed shipped-difficulty decision is made. U5 checks every band, not just win rate. The re-baseline is iterative — re-capture after any knob turn. If decorrelation alone moves the win rate, the old per-check seeding was biased; characterize that before attributing it to combat. |
| A world-gen path is later found to depend on the shared RNG stream position after all (research says none does today). | Low–Medium — a "seeded" system becomes reload-sensitive. | KTD2 keeps `initializeRNG` in both run paths, so the global generator still exists at stream position 0 on load. U2's AE6 loot round-trip test is the regression guard; U4 extends it. |
| `enableSeededDice` re-seeding to position 0 on every call masks a test that *should* be advancing one stream across calls. | Low — a paired test passes for the wrong reason. | KTD4 documents the re-seed semantics on the helper; U4's independence test runs its 1000 / 2000 checks under a **single** opt-in (or none), exercising stream advancement, not per-call re-seeding. Per-call `enableSeededDice` is used only for the paired same-face comparisons where identical draws are the point. |
| `resolvePartyCheck` / `resolveSkillChallenge` loops that drew a per-index seed now consume the shared stream in order — a caller that previously relied on member `i`'s roll being independent of member `i-1`'s gets a different joint distribution. | Low — the marginal distribution per roll is unchanged; only cross-roll independence within one challenge changes, which is the *intended* fix (R11). | Called out here so U4's re-fixture treats a flipped multi-member outcome as expected, not a bug. |

**Dependencies / assumptions (verified this session):**

- The only production callers of `wireDiceToSeededRng()` are `src/ui/context/GameContext.tsx`
  lines ~93 (`startRun`) and ~117 (`continueRun`).
- No file in `src/` calls `getRNG()`, `rollInt`, `rollFloat`, `rollChance`, or `rollPick`
  outside `src/game/rng/seed.ts` — world gen uses only `new Seed(`${seed}:<id>`)` sub-seeds, so
  R5 is already effectively true.
- `src/game/progression/rollScores.ts` rolls ability scores off its own
  `new Seed(`${runSeed}:pc${i}:${rerollCount}`)` and never touches engine dice — R4 needs no
  change.
- `src/game/combat/GridEncounter.ts` places combatants off `new Seed(`${seed}:positions`)` —
  R3 needs no change.
- `tests/helpers/simRun.ts` `playFullRun` calls `initializeRNG` + `wireDiceToSeededRng` itself
  (not via `GameContext`), so U2's `GameContext` deletion does not touch the sim — U5's shift
  comes entirely from U3 removing `withSeededDice`.
- `src/game/save/saveSystem.ts` has no RNG/dice code — reload determinism today is purely
  `continueRun` re-running `initializeRNG` + `wireDiceToSeededRng`; after U2 the second call is
  gone and reload re-randomizes (R9).
- `@testing-library/react` + jsdom are configured, but U2's suite drives `GameStateManager`
  directly (like `simRun.ts`), so no React render is needed.

---

## Sources & Research

- `src/game/rng/seed.ts` — `Seed` (Mulberry32 variant), `hashString`, `initializeRNG` / `getRNG`
  / `isRNGInitialized` / `resetRNG`, `wireDiceToSeededRng` (routes `engine/dice` through the
  global seeded RNG, falls back to `Math.random` when uninitialized), the `roll*` helpers.
- `src/engine/dice.ts` — pluggable `rng` (default `Math.random`), `setDiceRng` / `getDiceRng` /
  `resetDiceRng`, `rollDie` / `rollD20` / `rollDamage` / `rollNotation` / `roll4d6DropLowest` /
  `generateInitiativeList`.
- `src/game/rooms/skillCheck.ts` — `withSeededDice`; `resolveSoloCheck` / `resolveAssignedCheck`
  / `resolvePartyCheck` each `withSeededDice(new Seed(`${seed}:solo` | `:assigned` | `:pc${i}`))`
  and read its first draw; `resolveSkillChallenge`; `dcFor` DC ladder.
- `src/ui/context/GameContext.tsx` — `startRun` / `continueRun` calling `initializeRNG(seed)` +
  `wireDiceToSeededRng()` (the two calls U2 removes).
- `src/game/state/GameStateManager.ts` — the 7 skill-check call sites passing
  `${this.seed}:${roomId}:…` strings; the manual challenge loop near L1758; the many
  `new Seed(`${this.seed}:${roomId}:…`)` world-gen sub-seeds (drop, tithe, oath, petition,
  shortcut, captive) — all untouched.
- `src/game/progression/rollScores.ts` — `new Seed(`${runSeed}:pc${i}:${rerollCount}`)` for
  ability scores (kept seeded, R4).
- `src/game/combat/GridEncounter.ts` — `new Seed(`${seed}:positions`)` for combatant start
  positions (kept seeded, R3).
- `src/game/loot/consumables.ts` — stale module-comment reference to `withSeededDice` (fix in U3).
- `tests/playthrough.sim.test.ts`, `tests/helpers/simRun.ts` — the 24-seed balance run;
  `simRun.ts` wires seeded dice inline (U1 repoints it at `enableSeededDice`).
- `tests/game/skillCheck.test.ts`, `tests/game/checkGear.test.ts`, `tests/game/pantheon.test.ts`
  — direct resolver tests that rely on `withSeededDice`'s per-seed determinism (re-fixtured in U4).
- `src/App.tsx` — title-screen seed input; blank falls back to
  `Math.random().toString(36).slice(2, 10)` (unchanged).
- Origin: `docs/brainstorms/2026-09-07-fresh-dice-seeded-world-requirements.md`.
- Memory: `balance-sim-harness` — `tests/playthrough.sim.test.ts` is the tuning regression guard;
  naive-play win target ~65%.
