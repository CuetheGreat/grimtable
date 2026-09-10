# Species trait & origin feat coverage

How SRD 2024 species traits and background origin feats resolve, as of the
character-creation pass. Data lives in `speciesTraits.ts` (traits) and
`originFeats.ts` (feats); both rebuild from scratch so they are safe to re-apply.

## Wired (changes rolls / HP / resources / spells)

| Source               | Trait / feat                    | Effect                                                                                                                                                                                             |
| -------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elf                  | Fey Ancestry                    | Advantage on saves vs Charmed (`Trait.saveAdvantageVs`)                                                                                                                                            |
| Halfling             | Brave                           | Advantage on saves vs Frightened                                                                                                                                                                   |
| Dwarf                | Dwarven Resilience              | Poison Resistance + Advantage on saves vs Poisoned                                                                                                                                                 |
| Gnome                | Gnomish Cunning                 | Advantage on INT/WIS/CHA saves (`Trait.saveAdvantageAbilities`)                                                                                                                                    |
| Dwarf                | Dwarven Toughness               | +1 HP now / per level — applied by `buildCharacterFromSRD` + `resolveLevelUp`, recorded (not re-applied) here                                                                                      |
| any                  | Darkvision                      | Range recorded on the trait name; no lighting model yet                                                                                                                                            |
| Elf / Tiefling       | Elven Lineage / Fiendish Legacy | Level-1 cell parsed (`parseLineageLevel1Benefit`): Darkvision range, Speed, damage Resistance, granted cantrip                                                                                     |
| Dragonborn           | Draconic Ancestry               | Colour picker (`DRACONIC_ANCESTORS`) → Resistance to the dragon's damage type (`Trait.damageResistances`)                                                                                          |
| Dragonborn           | Breath Weapon                   | `breathWeapon` combat action (`resolveBreathWeapon`): every enemy in the band makes a Dex save vs `8+CON+PB`, `Nd10` (1/2/3/4 at L1/5/11/17) of the ancestry type, half on save; PB / long rest    |
| Gnome                | Gnomish Lineage                 | Forest / Rock picker → the lineage's level-1 cantrips + the chosen INT/WIS/CHA spellcasting ability on the trait                                                                                   |
| Goliath              | Giant Ancestry                  | Rider-boon picker (`GIANT_BOONS`: Fire's Burn / Frost's Chill / Hill's Tumble) → on a damaging hit, spend `Giant's Might` (PB / long rest) for +1d10 fire, +1d6 cold, or Prone (`resolvePcAttack`) |
| Orc                  | Relentless Endurance            | `takeDamage` drops to 1 HP instead of 0, once per long rest, unless killed outright                                                                                                                |
| Orc                  | Adrenaline Rush                 | Dashing grants temp HP = PB (`CombatSession` Dash handler)                                                                                                                                         |
| Human                | Resourceful                     | `grantInspiration()` on a long rest; Heroic Inspiration is spent to reroll a failed d20 (`Character.applyLuck`)                                                                                    |
| Halfling             | Luck                            | Rerolls a natural 1 on any d20 test — checks, saves, death saves, weapon & spell attacks (`Character.applyLuck`)                                                                                   |
| Elf / Human          | Keen Senses / Skillful          | Chosen skill proficiency                                                                                                                                                                           |
| bg → Tough           | Tough                           | +2 max HP per level (creation + `resolveLevelUp`)                                                                                                                                                  |
| bg → Alert           | Alert                           | +PB to initiative (`BandEncounter` combatant build)                                                                                                                                                |
| bg → Savage Attacker | Savage Attacker                 | Reroll weapon damage, keep higher (`resolveAttack` — approximated once/attack)                                                                                                                     |
| bg → Lucky           | Lucky                           | `Luck` resource pool of PB, long-rest recharge                                                                                                                                                     |
| bg → Magic Initiate  | Magic Initiate                  | The player's 2 cantrips + 1 L1 spell + spellcasting ability (auto-picker only as a fallback for pick-less old saves); non-casters also get one L1 slot + the ability recorded on a trait `resolveSpell` reads |
| bg → Skilled         | Skilled                         | 3 chosen skill proficiencies                                                                                                                                                                       |
| bg → Tavern Brawler  | Tavern Brawler                  | Unarmed strike deals 1d4 instead of the default flat 1 (`resolvePrimaryWeapon`)                                                                                                                    |
| bg → Musician        | Musician                        | After a short/long rest, Heroic Inspiration to up to PB allies (`Party` rest methods)                                                                                                              |
| bg → Healer          | Healer                          | `healKit` combat action (`CombatSession`): spend a "Healer's Kit" use (PB / long rest) to restore `1d6 + 4 + level` HP to a hurt or downed ally in the healer's band; revives via `Character.heal` |
| bg → Crafter         | Crafter                         | Party-wide 20% shop discount (`GameStateManager.applyCrafterDiscount`) + the player's 3 Artisan's Tools recorded as proficiencies                                                                  |
| Human                | Versatile                       | A second, freely-chosen Origin feat via `applyVersatileFeat`; the wizard collects the full sub-choice for this path too — Magic Initiate (list + 2 cantrips + 1 spell + ability), Crafter/Musician tools, Skilled skills |
| Elf / Tiefling       | lineage level-3 / level-5 spell | `resolveLevelUp` adds the row's level-3 / level-5 spell to `spellsPrepared` at those levels (+ a bonus L2 slot for a non-caster)                                                                   |

Damage Resistance is consumed in `resolveAttack.ts` and `spellDamage.ts`
(`Character.resistsDamageType`). Save Advantage vs a condition is consumed in
`resolveSpell.ts` `targetSave` (`Character.hasSaveAdvantageAgainst`).

## Recorded only (descriptive trait, no mechanical hook)

- Stonecunning, Trance, Halfling Nimbleness, Naturally Stealthy, Powerful Build.
- Breath Weapon in the auto-resolve loop (`turnLoop`) — offered only in the
  interactive `CombatSession`; the AI never chooses it.
- Giant Ancestry (Goliath) reaction boons — Stone's Endurance and Storm's Thunder
  are **wired** (offerable lineages, resolved by `game/combat/reactions.ts`).
  Cloud's Jaunt (teleport) is still deferred (needs a mover-mutation reaction
  effect). Frost's Chill's speed-reduction rider is still skipped (movement is
  band-abstract); it deals its +1d6 cold.
- Healer in the auto-resolve loop (`turnLoop`) — the `healKit` action is offered
  only in the interactive `CombatSession`; the AI never patches an ally up.
- Crafter / Musician's tool & instrument proficiencies are recorded, but there is
  no tool-check, crafting, or performance subsystem that reads them yet; Crafter's
  shop discount and Musician's rest-Inspiration are the live mechanics.
- Magic Initiate / lineage free-casts — modelled as generic slots for a
  non-caster rather than a once/long-rest special (casters use existing slots).

The forward-looking backlog for these — grouped by the engine subsystem each
needs — lives in `deferredMechanics.md`.

Run saves made before species traits / origin feats existed are retrofitted on
resume by `enrichPartyTraits` (`continueRun` → `createParty.ts`), reconstructing
a minimal choice from the stored `race` / `background`. Lineage, Versatile and
skill sub-picks are lost (no default), so those parts stay unfilled.
