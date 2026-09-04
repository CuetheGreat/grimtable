---
title: "feat: Interactive Divine Trial"
date: 2026-09-04
type: feat
depth: standard
status: draft
deepened: 2026-09-04
---

# feat: Interactive Divine Trial

## Summary

Make the `god` room's skill-challenge trial interactive. Today `GameStateManager.move()`
rolls the entire 5-obstacle challenge automatically on room entry, so the player only reads
the result before picking a blessing. This plan replaces that with a stepped state machine —
the player assigns a living PC to each obstacle before it rolls — bringing the Divine Trial
in line with Puzzle (`pendingPuzzle`) and Collapsing Cavern (`pendingCollapse`) and with the
spec in `docs/core-gameplay-design.md` §115. The post-trial blessing / favor / petition flow
is unchanged.

> The slotted inventory & equipment system that was originally bundled with this work is now
> planned separately in `docs/plans/2026-09-04-002-feat-slotted-equipment-system-plan.md`
> (they share no code).

---

## Problem Frame

`docs/core-gameplay-design.md` §115 specifies the skill-challenge flow: *"Each 'round' the
player assigns one PC + one ability to the next obstacle; DC per obstacle. Running tally
shown."* Puzzle rooms and Collapsing Cavern implement exactly that. The Divine Trial does not:
`move()` (`src/game/state/GameStateManager.ts` ~line 1304) calls
`resolveSkillChallenge(party, trial, seed)` inline, which auto-assigns which PC attempts each
obstacle and auto-rolls every step. `pendingGod` then holds the finished `ChallengeResult`,
and the player's only interaction is choosing a blessing from the outcome-scaled offer. This
is a spec deviation and the reason a Divine Trial "just happens" — you walk in and the dice
are already cast. `docs/core-gameplay-design.md` §5 also lets a player *decline* the trial
(spend 2 Favor to petition instead); the auto-roll-on-entry forecloses that too.

Bringing the trial up to the puzzle pattern is low-risk: the helpers already exist
(`resolveAssignedCheck`, `displayCheckModifier`, `isSkillProficient`), and `pendingPuzzle` /
`pendingCollapse` are working precedents.

---

## Requirements

| ID | Requirement | Source |
|----|-------------|--------|
| R1 | The Divine Trial resolves one obstacle at a time; the player assigns a living PC to each obstacle before it rolls | `docs/core-gameplay-design.md` §115 |
| R2 | The in-progress trial shows the running success/failure tally, the current obstacle's skill/ability and DC, and each candidate PC's check modifier + proficiency | §115; mirrors `puzzleView` |
| R3 | The trial ends on 3 successes **or** 3 failures **or** all obstacles exhausted; the post-trial blessing / favor / petition / decline flow is unchanged | §136; existing `pendingGod` behavior |
| R4 | The assigned PC's fit with the obstacle affects the roll — a thematically fitting PC rolls with advantage, a clearly unfitting one with disadvantage — so the choice carries mechanical weight | §115, §3.2 ("A thematically perfect assignment grants advantage; a nonsensical one grants disadvantage"); mirrors `puzzleThematic` |
| R5 | Angering a god (`outcome === 'zero'` and ≥2 crit-misses across the rolled steps) still applies its removable curse | existing `angeredBy` |
| R6 | A headless / "resolve automatically" path resolves the whole trial without per-step input, and produces a **byte-identical** `ChallengeResult` to walking the same seed step by step | parity with combat `runToEnd`; `pantheon.test.ts` uses `resolveSkillChallenge` directly |
| R7 | The player is never stuck: if no living PC can be assigned (all downed), the trial auto-resolves rather than presenting only disabled buttons | soft-lock guard |
| R8 | `canSave()` remains false for the whole `god` phase, including while a trial is in progress | parity with Puzzle; already true — no code change |

---

## High-Level Technical Design

`pendingGodTrial` holds the in-progress cursor (parallel to `pendingPuzzle` /
`pendingCollapse`); `pendingGod` (unchanged) holds the finished result + blessing offer.
`buildGodTrial(god, partyLevel, dcDelta)` already returns exactly the opts
`resolveSkillChallenge` needs — `{ obstacles, successesNeeded: 3, failuresAllowed: 3,
partyLevel }` — and all six pantheon trials are the standard 3/3/5 shape (`STANDARD_SUCCESSES`
/ `STANDARD_FAILURES` in `pantheon.ts`), so the cursor's thresholds come straight from that
object rather than being hard-coded.

