# Class feature coverage

How SRD 2024 class signature features (`FeatureState`, `src/game/progression/classFeatures.ts`)
resolve in combat. Companion to `featureCoverage.md` (species traits / origin feats) and
`deferredMechanics.md` (species/origin gaps) — this file tracks the twelve classes' own
mechanical features instead.

## Wired (changes combat outcomes)

| Class     | Feature                          | Effect                                                                                                   |
| --------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| all       | Extra Attack                      | `featureState.extraAttacks` — extra weapon swings per turn (`CombatSession.ts`)                          |
| Fighter/Paladin/Ranger | Fighting Style (partial)  | `defense`/`dueling`/`archery` only — see `classFeatureCoverage.md` Deferred below for the rest           |
| Fighter   | Champion improved crit range      | `featureState.critRange` (19 at L3, 18 at L15) — `resolveAttack.ts`                                      |
| Barbarian | Rage damage                       | `featureState.rageDamage` bonus melee damage while `Raging` — `resolveAttack.ts`                          |
| Rogue     | Sneak Attack                      | `featureState.sneakAttackDice` — once-per-turn bonus dice on a qualifying hit — `CombatSession.ts`        |

_(this session adds Monk Martial Arts die / Stunning Strike, Paladin Divine Smite, and Bard
Bardic Inspiration below once U2-U5 land — see Deferred for their status until then)_

## Deferred

| Class     | Feature                | Why deferred                                                                                                    |
| --------- | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| Monk      | Martial Arts die         | Being wired this session (see the class-feature-wiring plan, U2) — not yet landed as of this doc revision.      |
| Monk      | Stunning Strike          | Being wired this session (U3) — not yet landed as of this doc revision.                                        |
| Paladin   | Divine Smite             | Being wired this session (U4) — not yet landed as of this doc revision.                                        |
| Bard      | Bardic Inspiration       | Being wired this session (U5) — not yet landed as of this doc revision.                                        |
| Sorcerer  | Metamagic                | Changes spell-cast resolution (target count, action economy) rather than adding a post-hit attack rider — a different shape of work than the other four, and needs a per-cast picker UI. Stays computed (`featureState.metamagic`) but unconsumed. |
| Cleric/Paladin | Channel Divinity     | Resource is seeded (`CLASS_RESOURCES`) but no `CombatSession` action spends it.                                 |
| Monk      | Focus Points beyond Stunning Strike | Flurry of Blows, Patient Defense not modelled — only the Stunning Strike spend (U3) is in scope this session. |
| Sorcerer  | Sorcery Points            | Resource is seeded but no spend path exists.                                                                    |
| Fighter/Paladin/Ranger | Fighting Style (`great-weapon`/`two-weapon`/`protection`) | Selectable but never consumed by `resolveAttack.ts`.                          |
| Druid     | Wild Shape                | No mechanical model.                                                                                            |
| Wizard    | Arcane Recovery           | No mechanical model.                                                                                            |
| all       | Level-20 capstones         | Not modelled.                                                                                                    |

See `deferredMechanics.md` for the parallel species-trait/origin-feat backlog and its
per-engine-subsystem grouping convention.
