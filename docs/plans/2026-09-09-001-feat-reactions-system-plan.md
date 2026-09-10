---
date: 2026-09-09
type: feat
origin: docs/brainstorms/2026-09-09-reactions-system-requirements.md
depth: deep
---

# feat: A real reactions system — a reaction window in the combat turn loop

## Summary

Add a first-class reaction subsystem to `CombatSession`: one reaction per creature per round, a
set of typed trigger windows the attack resolver emits into, a `ReactionResolver` that finds
eligible reactors and applies their effect, and a `reaction` combat event. The existing
hardcoded opportunity attack folds into the same budget. **v1 is policy-only** — `suggest()` /
`runToEnd` answer every reaction; there is no human prompt and no `pendingReaction` surface.
v1 wires: budget-gated opportunity attacks, Fighting Style: Protection, Cutting Words (attack
roll), Uncanny Dodge, Hellish Rebuke, Shield, the two on-damage Goliath Giant Ancestry boons
(Stone's Endurance, Storm's Thunder), and the lightning-retaliation blessing. The balance sim is
re-baselined in the same change.

Deferred to a follow-up plan (each recorded in Scope Boundaries): the interactive prompt +
continuation mechanism, Counterspell + a `spell-declared` window + monster spellcasting, Absorb
Elements, Cloud's Jaunt (teleport effect), monster stat-block `reactions`, Cutting Words on
saves/checks.

---

## Problem Frame

`CombatSession` turns are act-once (`beginTurn` → `act`/`runMonsterTurn` →
`advanceThroughNonPlayers`). There is no reaction step. The one exception — the opportunity
attack — is a hardcoded synchronous interjection: `resolveOpportunity()`
(`src/game/combat/CombatSession.ts` ~L1285) is called mid-move from `walkMove`'s per-square
`onEnterSquare` callback and directly invokes `resolveMonsterAttack` / `resolvePcAttack`. Nothing
tracks a reaction budget, so a creature can opportunity-attack every mover, every round — not
5e-legal — and the same un-generalised shape is why no other reaction can exist. Five coverage
docs defer real, data-complete features on this gap (see origin: Problem Frame).

This plan builds the missing subsystem and wires the reactions that fit a synchronous,
policy-answered model. See origin: `docs/brainstorms/2026-09-09-reactions-system-requirements.md`
for the full requirements (R1–R28), flows (F1–F5), acceptance examples (AE1–AE8), and the three
`## Deferred / Open Questions` entries this plan resolves.

### Open questions resolved for this plan

| Origin open question | Resolution |
|---|---|
| Interactive off-turn prompt: continuation mechanism vs policy-only | **Policy-only v1.** `suggest()`/`runToEnd` answer every reaction. No `pendingReaction`, no new interactive `CombatChoice` variants, no change to `runAttack`'s return contract beyond additive hook calls. The prompt + a resolver continuation are a scoped follow-up. |
| Counterspell has no enemy-spell trigger (monsters never cast) | **Defer Counterspell entirely** (R18 / F3 / AE3 / the R26 Counterspell case). No `spell-declared` window is built in v1 — no consumer. Returns with monster spellcasting. |
| Absorb Elements has no bundled SRD spell data | **Drop from v1** (R19). Uncanny Dodge and Stone's Endurance cover the "reduce/halve incoming damage" reaction shape. |
| R8's six effect shapes can't express Protection or Cloud's Jaunt | **Add one shape — `attackMode`** (force advantage/disadvantage on the triggering attack) — for Protection. **Defer Cloud's Jaunt** (teleport effect); Goliath gets Stone's Endurance + Storm's Thunder in v1. |

---

## Requirements

Advanced by this plan (origin R-IDs), as scoped above:

- **R1–R4** — reaction budget: one per creature per round, restored at the creature's turn
  start; spending any reaction marks it used; incapacitated/downed creatures offer none;
  item/blessing auras are budget-exempt.
- **R5** (partial) — attack resolver emits `attack-declared`, `attack-hit`, `damage-pending`,
  `damage-taken`. **R6 deferred** (`spell-declared` — no v1 consumer). **R7** — `move-provokes`
  from `walkMove`, preserving the per-square hazard interleave.
- **R8** — effect vocabulary: `acBonus`, `negateHit`, `rollDelta`, `damageAmount`,
  `retaliation`, `attackMode` (new). `counter` deferred with Counterspell.
