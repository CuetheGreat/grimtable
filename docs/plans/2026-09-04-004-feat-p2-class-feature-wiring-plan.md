---
title: "feat: Wire the in-proportion P2 class-feature gaps"
date: 2026-09-04
type: feat
depth: standard
status: draft
---

# feat: Wire the in-proportion P2 class-feature gaps

## Summary

Follow-up to `docs/plans/2026-09-04-003-feat-class-feature-wiring-plan.md` (the P1 pass that
wired Monk Martial Arts die/Stunning Strike, Paladin Divine Smite, and Bard Bardic
Inspiration). That review's remaining P2 findings named two more gaps: Fighting Style options
that can be selected but never apply, and seeded class resources (Channel Divinity, Focus
Points, Sorcery Points) with no spend path. This plan wires the subset of those that are
genuinely proportional wiring work, following the same "spend a resource for a combat effect"
pattern the P1 plan established:

- **Great Weapon Fighting** — reroll 1s/2s on two-handed melee weapon damage dice.
- **Cleric Channel Divinity: Divine Spark** — a heal-or-damage action, 1d8+WIS scaling with
  level, spending a Channel Divinity use.
- **Monk Flurry of Blows** — spend 1 Focus Point after the Attack action for 2 bonus unarmed
  strikes.

Investigating Great Weapon Fighting during planning surfaced that `fightingStyle` isn't
actually player-selectable anywhere today — `applyClassFeatures` only ever hardcodes a
default, with no character-creation picker. Wiring the reroll alone would still be
unreachable by any real character, so this plan's scope grew to include a minimal Fighting
Style picker in party creation (see U5) rather than shipping dead code.

Two-Weapon Fighting, Protection, Turn Undead, Paladin Channel Divinity, Sorcery Points, and
Monk's Patient Defense/Step of the Wind stay deferred (see Scope Boundaries) — each needs
either a new engine capability this codebase doesn't have, or product scope this plan
shouldn't invent.

---

## Problem Frame

The P1 review found `fightingStyle` accepts `'great-weapon' | 'two-weapon' | 'protection'` but
`resolveAttack.ts` only branches on `archery`/`dueling`, and `classFeatures.ts` only
materializes an AC trait for `defense`. Investigating further: `applyClassFeatures`
(`src/game/progression/classFeatures.ts:116-117`) only ever assigns `fightingStyle` to
`'defense'` (Fighter/Paladin) or `'archery'` (Ranger) as a hardcoded per-class default —
`'dueling'`, `'great-weapon'`, `'two-weapon'`, and `'protection'` are never assigned anywhere
in the codebase, and `src/ui/screens/creation/PartyWizard.tsx` has no Fighting Style field at
all. So even after wiring the reroll mechanic, no player could ever trigger it without a
selection surface — this plan adds one (U5).

Separately, `CLASS_RESOURCES` (`src/engine/characterBuilder.ts`) seeds Channel Divinity
(Cleric, Paladin), Focus Points (Monk), and Sorcery Points (Sorcerer), but no `CombatSession`
action spends any of them beyond the Focus Point cost the P1 plan wired for Stunning Strike.

