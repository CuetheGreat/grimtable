---
date: 2026-09-09
topic: reactions-system
---

# A real reactions system — a reaction window in the combat turn loop

## Summary

Give `CombatSession` a first-class reaction subsystem: one reaction per creature per round, a
set of typed trigger windows the attack/spell resolvers emit into, a resolver that finds
eligible reactors and applies their effect, and a decision path that prompts the player for
resource-spending PC reactions while auto-resolving everything else via policy (so
`runToEnd` and the balance sim keep working). Fold the existing hardcoded opportunity attack
into the same budget. Wire the full defensive set the coverage docs defer — Shield,
Counterspell, Absorb Elements, Hellish Rebuke, Fighting Style: Protection, Cutting Words (attack
roll), Uncanny Dodge, Goliath Giant Ancestry reaction boons, and the lightning-retaliation
blessing.

---

## Problem Frame

`CombatSession` turns are act-once. `beginTurn()` builds a fresh `TurnState`, the PC spends its
action/movement via `choices()` / `act()` (or `runMonsterTurn` auto-resolves a monster), and
`endTurn()` → `advanceThroughNonPlayers()` rolls into the next combatant. **There is no reaction
step.**

The one exception is the opportunity attack, and it is a hardcoded synchronous interjection:
`CombatSession.resolveOpportunity()` is called mid-move from `walkMove`'s per-square
`onEnterSquare` callback and directly invokes `resolveMonsterAttack` / `resolvePcAttack`. Only
the `disengage` dodger set gates it. **Nothing tracks a reaction budget**, so a creature can
opportunity-attack every mover, every round — not 5e-legal, and the same un-budgeted,
un-generalised shape is why no other reaction can exist.

Five coverage docs defer real, data-complete features on exactly this missing subsystem:

