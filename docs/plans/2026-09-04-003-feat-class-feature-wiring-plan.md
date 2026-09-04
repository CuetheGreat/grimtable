---
title: "feat: Wire up dead class-feature flags (Monk, Paladin, Bard)"
date: 2026-09-04
type: feat
depth: standard
status: draft
---

# feat: Wire up dead class-feature flags (Monk, Paladin, Bard)

## Summary

`applyClassFeatures` (`src/game/progression/classFeatures.ts`) computes five `FeatureState`
fields — `martialArtsDie` (Monk), `stunningStrike` (Monk), `divineSmite` (Paladin),
`bardicDie` (Bard), and `metamagic` (Sorcerer) — and `tests/game/classFeatures.test.ts`
asserts they're populated correctly. None of the first four have any consumer anywhere in
the combat code, despite the module's own docstring claiming "the combat resolvers read
`featureState` (... Martial Arts die, Divine Smite flag, Bardic die)". This plan wires all
four into real combat effects, following the exact patterns already established for Sneak
Attack, Rage, Second Wind, and Tavern Brawler, and corrects the docstring/tests that
currently overstate what's implemented.

Sorcerer Metamagic stays out of scope (see Scope Boundaries) — it changes spell-cast
resolution rather than adding an attack rider, a different shape of work than the other
four.

---

## Problem Frame

A code review of the 12 classes' passive/feat wiring (2026-09-04) traced every
`FeatureState` field to its consumers and found:

- `extraAttacks`, `sneakAttackDice`, `rageDamage`, `fightingStyle` (partial), `critRange` —
  all read and functional.
- `martialArtsDie`, `stunningStrike`, `divineSmite`, `bardicDie`, `metamagic` — computed by
  `applyClassFeatures` and unit-tested (`classFeatures.test.ts:66-73`), but read nowhere.
  `grep -rn` across `src/` for `smite`, `martial arts`, `stunning`, `bardic` finds only the
  field definitions — no `CombatSession` action, no save resolution, no damage rider.

The `classFeatures.ts` docstring asserts these are read by the combat resolvers; they are
not. This is a correctness gap for four classes' signature mechanics (Bard, Monk, Paladin)
and a stale/aspirational doc comment either way.

---

## Requirements