Investigating each option's actual feasibility in this engine (no bonus-action economy, no
reaction window, no subclass tracking) found most of them need new engine capabilities rather
than a wiring fix — see Scope Boundaries for the per-item reasoning. Three are genuinely
proportional: Great Weapon Fighting (a per-die reroll, same shape as the existing Savage
Attacker reroll, once it's reachable), Cleric's Divine Spark (a heal-or-damage action, the
same shape as Second Wind/Healer's Kit), and Monk's Flurry of Blows (2 bonus unarmed strikes,
reusing the Martial Arts die the P1 plan already wired).

---

## Requirements

- **R1** — A Fighter, Paladin, or Ranger can choose a Fighting Style at party creation from
  the four mechanically-implemented options (Defense, Dueling, Archery, Great Weapon
  Fighting); the choice persists through level-ups the same way other creation-time picks do.
- **R2** — A character with the Great Weapon fighting style, wielding a two-handed melee
  weapon (inherently two-handed, or a versatile weapon in its two-handed form), rerolls any 1
  or 2 on their weapon damage dice, keeping the new roll even if it's also a 1 or 2.
- **R3** — A Cleric can spend a Channel Divinity use for Divine Spark: point at a target
  within reach, roll `1d8` (`2d8` at level 7, `3d8` at 13, `4d8` at 18) + WIS modifier, either
  healing an ally for that total or forcing an enemy to make a CON save for that much
  necrotic/radiant damage (half on a success). Paladins, who share the same `Channel Divinity`
  resource name, must not be offered Divine Spark — it's a Cleric-only base-class option.
- **R4** — A Monk who has taken the Attack action this turn (not merely acted some other way)
  can spend 1 Focus Point for Flurry of Blows: 2 additional unarmed strikes using the Martial
  Arts die, without spending another full action.
- **R5** — `classFeatureCoverage.md` moves Great Weapon Fighting, Divine Spark, and Flurry of
  Blows from Deferred to Wired, and the `FightingStyle` type is narrowed to only the styles
  that actually apply, so an unimplemented pick is a compile error rather than a silent no-op.

---

## Key Technical Decisions

**KTD1 — Fighting Style selection is a single new creation-wizard field, offered uniformly
to Fighter/Paladin/Ranger.** SRD 2024 gives each of the three classes a slightly different
legal Fighting Style list (e.g. Paladin's list excludes Archery). This plan offers the same
four implemented options to all three rather than modeling each class's exact legal subset —
building that per-class filtering is unlisted complexity beyond making the styles reachable
at all, and offering a mechanically-inert style to the "wrong" class has no worse an outcome
than today's silent no-op for any style. Note this simplification in
`classFeatureCoverage.md` alongside the Wired entries.

**KTD2 — The picked style is threaded through `PartyMemberChoice` into the character's
initial `featureState`, not into `applyClassFeatures` itself.** `applyClassFeatures`
(`src/game/progression/classFeatures.ts:82-84`) already preserves an existing
`character.featureState.fightingStyle` across re-applies (`fightingStyle: prev.fightingStyle`)
and only assigns the hardcoded default when unset (`!fs.fightingStyle`). So seeding
`featureState.fightingStyle` on the `CharacterOptions` passed into `Character.fromJSON` before
`hydrateMember` calls `applyClassFeatures` (`src/game/progression/createParty.ts:94-96`) is
sufficient — no change to `applyClassFeatures`'s own logic is needed, only to what's already
set on the character before it runs.

**KTD3 — Great Weapon Fighting rerolls individual dice, not the Savage Attacker
reroll-whole-total-keep-higher pattern.** SRD Great Weapon Fighting rerolls each 1 or 2
individually and *must* keep the new roll; it isn't a "roll twice, keep the better total" like
Savage Attacker. `rollDamage` (`src/engine/dice.ts`) already exposes the individual `rolls`
array needed for this — Savage Attacker's existing `shape.savageAttacker` boolean rides on the
same `runAttack` hit branch and is the pattern to extend, but the reroll logic itself needs
its own per-die loop rather than reusing Savage Attacker's function.

**KTD4 — "Wielded two-handed" needs a new `twoHanded` tag on `WeaponStats`.**
`resolvePrimaryWeapon`'s `finishWeapon` already assumes a free hand for versatile weapons
(`stats.versatile ?? stats.dice` — the two-handed die is always used when present), so Great
Weapon Fighting applies whenever a resolved weapon's dice equal its versatile die, or the
weapon has no `versatile` and isn't one-handed-only (Greatsword, Greataxe, Maul, Glaive,
Halberd today). Add an explicit `twoHanded?: boolean` flag to the five inherently-two-handed
entries in `WEAPON_STATS` rather than re-deriving "two-handed-only" from dice size, which
would be a brittle heuristic.

**KTD5 — Great Weapon Fighting is an automatic rider, not gated by interactivity — unlike
Divine Spark and Flurry of Blows.** Doc review caught that an earlier draft of this plan
wrongly grouped GWF with the interactive-only mechanics. GWF has no scarce resource to spend
and no player decision beyond the creation-time style pick — it applies unconditionally
whenever the build/weapon conditions hold, the same shape as Fighting Style's existing
`dueling`/`archery` bonuses and the P1 plan's `rageDamage`/`Martial Arts die`/Stunning Strike.
Because `resolvePcAttack` is called identically from `CombatSession` and from
`turnLoop.ts`'s auto-resolve path (`resolvePcAttack(enc, slot.id, target.id, log)`, no opts),
GWF's reroll reaches the balance-sim exactly like Stunning Strike did in the P1 plan — this
must be verified the same way (see Risks & Dependencies), not assumed away.

**KTD6 — Divine Spark is interactive-only, mirroring Divine Smite's precedent, and is
explicitly Cleric-gated.** Like Channel Divinity generally, it's a genuine player decision
(spend a scarce use on this target now, or save it) rather than an automatic rider — same
`deferredMechanics.md` §9 precedent the P1 plan used for Divine Smite and Bardic Inspiration.
`CLASS_RESOURCES` already seeds a resource named `"Channel Divinity"` for **both** Cleric and
Paladin (`src/engine/characterBuilder.ts` — Cleric and Paladin entries share the resource
name), so the `choices()` gate must check `pc.characterClass === 'Cleric'` explicitly, the
same way the existing `rage`/`secondWind`/`bardicInspiration` choices check their own class —
`getResource('Channel Divinity')` alone does not distinguish the two classes. This unit only
adds the spend action; the resource itself is already seeded.

**KTD7 — Flurry of Blows needs a new turn-state flag distinct from the generic `hasActed`.**
`TurnState.hasActed` means "the action for the turn has been spent" and is set by *every*
action kind (`attack`, `cast`, `dodge`, `dash`, `disengage`, `rage`, `secondWind`,
`breathWeapon`, `healKit`, `bardicInspiration` all set it). Gating Flurry of Blows on
`hasActed` alone (an earlier draft's approach) would offer it after a Monk casts a spell or
Dodges, which SRD forbids — Flurry requires having specifically taken the Attack action. Add a
`tookAttackAction` (or similarly named) boolean to `TurnState`, set only by the `attack` case
in `act()`, and gate Flurry of Blows on that instead of `hasActed`.

---

## Implementation Units

### U5. Fighting Style selection at party creation

**Goal:** A Fighter, Paladin, or Ranger can choose a Fighting Style during party creation, so
the styles this plan (and the P1 plan's `dueling`/`archery` wiring) implement are actually
reachable.

**Requirements:** R1

**Dependencies:** none

**Files:**
- `src/game/progression/createParty.ts` (`PartyMemberChoice`, `createPartyMember`)
- `src/ui/screens/creation/PartyWizard.tsx` (a new field alongside the existing per-class
  choices, e.g. near the "Armor (optional)" `Select` control)
- `tests/game/party.test.ts` or `tests/game/originFeats.test.ts` (whichever already covers
  `createParty`/`hydrateMember` choice-threading most directly — extend rather than create a
  new file unless neither fits)

**Approach:** Add `fightingStyle?: 'defense' | 'dueling' | 'archery' | 'great-weapon'` to
`PartyMemberChoice`. In `createPartyMember`, when `choice.fightingStyle` is set and
`choice.class` is Fighter/Paladin/Ranger, include it as
`featureState: { fightingStyle: choice.fightingStyle }` on the `CharacterOptions` returned
(KTD2) — `applyClassFeatures` will preserve it instead of assigning the hardcoded default. In
`PartyWizard.tsx`, add a `Select` control (mirroring the existing "Armor (optional)" control's
`label`/`value`/`options`/`onChange` shape) shown only when the drafted class is
Fighter/Paladin/Ranger, offering the four implemented styles (KTD1); default to no selection
so an unset pick still resolves to today's hardcoded default via `applyClassFeatures`'s
existing `!fs.fightingStyle` fallback — this keeps the picker optional and backward-compatible
with saves/tests that don't set it.

**Patterns to follow:** The existing "Armor (optional)" `Select` control
(`PartyWizard.tsx` — `label="Armor (optional)"`) for the picker's shape; `classEquipmentChoice`
/`backgroundEquipmentChoice` for how a `PartyMemberChoice` field flows from the wizard through
`createPartyMember` into the built character.

**Test scenarios:**
- Happy path: a `PartyMemberChoice` with `class: 'Fighter'` and `fightingStyle: 'great-weapon'`
  produces a Character whose `featureState.fightingStyle` is `'great-weapon'` after
  `hydrateMember`.
- Happy path: the same for `'dueling'` on a Paladin and `'defense'` on a Ranger (cross-class
  reachability per KTD1).
- Edge case: a `PartyMemberChoice` with no `fightingStyle` set still resolves to the existing
  hardcoded default (`'defense'` for Fighter/Paladin, `'archery'` for Ranger) — regression
  guard for saves/tests predating this unit.
- Edge case: a `fightingStyle` choice on a non-Fighter/Paladin/Ranger class (e.g. a Wizard) is
  ignored — `applyClassFeatures` only ever reads `fightingStyle` for those three classes.
- Edge case: the picked style survives a level-up (`resolveLevelUp` re-applies
  `applyClassFeatures`, which preserves `prev.fightingStyle`) — regression guard, since this
  is the exact mechanism KTD2 relies on.

**Verification:** the extended test file passes; a Fighter created through the wizard with
Great Weapon Fighting selected has a resolvable `fightingStyle` that U1 can read.

---

### U1. Fighter/Paladin/Ranger — Great Weapon Fighting

**Goal:** A character with the Great Weapon fighting style, wielding a two-handed melee
weapon, rerolls damage dice showing 1 or 2.

**Requirements:** R2

**Dependencies:** U5 (a character must be able to have `fightingStyle: 'great-weapon'` before
this unit's logic is reachable in real play; U1's own code and tests do not require U5 to
exist, since they can construct a character with the style directly)

**Files:**
- `src/game/combat/weapons.ts` (`WeaponStats`, `WEAPON_STATS`, `finishWeapon` or
  `resolvePrimaryWeapon` — expose whether the resolved weapon is wielded two-handed)
- `src/game/combat/resolveAttack.ts` (`AttackShape`, `resolvePcAttack`, `runAttack`'s hit
  branch)
- `tests/game/weapons.test.ts` or `tests/game/combat.test.ts` (whichever already covers the
  relevant resolver — extend rather than create a new file)
- `tests/playthrough.sim.test.ts` (verification only, not new test scenarios — see
  Verification below)

**Approach:** Add `twoHanded?: boolean` to `WeaponStats` (KTD4), set on Greataxe, Greatsword,
Maul, Glaive, Halberd. Expose a `wieldedTwoHanded` boolean on `ResolvedWeapon` (true when
`stats.twoHanded` or `dice === stats.versatile`). In `resolvePcAttack`, pass a
`greatWeaponFighting: boolean` flag into `AttackShape` when
`feat.fightingStyle === 'great-weapon' && weapon.wieldedTwoHanded`. In `runAttack`'s hit
branch, when that flag is set, iterate the just-rolled `dmgRoll.rolls`, reroll any entry that
is 1 or 2 via `rollDie` at the weapon's die size (from `parseNotation`), and recompute the
total before it flows into `damage`. Apply after Savage Attacker's reroll-and-keep-higher
check (order doesn't matter mechanically since a real character won't have both, but Savage
Attacker's block is the existing precedent to sit next to). This is an automatic rider
(KTD5), not a `CombatChoice` — no `CombatSession.ts` changes are needed.

**Patterns to follow:** `resolveAttack.ts`'s existing `shape.savageAttacker` handling for how
a fighting-style/feat flag rides into `AttackShape` and modifies the just-rolled damage before
it's applied.

**Test scenarios:**
- Happy path: a character with `great-weapon` style wielding a Greatsword (`2d6`) with a
  seeded roll producing a 1 and a 4 rerolls the 1 (new roll kept even if it's another 1 or 2)
  and keeps the 4.
- Edge case: the same character wielding a one-handed weapon (e.g. Shortsword) gets no
  reroll — the style only applies to a weapon actually wielded two-handed.
- Edge case: a character with `great-weapon` style wielding a versatile weapon one-handed
  (a free hand not assumed, e.g. holding a shield) — out of scope per KTD4's existing
  `finishWeapon` assumption (the engine always resolves versatile weapons to their two-handed
  die), so this case cannot currently be constructed; do not invent a shield-detection branch
  for it.
- Regression: a character with a different (or no) fighting style rerolls nothing.
- Integration: `turnLoop.ts`'s auto-resolve path also applies the reroll for a Great Weapon
  Fighting character (confirms KTD5 — this is automatic, not interactive-gated, unlike U2/U3).

**Verification:** the extended test file passes; a Greatsword-wielding Fighter with
`great-weapon` style shows a measurably higher average damage roll than the same setup
without the style over repeated seeded rolls. Run `tests/playthrough.sim.test.ts` after this
unit lands and compare the naive-play win rate against the pre-change baseline (see Risks &
Dependencies) — per KTD5, this reaches the sim and must be checked, not assumed unaffected.

---

### U2. Cleric — Channel Divinity: Divine Spark

**Goal:** A Cleric can spend a Channel Divinity use to heal an ally or damage an enemy.

**Requirements:** R3

**Dependencies:** none

**Files:**
- `src/game/combat/CombatSession.ts` (`CombatChoice` union, `choices()`, `act()`)
- `src/game/combat/spellDamage.ts` or `src/game/combat/resolveAttack.ts` (wherever the
  save-and-half-on-success damage resolution is cleanest to reuse — `resolveSpell.ts`'s
  `targetSave` already has the save shape)
- `src/game/combat/resolveSpell.ts` (`spellSaveDC` is currently module-private; export it —
  mirroring how `targetSave` was already exported for the P1 plan's Stunning Strike — rather
  than reimplementing the DC formula locally)
- `tests/game/combatSession.test.ts`

**Approach:** Add a `divineSpark` `CombatChoice` kind targeting either an ally (heal) or an
enemy (damage), shaped like `healKit`/`bardicInspiration` — offered when
`pc.characterClass === 'Cleric'` (KTD6 — explicit class check, not resource-presence alone,
since Paladin shares the same resource name) and the Cleric's
`getResource('Channel Divinity')` has uses remaining. On `act()`, spend the use, roll the
level-scaled dice (`Nd8`, N = 1/2/3/4 at levels 1/7/13/18) + WIS modifier. For a heal target,
apply via the character's existing heal path. For a damage target, resolve a CON save at the
Cleric's spell save DC (`8 + proficiencyBonus + WIS modifier`, same formula
`spellSaveDC` in `resolveSpell.ts` already computes — export it, per the Files note above)
using the existing `targetSave` shape; apply full damage on a failure, half (rounded down) on
a success, as necrotic or radiant (player's choice — default one consistently, e.g. radiant,
and note the choice is unmodelled rather than adding a picker). Note this needs one `attack`-
vs-`heal`-style CombatChoice fan-out that spans both allies and enemies in a single kind —
`healKit` is ally-only and `attack`/`cast` are enemy-only, so this is a slightly broader
target list than either existing precedent alone.

**Patterns to follow:** `CombatSession.ts`'s `healKit` case for the resource-spend-targeting-
a-party-member structure; `resolveSpell.ts`'s `spellSaveDC`/`targetSave` for the
save-and-half-on-success shape; the existing `rage`/`secondWind`/`bardicInspiration` choices
for the `pc.characterClass === '<Class>'` gating pattern KTD6 requires.

**Test scenarios:**
- Happy path: a Cleric spends Divine Spark on a hurt ally, healing them for `1d8 + WIS`;
  Channel Divinity uses decrement by 1.
- Happy path: a Cleric spends Divine Spark on an enemy that fails its CON save, taking the
  full rolled damage.
- Happy path: the same cast against an enemy that succeeds its save takes half damage
  (rounded down).
- Edge case: a level-7+ Cleric rolls `2d8` instead of `1d8` (level-scaling).
- Edge case: a Cleric with 0 Channel Divinity uses remaining never sees the choice offered.
- Edge case: a Paladin with Channel Divinity uses remaining never sees Divine Spark offered,
  even though `getResource('Channel Divinity')` resolves for them too (KTD6 regression
  guard).
- Integration: `turnLoop.ts`'s auto-resolve path never casts Divine Spark (interactive-only,
  per KTD6).

**Verification:** `combatSession.test.ts` covers all scenarios above; `choices()` correctly
omits Divine Spark once Channel Divinity uses are exhausted mid-encounter, and never offers
it to a Paladin.

---

### U3. Monk — Flurry of Blows

**Goal:** A Monk who has taken the Attack action this turn can spend 1 Focus Point for 2
bonus unarmed strikes.

**Requirements:** R4

**Dependencies:** U2 of the P1 plan (Martial Arts die) — already landed; Flurry of Blows
reuses the same `resolvePrimaryWeapon` unarmed-strike resolution.

**Files:**
- `src/game/combat/CombatSession.ts` (`TurnState`, `CombatChoice` union, `choices()`, `act()`)
- `tests/game/combatSession.test.ts`

**Approach:** Add a `tookAttackAction: boolean` field to `TurnState` (KTD7), set `true` only
inside the `attack` case of `act()` (alongside the existing `hasActed = true`), and reset it
to `false` at the start of each new turn the same way `sneakUsed`/other per-turn flags are
reset. Add a `flurryOfBlows` `CombatChoice` kind (no target — resolves 2 unarmed strikes
against the same reachable enemies the plain attack already targets, or prompts a target the
same way an attack choice does). Offer it when the Monk's `tookAttackAction` is true, Flurry
hasn't already been used this turn, and a Focus Point is available. On `act()`, spend the
Focus Point, resolve two `resolvePcAttack` calls against the chosen target using the Monk's
unarmed strike (already Martial-Arts-die-scaled per the P1 plan's U2), and mark Flurry used
for the turn.

**Patterns to follow:** `TurnState.sneakUsed` (`CombatSession.ts`) for the once-per-turn
tracking shape (including where per-turn flags reset on a new turn); the existing `attack`
choice's target fan-out for how Flurry should offer one choice per reachable enemy.

**Test scenarios:**
- Happy path: a Monk who has taken the Attack action this turn, with a Focus Point available,
  sees Flurry of Blows offered; choosing it resolves 2 unarmed strikes and spends 1 Focus
  Point.
- Edge case: a Monk who has not yet acted this turn (hasn't taken the Attack action) never
  sees Flurry of Blows offered.
- Edge case: a Monk who has acted this turn via a *different* action (e.g. cast a spell,
  Dodged) — `hasActed` is true but `tookAttackAction` is false — never sees Flurry of Blows
  offered (KTD7 regression guard; the finding this test exists to catch).
- Edge case: a Monk with 0 Focus Points available never sees Flurry of Blows offered, even
  after attacking.
- Edge case: Flurry of Blows can only be used once per turn — after using it, it's not
  offered again even if the Monk somehow has Focus Points left.
- Integration: `turnLoop.ts`'s auto-resolve path never uses Flurry of Blows (interactive-only,
  same precedent as Divine Smite/Bardic Inspiration/Divine Spark).

**Verification:** `combatSession.test.ts` covers all scenarios above; a Flurry-triggered
unarmed strike deals the Martial Arts die (not the default `1d2`), proving it reuses the P1
plan's U2 wiring rather than a separate damage path.

---

### U4. Close out: coverage doc and Fighting Style type narrowing

**Goal:** `classFeatureCoverage.md` and the `FightingStyle` type accurately reflect what's
wired after U1-U3 and U5, and an unimplemented Fighting Style pick becomes a compile error
instead of a silent no-op.

**Requirements:** R5

**Dependencies:** U1, U2, U3, U5

**Files:**
- `src/game/progression/classFeatures.ts` (`FeatureState.fightingStyle` type)
- `src/game/progression/classFeatureCoverage.md`

**Approach:** Narrow `fightingStyle`'s type from
`'defense' | 'dueling' | 'archery' | 'great-weapon' | 'two-weapon' | 'protection'` to
`'defense' | 'dueling' | 'archery' | 'great-weapon'`, following the P1 review's own suggested
fix for this exact finding — this surfaces any code path that still assigns `'two-weapon'` or
`'protection'` as a type error rather than a silent no-op. This includes U5's new wizard field
(its `PartyMemberChoice.fightingStyle` type should already be narrowed per U5's own Approach,
so this is a consistency check, not new work). In `classFeatureCoverage.md`, add four new
Wired entries — Great Weapon Fighting, Divine Spark, Flurry of Blows, and the Fighting Style
selection picker itself (U5), the last of which is new plan-added scope rather than a
Deferred-to-Wired move — noting KTD1's cross-class-uniform simplification against the Fighting
Style entries. Keep the six Deferred bullets from Scope Boundaries below (Two-Weapon
Fighting, Protection, Turn Undead, Paladin Channel Divinity, Sorcery Points, and the combined
Patient Defense/Step of the Wind bullet — reasoned about separately within that one bullet, so
it is one coverage-doc row with two rationale sentences, not two rows).

**Test scenarios:**
- Test expectation: none -- documentation and type-narrowing cleanup, not new behavior. (The
  type narrowing is verified by the project's existing typecheck, not a new test.)

**Verification:** `classFeatureCoverage.md` carries four new Wired entries (Great Weapon
Fighting, Divine Spark, Flurry of Blows, Fighting Style selection) and the six Deferred
bullets from Scope Boundaries with their reasons; no code assigns `'two-weapon'` or
`'protection'` to `fightingStyle` (a compile-time check, not a test).

---

## Scope Boundaries

### Deferred to Follow-Up Work

- **Two-Weapon Fighting** — needs a materially new primitive: an off-hand-attack concept (a
  bonus-action attack using a *second, separately-tracked* weapon) plus dual-wield inventory
  modeling, neither of which exists anywhere in `weapons.ts` or `CombatSession.ts` today. This
  is a bigger lift than Flurry of Blows, which reuses the existing single-target
  `resolvePcAttack` resolver twice against the *same* already-resolved weapon — Flurry needs
  new turn-gating (KTD7) but not a new weapon/targeting model.
- **Protection fighting style** — needs a reaction window in the turn loop, which
  `deferredMechanics.md` §3 already names as a missing engine capability (not specific to this
  feature) — `CombatSession` turns are act-once with no reaction step.
- **Turn Undead** — needs a new "Turned" condition plus monster-AI flee logic;
  `runMonsterTurn` has no concept of a monster refusing to act or fleeing today.
- **Paladin Channel Divinity** — its only base-class option (Divine Sense) is a 10-minute
  detection/utility effect with no combat action to hook; the combat-relevant option (Sacred
  Weapon) is subclass-locked and this game doesn't track Paladin subclasses. Wiring it would
  mean inventing product scope, which belongs in `ce-brainstorm`, not here.
- **Sorcery Points (Font of Magic)** — its real use (converting points to spell slots or vice
  versa) isn't a combat action and doesn't fit the `CombatChoice` model the other fixes in
  this plan use. Metamagic (the other Sorcery Points consumer) is already deferred separately
  from the P1 plan.
- **Monk Patient Defense and Step of the Wind — deferred independently, for different
  reasons.** Patient Defense (a Focus-Point-spent Dodge) is deferred because it largely
  duplicates the existing Dodge choice's effect with no clear differentiation worth adding.
  Step of the Wind (a Focus-Point-spent Disengage-or-Dash-plus-jump) is deferred separately
  because it's a movement/positioning feature, and this game's band-abstract movement model
  (`melee`/`near`/`far`/`distant`, no sub-band positions) has no natural hook for a
  "plus a jump" rider the way it does for a straightforward extra attack or damage effect —
  not because it resembles Patient Defense.

### Out of Scope

- Any change to how the P1 plan's four mechanics (Martial Arts die, Stunning Strike, Divine
  Smite, Bardic Inspiration) work — untouched by this plan.
- A picker for Divine Spark's necrotic-vs-radiant damage-type choice — defaults to radiant
  (see U2 Approach); adding a picker is a UI nicety, not a correctness gap.
- Modeling each of Fighter/Paladin/Ranger's exact SRD-legal Fighting Style subset — U5 offers
  the same four options to all three (KTD1).

---

## Risks & Dependencies

- **Balance/tuning risk (Great Weapon Fighting only):** GWF is an automatic rider (KTD5), not
  gated by interactivity, so it reaches `tests/playthrough.sim.test.ts`'s naive-play win rate
  exactly like the P1 plan's Stunning Strike did. Run the sim suite after U1 lands and after
  U5 (once GWF is actually reachable by a naive-play character build, if the party generator
  used by the sim can produce one) and compare against the pre-change baseline, per U1's own
  Verification field — do not assume "unaffected" without checking.
- **Divine Spark and Flurry of Blows carry no sim risk** — both are interactive-only (KTD6,
  the Divine Smite/Bardic Inspiration precedent from the P1 plan), never auto-selected by
  `turnLoop.ts`, so they don't reach the balance-sim's auto-resolve path at all. This also
  means neither gets end-to-end balance-level exercise from the sim — only
  `combatSession.test.ts`'s unit coverage catches a scaling or targeting bug in either.
- **U5 scope-creep risk:** the Fighting Style picker is UI work this plan's scope grew to
  include (see Summary) — keep it to the single `Select` control described in U5's Approach;
  do not use it as an opportunity to also add subclass pickers or other creation-flow
  expansions not named in this plan.

---

## Sources & Research

- Origin: the P2 findings from the class-feature-wiring code review, this conversation,
  2026-09-04 (findings #3 and #4), following on from
  `docs/plans/2026-09-04-003-feat-class-feature-wiring-plan.md`.
- `src/game/progression/classFeatureCoverage.md` and `src/game/progression/deferredMechanics.md`
  — existing coverage-doc conventions this plan's updates follow.
- SRD 2024 Cleric/Paladin class data (`public/srd2024/classes/cleric.json`,
  `public/srd2024/classes/paladin.json`) — confirmed Divine Spark and Turn Undead are Cleric's
  two base-class Channel Divinity options, and Divine Sense is Paladin's only base-class
  option (informing the Paladin Channel Divinity scope-boundary decision).
- Doc review of this plan's first draft (this conversation) surfaced that `fightingStyle` has
  no player-facing selection surface (`src/game/progression/classFeatures.ts:116-117`,
  `src/ui/screens/creation/PartyWizard.tsx` has no Fighting Style field) — confirmed directly
  against the codebase, driving U5's addition to scope.