```
move() enters kind === 'god'
  ├─ trial = buildGodTrial(god, this.partyLevel(), this.mods.checkDcDelta)   (unchanged)
  ├─ pendingGodTrial = { godId, obstacles: trial.obstacles, cursor: 0,
  │                      successes: 0, failures: 0,
  │                      successesNeeded: trial.successesNeeded,
  │                      failuresAllowed: trial.failuresAllowed,
  │                      steps: [], seed }
  └─ phase = 'god'          (nothing rolled yet)

availableActions('god')
  ├─ pendingGodTrial set → godAssign(pcName) per living PC, + godResolveTrial
  └─ pendingGod set       → godChoose / godTakeFavor / godPetition / leaveGod  (unchanged)

godAssign(pcName)
  ├─ guard: phase === 'god' && pendingGodTrial && pc is living
  ├─ thematic = godThematic(godId, pc, obstacles[cursor]) ?? obstacles[cursor].thematic
  ├─ step = resolveAssignedCheck(party, {…obstacles[cursor], thematic}, pcName,
  │                              `${seed}:ob${cursor}`, partyLevel)
  ├─ steps.push(step); cursor++; tally successes / failures
  └─ STOP when  successes >= successesNeeded
             || failures  >  failuresAllowed        ← matches resolveSkillChallenge's guard
             || cursor    >= obstacles.length
     → finalizeGodTrial(resultFromSteps())

godResolveTrial()   (R6, R7)
  └─ resolveSkillChallenge(party, buildGodTrial(god, partyLevel, dcDelta), seed)
     → finalizeGodTrial(that result)

finalizeGodTrial(result)   (the block currently inline in move() ~lines 1306-1315)
  ├─ angered = angeredBy(result);  if angered → applyCurse(godId)
  ├─ atCap → offer = [] ; else offerBlessings(...)
  ├─ favorOffer from result.outcome
  ├─ pendingGod = { godId, result, angered, offer, favorOffer }
  ├─ pendingGodTrial = null
  └─ phase stays 'god'   → UI switches to the existing blessing chooser
```

**Stop-predicate note:** `resolveSkillChallenge` breaks on `failures > failuresAllowed`
(`src/game/rooms/skillCheck.ts:329`). The stepped loop MUST use the same `>` predicate, not
`>= 3`, or the two paths roll a different number of obstacles for the same seed and R6
parity fails. `resolveSkillChallenge`'s `>` may itself be a latent off-by-one (permits a
roll after the 3rd failure); this plan matches it rather than fixing it, so no historical
outcomes shift.

---

## Key Technical Decisions

### KTD-1: Mirror the existing stepped-room pattern

The design doc (§115) already prescribes per-step assignment, and `enterPuzzle` /
`puzzleAssign` / `finalizePuzzle` (`GameStateManager.ts:1738-1900`) plus `collapseAssign`
(`:2409`) are working precedents with reusable helpers. A lighter alternative (auto-roll,
then let the player spend Favor to reroll one failed step) was rejected — it keeps the
"dice already cast" feel that prompted the change.

### KTD-2: The stepped path and the auto path share one stop predicate

`godAssign` finalizes on `failures > failuresAllowed`, identical to `resolveSkillChallenge`.
A parity test (R6) drives one seed through both paths and asserts equal `successes`,
`failures`, `steps`, `outcome`, and `angered`. `resolveSkillChallenge` stays exported and
unchanged, so `pantheon.test.ts` is genuinely unaffected.

### KTD-3: `godThematic` derives obstacle fit from the assigned PC

Without a derivation step the player's choice is nearly weightless — a baked
`thematic: 'perfect'` on an obstacle would grant advantage to *any* assignment, and
non-baked obstacles would give the choice zero mechanical consequence beyond the raw
modifier. `godThematic(godId, pc, obstacle)` mirrors `puzzleThematic`: `'perfect'` when the
PC's class / primary ability / proficient skill matches the obstacle's domain (e.g. a
Fighter on the Warlord's STR/Athletics feat), `'nonsense'` for a clearly wrong pick (a
Wizard on that same feat), else fall through to the obstacle's authored `thematic`. The
per-god domain hints live next to `PANTHEON` in `pantheon.ts` (each god already has a
`domain` string and thematically-authored obstacles).