- `src/game/progression/deferredMechanics.md` §3 — Goliath Giant Ancestry reaction boons
  (Stone's Endurance, Storm's Thunder, Cloud's Jaunt).
- `src/data/spellCoverage.md` — Shield, Counterspell, Absorb Elements.
- `src/game/progression/classFeatureCoverage.md` — Fighting Style: Protection
  (Fighter/Paladin/Ranger), College of Lore Cutting Words.
- `src/game/rooms/deferredBlessings.md` — "attackers that hit you take 1d8 lightning".
- `src/game/progression/featureCoverage.md` — cross-references the same gap.

---

## Key Decisions

- **One reaction per creature per round, session-owned.** A `reactionSpent: Set<string>` on
  `CombatSession`, cleared for the acting creature in `beginTurn()` ("you regain your reaction
  at the start of your turn"). Monsters included. Not on `TurnState` — reactions fire off-turn.
- **Triggers are callbacks threaded into the resolvers, not a resolver rewrite.** A
  `ReactionHooks` bundle is passed into `resolvePcAttack` / `resolveMonsterAttack` /
  `resolveSpell` on the same channel `log` rides. Every hook is a no-op when the bundle is
  absent, so direct callers and tests are unaffected.
- **Hybrid resolution.** Resource-spending PC reactions (Shield, Counterspell, Absorb Elements,
  Cutting Words) prompt the player via a `pendingReaction` surfaced through `choices()` /
  `act()`. Automatic or "free" reactions (Protection, Uncanny Dodge, Hellish Rebuke, Goliath
  boons, retaliation auras) auto-fire via policy. `runToEnd` / `suggest` answer every prompt via
  the same policy so the non-interactive path is intact.
- **Off-turn prompt delivery is an open architecture decision.** An interactive `pendingReaction`
  raised from inside a monster attack (`advanceThroughNonPlayers` → `runMonsterTurn` →
  `resolveMonsterAttack`) or another mover's synchronous `walkMove` cannot hand back to the
  `choices()` / `act()` gate — that stack only unwinds at turn boundaries. Delivering the prompt
  there and resuming at the `+5 AC re-compare` point *is* suspend/resume. Planning must pick
  one: (a) a real continuation mechanism (the resolver returns a continuation object the session
  re-enters), which reopens "resolvers are not rewritten"; or (b) scope v1 to policy-answered
  reactions only, with the interactive prompt deferred to a follow-up. The "reuses it rather
  than introducing suspend/resume" assumption below only holds under (b).
- **Opportunity attack becomes one reaction kind.** `resolveOpportunity` dispatches a
  `move-provokes` trigger; the budget now gates it — a creature that already reacted this round
  cannot opportunity-attack.
- **Counterspell window is at the top of `resolveSpell`, after `expendSlot`.** The caster still
  pays the slot (5e). A `{ counter: true }` return logs the counter and returns
  `{ cast: false, reason: 'countered' }`, reusing the resolver's existing early-return contract.
  No counter-the-counterspell chain in v1.
- **Retaliation auras do not cost a reaction.** The lightning-retaliation blessing (and any
  item aura) fires on every qualifying hit and is exempt from the per-creature budget. Creature
  reactions that deal damage back (Hellish Rebuke, Storm's Thunder) do cost the budget.
- **The balance sim will move and gets re-baselined in the same change.** Both levers push the
  naive win rate the same direction — *up*: PC reactions add party survivability, and
  budget-gating monster opportunity attacks removes free monster damage the sim is currently
  tuned against. Expect a one-directional upward shift, not a partial cancellation. The
  re-baselined mean must stay inside the design band `[0.50, 0.78]` (currently ~58%).
  **Contingency** — if the re-run mean exits the band, the in-scope levers are: make specific
  auto-fire reactions policy-gated or monster-only, tighten the `suggest()` reaction thresholds,
  and/or gate Counterspell behind its 2024 Con save. The change does not land until the mean is
  back in band, or the band is explicitly re-derived with sign-off. Retuning attack/damage/AC
  math stays out of scope.
- **New `reaction` `CombatEvent` variant.** The structured surface the UI and tests read.

---

## Requirements

### Reaction budget

- R1. Every creature (PC and monster) has exactly one reaction available per round. It is
  restored at the start of that creature's turn, not at the top of the round.
- R2. Spending any reaction (opportunity attack, Shield, Counterspell, Hellish Rebuke, Uncanny
  Dodge, Protection, Absorb Elements, a Goliath reaction boon) marks the creature's reaction
  used until R1 restores it.
- R3. A creature that is unconscious, dead, incapacitated, stunned, or paralyzed offers no
  reaction and its trigger eligibility returns false without consuming anything.
- R4. Item/blessing retaliation auras (e.g. lightning-on-hit) are not creature reactions and are
  exempt from R1–R2; they fire on every qualifying trigger.

### Trigger windows

- R5. The attack resolver emits, in order: `attack-declared` (attacker, defender, before the
  d20), `attack-hit` (natural, total, target AC, before damage — only when the attack would
  land), `damage-pending` (amount, type, before `takeDamage`), `damage-taken` (final amount,
  after `takeDamage` and the concentration check).
- R6. `resolveSpell` emits `spell-declared` (caster, spell slug, slot level, resolved target
  ids) immediately after `expendSlot` succeeds and before per-target effects are applied. (The
  target set and its range/LOS checks are computed before `expendSlot` today, so the window sits
  just after the slot spend with the resolved target list already in hand.)
- R7. Movement emits `move-provokes` per provoking creature per provoking square (folding in the
  current opportunity-attack path), preserving today's per-square interleave with hazards.
- R8. A reaction's effect may: add to the defender's AC and force a re-compare of the triggering
  attack (`acBonus`); negate the triggering hit outright (`negateHit`); subtract from the
  triggering attack roll (`rollDelta`, Cutting Words); replace the pending damage amount
  (`damageAmount`, for reduction/halving); schedule a retaliation attack or damage packet
  against the source (`retaliation`); or cancel the declared spell (`counter`).
- R9. `acBonus` / `negateHit` re-compare runs at most once per triggering attack per defender —
  no re-trigger loop.
- R10. Each trigger resolves at most one reaction per eligible reactor (no reaction stacking on
  a single trigger in v1); multiple distinct creatures may each react to the same trigger.

### Resolution & prompting

- R11. When a trigger makes a reaction available to a conscious PC that involves a choice
  (cast/decline, pick a slot level), `CombatSession` exposes it as a `pendingReaction` and the
  loop does not advance past it until `act()` answers.
- R12. `reactionChoices()` returns the available reaction `CombatChoice`s for the current
  `pendingReaction`; the choice set always includes `declineReaction`.
- R13. `suggest()` returns a policy answer for any `pendingReaction`, so `runToEnd()` completes
  a fight with reactions enabled and never stalls.
- R14. Reactions flagged "automatic" (Protection, Uncanny Dodge, Hellish Rebuke, Goliath boons,
  retaliation auras) never raise a `pendingReaction`; the resolver applies them via policy for
  both PCs and monsters.
- R15. Monsters decide reactions entirely by policy: an opportunity attack when an enemy leaves
  reach and the monster's reaction is available; nothing else in v1 (parsed stat-block
  `reactions` stay unused).

### Feature & spell wiring

- R16. `FeatureState` gains `protection: boolean`, `uncannyDodge: boolean`, and
  `cuttingWords?: string` (die), computed from class/subclass/level and the Fighting Style
  pick; the `fightingStyle` union admits `'protection'`.
- R17. Shield: on `attack-hit` against the caster (or on a Magic Missile trigger if modelled),
  a PC with the spell known/prepared and a level-1+ slot may spend it to add +5 AC to the
  triggering attack and until the start of their next turn; a hit that then misses is negated.
- R18. Counterspell: on `spell-declared` by an enemy, a PC with the spell and a level-3+ slot
  may spend it to cancel the enemy spell (v1: automatic success, no ability check, no chain —
  note this is stronger than 2024-SRD RAW, which is a Constitution save by the target caster).
  **Prerequisite — not satisfiable today:** `resolveSpell` is invoked only from
  `CombatSession.act()` for a PC cast; there is no monster spellcasting path, so no enemy
  `spell-declared` is ever emitted. Counterspell (this requirement, flow F3, acceptance AE3, and
  its R26 test case) is **out of the v1 in-scope set** unless planning also scopes a minimal
  monster-spellcasting path that routes enemy casts through `resolveSpell`. If that prerequisite
  is not taken, defer Counterspell alongside monster stat-block reactions.
- R19. Absorb Elements: on `damage-pending` of an elemental type against the caster, a PC with
  the spell and a slot may spend it to halve that damage instance. (The "next melee attack
  +1d6" rider is deferred; modelled as pure reduction in v1.) **Note:** Absorb Elements is not
  in the bundled 2024 SRD spell set (`public/srd2024/spells/` has no `absorb-elements.json`) —
  planning must either author a local spell/effect entry or drop R19 from v1.
- R20. Hellish Rebuke: on `damage-taken` by a PC from a visible attacker, a PC with the spell
  and a slot deals 2d10 fire to the attacker (auto-fires when bloodied per policy; still costs
  the slot and the reaction).
- R21. Fighting Style: Protection: on `attack-declared` against an ally within 5 ft of a PC who
  has the style and a shield, impose disadvantage on that attack.
- R22. Cutting Words: on `attack-hit`, a College of Lore bard with a Bardic Inspiration die may
  spend it to subtract that die from the triggering attack roll (may turn a hit into a miss).
- R23. Uncanny Dodge: on `damage-pending` from an attack the target can see, a Rogue with the
  feature halves that damage instance (costs the reaction, no resource).
- R24. Goliath Giant Ancestry reaction boons (Stone's Endurance — reduce damage; Storm's
  Thunder — thunder damage to whoever hit you; Cloud's Jaunt — short teleport) become
  selectable in the trait picker now that a window exists, and resolve on `damage-taken` /
  `damage-pending`.
- R25. The lightning-retaliation blessing registers a `damage-taken` reaction that deals 1d8
  lightning to a melee attacker, exempt from the per-creature reaction budget (R4).

### Tests & balance

- R26. New `tests/game/reactions.test.ts` calls `enableSeededDice()` and covers: one reaction
  per creature per round; opportunity attack respects the budget; Shield negates a marginal
  hit and is spent; Shield does not save against a hit that beats AC+5; Counterspell cancels an
  enemy save-damage spell, spends both slots; Hellish Rebuke deals damage after a hit and not
  after a miss; Uncanny Dodge halves one instance; an incapacitated creature offers no reaction.
- R27. Existing `tests/game/combatSession.test.ts`, `classFeatures.test.ts`, `hazards.test.ts`
  stay green — opportunity attacks still resolve, now budget-gated.
- R28. `tests/playthrough.sim.test.ts` is re-run and re-baselined; the naive win-rate mean and
  currency-income asserts land inside the design bands, and no run stalls.

---

## Key Flows

- F1. **Wizard casts Shield against a goblin's hit**
  - **Trigger:** a goblin's attack roll beats the wizard's AC by 3.
  - **Steps:** the attack resolver emits `attack-hit` → resolver sees the wizard has `shield`
    prepared, a slot, and an unspent reaction → `pendingReaction` raised → UI prompts / policy
    answers → wizard spends a 1st-level slot and the reaction → +5 AC re-compare → the attack
    now misses → `reaction` event logged, no damage.
  - **Covers:** R5, R8, R9, R11, R17.

- F2. **Rogue leaves a monster's reach**
  - **Trigger:** the rogue's move path exits an ogre's threatened square.
  - **Steps:** `walkMove` emits `move-provokes` → resolver checks the ogre's reaction budget →
    available → opportunity attack resolves against the rogue → the ogre's reaction is now spent
    → later that round a second PC runs past the ogre → `move-provokes` → budget spent → no
    attack.
  - **Covers:** R1, R2, R7, R15.

- F3. **Enemy shaman casts Fireball; the party wizard counters**
  - **Trigger:** `resolveSpell` for the shaman's Fireball; slot expended; `spell-declared`
    emitted.
  - **Steps:** resolver sees the wizard has `counterspell` + a 3rd-level slot + an unspent
    reaction → `pendingReaction` → answered yes → wizard's slot + reaction spent → resolver
    returns `{ cast: false, reason: 'countered' }` → `reaction` event; the shaman's slot is
    still gone.
  - **Covers:** R6, R8, R10, R18.

- F4. **Fighter with Protection guards the cleric**
  - **Trigger:** a monster declares an attack against the cleric, who is adjacent to the
    fighter (shield equipped, Protection style, reaction available).
  - **Steps:** `attack-declared` → resolver auto-fires Protection (R14) → the monster's attack
    rolls with disadvantage → fighter's reaction spent.
  - **Covers:** R14, R21.

- F5. **`runToEnd` drives a fight with reactions**
  - **Trigger:** the balance sim resolves a combat via `runToEnd()`.
  - **Steps:** every `pendingReaction` is answered by `suggest()` policy (Shield only on a
    would-down hit, Counterspell on damaging enemy spells, else decline) → the fight reaches a
    terminal state with no stall.
  - **Covers:** R13, R14, R28.

---

## Acceptance Examples

- AE1. **Covers R1, R2.** A monster that takes an opportunity attack on PC A cannot take one
  against PC B moving past it later the same round; it can again on its next turn.
- AE2. **Covers R17, R9.** A hit that beats the caster's AC by ≤4 is negated by Shield and the
  reaction + slot are spent; a hit that beats AC+5 still lands and Shield is not offered again
  for that attack.
- AE3. **Covers R18.** An enemy `save-damage` spell that is counterspelled deals zero to every
  target; the enemy's slot count and the countering PC's slot count both drop by one.
- AE4. **Covers R20.** Hellish Rebuke fires only after a hit that dealt damage — a missed attack
  produces no retaliation and costs nothing.
- AE5. **Covers R23.** With Uncanny Dodge, a single 14-damage hit lands as 7; a second hit the
  same round is not halved (reaction already spent).
- AE6. **Covers R3.** A stunned bard offers no Cutting Words; a downed wizard offers no Shield.
- AE7. **Covers R4.** The lightning-retaliation blessing damages every melee attacker that hits
  the wearer, even on turns the wearer already used a reaction.
- AE8. **Covers R28.** `tests/playthrough.sim.test.ts` run twice on the same seed list produces
  identical outcomes, and the re-baselined win-rate mean is within `[0.50, 0.78]`.

---

## Success Criteria

- A player can hold a slot in reserve for Shield or Counterspell and have it matter — the
  prompt appears at the right moment and visibly changes the outcome.
- Opportunity attacks obey the once-per-round rule; a wall of enemies no longer free-swings at
  every mover.
- Every feature in the v1 in-scope set (R16–R25: Shield, Counterspell, Protection, Cutting Words
  on an attack roll, Uncanny Dodge, Hellish Rebuke, the three Goliath Giant Ancestry reaction
  boons, the lightning-retaliation blessing) is wired, and every carve-out is a recorded
  narrower deferral: the Absorb Elements `+1d6` rider, Absorb Elements itself if its spell data
  cannot be authored, monster stat-block `reactions`, Cutting Words on saves/checks, and Cloud's
  Jaunt's bonus-action framing. Items filed under the reaction-window heading in the coverage
  docs but not touched here (Magic Initiate free-casts, the Frost's Chill speed rider) are out
  of scope and not tracked by this criterion.
- The balance sim remains a deterministic regression guard with a re-baselined mean inside the
  design band and no new flakiness.
- `resolveAttack.ts` / `resolveSpell.ts` are not rewritten — reactions ride threaded hooks.

---

## Scope Boundaries

### Deferred for later

- Monster stat-block `reactions` (Parry, Shield spell on a mage stat block, etc.) driven off
  the already-parsed `SrdAction[]` data.
- Readied actions ("I ready an attack for when X moves into range").
- Counterspell as an ability check, and counter-the-counterspell chains.
- Cutting Words applied to saving throws or ability checks (v1 is attack-roll only).
- Absorb Elements' "your next melee attack deals +1d6 of that type" rider — v1 models it as
  pure damage reduction.
- Player-configurable auto/prompt preferences per reaction.
- A dedicated dialog/overlay UI primitive for the reaction prompt — the engine exposes
  `reactionChoices()`; the run screen reuses its existing action-tray affordance.

### Outside this feature's scope

- Tuning attack/damage/save math, AC, or the DC ladder — this is about adding the reaction
  window, not rebalancing combat beyond the sim re-baseline the change forces.
- The initiative system, concentration rules, or death saves, except where a reaction interacts
  with them (Shield's concentration-check ordering, Hellish Rebuke after the concentration
  check).
- Bonus-action economy (Cloud's Jaunt's teleport is wired as a reaction effect only; the
  bonus-action framing in the SRD is not modelled).

---

## Dependencies / Assumptions

- The attack/spell resolvers already take a threaded `log` and opts object; adding an optional
  `reactions?: ReactionHooks` is the same pattern. Divine Smite (`resolveAttack.ts` ~L301)
  establishes in-resolver resource spend on a *forward* outcome only — it adds damage after a
  hit is already confirmed and never revisits the hit/miss decision. Shield's `+5 AC` re-compare
  must re-evaluate an already-computed hit, possibly convert it to a miss, and do so before the
  crit/rider/smite branch consumes it — new work, tracked by the Outstanding Question on
  threading the re-compare through that flow. The core function is `runAttack` (private, not the
  exported `resolvePcAttack` / `resolveMonsterAttack` wrappers), so its signature changes too.
- `CombatSession` already owns combat-scoped sets (`dodgers`, `stabilized`, `deathSaveRound`);
  `reactionSpent` is the same shape and lifecycle.
- The `choices()` / `act()` gate is the only place a PC decision is threaded into the
  synchronous loop; `pendingReaction` reuses it rather than introducing suspend/resume.
- `runToEnd` / `suggest` must answer every reaction prompt — a reaction with no policy answer
  would stall the sim.
- `public/srd2024/spells/` has `shield.json`, `counterspell.json`, `hellish-rebuke.json` but
  **no `absorb-elements.json`** (not a base-SRD spell). `src/game/combat/spellEffects.ts`'s
  hand-authored effect table currently has none of these four — it stops at `shield-of-faith` —
  so each needs an effect entry authored during planning (Shield → AC buff, Counterspell →
  reaction/no-effect marker, Hellish Rebuke → 2d10 fire retaliation).
- `enableSeededDice()` is the test opt-in for deterministic rolls (memory:
  `fresh-dice-seeded-world`); the new test file and any sim assertion depend on it.
- The balance guard band `[0.50, 0.78]` and the re-baseline workflow (a commit like `13725ac`)
  are the accepted way to record a sim shift (memory: `balance-sim-harness`).

---

## Outstanding Questions

### Deferred to planning

- Exact `ReactionHooks` signature and the `ReactionOutcome` union shape — one bundle with
  optional methods, or a single `emit(trigger)` the session dispatches.
- Whether Shield also triggers off a Magic Missile hit in v1, or only weapon/spell attack rolls.
- How `attack-hit`'s AC re-compare threads back into `resolveAttack.ts`'s crit/rider/smite flow
  without duplicating the hit branch.
- Whether the interactive UI prompt ships in the same change as the engine, or the engine +
  policy land first and the UI prompt is a fast follow (plan currently assumes it ships).
- The `suggest()` reaction policy thresholds (what "would-down hit" and "cheap slot" mean
  numerically) and how much they move the sim.
- Whether monster stat-block `reactions` parsing is trivial enough to fold in opportunistically.

---

## Deferred / Open Questions

### From 2026-09-09 review

- **v1 Counterspell auto-success stronger than 2024-SRD baseline** — Key Decisions (Counterspell window) / R18 / Scope Boundaries (P2, adversarial, confidence 75)

  v1 models Counterspell as guaranteed negation with "no ability check, no chain" while the enemy still loses its slot. 2024 Counterspell is a Constitution save by the target caster, so "no ability check" is strictly more powerful than the ruleset the rest of the system follows. In the sim the party's `suggest()` policy would counter every affordable damaging enemy spell, guaranteeing removal of enemy caster output for a one-for-one slot trade the party's action-economy advantage makes favorable. Decide for v1 whether the Con save is in; if not, the sim re-baseline must absorb guaranteed enemy-spell negation and it is the first tuning lever if the mean breaches the band. Tied to whether Counterspell clears its monster-spellcasting prerequisite (R18).

- **R8 effect vocabulary cannot express Protection or Cloud's Jaunt** — Requirements — Trigger windows (R8), Feature & spell wiring (R21, R24) (P1, scope-guardian, coherence, confidence 100)

  R8 fixes the reaction-effect vocabulary at six shapes (`acBonus`, `negateHit`, `rollDelta`, `damageAmount`, `retaliation`, `counter`), but two in-scope v1 reactions need effects outside that set: R21 Protection must "impose disadvantage on that attack" and R24 Cloud's Jaunt is "a short teleport." A resolver built directly on R8 will need ad-hoc side channels for 2 of its 10 v1 consumers, undermining the stated goal of one first-class reaction subsystem. Extend R8 with an `attackMode` shape (force advantage/disadvantage on the triggering attack) and a teleport/mover-escape shape, or drop R21 and Cloud's Jaunt from v1 and record both as narrower deferrals so the six-shape union stays honest.

- **Headline player value hinges on the unresolved interactive-prompt question** — Success Criteria / Outstanding Questions (P1, product-lens, confidence 75)

  The first success criterion promises the player sees a prompt at the right moment and chooses to spend a slot. An outstanding question leaves open whether the interactive prompt ships in this change at all, or whether the engine plus policy land first and the prompt is a fast follow. On the engine-first path, `suggest()` policy auto-answers every `pendingReaction`, so an interactive player never holds and spends a slot by choice — the primary user-facing outcome is absent even though every R-numbered requirement is met. Either put the action-tray reaction prompt in scope with an acceptance example that exercises the interactive surface, or restate success criterion 1 as an engine-capability claim and move the player-choice outcome to whichever follow-up carries the prompt. Coupled with the off-turn suspend/resume decision in Key Decisions.

---

## Sources / Research

- `src/game/combat/CombatSession.ts` — `beginTurn` (~L1040), `advanceOne` (~L1071),
  `advanceThroughNonPlayers` (~L1115), `runMonsterTurn` (~L1136), `walkMove` (~L1190),
  `resolveOpportunity` (~L1285), `choices` (~L273), `act` (~L769), `suggest` (~L1366),
  `runToEnd` (~L1544); the `CombatChoice` union (~L55) and `TurnState` (~L136).
- `src/game/combat/resolveAttack.ts` — `resolvePcAttack` (~L408), `resolveMonsterAttack`
  (~L524), the `takeDamage` + `concentrationCheckOnDamage` sequence (~L285), Divine Smite's
  in-resolver slot spend (~L301), Goliath rider `kind` helper (~L399).
- `src/game/combat/resolveSpell.ts` — `resolveSpell` (~L139), `expendSlot` (~L208),
  `targetSave` (~L63), the `{ cast: false, reason }` early returns, the `concentration` event.
- `src/game/combat/events.ts` — `CombatEvent` union and `CombatLog`.
- `src/game/progression/classFeatures.ts` — `FeatureState` (~L17), `DEFAULTS` (~L40),
  `computeFeatureState` (~L111), `featureState` (~L165); the narrowed `fightingStyle` union.
- `src/game/progression/speciesTraits.ts` — Goliath Giant Ancestry rider vs reaction/teleport
  boon split (~L58); the picker only offers the wired riders today.
- `src/game/progression/deferredMechanics.md` §3; `src/data/spellCoverage.md`;
  `src/game/progression/classFeatureCoverage.md`; `src/game/rooms/deferredBlessings.md`;
  `src/game/progression/featureCoverage.md` — the five deferrals this closes.
- `src/data/monsterSource.ts` — `reactions?: SrdAction[]` (~L70), parsed but unused.
- `tests/playthrough.sim.test.ts`, `tests/helpers/simRun.ts` — the 24-seed balance guard;
  naive win rate ~58%, band `[0.50, 0.78]`.
- `tests/game/combatSession.test.ts`, `tests/game/classFeatures.test.ts`,
  `tests/helpers/combatScenario.ts` — existing combat test patterns and the seeded-dice opt-in.
- `docs/ideation/2026-09-09-reactions-system-ideation.html` — the ranked architecture options
  this locks down (#1: hook bundle + pending-reaction queue).
