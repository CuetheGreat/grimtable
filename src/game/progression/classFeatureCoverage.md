# Class feature coverage

How SRD 2024 class signature features (`FeatureState`, `src/game/progression/classFeatures.ts`)
resolve in combat. Companion to `featureCoverage.md` (species traits / origin feats) and
`deferredMechanics.md` (species/origin gaps) — this file tracks the twelve classes' own
mechanical features instead.

## Wired (changes combat outcomes)

| Class     | Feature                          | Effect                                                                                                   |
| --------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| all       | Extra Attack                      | `featureState.extraAttacks` — extra weapon swings per turn (`CombatSession.ts`)                          |
| Fighter/Paladin/Ranger | Fighting Style (partial)  | `defense`/`dueling`/`archery` only — the rest are Deferred below                                          |
| Fighter   | Champion improved crit range      | `featureState.critRange` (19 at L3, 18 at L15) — `resolveAttack.ts`                                      |
| Barbarian | Rage damage                       | `featureState.rageDamage` bonus melee damage while `Raging` — `resolveAttack.ts`                          |
| Rogue     | Sneak Attack                      | `featureState.sneakAttackDice` — once-per-turn bonus dice on a qualifying hit — `CombatSession.ts`        |
| Monk      | Martial Arts die                  | Unarmed strikes use the level-scaled die instead of the default `1d2` — `weapons.ts` `resolvePrimaryWeapon` (mirrors the Tavern Brawler override) |
| Monk      | Stunning Strike                   | Spends 1 Focus Point on a melee hit; target makes a CON save or is `Stunned` for 1 round — `resolveAttack.ts` `runAttack`. Automatic (no once-per-turn cap — SRD gates it by Focus Point availability alone), so it reaches both `CombatSession` and the `turnLoop.ts` auto-resolve sim. |
| Paladin   | Divine Smite                      | An "Attack (Smite)" choice spends a spell slot for 2-5d8 radiant (+1d8 vs. fiend/undead) — `resolveAttack.ts` `runAttack`, `CombatSession.ts`. The slot is only spent on a confirmed hit. Interactive-only. |
| Bard      | Bardic Inspiration                | A "Bardic Inspiration → ally" choice grants a die the target consumes on their next attack roll or saving throw — `CombatSession.ts`, `Character.pendingInspiration`. Interactive-only. |

## Deferred

| Class     | Feature                | Why deferred                                                                                                    |
| --------- | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| Sorcerer  | Metamagic                | Changes spell-cast resolution (target count, action economy) rather than adding a post-hit attack rider — a different shape of work than the other four, and needs a per-cast picker UI. Stays computed (`featureState.metamagic`) but unconsumed. |
| Cleric/Paladin | Channel Divinity     | Resource is seeded (`CLASS_RESOURCES`) but no `CombatSession` action spends it.                                 |
| Monk      | Focus Points beyond Stunning Strike | Flurry of Blows, Patient Defense not modelled — only the Stunning Strike spend is in scope.       |
| Sorcerer  | Sorcery Points            | Resource is seeded but no spend path exists.                                                                    |
| Fighter/Paladin/Ranger | Fighting Style (`great-weapon`/`two-weapon`/`protection`) | Selectable but never consumed by `resolveAttack.ts`.                          |
| Bard      | Bardic Inspiration on an ability check | Only the attack-roll and saving-throw consumption points exist in the engine today — there's no standalone combat ability-check resolver to hook. |
| Druid     | Wild Shape                | No mechanical model.                                                                                            |
| Wizard    | Arcane Recovery           | No mechanical model.                                                                                            |
| all       | Level-20 capstones         | Not modelled.                                                                                                    |

See `deferredMechanics.md` for the parallel species-trait/origin-feat backlog and its
per-engine-subsystem grouping convention.