### KTD-4: `godResolveTrial` is always available and auto-fires on an all-downed party

The "Resolve automatically" control is **not** optional (R7). If `godAssign` has no living
candidate, `availableActions()` returns only `godResolveTrial`, and the UI calls it
automatically so the run can never wedge on the god screen with every button disabled.

---

## Implementation Units

### U1. Divine Trial stepped state machine (engine)

**Goal:** Replace the inline auto-roll on `god` room entry with a per-obstacle assignment
loop that shares its stop predicate and outcome with the retained auto path.

**Requirements:** R1, R3, R4, R5, R6, R7

**Dependencies:** none

**Files:**
- `src/game/state/GameStateManager.ts` — `move()` `kind==='god'` branch; new `pendingGodTrial` field; `godAssign` / `godResolveTrial` / private `finalizeGodTrial`; `availableActions()` `case 'god'`
- `src/game/state/actions.ts` — add `{ type: 'godAssign'; pcName: string }` and `{ type: 'godResolveTrial' }` to `GameAction`; `execute()` switch cases
- `src/game/rooms/pantheon.ts` — `godThematic(godId, pc, obstacle)` helper + a per-god domain hint table; export it
- `tests/game/gsmGod.test.ts` — update existing tests, add new ones

**Approach:**
- `pendingGodTrial` type per the HTD block; `successesNeeded` / `failuresAllowed` copied from the `buildGodTrial(...)` result (all pantheon trials are 3/3/5 today; sourcing them from the object keeps the machine correct if a "greater" trial shape is ever added).
- `move()` `kind==='god'`: keep `pickGod` + `buildGodTrial`; set `pendingGodTrial`; `phase='god'`; push the intro note. **Remove** the inline `resolveSkillChallenge` call and the `pendingGod` assignment from this branch.
- `godAssign(pcName)`: guard `phase==='god' && pendingGodTrial`; reject a dead/downed PC (`ok:false`, cursor does not advance); compute `thematic` via `godThematic` with the obstacle's authored `thematic` as fallback; `resolveAssignedCheck(this.party, {...obstacle, thematic}, pcName, ${seed}:ob${cursor}, this.partyLevel())`; push step; `cursor++`; tally; stop on `successes >= successesNeeded || failures > failuresAllowed || cursor >= obstacles.length` → `finalizeGodTrial(resultFromSteps())`.
- `resultFromSteps()`: assemble a `ChallengeResult` (`successes`, `failures`, `successesNeeded`, `failuresAllowed`, `outcome`, `steps`) from the accumulated `steps` + counters — same shape `resolveSkillChallenge` returns. `outcome` = `full` if `successes >= successesNeeded`, `partial` if `successes > 0`, else `zero`.
- `godResolveTrial()`: `resolveSkillChallenge(this.party, buildGodTrial(god, this.partyLevel(), this.mods.checkDcDelta), seed)` → `finalizeGodTrial(that result)`.
- `finalizeGodTrial(result)`: run the block from `move()` ~lines 1306-1315 (`angeredBy`, `atCap`, `offerBlessings`, `favorOffer`, `applyCurse`); set `pendingGod`; null `pendingGodTrial`; leave `phase==='god'`.
- `availableActions()` `case 'god'`: if `pendingGodTrial` — `godAssign` per living PC plus `godResolveTrial`; if no living PC, return `[{ type: 'godResolveTrial' }]` only. If `pendingGod` — the existing `godChoose` / `godTakeFavor` / `godPetition` / `leaveGod` list, unchanged.
- `canSave()`: **no change** — it is a positive allow-list with no `god` case, so `god` is already unsaveable in every sub-state. Do not add a clause.

**Patterns to follow:** `enterPuzzle` / `puzzleAssign` / `puzzleThematic` / `finalizePuzzle`
(`src/game/state/GameStateManager.ts:1738-1900`); `collapseAssign` (`:2409`).

