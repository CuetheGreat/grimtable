# Species trait & origin feat coverage

How SRD 2024 species traits and background origin feats resolve, as of the
character-creation pass. Data lives in `speciesTraits.ts` (traits) and
`originFeats.ts` (feats); both rebuild from scratch so they are safe to re-apply.

## Wired (changes rolls / HP / resources / spells)

| Source               | Trait / feat                    | Effect                                                                                                                                                                                              |
| -------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elf                  | Fey Ancestry                    | Advantage on saves vs Charmed (`Trait.saveAdvantageVs`)                                                                                                                                             |
| Halfling             | Brave                           | Advantage on saves vs Frightened                                                                                                                                                                    |
| Dwarf                | Dwarven Resilience              | Poison Resistance + Advantage on saves vs Poisoned                                                                                                                                                  |
| Gnome                | Gnomish Cunning                 | Advantage on INT/WIS/CHA saves (`Trait.saveAdvantageAbilities`)                                                                                                                                     |
| Dwarf                | Dwarven Toughness               | +1 HP now / per level — applied by `buildCharacterFromSRD` + `resolveLevelUp`, recorded (not re-applied) here                                                                                       |
| any                  | Darkvision                      | Range recorded on the trait name; no lighting model yet                                                                                                                                             |
| Elf / Tiefling       | Elven Lineage / Fiendish Legacy | Level-1 cell parsed (`parseLineageLevel1Benefit`): Darkvision range, Speed, damage Resistance, granted cantrip                                                                                      |
| Dragonborn           | Draconic Ancestry               | Colour picker (`DRACONIC_ANCESTORS`) → Resistance to the dragon's damage type (`Trait.damageResistances`)                                                                                           |
| Gnome                | Gnomish Lineage                 | Forest / Rock picker → the lineage's level-1 cantrips + the chosen INT/WIS/CHA spellcasting ability on the trait                                                                                    |
| Orc                  | Relentless Endurance            | `takeDamage` drops to 1 HP instead of 0, once per long rest, unless killed outright                                                                                                                 |
| Orc                  | Adrenaline Rush                 | Dashing grants temp HP = PB (`CombatSession` Dash handler)                                                                                                                                          |
| Human                | Resourceful                     | `grantInspiration()` on a long rest; Heroic Inspiration is spent to reroll a failed d20 (`Character.applyLuck`)                                                                                     |
| Halfling             | Luck                            | Rerolls a natural 1 on any d20 test — checks, saves, death saves, weapon & spell attacks (`Character.applyLuck`)                                                                                    |
| Elf / Human          | Keen Senses / Skillful          | Chosen skill proficiency                                                                                                                                                                            |
| bg → Tough           | Tough                           | +2 max HP per level (creation + `resolveLevelUp`)                                                                                                                                                   |
| bg → Alert           | Alert                           | +PB to initiative (`BandEncounter` combatant build)                                                                                                                                                 |
| bg → Savage Attacker | Savage Attacker                 | Reroll weapon damage, keep higher (`resolveAttack` — approximated once/attack)                                                                                                                      |
| bg → Lucky           | Lucky                           | `Luck` resource pool of PB, long-rest recharge                                                                                                                                                      |
| bg → Magic Initiate  | Magic Initiate                  | Non-caster only: 2 cantrips + 1 L1 spell + one L1 slot. Full casters: recorded only                                                                                                                 |
| bg → Skilled         | Skilled                         | 3 chosen skill proficiencies                                                                                                                                                                        |
| Human                | Versatile                       | A second, freely-chosen Origin feat, applied through the same switch (`applyVersatileFeat`). Magic Initiate / Skilled via this path are recorded only — the wizard collects no sub-choice for them. |

Damage Resistance is consumed in `resolveAttack.ts` and `spellDamage.ts`
(`Character.resistsDamageType`). Save Advantage vs a condition is consumed in
`resolveSpell.ts` `targetSave` (`Character.hasSaveAdvantageAgainst`).

## Recorded only (descriptive trait, no mechanical hook)

- Stonecunning, Trance, Halfling Nimbleness, Naturally Stealthy, Powerful Build.
- Breath Weapon (Dragonborn) — a new combat action; Tier 2.
- Giant Ancestry (Goliath) — Tier 2 will offer the three rider boons only
  (Fire's Burn / Frost's Chill / Hill's Tumble); the reaction/teleport boons
  (Stone's Endurance, Storm's Thunder, Cloud's Jaunt) need a reaction window.
- Origin feats Crafter, Musician, Healer, Tavern Brawler — feat name recorded,
  no effect (Tier 2).
- Magic Initiate on a full caster — the RAW +2 cantrips are dropped to keep
  `hydrateSpellcasting`'s loadout contract; the free-cast is modelled as a
  generic L1 slot for non-casters rather than a once/long-rest special.
- Lineage L3/L5 spells — the chosen `lineageSpellAbility` is stored on the trait
  but not yet consumed (only matters from level 3).
- Run saves created before species traits / origin feats existed are **not**
  retrofitted on resume — the save migration chain is sync and can't run the
  async SRD lookups these need. Such a party plays slightly weaker (no trait
  advantages / resistances / feat HP) until the run ends; it does not crash,
  since every new field is optional. A fresh run gets everything.
