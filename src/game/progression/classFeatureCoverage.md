# Class feature coverage

How SRD 2024 class signature features (`FeatureState`, `src/game/progression/classFeatures.ts`)
resolve in combat. Companion to `featureCoverage.md` (species traits / origin feats) and
`deferredMechanics.md` (species/origin gaps) — this file tracks the twelve classes' own
mechanical features instead.

## Wired (changes combat outcomes)

| Class     | Feature                          | Effect                                                                                                   |
| --------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| all       | Extra Attack                      | `featureState.extraAttacks` — extra weapon swings per turn (`CombatSession.ts`)                          |
| Fighter/Paladin/Ranger | Fighting Style selection  | A `Select` control in party creation (`PartyWizard.tsx`) offers the four implemented styles uniformly to all three classes (a simplification — each class's exact SRD-legal subset differs slightly and isn't modelled). Threaded through `PartyMemberChoice.fightingStyle` → `createPartyMember`'s seeded `featureState` → `applyClassFeatures`'s existing preserve-if-set logic (`createParty.ts`). Unset falls back to the hardcoded default (`defense`/`archery`). |
| Fighter/Paladin/Ranger | Fighting Style: defense/dueling/archery | Wired since before this doc existed — `resolveAttack.ts`. |
| Fighter/Paladin/Ranger | Fighting Style: Great Weapon Fighting | Rerolls individual 1s/2s on damage dice when wielding a weapon two-handed (`WeaponStats.twoHanded`, or a versatile weapon's two-handed die) — `resolveAttack.ts` `runAttack`. Automatic rider, reaches both `CombatSession` and the `turnLoop.ts` auto-resolve sim. |
| Fighter   | Champion improved crit range      | `featureState.critRange` (19 at L3, 18 at L15) — `resolveAttack.ts`                                      |
| Barbarian | Rage damage                       | `featureState.rageDamage` bonus melee damage while `Raging` — `resolveAttack.ts`                          |
| Rogue     | Sneak Attack                      | `featureState.sneakAttackDice` — once-per-turn bonus dice on a qualifying hit — `CombatSession.ts`        |
| Rogue, Monk | Cunning Action / Step of the Wind | From level 2, Dash or Disengage as a bonus action — `CombatSession.ts` `choices()`. Hide is not modelled. |
| Fighter   | Action Surge                      | Once a short rest (twice from level 17): after the action is spent, take it again — `CombatSession.ts` `actionSurge`. |
| Monk      | Martial Arts die                  | Unarmed strikes use the level-scaled die instead of the default `1d2` — `weapons.ts` `resolvePrimaryWeapon` (mirrors the Tavern Brawler override) |
| Monk      | Stunning Strike                   | Spends 1 Focus Point on a melee hit; target makes a CON save or is `Stunned` for 1 round — `resolveAttack.ts` `runAttack`, via `applyCondition` so a Stunned-immune monster is respected. Automatic (Focus-Point-gated), reaches both `CombatSession` and the `turnLoop.ts` sim. The stun counts down correctly now — both turn loops tick conditions before the incapacitation skip. |
| Monk      | Flurry of Blows                   | Offered after the Attack action specifically (a `tookAttackAction` turn flag); spends 1 Focus Point for 2 bonus unarmed strikes at the Martial Arts die — `weapons.ts` `resolveUnarmedStrike`, `CombatSession.ts`. The auto-player (`suggest()`) uses it when a spare Focus Point remains, so it reaches the balance sim too; `turnLoop.runAutoEncounter` (test-only) still does not. |
| Paladin   | Divine Smite                      | An "Attack (Smite)" choice spends a spell slot for 2-5d8 radiant (+1d8 vs. fiend/undead) — `resolveAttack.ts` `runAttack`, `CombatSession.ts`. Slot spent only on a confirmed hit. `suggest()` upgrades to it when the radiant likely secures the kill, so the balance sim exercises it; `turnLoop.runAutoEncounter` does not. |
| Cleric    | Channel Divinity: Divine Spark     | A heal-or-damage choice spends a Channel Divinity use for `Nd8` (N = 1/2/3/4 at level 1/7/13/18) + WIS — `CombatSession.ts`, `resolveSpell.ts` `spellSaveDC`. Cleric-gated. `suggest()` falls back to it to raise a downed ally when out of heal spells. |
| Bard      | Bardic Inspiration                | A "Bardic Inspiration → ally" choice grants a die the target consumes on their next attack roll or saving throw — `CombatSession.ts`, `Character.pendingInspiration`. `suggest()` grants it on round 1. |

## Deferred

| Class     | Feature                | Why deferred                                                                                                    |
| --------- | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| Sorcerer  | Metamagic                | Changes spell-cast resolution (target count, action economy) rather than adding a post-hit attack rider — a different shape of work than the other four, and needs a per-cast picker UI. Not tracked on `FeatureState` at all (the empty `metamagic: []` field was removed as dead state); seed it in `applyClassFeatures` from the player's choice once a picker exists. |
| Fighter/Paladin/Ranger | Fighting Style: Two-Weapon Fighting | Needs an off-hand-attack concept (a bonus-action attack using a second, separately-tracked weapon) plus dual-wield inventory modeling — neither exists anywhere in `weapons.ts` or `CombatSession.ts`. A bigger lift than Flurry of Blows, which reuses the existing single-target attack resolver against an already-resolved weapon. |
| Fighter/Paladin/Ranger | Fighting Style: Protection | **WIRED** — `game/combat/reactions.ts` (`protection` reaction, policy-only): a shield-bearing PC with the style imposes disadvantage on an `attack-declared` against an ally within 5 ft. Selectable in the party wizard. |
| Cleric    | Channel Divinity: Turn Undead | Needs a new "Turned" condition plus monster-AI flee logic; `runMonsterTurn` has no concept of a monster refusing to act or fleeing today. |
| Paladin   | Channel Divinity (any option) | Its only base-class option (Divine Sense) is a 10-minute detection/utility effect with no combat action to hook; the combat-relevant option (Sacred Weapon) is subclass-locked and this game doesn't track Paladin subclasses. |
| Monk      | Focus Points: Patient Defense     | Largely duplicates the existing Dodge choice. (Step of the Wind is wired as a free bonus-action Dash / Disengage; see the Rogue Cunning Action row.) |
| Sorcerer  | Sorcery Points (Font of Magic) | Its real use (converting points to spell slots or vice versa) isn't a combat action and doesn't fit the `CombatChoice` model. |
| Bard      | Bardic Inspiration on an ability check | Only the attack-roll and saving-throw consumption points exist in the engine today — there's no standalone combat ability-check resolver to hook. |
| Druid     | Wild Shape                | No mechanical model.                                                                                            |
| Wizard    | Arcane Recovery           | No mechanical model.                                                                                            |
| all       | Level-20 capstones         | Not modelled.                                                                                                    |

## Subclasses

SRD 2024 gives each class exactly one subclass at level 3, so there is nothing to pick.
`applyClassFeatures` auto-assigns it (`SUBCLASS_BY_CLASS`, `classFeatures.ts`) at level 3+;
`PartyMemberChoice.subclass` overrides if a future UI offers alternatives. Party creation
shows the assignment as a read-only line (`PartyWizard.tsx`).

Wired subclass hooks (all keyed on `character.subclass`):

| Subclass | Class | Effect |
| --- | --- | --- |
| Champion | Fighter | Improved crit range — 19 at L3, 18 at L15 (`featureState.critRange`, `classFeatures.ts`) |
| Life Domain | Cleric | Disciple of Life — a non-cantrip healing spell restores an extra `2 + spell level` (`resolveSpell.ts` `heal`) |
| Hunter | Ranger | Colossus Slayer — `+1d8` against a creature below its HP maximum, approximated once per attack (`resolveAttack.ts` `resolvePcAttack`) |
| Evoker | Wizard | Potent Cantrip — a save-for-none damage cantrip still deals half on a successful save (`resolveSpell.ts` `save-damage`) |
| Path of the Berserker | Barbarian | Frenzy — one extra attack each turn while Raging (`CombatSession.ts` `beginTurn`) |

College of Lore's Cutting Words is **WIRED** — `game/combat/reactions.ts` (`cutting-words`
reaction, policy-only): spends a Bardic Inspiration use on an `attack-hit` for a `rollDelta`
die against the attacker's roll (attack-roll use only; the save/check use is deferred).

Not yet wired: Thief, Oath of
Devotion (Sacred Weapon — Channel Divinity + a timed buff), Warrior of the Open Hand,
Circle of the Land, Draconic Sorcery, Fiend Patron — each needs an engine capability or
a class this game doesn't fully support yet.

See `deferredMechanics.md` for the parallel species-trait/origin-feat backlog and its
per-engine-subsystem grouping convention.