**Test scenarios** (`tests/game/gsmGod.test.ts`):
- Covers R1. Entering a god room sets `phase==='god'` with a trial in progress and **no** blessing offer; `availableActions()` returns `godAssign` for each living PC (plus `godResolveTrial`) and no `godChoose`.
- Covers R1/R3. Assigning PCs across obstacles accumulates `steps`; after 3 successes the state flips to the blessing offer (`godChoose` appears) and `pendingGodTrial` is null.
- Covers R3. Three failures before 3 successes → `outcome==='zero'`, no blessing offer, favor path only.
- Covers R4. Assigning a thematically fitting PC vs an unfitting PC to the same obstacle (fixed seed) yields `roll.mode === 'advantage'` vs `'disadvantage'`; a neutral pick rolls straight.
- Covers R5. A seed producing `outcome==='zero'` with ≥2 crit-misses → god angered → a curse id is added (and a later `Mend` / shrine lifts it, as today).
- Covers R6. For one fixed seed, walking every obstacle via `godAssign` (best-fit picks matching what `resolveSkillChallenge`'s internal picker would choose) and calling `godResolveTrial` produce a `ChallengeResult` equal on `successes`, `failures`, `steps` length, `outcome`, and `angered`.
- Covers R7. With every PC downed, `availableActions()` returns only `godResolveTrial`; calling it finalizes the trial.
- Edge: `godAssign` on a downed PC → `ok:false`, cursor unchanged.
- Regression: "godChoose grants the blessing and returns to exploration", "at the blessing cap only Favor is offered", "serialize → restore replays blessings without doubling", "canSave() is false in a god room" all still pass after being updated to walk the trial (or call `godResolveTrial`) before their assertions.

**Verification:** `npx vitest run tests/game/gsmGod.test.ts tests/game/pantheon.test.ts` green;
`npx tsc --noEmit` clean.

---

### U2. Divine Trial in-progress snapshot view

**Goal:** Expose `pendingGodTrial` for the UI — current obstacle, candidate PCs, running
tally — while keeping the finished-trial `GodView` shape unchanged.

**Requirements:** R2

**Dependencies:** U1

**Files:**
- `src/game/state/GameStateManager.ts` — `godViewOf` branches on `pendingGodTrial` vs `pendingGod`; `GameStateSnapshot.god`
- `src/game/rooms/pantheon.ts` — extend `GodView`
- `tests/game/gsmGod.test.ts` — snapshot-shape assertions (folded into U1's file)

**Approach:**
- `GodView` gains `stage: 'trial' | 'choice'`. `stage==='trial'`: `current: { skill?; ability; dc; index }`, `tally: { successes; successesNeeded; failures; failuresAllowed }`, `steps: [...]` (as today), `candidates: Array<{ name; modifier; proficient; downed }>` built with `displayCheckModifier` / `isSkillProficient` — same shape `puzzleView` produces.
- `stage==='choice'`: the existing fields (`offer`, `favorOffer`, `outcome`, `angered`, `canPetition`) unchanged.
- Field naming: use `successesNeeded` / `failuresAllowed` consistently (matching `ChallengeResult` and `buildGodTrial`); do not introduce an `allowed` / `needed` shorthand.

**Patterns to follow:** `puzzleView` candidate list; existing `godViewOf` (`:501`).

**Test scenarios:**
- Covers R2. Mid-trial snapshot exposes `stage:'trial'`, the current obstacle's ability/skill + DC, a `0/3`..`n/3` tally, and one candidate per living PC with a numeric `modifier` and boolean `proficient`; downed PCs are `downed:true`.
- After finalize, the snapshot exposes `stage:'choice'` with the blessing offer and no `current`.

**Verification:** snapshot assertions pass; `tsc` clean.

---

### U3. GodTrialView — per-step assignment UI

**Goal:** Render the interactive trial in the run screen; fall through to the existing
blessing chooser once the trial finalizes.

**Requirements:** R1, R2, R7

**Dependencies:** U2

**Files:**
- `src/ui/screens/RunScreen.tsx` — `GodTrialView` component (the `phase === 'god'` branch at `:175`)

**Approach:**
- `snapshot.god.stage === 'trial'`: header (god name/domain); the current obstacle line (skill/ability + DC); a running tally strip (`✓✓ / ✗`); the step log so far, where the **newest** step-log entry shows its pass/fail with the die total and DC (so an assignment's outcome is visible before the next obstacle renders); a PC-picker — one button per `candidates` entry showing name + `+mod` + a proficiency dot, disabled when `downed`.
- Click a candidate → `execute({ type: 'godAssign', pcName })`.
- **All candidates downed** (`candidates.every(c => c.downed)`): render no picker; show a one-line "The party is in no state to face the trial" and call `execute({ type: 'godResolveTrial' })` on mount of that state. Also always render a "Resolve automatically" button (not optional) that calls `godResolveTrial`.
- `snapshot.god.stage === 'choice'`: the current `GodTrialView` body (blessing buttons, Take Favor, Petition, Leave) unchanged.
- Mirror `PuzzleView` / `CollapseView` layout and styling (`S.restChoice`, `roomAccent('god')`, `SceneBackdrop name="room-god"`). Match how `PuzzleView` reveals a resolved step before advancing.

**Test scenarios:** `Test expectation: none — presentational. Engine behavior (assignment,
all-downed auto-resolve, step reveal ordering) is covered by U1/U2. Verified manually via the
`run` skill: enter a Divine Trial, assign each obstacle, reach the blessing offer; enter one
with the whole party downed and confirm it auto-resolves.`

**Verification:** manual run — the Divine Trial shows an assignment prompt per obstacle with
the last roll's result visible, the tally updates, the blessing chooser appears only after 3
successes / 3 failures, and an all-downed party does not wedge.

---

## System-Wide Impact

- `gsmGod.test.ts` (~7 tests) all assume the trial resolves on entry — each needs a
  `godAssign` walk or a `godResolveTrial` call inserted before its `godChoose` /
  `godTakeFavor` / serialize assertions.
- `pantheon.test.ts` keeps calling `resolveSkillChallenge` directly (the retained auto path)
  and is unaffected.
- Players: a Divine Trial goes from 0 to ≤5 clicks. `docs/core-gameplay-design.md` §5 / §115
  should get a one-line note that the trial is interactive as of this change.
- No change to combat, routing, economy, or save format (`pendingGodTrial` is transient,
  like `pendingGod`; `canSave()` already blocks the `god` phase).

---

## Risks & Dependencies

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Stepped path and auto path diverge for a seed (R6 parity) | Medium | Both use `failures > failuresAllowed`; a parity test asserts byte-identical `ChallengeResult` |
| `godThematic` mis-rates an assignment and swings a trial | Low | Fall through to the obstacle's authored `thematic` when neither `perfect` nor `nonsense` applies; test both directions |
| All-downed party wedges the god screen | Low | R7 — `godResolveTrial` is always available and auto-fires when no candidate is living |
| Early trial exit (3 failures) drops steps `angeredBy` needs | Low | `resultFromSteps()` assembles `steps` from every rolled obstacle, not just successes |
| Page reload mid-trial loses progress | Low | Matches Puzzle; `canSave()` blocks the whole `god` phase; documented |

**Sequencing:** U1 → U2 → U3.

---

## Sources & Research

- `docs/core-gameplay-design.md` §5 (God Rooms & Blessings), §115 (skill-challenge = player assigns one PC per obstacle), §136 (standard challenge 3/3/5), §3.2 (thematic fit → advantage/disadvantage).
- Stepped-room precedents: `enterPuzzle` / `puzzleAssign` / `puzzleThematic` / `finalizePuzzle` and `collapseAssign` in `src/game/state/GameStateManager.ts`; `resolveAssignedCheck`, `displayCheckModifier`, `isSkillProficient` in `src/game/rooms/skillCheck.ts`.
- Current god flow: `move()` `kind==='god'` (`src/game/state/GameStateManager.ts` ~1304), `godViewOf` (`:501`), `buildGodTrial` / `angeredBy` / `PANTHEON` (`src/game/rooms/pantheon.ts`), `resolveSkillChallenge` (`src/game/rooms/skillCheck.ts:313`, breaks on `failures > failuresAllowed` at `:329`).
- Doc-review findings folded in (2026-09-04): shared stop predicate for auto/interactive parity (feasibility, adversarial); `godThematic` derivation so the choice carries weight (adversarial); all-downed soft-lock guard (design-lens); `canSave()` clause is a no-op (feasibility, adversarial); consistent `successesNeeded`/`failuresAllowed` naming (coherence); `buildGodTrial` output is the correct `resolveSkillChallenge` opts (feasibility); Problem Frame reframed on spec grounds, not an "immersion complaint" claim (product-lens, adversarial).