- **R9** — AC re-compare runs at most once per triggering attack per defender.
- **R10** — one reaction per eligible reactor per trigger; multiple creatures may each react.
- **R13–R15** — `suggest()`/`runToEnd` answer every reaction via policy (all reactions are
  "automatic" in v1 — R11/R12's `pendingReaction`/`reactionChoices()` are deferred). Monsters
  spend their reaction only on a budget-gated opportunity attack.
- **R16** — `FeatureState` gains `protection`, `uncannyDodge`, `cuttingWords`; `fightingStyle`
  union admits `'protection'`.
- **R17** — Shield: `attack-hit` on the caster, +5 AC re-compare, negate a hit that then misses;
  costs a level-1+ slot and the reaction.
- **R20** — Hellish Rebuke: `damage-taken` from a visible attacker, 2d10 fire back; costs a
  slot and the reaction.
- **R21** — Protection: `attack-declared` against an ally within 5 ft of a shield-bearing PC
  with the style; `attackMode: disadvantage` on that attack.
- **R22** — Cutting Words: `attack-hit`, College of Lore bard spends a Bardic Inspiration die as
  `rollDelta` against the triggering roll.
- **R23** — Uncanny Dodge: `damage-pending` from a seen attack, Rogue halves that instance;
  costs the reaction, no resource.
- **R24** (partial) — Goliath Stone's Endurance (`damage-pending`, reduce) and Storm's Thunder
  (`damage-taken`, thunder retaliation) become selectable. Cloud's Jaunt deferred.
- **R25** — lightning-retaliation blessing: `damage-taken` reaction, 1d8 lightning to a melee
  attacker, budget-exempt.
- **R26** — new `tests/game/reactions.test.ts` (minus the Counterspell case).
- **R27** — existing combat tests stay green.
- **R28** — `tests/playthrough.sim.test.ts` re-run and re-baselined.

Success criteria (origin, as narrowed): opportunity attacks obey once-per-round; every v1
in-scope reaction is wired or explicitly deferred; the sim stays a deterministic guard with a
re-baselined mean inside `[0.50, 0.78]`; `resolveAttack.ts` is extended with additive hook calls,
not rewritten (no control-flow restructure, no changed return type).

---

## Key Technical Decisions

### KTD1 — Reactions are a session-owned resolver fed by hooks threaded into `runAttack`

A new `src/game/combat/reactions.ts` owns `ReactionTrigger`, a `ReactionKind` registry,
`ReactionOutcome`, and a `ReactionResolver` class. `CombatSession` constructs one resolver and
passes a `ReactionHooks` bundle into `resolvePcAttack` / `resolveMonsterAttack` on the same
channel `log` already rides. Every hook is optional and a no-op when the bundle is absent, so
`combatScenario.ts` helpers and any direct resolver caller are unaffected (mirrors how `log`,
`dodgeMod`, and the Divine Smite `smiteSlotLevel` opt are already threaded —
`src/game/combat/resolveAttack.ts` ~L408).

The hook points live inside `runAttack` (private, `resolveAttack.ts` ~L142), not just the
exported wrappers — the roll, AC compare, and `takeDamage` all happen there. `runAttack` gains
one optional param (`hooks?: ReactionHooks`); its return type is unchanged.

Rejected: splitting `runAttack` into phases the session drives (origin ideation #3) — a large
refactor of 551 lines with many callers, whose payoff over threaded hooks is mostly aesthetic.

### KTD2 — Reaction budget is a `Set<string>` on `CombatSession`, cleared in `beginTurn`

`private reactionSpent = new Set<string>()`. `beginTurn(actorId)` (`CombatSession.ts` ~L1040)
deletes `actorId` from the set — "you regain your reaction at the start of your turn". Keyed by
the slot id (`enc.slot(id)` ids are unique per combatant within an encounter — verify during
U2 that PC names and monster ids share one namespace with no collision; if they don't, key by a
composite). Same shape and lifecycle as the existing `dodgers` / `stabilized` sets.

### KTD3 — v1 is policy-only; `suggest()` answers reactions inline

No `pendingReaction`, no `reactionChoices()`, no new `CombatChoice` variants. The
`ReactionResolver` calls a `decide(ctx)` per eligible reactor; `decide` is a heuristic for both
PCs and monsters. Because resolution is synchronous, `runToEnd` and the sim work with no loop
changes. This is the load-bearing decision that keeps `runAttack` un-restructured — an
interactive prompt raised mid-`resolveMonsterAttack` would need a continuation the session
re-enters, which is deferred.

### KTD4 — Reaction effects apply by mutating the in-flight attack, before the crit/rider/smite branch

`attack-hit` fires after the natural roll and the first AC compare, before crit detection and
the damage/rider/smite block. An `acBonus` / `attackMode` / `rollDelta` outcome triggers exactly
one re-evaluation of hit/crit against the adjusted numbers (R9 — a `recomputed` guard flag
prevents re-entry). `negateHit` and a re-compare that now misses short-circuit to the miss path.
`damage-pending` fires just before `takeDamage`; the resolver's returned amount replaces the
local. `damage-taken` fires after `takeDamage` + `concentrationCheckOnDamage`, and a
`retaliation` outcome schedules a follow-up attack/damage packet against the source resolved by
the session after the current attack unwinds (never recursively inside `runAttack`).

### KTD5 — `attackMode` is the one new `ReactionOutcome` shape

`{ kind: 'attackMode', mode: 'advantage' | 'disadvantage' }`. Protection returns
`disadvantage`; it stacks with the existing `AdvState` the resolver already computes (dodge,
cover) by the standard 5e "any disadvantage source ⇒ roll with disadvantage" rule. Keeps R8's
vocabulary honest without a teleport/mover-mutation shape (deferred with Cloud's Jaunt).

### KTD6 — Reaction spells do not route through `resolveSpell`

Shield and Hellish Rebuke are resolved by the `ReactionResolver` directly: it checks the PC has
the spell prepared/known and an eligible slot (`caster.expendSlot`), then applies a hardcoded
effect (`acBonus`+`negateHit` / a `retaliation` fire packet). No `spellEffects.ts` entry is
needed — those describe the normal cast path, and reactions bypass it. Slot spend happens only
on a confirmed fire, mirroring Divine Smite (`resolveAttack.ts` ~L301).

### KTD7 — Retaliation auras are not creature reactions

The lightning-retaliation blessing registers as a `damage-taken` reaction whose `eligible`
check ignores `reactionSpent` and whose `decide` always fires. Creature retaliation reactions
(Hellish Rebuke, Storm's Thunder) check and spend the budget. The `ReactionKind` carries a
`budgetExempt: boolean` so `suggest()`/the resolver never mis-cost it.

---

## High-Level Technical Design

### Reaction dispatch

```mermaid
flowchart TD
  T[Trigger emitted: attack-declared / attack-hit / damage-pending / damage-taken / move-provokes] --> E
  E[ReactionResolver.resolve trigger] --> L[enumerate ReactionKind registry]
  L --> C{for each candidate reactor}
  C --> EL{kind.eligible ctx?<br/>feature/spell/resource present<br/>trigger matches, range/LOS ok<br/>not incapacitated/downed}
  EL -- no --> C
  EL -- yes --> B{budgetExempt?}
  B -- no --> BU{reactionSpent has reactor id?}
  BU -- yes --> C
  BU -- no --> D
  B -- yes --> D
  D{kind.decide ctx?<br/>policy heuristic}
  D -- decline --> C
  D -- fire --> AP[kind.apply ctx -> ReactionOutcome]
  AP --> SP[spend: reactionSpent.add id unless budgetExempt;<br/>expendSlot / consume die if any]
  SP --> OUT[return outcome to the trigger site;<br/>push reaction CombatEvent]
  OUT --> C
```

### `attack-hit` re-compare path (Shield, Cutting Words, Protection)

```mermaid
sequenceDiagram
  participant RA as runAttack
  participant H as ReactionHooks
  participant RR as ReactionResolver
  RA->>RA: roll d20, compute total vs targetAC (first compare)
  RA->>H: onAttackDeclared (pre-roll, Protection window)
  H->>RR: resolve(attack-declared)
  RR-->>H: attackMode: disadvantage? (re-roll d20 with dis, once)
  RA->>RA: hit? → onAttackHit(natural,total,targetAC)
  RA->>H: onAttackHit
  H->>RR: resolve(attack-hit)
  RR-->>H: outcome (acBonus +5 / rollDelta -Nd / none)
  alt outcome present and not yet recomputed
    RA->>RA: re-evaluate hit & crit vs adjusted numbers (guard: recomputed=true)
    RA->>RA: now a miss? → jump to miss path, emit reaction event, return
  end
  RA->>RA: crit / rider / smite / damage block (unchanged)
```

---

## Output Structure

```
src/game/combat/
  reactions.ts            (new) ReactionTrigger, ReactionKind registry, ReactionOutcome,
                                ReactionResolver, ReactionHooks
tests/game/
  reactions.test.ts       (new) seeded-dice reaction coverage
```

Everything else is edits to existing files.

---

## Implementation Units

### U1. Reaction module — types, registry, resolver

**Goal:** the `src/game/combat/reactions.ts` module with no combat behavior wired yet.

**Requirements:** R8, R10, R14 (foundation).

**Dependencies:** none.

**Files:**
- `src/game/combat/reactions.ts` (new)
- `tests/game/reactions.test.ts` (new — module-level unit tests only in this unit)

**Approach:**
- `ReactionTrigger` discriminated union: `move-provokes` `{ moverId, provokerId, fromSq, toSq }`,
  `attack-declared` `{ attackerId, defenderId, profileName }`, `attack-hit`
  `{ attackerId, defenderId, natural, total, targetAC }`, `damage-pending`
  `{ sourceId, targetId, amount, damageType }`, `damage-taken`
  `{ sourceId, targetId, amount, damageType }`.
- `ReactionOutcome` union: `acBonus` `{ amount }`, `negateHit`, `rollDelta` `{ dice }`,
  `damageAmount` `{ amount }`, `attackMode` `{ mode }`, `retaliation`
  `{ kind: 'attack' | 'damage', ... }`.
- `ReactionKind` interface: `id`, `budgetExempt`, `eligible(ctx): boolean`,
  `decide(ctx): boolean`, `apply(ctx): ReactionOutcome | null`. `ctx` carries the trigger, the
  `GridEncounter`, and a reactor slot ref.
- `ReactionResolver`: constructed with `{ enc, log, reactionSpent, book? }`. One method
  `resolve(trigger): ReactionOutcome[]` implementing the dispatch flowchart. Registry is a
  module-level array; kinds register themselves.
- No kinds are registered yet (U6/U7 add them).

**Patterns to follow:** the `CombatEvent` discriminated-union style in
`src/game/combat/events.ts`; the opts-bundle style of `resolvePcAttack` in `resolveAttack.ts`.

**Test scenarios (`reactions.test.ts`):**
- `resolve` with an empty registry returns `[]`.
- A registered kind whose `eligible` returns false is not consulted for `decide`/`apply`.
- A non-`budgetExempt` kind whose reactor id is in `reactionSpent` is skipped without calling
  `decide`.
- A `budgetExempt` kind fires even when the reactor id is in `reactionSpent`.
- `decide` returning false yields no outcome and no `reactionSpent` mutation.
- `decide` returning true adds the reactor id to `reactionSpent` (unless `budgetExempt`) and
  returns `apply`'s outcome.

**Verification:** `npm run typecheck` clean; the module's unit tests pass; nothing else in the
combat suite changed.

---

### U2. Reaction budget on `CombatSession` + `reaction` combat event

**Goal:** the session owns a `ReactionResolver` and a reaction budget; a `reaction` event type
exists and the UI renders it.

**Requirements:** R1, R2, R3.

**Dependencies:** U1.

**Files:**
- `src/game/combat/events.ts` — add the `reaction` variant to `CombatEvent`.
- `src/game/combat/CombatSession.ts` — `reactionSpent` set, resolver construction, `beginTurn`
  clear.
- `src/ui/screens/RunScreen.tsx` — `reaction` cases in `fxForEvent`, `sfxForEvent`, `delayFor`,
  `logTone`, `formatEvent` (all currently `switch (e.kind)` with a `default`).
- `tests/game/reactions.test.ts` — budget-lifecycle cases.

**Approach:**
- `CombatEvent` `reaction` variant: `{ kind: 'reaction'; who: string; reaction: string; trigger:
  ReactionTrigger['kind']; detail?: string }`.
- `CombatSession`: `private reactionSpent = new Set<string>()`; construct
  `this.reactions = new ReactionResolver({ enc: this.enc, log: this.log, reactionSpent:
  this.reactionSpent, book: this.book })` in the constructor after `this.enc` is set.
- `beginTurn(actorId)`: `this.reactionSpent.delete(actorId)` as the first line. Confirm the id
  passed to `beginTurn` is the same id used everywhere else as a slot key (it is `slot.id` /
  `currentActorName()` — U2 asserts a PC name and a monster id can't collide).
- `formatEvent`: `case 'reaction': return \`${e.who} reacts: ${e.reaction}\`;` plus a log tone
  and a small fx/sfx (reuse an existing cue).

**Patterns to follow:** the `dodgers` / `stabilized` set declarations and their `beginTurn` /
lifecycle handling in `CombatSession.ts`.

**Test scenarios:**
- `beginTurn` clears only the acting creature's entry, not others'.
- A creature's reaction is available again on its next turn after being spent the prior round.
- A `reaction` `CombatEvent` round-trips through `CombatLog.ofKind('reaction')`.
- `npm run test:run` — existing `combatSession.test.ts` unaffected.

**Verification:** typecheck clean; UI switches are exhaustive again (no TS narrowing error);
`formatEvent` renders a reaction line.

---

### U3. Fold opportunity attacks into the reaction budget

**Goal:** `resolveOpportunity` routes through the resolver via a `move-provokes` trigger; a
creature that already reacted this round cannot opportunity-attack.

**Requirements:** R7, R1, R2, R15; origin F2, AE1.

**Dependencies:** U2.

**Files:**
- `src/game/combat/CombatSession.ts` — `resolveOpportunity` (~L1285), and the `walkMove`
  `onEnterSquare` call site (~L1204).
- `tests/game/reactions.test.ts`, `tests/game/combatSession.test.ts` (adjust if any test
  asserted unbudgeted OA behavior).

**Approach:**
- Register an `opportunity-attack` `ReactionKind` (in `reactions.ts`, or a small OA-specific
  registration from `CombatSession`): `eligible` = provoker is a valid, conscious, non-disengaged
  threat with a melee profile; `budgetExempt: false`; `decide` = always true for the OA kind
  (monsters and PCs both take the free swing when they still have their reaction); `apply` =
  returns a `retaliation` `{ kind: 'attack' }` outcome, or the resolver invokes
  `resolveMonsterAttack` / `resolvePcAttack` directly for this kind (OA is a full attack, not an
  effect on an in-flight one — keep the direct-invoke path it uses today, just gated by the
  budget check and `reactionSpent.add`).
- `resolveOpportunity(moverId, provokers)` becomes: for each provoker, build a `move-provokes`
  trigger and call `this.reactions.resolve(...)`; the OA kind does the swing and spends the
  budget. Preserve the existing `disengage` dodger short-circuit and the `isOver()` guards.
- The per-square hazard/OA interleave in `walkMove` is unchanged — only the body of
  `resolveOpportunity` changes.

**Patterns to follow:** the current `resolveOpportunity` loop and its `Monster`/`Character`
branch; the `isOver()` / `isDown()` guards in `walkMove`.

**Test scenarios:**
- `Covers AE1.` A monster that takes an OA on PC A does not get one against PC B moving past
  later the same round; it does again after its next `beginTurn`.
- `Covers F2.` Two provokers on one path: the first swings, the second (already reacted this
  round from an earlier mover) does not.
- A disengaged mover provokes nothing (existing behavior preserved).
- A PC provoker still gets one melee swing at a fleeing monster, now budget-gated.
- `npm run test:run` — `combatSession.test.ts`, `hazards.test.ts` green.

**Verification:** opportunity attacks still land in existing scenarios; the once-per-round cap
holds; no stalls.

---

### U4. Trigger hooks in the attack resolver

**Goal:** `runAttack` emits `attack-declared`, `attack-hit`, `damage-pending`, `damage-taken`
and honors `acBonus` / `negateHit` / `rollDelta` / `attackMode` / `damageAmount` /
`retaliation` outcomes.

**Requirements:** R5 (partial), R8, R9, R10; origin F1, AE2.

**Dependencies:** U2 (event + resolver); can land before U6/U7 (no kinds registered yet ⇒ hooks
are no-ops).

**Files:**
- `src/game/combat/reactions.ts` — `ReactionHooks` interface: `onAttackDeclared`,
  `onAttackHit`, `onDamagePending`, `onDamageTaken` (each takes the relevant trigger payload,
  returns the merged `ReactionOutcome[]`).
- `src/game/combat/resolveAttack.ts` — thread `hooks?: ReactionHooks` through
  `resolvePcAttack` / `resolveMonsterAttack` / `runAttack`; add the five emission points and the
  re-compare guard.
- `src/game/combat/CombatSession.ts` — build the `ReactionHooks` from `this.reactions` and pass
  it wherever `resolvePcAttack` / `resolveMonsterAttack` are called (turn attacks, OA path,
  Flurry, breath weapon stays out).
- `tests/game/reactions.test.ts`.

**Approach:**
- `onAttackDeclared` fires after target/profile resolution, before the d20 — used for Protection
  (`attackMode`). If it returns `disadvantage`, fold into the `AdvState` the resolver already
  computes before rolling.
- `onAttackHit` fires after the first `total >= targetAC` compare, only when the attack would
  land. Apply outcomes: `acBonus` raises the effective AC, `rollDelta` subtracts dice from
  `total`; then re-evaluate hit + crit **once** (guarded by a local `recomputed` flag). If the
  re-eval is now a miss, or `negateHit` was returned, emit the `reaction` event and take the
  existing miss path (no damage, no rider, no smite-slot spend).
- `onDamagePending` fires immediately before `targetSlot.ref.takeDamage(damage)`; replace
  `damage` with the resolver's returned amount (min 0).
- `onDamageTaken` fires after `takeDamage` + `concentrationCheckOnDamage`; a `retaliation`
  outcome is collected and returned up to `CombatSession`, which resolves the retaliation
  packet after the triggering attack fully unwinds (a queue drained in `act` / `runMonsterTurn` /
  `resolveOpportunity` after the call returns — never recursively).
- Divine Smite slot spend and Goliath on-hit riders (`resolveAttack.ts` ~L258–316) are
  untouched and still run on the post-reaction hit/miss decision.

**Technical design (directional):** the re-compare is the risky bit. Keep it to a single
`if (outcome && !recomputed) { recomputed = true; /* recompute isHit, isCrit from adjusted
total/AC */ }` block placed between the current hit check and the crit block, not a loop and not
a second call into `rollAttack`.

**Patterns to follow:** how `opts.smiteSlotLevel` / `opts.sneakDice` are threaded and
conditionally consumed in `resolveAttack.ts`; the `AdvState` merge already done for dodge/cover.

**Test scenarios:**
- `Covers AE2.` With a registered Shield-like stub kind returning `acBonus +5`: a hit that beat
  AC by ≤4 becomes a miss, emits a `reaction` event, deals no damage; a hit that beat AC by ≥5
  still lands and the re-compare does not fire twice.
- `Covers F1.` `attack-hit` fires only on a would-be hit, never on a natural miss.
- `attackMode: disadvantage` from `onAttackDeclared` causes the d20 to roll with disadvantage
  and stacks with an existing dodge disadvantage (still just disadvantage).
- `onDamagePending` returning half yields exactly half (rounded down) applied to HP; a second
  same-turn instance is unaffected if the reactor already spent its reaction.
- `onDamageTaken` `retaliation` resolves against the attacker after the attack returns, and a
  crit/rider on the original attack is unchanged.
- No hooks bundle (direct `resolvePcAttack` call from a test helper) ⇒ identical behavior to
  today.

**Verification:** `combatSession.test.ts`, `classFeatures.test.ts`, `healing.test.ts`,
`hazards.test.ts` all green; typecheck clean; the exported resolver signatures still accept
their existing call sites.

---

### U5. `FeatureState` + species-trait wiring

**Goal:** characters carry the flags the feature reactions read; Goliath's two on-damage boons
are offerable.

**Requirements:** R16, R24 (partial).

**Dependencies:** none (parallel with U1–U4).

**Files:**
- `src/game/progression/classFeatures.ts` — `FeatureState` fields + `applyClassFeatures`
  computation; widen the `fightingStyle` union.
- `src/game/progression/speciesTraits.ts` — Goliath Giant Ancestry picker: add Stone's
  Endurance and Storm's Thunder to the offered set (not Cloud's Jaunt).
- `tests/game/classFeatures.test.ts`.

**Approach:**
- `FeatureState`: `protection: boolean`, `uncannyDodge: boolean`, `cuttingWords?: string` (the
  Bardic Inspiration die, e.g. `'d8'`). Add to `DEFAULTS` (`protection: false`,
  `uncannyDodge: false`).
- `fightingStyle` union: add `'protection'`. The default-style block in `applyClassFeatures`
  (~L149) still assigns `'defense'` / `'archery'` when unchosen — `'protection'` only via an
  explicit creation pick.
- Compute: `fs.protection = fs.fightingStyle === 'protection'`;
  `fs.uncannyDodge = cls === 'Rogue' && level >= 5`;
  `fs.cuttingWords = sub === 'College of Lore' ? fs.bardicDie : undefined`.
- `speciesTraits.ts`: the Goliath picker (~L58) currently offers only the three on-hit riders;
  add the two on-damage reaction boons as selectable `kind`s the reaction resolver reads.

**Patterns to follow:** how `fs.divineSmite`, `fs.stunningStrike`, `fs.critRange` are computed
per class/subclass/level in `applyClassFeatures`; the existing Goliath rider `kind` strings.

**Test scenarios:**
- A Rogue at level 5 has `uncannyDodge: true`; at level 4, false.
- A College of Lore bard's `cuttingWords` equals its `bardicDie`; a non-Lore bard's is
  undefined.
- A Fighter created with `fightingStyle: 'protection'` has `protection: true` and no
  `Fighting Style: Defense` trait; re-applying `applyClassFeatures` preserves the pick.
- A Goliath can be offered Stone's Endurance / Storm's Thunder; Cloud's Jaunt is not offered.
- `Test expectation` also covers: `npm run typecheck` — no non-exhaustive `fightingStyle`
  switch elsewhere breaks.

**Verification:** `classFeatures.test.ts` green; party creation still builds valid characters.

---

### U6. Feature reactions — Protection, Uncanny Dodge, Cutting Words, Stone's Endurance, Storm's Thunder

**Goal:** the five non-spell, feature/trait-driven reaction kinds are registered and fire via
policy.

**Requirements:** R21, R23, R22, R24 (partial); origin F4.

**Dependencies:** U4 (hooks), U5 (flags).

**Files:**
- `src/game/combat/reactions.ts` — five `ReactionKind` registrations.
- `src/game/combat/CombatSession.ts` — pass `featureState` / trait access into the resolver ctx
  if not already reachable via the slot ref.
- `tests/game/reactions.test.ts`.

**Approach:**
- **Protection** — trigger `attack-declared`; `eligible` = a PC with `featureState.protection`
  and an equipped shield within 5 ft of the `defenderId`, defender is an ally, reactor ≠
  defender, budget available; `apply` = `{ kind: 'attackMode', mode: 'disadvantage' }`.
- **Uncanny Dodge** — trigger `damage-pending`; `eligible` = target is a Rogue with
  `featureState.uncannyDodge`, damage source is an attack the target can see (approximate:
  source is on the board and not `Blinded`/behind full cover), budget available; `apply` =
  `{ kind: 'damageAmount', amount: Math.floor(incoming / 2) }`.
- **Cutting Words** — trigger `attack-hit`; `eligible` = a College of Lore bard
  (`featureState.cuttingWords` set) with an unspent Bardic Inspiration die, within a generous
  range of the attacker, budget available; `apply` = spend the die, return
  `{ kind: 'rollDelta', dice: featureState.cuttingWords }`.
- **Stone's Endurance** (Goliath) — trigger `damage-pending`; `eligible` = has the boon, budget
  available; `apply` = `{ kind: 'damageAmount', amount: max(0, incoming - reduction) }` where
  reduction is `1d12 + CON mod` (roll via the shared dice path).
- **Storm's Thunder** (Goliath) — trigger `damage-taken`; `eligible` = has the boon, attacker
  within 10 ft, budget available; `apply` = `{ kind: 'retaliation', kind2: 'damage', dice:
  '1d6', damageType: 'thunder', targetId: sourceId }`.
- `decide` policy for all five: fire when the incoming hit/damage is "significant" — for the
  damage-reducers, when it would bring the target below `TUNING.BLOODIED_FRACTION` or is ≥ ~25%
  max HP; for Protection, whenever eligible (it costs no resource); for Cutting Words, when the
  attack would land on a bloodied ally or is a crit; for Storm's Thunder, whenever eligible.
  Keep thresholds conservative — U10 tunes them against the sim.

**Patterns to follow:** `sneakAttackDice` gating in `CombatSession.ts` (flank/condition
checks); the Bardic Inspiration die consumption already done for `bardicInspiration`; the
`chebyshevFeet` / `isAdjacent` range helpers on `GridEncounter`.

**Test scenarios:**
- `Covers F4.` A monster attacking a cleric adjacent to a shield-bearing Protection fighter
  rolls with disadvantage; the fighter's reaction is spent; a second attack the same round is
  not affected.
- `Covers AE5.` Uncanny Dodge halves a single 14-damage hit to 7; a second hit that round is
  full.
- Cutting Words turns a hit that beat AC by 2 into a miss when the die rolls ≥ 3; the die and
  the reaction are both spent.
- Stone's Endurance reduces a hit by `1d12 + CON`; never below 0.
- Storm's Thunder deals thunder to the attacker after a hit; not after a miss.
- Each kind is skipped when the reactor's id is already in `reactionSpent`.

**Verification:** `reactions.test.ts` green; `classFeatures.test.ts` green; typecheck clean.

---

### U7. Spell + blessing reactions — Shield, Hellish Rebuke, lightning retaliation

**Goal:** the two reaction spells and the blessing aura are registered.

**Requirements:** R17, R20, R25, R4; origin AE4, AE7.

**Dependencies:** U4, U6 (registry conventions).

**Files:**
- `src/game/combat/reactions.ts` — three registrations.
- `src/game/combat/CombatSession.ts` — make the `Spellbook` and per-PC prepared/known spells +
  slots reachable from the resolver ctx (the session already holds `this.book`).
- `src/game/rooms/blessings.ts` — register the lightning-retaliation blessing's effect so
  `CombatSession` can pass it into the resolver as an active aura (via `CombatOptions`, like the
  existing `aura` / `startOfCombat` fields).
- `src/game/rooms/deferredBlessings.md` — remove the deferral note for this blessing.
- `tests/game/reactions.test.ts`.

**Approach:**
- **Shield** — trigger `attack-hit`; `eligible` = defender is a PC with `shield` known/prepared
  and a level-1+ slot unspent, budget available, not already Shield-warded this round; `apply` =
  `expendSlot(1)` (lowest available), return `{ kind: 'acBonus', amount: 5 }` plus mark the PC
  `Shielded`-until-next-turn (reuse the existing `'Shielded'` condition used by
  `shield-of-faith`, or a distinct short-lived marker so the +5 also applies to further attacks
  before the PC's next turn per RAW — decide in-unit; the simplest correct v1 is the +5 on the
  triggering attack only, note the divergence). `decide` = fire when the triggering hit would
  drop the PC to ≤ 0 or below `BLOODIED_FRACTION` and a level-1/2 slot is free.
- **Hellish Rebuke** — trigger `damage-taken`; `eligible` = PC has `hellish-rebuke` known and a
  slot, attacker is visible/on-board, budget available; `apply` = `expendSlot(1)`, return
  `{ kind: 'retaliation', kind2: 'damage', dice: '2d10', damageType: 'fire', targetId:
  sourceId }`. `decide` = fire when the PC is bloodied or the hit was a crit.
- **Lightning retaliation blessing** — trigger `damage-taken`; `budgetExempt: true`; `eligible`
  = the aura is active and the source is a melee attacker; `apply` = `{ kind: 'retaliation',
  kind2: 'damage', dice: '1d8', damageType: 'lightning', targetId: sourceId }`; `decide` =
  always.

**Patterns to follow:** Divine Smite's "expend a slot only on a confirmed outcome inside the
resolver" (`resolveAttack.ts` ~L301); `CombatOptions.aura` / `startOfCombat` threading in
`CombatSession.ts` (~L156) and its construction in `GameStateManager.ts` (~L2628); the
`'Shielded'` condition already defined for `shield-of-faith` in `src/data/spellEffects.ts`.

**Test scenarios:**
- `Covers AE2.` Shield: a hit beating AC by ≤4 is negated and a level-1 slot + the reaction are
  spent; a hit beating AC by ≥5 lands and Shield is not offered again for that same attack.
- Shield is not offered when the PC has no level-1+ slot.
- `Covers AE4.` Hellish Rebuke deals 2d10 fire to the attacker after a damaging hit; a missed
  attack produces no retaliation and spends nothing.
- `Covers AE7.` The lightning blessing damages every melee attacker that hits the wearer,
  including on a turn the wearer already spent its reaction on something else.
- `Covers AE6.` A downed wizard offers no Shield; a stunned bard offers no Cutting Words
  (cross-check with U6).

**Verification:** `reactions.test.ts` green; `blessings` tests (if any) green;
`deferredBlessings.md` no longer lists the retaliation blessing.

---

### U8. Reaction policy in `suggest()` and the monster loop

**Goal:** `suggest()` / `runToEnd` and `runMonsterTurn` drive reactions sensibly so the sim is
meaningful and never stalls.

**Requirements:** R13, R14, R15; origin F5.

**Dependencies:** U6, U7.

**Files:**
- `src/game/combat/CombatSession.ts` — `suggest()` (~L1366) and `runMonsterTurn` (~L1136) /
  `runToEnd` (~L1544).
- `tests/game/reactions.test.ts`.

**Approach:**
- All v1 reactions resolve inside the trigger sites via the resolver's `decide` heuristics
  (U3/U6/U7) — there is no separate `suggest()` branch for a `pendingReaction` because there is
  no `pendingReaction` in v1. `suggest()` changes are minimal: none required for correctness.
- What U8 owns is making the resolver `decide` heuristics a single, tunable policy object
  (`REACTION_POLICY` in `reactions.ts` or `TUNING`) so U10 can adjust thresholds without
  editing five kinds — e.g. `wouldDownFraction`, `cheapSlotLevelMax`, `retaliateWhenBloodied`.
- `runToEnd` guard: confirm the retaliation queue (U4) is always drained before the loop's
  `isOver()` / stall checks so a retaliation that ends combat is detected and a pending
  retaliation never carries into the next turn.
- Monster policy: monsters only ever have the opportunity-attack kind eligible (U3); confirm no
  other kind's `eligible` returns true for a `Monster` ref.

**Patterns to follow:** the existing `TUNING` object (`src/game/config/tuning.ts`) and how
`BLOODIED_FRACTION` is consumed in `suggest()`.

**Test scenarios:**
- `Covers F5.` A scripted fight with a wizard holding a Shield slot and a bloodied Rebuke
  caster resolves to a terminal state via `runToEnd()` with reactions firing and no stall.
- Adjusting `REACTION_POLICY.wouldDownFraction` changes whether Shield fires in a fixed
  scenario (proves the policy is the single knob).
- A monster never fires Hellish Rebuke / Uncanny Dodge / Shield (not eligible for `Monster`).
- `runToEnd` on a 20-round pathological fight terminates (no reaction-induced infinite loop).

**Verification:** `reactions.test.ts` green; `runToEnd` completes on existing scenarios.

---

### U9. Reaction regression test file

**Goal:** `tests/game/reactions.test.ts` is a complete, seeded-dice regression suite for the
subsystem (consolidating scenarios sketched in U1–U8).

**Requirements:** R26 (minus the Counterspell case), R27.

**Dependencies:** U3, U6, U7, U8.

**Files:**
- `tests/game/reactions.test.ts`
- `tests/helpers/combatScenario.ts` — extend only if a reaction-specific scenario builder is
  needed.

**Approach:**
- `enableSeededDice()` in `beforeEach` (per memory `fresh-dice-seeded-world`; see
  `tests/helpers/` for the existing opt-in).
- Cover the full R26 list except Counterspell: one-reaction-per-round; OA respects the budget
  (`Covers AE1`); Shield negates a marginal hit and is spent (`Covers AE2`); Shield fails vs a
  hit beating AC+5; Hellish Rebuke fires after a hit, not a miss (`Covers AE4`); Uncanny Dodge
  halves one instance (`Covers AE5`); an incapacitated/downed creature offers no reaction
  (`Covers AE6`); the lightning blessing ignores the budget (`Covers AE7`).
- Assert on `CombatLog.ofKind('reaction')` and on HP deltas, not on internal resolver state.

**Test scenarios:** as enumerated above — each names the scenario, the trigger, and the
asserted outcome.

**Verification:** `npm run test:run` — the new file passes; total suite green; no flake across
3 consecutive runs (seeded).

---

### U10. Re-baseline the balance sim

**Goal:** `tests/playthrough.sim.test.ts` reflects the post-reactions naive win rate and stays a
deterministic guard.

**Requirements:** R28; origin AE8.

**Dependencies:** U8, U9.

**Files:**
- `tests/playthrough.sim.test.ts` — the win-rate mean assertion and any currency-income
  assertions.
- `src/game/config/tuning.ts` or `reactions.ts` — `REACTION_POLICY` threshold tweaks if the
  mean lands outside `[0.50, 0.78]`.
- `src/game/progression/*.md` coverage docs — flip the now-wired features from deferred to
  covered (`deferredMechanics.md §3`, `classFeatureCoverage.md`, `featureCoverage.md`,
  `spellCoverage.md` Shield row, `deferredBlessings.md`).

**Approach:**
- Run the 24-seed sim; record the new mean and per-seed spread.
- If the mean is inside the band: update the assertion's expected value and the comment
  (mirror commit `13725ac`'s re-baseline style).
- If outside the band: apply the origin's recorded contingency levers in order — make specific
  auto-fire reactions (Hellish Rebuke, Storm's Thunder) monster-ineligible-only or gate them
  harder in `decide`, tighten `REACTION_POLICY` thresholds, and only then re-derive the band
  with an explicit note. Do **not** touch attack/damage/AC math.
- Update the coverage docs so the deferral ledger is honest post-change; leave the still-deferred
  items (Counterspell, Absorb Elements, Cloud's Jaunt, the interactive prompt, monster
  stat-block reactions) listed with pointers to the follow-up plan.

**Test scenarios:**
- `Covers AE8.` The sim run twice on the same seed list produces identical outcomes; the
  re-baselined mean is within `[0.50, 0.78]`; no run stalls.
- Currency-income assertions still pass (or are re-baselined with a recorded reason).

**Verification:** `npm run test:run` green including the sim; `npm run lint`; `npm run
typecheck`; a manual `npm run dev` fight where a monster OAs twice in a round confirms the
second is refused, and the combat log shows `reaction` lines.

---

## Scope Boundaries

### Deferred to a follow-up plan

- **Interactive reaction prompt + continuation mechanism** — `pendingReaction`,
  `reactionChoices()`, new interactive `CombatChoice` variants, and the resolver
  suspend/resume needed to raise a human decision from inside `resolveMonsterAttack` /
  `walkMove`. v1 is policy-only.
- **Counterspell** — needs a `spell-declared` window *and* a monster spellcasting path
  (`resolveSpell` is PC-only today). Ships with monster casting.
- **Absorb Elements** — no bundled SRD spell data; needs a local spell/effect entry authored.
- **Cloud's Jaunt** (Goliath) — needs a teleport / mover-mutation `ReactionOutcome` shape.
- **Monster stat-block `reactions`** (Parry, etc.) — parsed (`monsterSource.ts`) but unwired.
- **Cutting Words on saving throws / ability checks** — v1 is the attack-roll use only.
- **Shield's "+5 until your next turn"** — v1 may apply the +5 to the triggering attack only;
  the persistent ward is a follow-up refinement (note the RAW divergence in U7).

### Outside this feature's scope

- Tuning attack/damage/save math, AC, or the DC ladder (beyond the U10 `REACTION_POLICY`
  re-baseline).
- The initiative system, concentration rules, death saves — except where a reaction interacts
  (Shield's ordering vs the concentration check; Hellish Rebuke after it).
- Bonus-action economy.

---

## Risks & Dependencies

| Risk | Mitigation |
|---|---|
| The `attack-hit` re-compare (KTD4) double-applies crit/rider/smite or loops. | Single guarded `recomputed` flag; U4 test asserts the re-eval fires at most once and riders run on the final decision. Keep it a straight-line block, never a second `rollAttack` call. |
| Sim mean exits `[0.50, 0.78]` and can't be tuned back. | Origin contingency is recorded and U10 executes it — policy levers first (make retaliation reactions harder to fire, tighten thresholds), band re-derivation last with sign-off. Retuning combat math stays out of scope. |
| `reactionSpent` id collision between a PC name and a monster id. | U2 asserts the namespace is disjoint; if not, key the set by a composite `${kind}:${id}`. |
| Retaliation resolved recursively inside `runAttack` corrupts the in-flight attack. | KTD4 / U4: retaliation packets are queued and drained by the session *after* the triggering attack returns, never inside the resolver. |
| Adding `reaction` to `CombatEvent` breaks an exhaustive UI switch. | All five `RunScreen.tsx` switches have a `default`; U2 adds explicit `reaction` cases and typecheck confirms exhaustiveness. |
| Policy auto-firing Hellish Rebuke / Storm's Thunder inflates monster deaths in the sim. | Conservative `decide` thresholds from the start (U6/U7); U8 makes them one `REACTION_POLICY` object; U10 tunes. |

**Dependencies:** none external. Relies on `enableSeededDice()` (memory
`fresh-dice-seeded-world`) for the new tests and the sim; the `[0.50, 0.78]` band + re-baseline
workflow (memory `balance-sim-harness`).

---

## Sequencing

```
U1 ─┬─ U2 ─┬─ U3 ───────────────┐
    │      └─ U4 ──┬─ U6 ─┬─ U7 ─┼─ U8 ─ U9 ─ U10
U5 ─────────────────┘      │      │
                           └──────┘
```

U1 → U2 first (types + session budget + event). U3 (OA fold) and U4 (attack hooks) both depend
on U2 and are independent of each other. U5 (data) runs any time before U6. U6 then U7 register
kinds. U8 consolidates policy. U9 is the full test suite. U10 re-baselines last, once behavior
is final.

---

## Sources & Research

- Origin: `docs/brainstorms/2026-09-09-reactions-system-requirements.md` (+ its
  `## Deferred / Open Questions`), and `docs/ideation/2026-09-09-reactions-system-ideation.html`
  (architecture option #1).
- `src/game/combat/CombatSession.ts` — `beginTurn` (~L1040), `advanceOne` (~L1071),
  `advanceThroughNonPlayers` (~L1115), `runMonsterTurn` (~L1136), `walkMove` (~L1190),
  `resolveOpportunity` (~L1285), `suggest` (~L1366), `runToEnd` (~L1544), the `CombatChoice`
  union (~L55), `CombatOptions` (~L156).
- `src/game/combat/resolveAttack.ts` — `runAttack` (~L142), `resolvePcAttack` (~L408),
  `resolveMonsterAttack` (~L524), the `takeDamage` + `concentrationCheckOnDamage` sequence
  (~L285), Divine Smite in-resolver slot spend (~L301), Goliath rider block (~L258–316).
- `src/game/combat/events.ts` — `CombatEvent` union, `CombatLog`.
- `src/ui/screens/RunScreen.tsx` — `fxForEvent` (~L336), `sfxForEvent` (~L357), `delayFor`
  (~L380), `logTone` (~L3217), `formatEvent` (~L3338) — all `switch (e.kind)` with a `default`.
- `src/game/progression/classFeatures.ts` — `FeatureState` (~L17), `DEFAULTS` (~L40),
  `applyClassFeatures` (~L99), `featureState` (~L165), the `fightingStyle` union.
- `src/game/progression/speciesTraits.ts` — Goliath Giant Ancestry picker (~L58).
- `src/data/spellEffects.ts` — the `SpellEffect` kind union and the `'Shielded'` condition on
  `shield-of-faith`.
- `src/game/rooms/blessings.ts`, `src/game/rooms/deferredBlessings.md` — the lightning
  retaliation blessing.
- `src/data/monsterSource.ts` — `reactions?: SrdAction[]` (~L70), parsed, unused (deferred).
- `tests/playthrough.sim.test.ts`, `tests/helpers/simRun.ts` — 24-seed balance guard, band
  `[0.50, 0.78]`, ~58% naive win rate (memory `balance-sim-harness`).
- `tests/game/combatSession.test.ts`, `tests/game/classFeatures.test.ts`,
  `tests/helpers/combatScenario.ts` — existing combat test patterns, `enableSeededDice()`.