- **R1** — Monk unarmed strikes deal the Martial Arts die (1d6/1d8/1d10/1d12 by level)
  instead of the `1d2` every non-Monk unarmed strike resolves to today (`weapons.ts`'s
  `UNARMED` constant — a stand-in for 5e's actual flat-1-plus-modifier RAW).
- **R2** — A Monk's melee weapon or unarmed hit can attempt Stunning Strike: spend 1 Focus
  Point, target makes a CON save (DC 8 + proficiency + WIS) or gains the Stunned condition.
  Applies automatically, like Sneak Attack, so it reaches both interactive play and the
  auto-resolve sim.
- **R3** — A Paladin with an available spell slot can choose to Smite on a melee hit: spend
  a slot, add 2d8 radiant damage (+1d8 per slot level above 1st, to a cap of 5d8 at 4th+),
  extra 1d8 if the target is a fiend or undead. Interactive-only (player decision), mirroring
  the existing Breath Weapon / Healer's Kit precedent.
- **R4** — A Bard can spend a Bardic Inspiration use (CHA modifier per rest, min 1) to grant
  an ally a die they can add to their next attack roll, ability check, or saving throw.
  Interactive-only, same precedent as R3.
- **R5** — `classFeatures.ts`'s docstring accurately lists only fields the combat resolvers
  actually read, and Metamagic is recorded as a documented, deferred gap rather than left to
  look forgotten.
- **R6** — `classFeatures.test.ts`'s feature-computation test no longer reads as behavioral
  coverage for mechanics that don't exist; each of R1-R4 gets a real combat-effect test.

---

## Key Technical Decisions

**KTD1 — Stunning Strike and Martial Arts die are automatic riders, not player choices.**
Sneak Attack already auto-applies once the once-per-turn condition is met
(`CombatSession.ts:446`, `sneakAttackDice()`); Rage's melee bonus auto-applies whenever the
`Raging` condition is active (`resolveAttack.ts:300`). Stunning Strike and the Martial Arts
die follow the same shape — no new player-facing choice, so they work identically in
`CombatSession` and the auto-resolve `turnLoop`. Alternative considered: a discrete
"Stunning Strike" `CombatChoice` the player toggles before attacking — rejected because it
would need a second `turnLoop.ts` code path per `deferredMechanics.md`'s own precedent that
new interactive-only choices don't reach the AI, and Stunning Strike has no scarce-resource
optionality worth surfacing (Focus Points regen fast; SRD play nearly always attempts it
when available).

**KTD2 — Divine Smite is an alternate attack choice, not an automatic rider.** Unlike Sneak
Attack, Smite spends a scarce, valuable resource (a spell slot) that a player may want to
save for an actual spell — SRD play treats it as a genuine decision. It extends the existing
multi-choice-per-target fan-out `choices()` already uses for melee-vs-ranged
(`CombatSession.ts:227`): a Paladin with `divineSmite` and an available slot gets a second
"Attack (Smite)" choice alongside the plain "Attack" choice, targeting the same enemies.
`act()`'s `attack` case checks the flag, consumes the slot, and adds the radiant dice.
Interactive-only, following the existing Breath Weapon / Healer's Kit precedent
(`deferredMechanics.md` §9) — the auto-resolver never spends a Paladin's slots on a smite.

**KTD3 — Bardic Inspiration needs a new seeded resource and a "pending buff" mechanism that
doesn't exist yet.** `CLASS_RESOURCES` (`characterBuilder.ts:388`) has no Bard entry today.
This unit adds one (uses = CHA modifier, minimum 1, recharge on rest — exact SRD class-table
column name to be confirmed against the Open5e data during implementation). Granting the die
also needs a place to park "this character has an unspent Inspiration die" until their next
roll — modeled as a single-use pending buff on the target (parallel to how `AdvState` already
carries an optional per-roll modifier into `resolveAttack`/save resolution), consumed and
cleared the next time that character makes an attack roll, ability check, or save. This is
the least precedented unit in the plan — flagged as the highest-uncertainty piece.

**KTD4 — Martial Arts die follows the Tavern Brawler precedent exactly.**
`resolvePrimaryWeapon` (`src/game/combat/weapons.ts:136`) already overrides the unarmed die
for Tavern Brawler (`1d2` -> 1d4). The Monk override (`1d2` -> `martialArtsDie`, e.g. 1d8
at level 5) is the same shape, checked first since the Martial Arts die is never smaller than
Tavern Brawler's 1d4.

---

## High-Level Technical Design

```mermaid
flowchart TD
    subgraph Automatic riders read by resolvePcAttack
        A[Monk unarmed swing] -->|weapons.ts override| B[martialArtsDie replaces 1d2]
        C[Monk melee hit] -->|auto, like Sneak Attack| D{Focus Points > 0?}
        D -- yes --> E[Spend 1 Focus Point]
        E --> F[Target CON save]
        F -- fail --> G[Apply Stunned condition]
        F -- pass --> H[No effect]
    end
    subgraph Interactive-only player choices
        I[Paladin attack] --> J{Slot available + divineSmite?}
        J -- yes --> K["Attack (Smite)" offered alongside "Attack"]
        K --> L[On hit: consume slot, add 2-5d8 radiant]
        M[Bard turn] --> N{Bardic Inspiration uses > 0?}
        N -- yes --> O["Bardic Inspiration -> ally" choice]
        O --> P[Grant pending die to target]
        P --> Q[Consumed on target's next attack/check/save]
    end
```

---

## Implementation Units

### U1. Correct the docstring and scope Metamagic as a documented gap

**Goal:** Stop the codebase asserting behavior that doesn't exist, independent of whether
U2-U5 land.

**Requirements:** R5

**Dependencies:** none

**Files:**
- `src/game/progression/classFeatures.ts` (docstring only, lines 5-6)
- `src/game/progression/classFeatureCoverage.md` (new — sibling to the existing
  `featureCoverage.md`, which is scoped to species traits/origin feats per its own title;
  a new file matches the existing `deferredMechanics.md` sibling-doc pattern in this folder
  rather than overloading a differently-scoped file)

**Approach:** Rewrite the docstring to list only the fields actually consumed at the time
this unit lands (it will be stale again until U2-U5 land — update it once more as the final
step of U6). Create `classFeatureCoverage.md` with a "Wired" / "Deferred" table mirroring
`featureCoverage.md`'s structure; record Metamagic under "Deferred" with the rationale from
the Summary's sibling reasoning (spell-resolution shape, not an attack rider) and a pointer to
`deferredMechanics.md`'s numbering convention if a new backlog entry is warranted.

**Test scenarios:**
- Test expectation: none -- documentation-only change with no behavior to assert.

**Verification:** `classFeatures.ts`'s docstring lists exactly the fields consumed as of this
unit; `classFeatureCoverage.md` exists and accounts for all five originally-dead fields.

---

### U2. Monk — Martial Arts die on unarmed strikes

**Goal:** Unarmed Monk strikes use the level-scaled Martial Arts die instead of the universal
`1d2` unarmed damage.

**Requirements:** R1

**Dependencies:** none

**Files:**
- `src/game/combat/weapons.ts` (`resolvePrimaryWeapon`)
- `tests/game/weapons.test.ts`

**Approach:** In `resolvePrimaryWeapon`, when the resolved weapon is `UNARMED`, check
`character.characterClass === 'Monk'` and override `dice` with
`featureState(character).martialArtsDie` before the existing Tavern Brawler check (KTD4) —
Martial Arts die is never smaller than Tavern Brawler's 1d4, so a Monk with the feat always
uses the class die.

**Patterns to follow:** The existing Tavern Brawler override at `weapons.ts:139-142` — same
function, same shape, just a different source field and a different class gate.

**Test scenarios:**
- Happy path: a level-1 Monk with no weapon in inventory resolves an unarmed strike with
  `1d6` damage dice (not the default `1d2`).
- Happy path: a level-11 Monk resolves `1d10`.
- Edge case: a level-5 Monk who also has the Tavern Brawler feat still resolves `1d8` (the
  Martial Arts die), not `1d4`.
- Edge case: a non-Monk character with no weapon still resolves the default `1d2` unarmed
  strike unchanged (regression guard).

**Verification:** `weapons.test.ts` covers all four scenarios above and passes.

---

### U3. Monk — Stunning Strike

**Goal:** A Monk's melee hit can stun the target, spending a Focus Point, following the
automatic-rider pattern from KTD1.

**Requirements:** R2

**Dependencies:** none

**Files:**
- `src/game/combat/resolveAttack.ts` (`resolvePcAttack` or a sibling helper it calls)
- `src/game/combat/CombatSession.ts` (wherever the once-per-turn Sneak Attack gate lives, if
  Stunning Strike needs an equivalent "already attempted this turn" guard)
- `tests/game/combat.test.ts` or `tests/game/combatSession.test.ts` (existing suite covering
  `resolvePcAttack`/`CombatSession` — extend rather than create a new file unless neither
  fits)

**Approach:** Mirror how `sneakDice` flows into `resolvePcAttack` today: after a confirmed
hit, if the attacker is a Monk with `stunningStrike: true` and has a Focus Point available,
spend it (`useResource`, same pattern as `Rage`/`Second Wind`) and resolve a CON save against
DC `8 + proficiencyBonus + wisModifier` using the same save-resolution shape `resolveSpell.ts`
already uses for `targetSave`. On a failed save, apply a `Stunned` condition to the target
(the condition already exists and is checked elsewhere, e.g. `runMonsterTurn`
(`CombatSession.ts:673`) skips a Stunned monster's turn — mirror that same condition name for
a stunned PC target or monster target). Auto-attempt when available rather than exposing a toggle (KTD1) — no new
`CombatChoice` kind needed.

**Technical design (directional):**
```
onMeleeHit(attacker, target):
  if attacker.class == 'Monk' and feat.stunningStrike and attacker.useResource('Focus Points'):
    save = targetSave(target, ability: 'con', dc: 8 + attacker.proficiencyBonus + attacker.wisMod)
    if not save.success:
      target.addCondition('Stunned', ...)
```

**Patterns to follow:** `resolveAttack.ts:230` (Rage's condition-gated resistance check) for
how a condition-gated combat rule reads state off the attacker/target; `resolveSpell.ts`'s
`targetSave` for the save-resolution shape and log event format.

**Test scenarios:**
- Happy path: a Monk with Focus Points available hits a target; on a failed CON save the
  target gains `Stunned`; the Monk's Focus Points count decrements by 1.
- Happy path: same hit, target succeeds the save — no `Stunned` condition applied, but the
  Focus Point is still spent (SRD: the point is spent on the attempt, not the outcome).
- Edge case: a Monk with 0 Focus Points hits — no save is attempted, no resource error.
- Edge case: a non-Monk hits — no Stunning Strike logic runs at all (regression guard).
- Integration: `turnLoop.ts`'s auto-resolve path also triggers Stunning Strike on a Monk's
  hit (confirms it reaches the sim, per KTD1's automatic-rider rationale).

**Verification:** New/extended test file passes; a manual playthrough or the sim harness
shows a Monk occasionally stunning a monster.

---

### U4. Paladin — Divine Smite

**Goal:** A Paladin can choose to Smite on a melee hit, spending a spell slot for bonus
radiant damage.

**Requirements:** R3

**Dependencies:** none

**Files:**
- `src/game/combat/CombatSession.ts` (`CombatChoice` union, `choices()`, `act()`'s `attack`
  case)
- `src/game/combat/resolveAttack.ts` (`resolvePcAttack` — extending the existing
  `bonusDamageDice` opt, or adding a parallel one, to carry the smite dice alongside any
  Sneak Attack dice)
- `tests/game/combatSession.test.ts`

**Approach:** Add a `smite?: boolean` field to the `attack` `CombatChoice` variant. In
`choices()`, when the acting PC is a Paladin with `divineSmite: true` and
`pc.lowestAvailableSlot(1) > 0`, push an additional attack choice per reachable enemy with
`smite: true` and an adjusted label ("Attack (Smite)"), alongside the existing plain attack
choice — same fan-out shape already used for melee-vs-ranged weapons
(`CombatSession.ts:227-243`). In `act()`'s `attack` case, when `choice.smite` is set, consume
the lowest available slot and compute the radiant dice by slot level (2d8 base, +1d8 per
slot level above 1st, capped at 5d8), passed into `resolvePcAttack` the same way `sneakDice`
already is.

**Technical design (directional):**
```
smiteDice(slotLevel) = min(2 + (slotLevel - 1), 5) + 'd8'  // cap at 5d8
```

**Patterns to follow:** `CombatSession.ts:227-243` for the multi-choice-per-target fan-out;
`resolvePcAttack`'s existing `sneakDice`/`bonusDamageDice` plumbing (`resolveAttack.ts:319`)
for how a rider's extra dice reach the damage roll without a second attack roll.

**Test scenarios:**
- Happy path: a Paladin with an available 1st-level slot chooses the Smite attack, hits, and
  deals base weapon damage plus 2d8 radiant; the spell slot is consumed.
- Happy path: smiting with a 3rd-level slot deals 4d8 radiant (capped scaling).
- Edge case: a Paladin with no available slots never sees a "(Smite)" choice offered.
- Edge case: choosing the plain (non-smite) attack with slots available does not consume a
  slot.
- Integration: `turnLoop.ts`'s auto-resolve path never smites (confirms the interactive-only
  boundary from KTD2 — no unexpected slot drain in the sim).

**Verification:** `combatSession.test.ts` covers all scenarios above; `choices()` correctly
omits the Smite option once slots are exhausted mid-encounter.

---

### U5. Bard — Bardic Inspiration

**Goal:** A Bard can grant an ally a die usable on their next attack, check, or save.

**Requirements:** R4

**Dependencies:** none (independent of U2-U4, but highest uncertainty — see KTD3)

**Files:**
- `src/engine/characterBuilder.ts` (`CLASS_RESOURCES` — add a Bard entry)
- `src/game/combat/CombatSession.ts` (`CombatChoice` union, `choices()`, `act()`)
- `src/game/combat/resolveAttack.ts` and/or `src/game/combat/resolveSpell.ts` (wherever the
  pending-buff die is consumed on the target's next roll)
- `src/engine/character.ts` (if the pending buff needs a home on `Character`, alongside the
  existing resource/condition machinery)
- `tests/game/combatSession.test.ts`

**Approach:** Add a `Bard: { resourceName: 'Bardic Inspiration', tableColumn: <SRD column>,
recharge: 'both' }` entry to `CLASS_RESOURCES`, mirroring the existing five entries — the
exact `tableColumn` name is an implementation-time lookup against the Open5e class data
(deferred per Core Principle 5; verify against how `Cleric`'s `Channel Divinity` column
resolves as a working example). Add a `bardicInspiration` `CombatChoice` kind targeting an
ally, shaped like `healKit` (`CombatSession.ts:60`, `264-273`, `527-547`): offered when the
resource has uses remaining, consumes a use, and instead of healing, attaches a pending die
(the `bardicDie` value) to the target. Model the pending die as a single-use buff read the
next time that target makes an attack roll, ability check, or saving throw — parallel to how
`resolveAttack.ts` already threads an optional per-roll `AdvState` modifier through the roll
— then cleared after that one use, win or lose.

**Technical design (directional):**
```
grantInspiration(bard, ally):
  if bard.useResource('Bardic Inspiration'):
    ally.pendingInspiration = feat.bardicDie   // consumed + cleared on next d20 roll
```

**Patterns to follow:** `healKit`'s action shape (`CombatSession.ts:264-273` for the choice
gate, `527-547` for `act()`) for the resource-spend-targeting-an-ally structure;
`resolveAttack.ts`'s `AdvState`-carrying `opts` parameter for how a per-roll modifier already
flows into an attack resolution without a new top-level resolver.

**Execution note:** Prototype the pending-die storage and consumption point first (against a
plain attack roll) before wiring the `CombatChoice`/UI plumbing around it — this is the one
unit in the plan without a close existing precedent to copy, per KTD3.

**Test scenarios:**
- Happy path: a Bard with Bardic Inspiration uses available grants a die to an ally; the
  Bard's use count decrements; the ally's next attack roll includes the bonus die.
- Happy path: the pending die is consumed and cleared after one use — a second roll by the
  same ally does not still add it.
- Edge case: a Bard with 0 uses remaining never sees the choice offered.
- Edge case: granting a die to an ally who already has a pending die from a prior grant
  either replaces or is rejected (decide one behavior and assert it — do not leave it
  undefined).
- Integration: `turnLoop.ts`'s auto-resolve path never grants Bardic Inspiration (interactive
  -only boundary, same as Smite).

**Verification:** `combatSession.test.ts` covers all scenarios above; a granted die visibly
changes an attack roll outcome in at least one test (not just resource bookkeeping).

---

### U6. Close out: tests, coverage doc, and final docstring pass

**Goal:** Replace the misleading data-only test with real combat-effect coverage, and make
`classFeatureCoverage.md`/`classFeatures.ts` accurate for all four newly-wired mechanics.

**Requirements:** R5, R6

**Dependencies:** U1, U2, U3, U4, U5

**Files:**
- `tests/game/classFeatures.test.ts` (the test at line 66, "Barbarian rage damage, Monk
  martial-arts die, Paladin smite, Bard die")
- `src/game/progression/classFeatures.ts` (docstring, final pass)
- `src/game/progression/classFeatureCoverage.md`

**Approach:** Either retitle the existing `classFeatures.test.ts:66` test to make clear it
only checks data computation (e.g. "feature-state values are computed correctly per level"),
or leave it as-is and add cross-references from each unit's new combat-effect tests so a
reader isn't left with only the data-only test as the mechanic's coverage. Update
`classFeatureCoverage.md` to move Martial Arts die, Stunning Strike, Divine Smite, and
Bardic Inspiration from "Deferred" (as recorded provisionally in U1) to "Wired," with the
same effect-description format `featureCoverage.md` uses for species traits. Do a final
docstring pass on `classFeatures.ts` now that it's accurate against the shipped code.

**Test scenarios:**
- Test expectation: none beyond U2-U5's own test scenarios -- this unit is documentation and
  test-titling cleanup, not new behavior.

**Verification:** `classFeatures.ts`'s docstring, `classFeatureCoverage.md`, and
`classFeatures.test.ts`'s test titles all agree on what's wired; no remaining reference in
the repo claims Metamagic is implemented.

---

## Scope Boundaries

### Deferred to Follow-Up Work

- **Sorcerer Metamagic** (`metamagic` field) — stays computed-but-unconsumed. Wiring it
  means intercepting spell-cast resolution (e.g., Twinned Spell changing target count,
  Quickened Spell changing action economy) rather than adding a post-hit rider, and needs a
  per-cast picker UI the other four mechanics don't. Recorded as a documented gap in
  `classFeatureCoverage.md` (U1), not implemented here.
- **Cleric Channel Divinity**, generic **Focus Points** uses beyond Stunning Strike (e.g.
  Flurry of Blows, Patient Defense), and **Sorcery Points** spend paths — these were P2
  findings in the source review (seeded resources with no spend action), separate from this
  plan's P1 scope. Only the Focus Point spend needed for Stunning Strike (U3) is in scope.
- **Fighting Style options** (`great-weapon`, `two-weapon`, `protection`) that can be
  selected but never apply — a separate P2 finding, not part of this P1 fix.

### Out of Scope

- Any change to how species traits or origin feats resolve (`speciesTraits.ts`,
  `originFeats.ts`) — untouched by this plan.
- Multiclass interactions between the newly-wired mechanics (e.g., a Paladin/Rogue attempting
  both Smite and Sneak Attack on the same hit) — not addressed; noted as a known edge case in
  U4's approach.

---

## Risks & Dependencies

- **Balance/tuning risk:** Stunning Strike and the Martial Arts die apply automatically and
  therefore reach `tests/playthrough.sim.test.ts`, the naive-play win-rate regression guard
  (~65% target). Wiring real damage/control onto a previously-inert Monk could shift that
  rate. Run the sim suite after U2/U3 land and treat a meaningful drift as a signal to
  revisit, not silently accept.
- **KTD3 uncertainty (Bardic Inspiration):** the pending-die mechanism has no existing
  precedent in the codebase to copy exactly; budget extra iteration on U5 specifically.
- **SRD data lookup dependency:** U5's `CLASS_RESOURCES` entry needs the correct Open5e
  class-table column name for Bardic Inspiration uses, confirmed against the existing SRD
  data fetch used for the other five `CLASS_RESOURCES` entries.

---

## Sources & Research

- Origin: code review of the 12 classes' passive/feat wiring, this conversation, 2026-09-04
  (P1 finding: `src/game/progression/classFeatures.ts:5`).
- `src/game/progression/featureCoverage.md` and `src/game/progression/deferredMechanics.md`
  — existing coverage-doc conventions this plan's `classFeatureCoverage.md` follows.
