# Task list: Wire the in-proportion P2 class-feature gaps

> Derived from `docs/plans/2026-09-04-004-feat-p2-class-feature-wiring-plan.md` (`status: done`).
> Boxes are checked to match the source plan's status; flip them if you re-open the work.

## U5 — Fighting Style selection at party creation (R1)

- [x] Add `fightingStyle?: 'defense' | 'dueling' | 'archery' | 'great-weapon'` to `PartyMemberChoice` (`src/game/progression/createParty.ts`)
- [x] In `createPartyMember`, when `choice.fightingStyle` is set and class is Fighter/Paladin/Ranger, seed `featureState: { fightingStyle: choice.fightingStyle }` on the returned `CharacterOptions` (KTD2)
- [x] Add a `Select` control in `PartyWizard.tsx` (mirroring "Armor (optional)"), shown only for Fighter/Paladin/Ranger, offering the four implemented styles (KTD1); default to no selection
- [x] Extend `tests/game/party.test.ts` (or `originFeats.test.ts`): happy path `great-weapon` on Fighter; `dueling` on Paladin + `defense` on Ranger; unset → hardcoded default; style on a Wizard ignored; style survives a level-up

## U1 — Great Weapon Fighting (R2)

- [x] Add `twoHanded?: boolean` to `WeaponStats`; set on Greataxe, Greatsword, Maul, Glaive, Halberd (`src/game/combat/weapons.ts`, KTD4)
- [x] Expose `wieldedTwoHanded` on `ResolvedWeapon` (true when `stats.twoHanded` or `dice === stats.versatile`)
- [x] In `resolvePcAttack`, pass `greatWeaponFighting` into `AttackShape` when `feat.fightingStyle === 'great-weapon' && weapon.wieldedTwoHanded`
- [x] In `runAttack`'s hit branch, reroll each `dmgRoll.rolls` entry that is 1 or 2 (keep the new roll), recompute total — automatic rider, no `CombatSession` change (KTD5)
- [x] Extend `tests/game/weapons.test.ts` / `combat.test.ts`: Greatsword reroll happy path; one-handed weapon → no reroll; other/no style → no reroll; `turnLoop.ts` auto-resolve also applies it
- [x] Run `tests/playthrough.sim.test.ts`; compare naive-play win rate against the pre-change baseline (~65% target)

## U2 — Cleric Channel Divinity: Divine Spark (R3)

- [x] Add a `divineSpark` `CombatChoice` kind (heal an ally / damage an enemy), shaped like `healKit`/`bardicInspiration` (`src/game/combat/CombatSession.ts`)
- [x] Gate `choices()` on `pc.characterClass === 'Cleric'` explicitly + Channel Divinity uses remaining (KTD6 — Paladin shares the resource name)
- [x] Export `spellSaveDC` from `resolveSpell.ts` (mirror the P1 `targetSave` export) instead of reimplementing the DC formula
- [x] On `act()`: spend the use, roll `Nd8` (N = 1/2/3/4 at levels 1/7/13/18) + WIS; heal via existing heal path, or CON save at spell save DC with half-on-success radiant damage (default type, unmodelled choice)
- [x] Extend `tests/game/combatSession.test.ts`: heal happy path + use decrement; enemy fails save → full; enemy succeeds → half; level-7 → `2d8`; 0 uses → not offered; Paladin never offered (KTD6 regression guard); `turnLoop.ts` never auto-casts it

## U3 — Monk Flurry of Blows (R4)

- [x] Add `tookAttackAction: boolean` to `TurnState`, set `true` only in the `attack` case of `act()`, reset each new turn (KTD7)
- [x] Add a `flurryOfBlows` `CombatChoice` kind — 2 unarmed strikes vs. a chosen reachable enemy
- [x] Offer it when `tookAttackAction` is true, Flurry unused this turn, and a Focus Point is available
- [x] On `act()`: spend 1 Focus Point, resolve two `resolvePcAttack` calls with the Martial-Arts-die unarmed strike, mark Flurry used for the turn
- [x] Extend `tests/game/combatSession.test.ts`: happy path (2 strikes, -1 Focus Point); not-yet-acted → not offered; acted via spell/Dodge → not offered (KTD7 regression guard); 0 Focus Points → not offered; once-per-turn; `turnLoop.ts` never auto-uses it; Flurry strike uses Martial Arts die not `1d2`

## U4 — Close out: coverage doc + Fighting Style type narrowing (R5)

- [x] Narrow `FeatureState.fightingStyle` to `'defense' | 'dueling' | 'archery' | 'great-weapon'` (drop `'two-weapon'`, `'protection'`) — `src/game/progression/classFeatures.ts`
- [x] Confirm no code path still assigns `'two-weapon'` / `'protection'` (compile-time check)
- [x] Add four Wired entries to `classFeatureCoverage.md`: Great Weapon Fighting, Divine Spark, Flurry of Blows, Fighting Style selection picker; note KTD1's cross-class-uniform simplification
- [x] Keep the six Deferred bullets: Two-Weapon Fighting, Protection, Turn Undead, Paladin Channel Divinity, Sorcery Points, combined Patient Defense / Step of the Wind

## Deferred (not in this plan)

- [ ] Two-Weapon Fighting — needs an off-hand-attack primitive + dual-wield inventory modeling
- [ ] Protection fighting style — needs a reaction window in the turn loop (`deferredMechanics.md` §3)
- [ ] Turn Undead — needs a "Turned" condition + monster-AI flee logic
- [ ] Paladin Channel Divinity — only base-class option is utility (Divine Sense); combat option is subclass-locked
- [ ] Sorcery Points (Font of Magic) — not a combat action; doesn't fit the `CombatChoice` model
- [ ] Monk Patient Defense / Step of the Wind — duplicates Dodge / no hook in band-abstract movement
