---
title: "fix: Grid system & combat flow wiring gaps"
date: 2026-09-05
type: fix
depth: standard
status: done
---

## Resolution (2026-09-05)

All P1–P3 tasks landed in one pass; `npm run typecheck` clean, `npx vitest run` green
(903 tests, +8 new). Notable calls:

- **Task 6** — took option (a): monsters keep no `feetLeft` budget by design; documented
  at `CombatSession.beginTurn` (the balance sim is tuned against that behaviour).
- **Task 10** — the premise didn't hold: every one of those spells carries an SRD
  `shape_type`, and `deriveTemplate` already maps it to real cone/cube/line geometry
  (`spellTemplates.test.ts` proves it). `aoe: 'band'` was only the no-shape fallback and
  never fired for them — cleaned up the misleading tags, kept `'band'` on genuine spheres.
- **Task 13** — `START_SEPARATION` no longer moves the win rate much (the grid alpha-strike
  effect now dominates the free-ranged-rounds effect). `MONSTER_DAMAGE_SCALE` 0.9 → **1.25**
  brings the 24-seed naive win rate 0.88 → **0.67** (TPKs f7–f15, median win level 17).

# fix: Grid system & combat flow wiring gaps

## Context

Combat was migrated from the abstract "band" distance model (melee/near/far/distant)
to a real 2D grid across commits R5–R7, with a working-tree pass finishing
footprint-aware distance math for large creatures (`GridEncounter.ts`, `Monster.ts`,
`resolveAttack.ts`, `resolveSpell.ts`, `GameStateManager.ts`, `RunScreen.tsx`).

A review of the grid geometry, the `CombatSession` turn loop, attack/spell resolution,
monster AI, and the UI wiring found the migration mostly landed and coherent —
`src/game/combat/grid.ts` and `GridEncounter.ts` are well-built and well-tested
(`grid.test.ts` 23 tests, `gridEncounter.test.ts` 12 tests, all green), typecheck is
clean, 889/890 tests pass. The defects are localised: a per-turn flag leak, a no-op
RNG shuffle, gate checks the migration added to the resolver but not the choice
generator, four action kinds with no UI surface, and the balance guard drifting red.

This task list fixes those. Each task has exact `file:line` anchors, the defect, the
fix shape, and the test to add. **Sequencing:** do the P1 deployment-jitter, spell-gate
and monster-movement tasks before P3, since each nudges the balance sim.

---

## P1 — Correctness / wiring bugs

### 1. Disengage flag leaks for the rest of the encounter

`CombatSession.act` `case 'disengage'` adds the key `` `disengage:${actorId}` `` to
`this.dodgers` (`src/game/combat/CombatSession.ts:793`), but `endTurn()` only does
`this.dodgers.delete(this.turn.actorId)` — the bare id (`CombatSession.ts:807`). The
`disengage:` key is never removed, so after a PC Disengages once, `resolveOpportunity`
and the `moveTo` handler treat them as disengaged permanently — they never provoke an
opportunity attack again. `dodge` uses the bare-id key and is cleaned up correctly.

- **Fix:** in `endTurn()` also
  `this.dodgers.delete(\`disengage:${this.turn.actorId}\`)` (clear both keys).
- **Test** (`tests/game/combatSession.test.ts`): Disengage on turn N; on turn N+2,
  moving out of an adjacent enemy's reach provokes an opportunity attack.

### 2. Start deployment is fully deterministic — seed jitter is a no-op

`GridEncounter.assignStartPositions` builds `free = columnSquares(cols)` then
`if (free.length > refs.length) rng.shuffle(free.slice(0, …))`
(`src/game/combat/GridEncounter.ts:197`). `free.slice(...)` is a throwaway copy;
shuffling it never reorders `free`, which the placement loop iterates. Every run opens
in the identical formation for a given roster + board, and the
`new Seed(\`${seed}:positions\`)` on line 153 is otherwise unused.

- **Fix:** shuffle the live prefix of `free` in place — shuffle a slice, then write it
  back over `free[0..k]` — or shuffle `free` directly over a bounded range.
- **Test** (`tests/game/gridEncounter.test.ts`): re-bless "deterministic seed-based
  start placement" (same seed → same layout must still hold); add: two different seeds
  with slack in the column band → at least one differing anchor.
- **Do before P3** — deployment variance shifts the sim win rate.

### 3. Spell range/LoS gate only covers the `attack-damage` branch

`resolveSpell`'s per-target `switch` re-checks `canReach` + line-of-sight only in
`case 'attack-damage'` (`src/game/combat/resolveSpell.ts:166`). `save-damage`
(`:211`), `save-condition` (`:254`), and `auto-damage`/Magic Missile (`:233`) apply
their effect with no range or LoS check. Interactive play is safe because
`CombatSession.castChoices` pre-filters, but `suggest()` / `runToEnd()` and any direct
caller can land a Fireball or Hold Person on an out-of-range or wall-occluded target.

- **Fix:** filter the resolved target list once against
  `enc.canReach(casterId, id, effect.range)` + LoS before the slot is spent (or hoist
  the per-target guard into all four branches).
- **Test** (`tests/game/combatSession.test.ts` or `spellcasting.test.ts`): the
  auto-resolver never lands a save-damage spell through a wall.

### 4. AoE cast menu vs. resolution mismatch for Large+ creatures

The migration made `resolveSpell` (`resolveSpell.ts:126`) and `resolveBreathWeapon`
(`resolveAttack.ts:502`) footprint-aware (`enc.cellsOf(s.id).some(...)`), but
`CombatSession.castChoices` still tests the anchor square only —
`within(casterPos, e.pos, eff.range)` at `CombatSession.ts:519` and
`squares.has(\`${c.pos.x},${c.pos.y}\`)` at `CombatSession.ts:528`. For a Large+ enemy
the cast menu can offer/label a placement whose hit count disagrees with what
`resolveSpell` actually applies.

- **Fix:** make `castChoices` use the same `enc.cellsOf(...)` footprint-aware
  membership + a footprint-aware range test.
- **Test:** a Huge monster whose anchor is just outside a Fireball template but whose
  body is inside is counted in the menu preview.

### 5. `moveTo` executes with no budget check

`CombatSession.act` `case 'moveTo'` recomputes the path when `path.length <= 1` (the
UI sends `dest` only, `path: []` — `RunScreen.tsx:716`), decrements `feetLeft` by
`pathCostFt`, and clamps to 0 afterward with no rejection
(`CombatSession.ts:615-635`). The UI only offers reachable squares, but any direct
`combatChoice` call with a farther `dest` is walked anyway.

- **Fix:** if the recomputed `pathCostFt` exceeds `turn.feetLeft`, reject the choice
  (or snap to the furthest legal square on the path within budget).
- **Test:** a `moveTo` beyond `feetLeft` is refused / clipped.

### 6. Monsters get 0 movement budget and reposition at most once per turn

`beginTurn` sets `feetLeft = isPC ? pcSpeed : 0` (`CombatSession.ts:829`); monster
movement happens only in `runMonsterTurn`'s pre-attack close-in step, and only when no
target is already in reach (`CombatSession.ts:910-958`). A monster in reach of one PC
never steps to a better (lower-HP) target and never spreads out of a party AoE.

- **Fix — decide:** (a) accept as intended: add a one-line code comment at
  `CombatSession.ts:829` and a note in the combat design doc; or (b) minimal
  improvement: after the close-in check, if a not-yet-reachable enemy is a materially
  better target (lower HP) and reachable within `moveBudgetFt`, step toward it before
  the attack loop. Keep any change small.
- Re-run the balance sim after (feeds P3).

### 7. `assignStartPositions` fallback Y is always ≤ 0

`spot ??= { x: Math.min(cols[0], bf.width - n), y: Math.min(bf.height - n, 0) }`
(`GridEncounter.ts:215`) — `Math.min(bf.height - n, 0)` is 0 (or negative for
n > height). Almost certainly meant `Math.max(0, bf.height - n)` to clamp a large
footprint onto the board. Only reached when no free footprint anchor is found.

- **Fix:** the one-liner.
- **Test:** a placement test with a near-full board that forces the fallback.

### 8. `flanked()` uses mismatched footprint cells for Large+ targets

`GridEncounter.flanked` calls `flanking(tc, ac, alc)` with `tc` = target cell nearest
the *attacker* but `alc` = ally cell nearest the *target* (`GridEncounter.ts:418-428`),
so the "directly opposite" test is evaluated against the wrong reference cell and can
misreport flanking when the target occupies multiple cells.

- **Fix:** evaluate the opposite-sides test from one consistent target cell (nearest
  to the attacker for both attacker- and ally-side checks), or iterate the target's
  cells.
- **Test** (`tests/game/gridEncounter.test.ts`): extend the `flanked` case with a 2×2
  target.

### 9. `combatView()` / `posOf` swallows unknown-id lookups to `{x:0,y:0}`

`GameStateManager.ts:814-820` catches any `posOf` throw and returns the origin, and
the monster token list is built from `this.pendingEncounter?.monsters`
(`GameStateManager.ts:846`) rather than `enc.monsters` — two sources that are only
incidentally the same array. A future variant that rebuilds the grid without updating
`pendingEncounter` would silently stack tokens at `{0,0}` instead of erroring.

- **Fix:** source the token list from `enc` (single source of truth); let an unknown
  id throw in dev / log loudly rather than return a silent origin.

### 10. `spellEffects.ts` maps cone/cube/line spells to a 20-ft sphere via `aoe: 'band'`

`src/data/spellEffects.ts:75-89` tags fireball, burning-hands, thunderwave, shatter,
cone-of-cold, ice-storm, fear, faerie-fire, hypnotic-pattern, lightning-bolt all as
`aoe: 'band'`, which `deriveTemplate` (`spellParser.ts:157`) / `resolveSpell.ts:131`
treat as a 20-ft-radius sphere. Now that `templateSquares` supports `cone` / `cube` /
`line` geometry, burning-hands (cone), thunderwave (cube), lightning-bolt (line),
cone-of-cold (cone) should use their real shapes.

- **Fix:** give those entries proper `template` shapes; keep `'band'` only for genuine
  spheres, or retire it.
- **Test:** verify against `tests/game/spellcasting.test.ts`.

---

## P2 — Combat-UI reachability

### 11. Four action kinds are dispatched by `choices()`/`act()` but dropped by the tray

`groupByAction` (`src/ui/screens/RunScreen.tsx:882-975`) buckets only `attack`,
`cast`, `bardicInspiration`, and the flat set
`['move','dash','disengage','dodge','rage','secondWind']` + `endTurn`; `targetsOf`
(`RunScreen.tsx:980-985`) only knows `attack`/`cast`/`bardicInspiration`. Missing:
`breathWeapon` (Dragonborn), `healKit` (Healer's Kit), `divineSpark` (Cleric — wired
by plan 004), `flurryOfBlows` (Monk — wired by plan 004). These fire only via
Auto-resolve today.

- **Fix:** add tray groups and `targetsOf` cases for all four — `breathWeapon` needs
  an aim/target, `healKit`/`divineSpark` target ally-or-enemy, `flurryOfBlows` targets
  an enemy.
- **Test** (`tests/ui/runScreenTray.test.ts`): `groupByAction` unit cases for each.

### 12. No test coverage for the grid UI wiring

`combatView()` (the `{x,y}→y*width+x` flatten, footprint `size`,
wall/difficult/halfCover extraction, `posOf` fallback) and the `CombatView`/`Token`
click handlers (`moveTo`, `selectTarget`) in `RunScreen.tsx` are never rendered or
exercised.

- **Add:** a `combatView()` unit test (token coords map to the right index, footprint
  size, DTO battlefield arrays); a `GameStateManager` integration test that drives
  `execute({type:'combatChoice', choice:{kind:'moveTo', …}})` and a grid attack
  through the state manager (only the `resolveCombat` auto-path is covered today).

---

## P3 — Balance regression guard

### 13. Re-tune naive win rate back to ~65%

`tests/playthrough.sim.test.ts` is red: `winRate` 0.7917 vs the asserted `<= 0.78`
ceiling (`~0.65` target). The other four assertions (loss floor ≥ 4, median win level
15–20, mean blessings ≥ 1, mean emberstone ≥ 2) still hold. The grid migration + R6
re-fit left naive play easier than the tuning knobs assume.

- **Fix:** adjust `src/game/config/tuning.ts` (monster damage scale / encounter budget
  / currency faucet as appropriate) to bring the 24-seed naive win rate back near 0.65
  within the existing 0.55–0.78 band. Keep the assertion and the `~65%` comment.
- **Do after** tasks 2, 3, and 6.
- **Command:** `npx vitest run tests/playthrough.sim.test.ts`.

---

## Not in scope (recorded, no action)

- **Band-model comment drift only** (logic already grid-based): `resolveAttack.ts:2`,
  `Monster.ts:44`, `GridEncounter.ts:4,234`, `CombatSession.ts:161-162,1147`,
  `weapons.ts:38`, `spellParser.ts:33`, `tuning.ts:21-22,33`, `skillCheck.ts:2`,
  `character.ts:212`, `combatScenario.ts:3`; stale `describe`/seed labels in
  `combatSession.test.ts` (140/262/453/574) and `combat.test.ts` (391);
  `BandCombatant` type alias (`RunScreen.tsx:1014/1020`); two `combat.test.ts` tests
  titled "turnLoop.ts" (lines 576, 713) for the deleted file.
- **Dead code:** `GridEncounter.feetApart` (`GridEncounter.ts:557-559`),
  `Encounter.isCombatOver` (`encounter.ts:204-210` — `GridEncounter.outcome()` is the
  authority), vendored `Encounter.setZone`/`.zone` band fields exercised only by
  `tests/engine/encounter.test.ts`.
- **Deliberately inert until a later phase** (per header comments, leave as-is):
  `Battlefield.zones` / `Battlefield.elevation`, `Zone` per-turn hooks, `zonesAt`;
  `makeBattlefield` generates no walls outside the two hardcoded boss pillars.
- **Flagged, pre-existing, needs its own decision** (not grid-migration): a PC dropped
  on a *monster's* turn or by an opportunity attack rolls no further death saves —
  `Encounter.scanForward` (`encounter.ts:85`) skips `hp <= 0`, so the loop only lands
  the `endTurn()` death save for a PC who fell on their *own* turn. Raise separately.

---

## Verification

1. `npm run typecheck` — clean.
2. `npx vitest run` — full suite green, including new regression tests for the
   disengage leak (1), `moveTo` budget (5), spell-gate-through-wall (3), footprint
   flanking (8), the four tray actions (11), and `combatView()` (12).
3. `npx vitest run tests/playthrough.sim.test.ts` — passes, naive win rate back
   in-band near 0.65 (13).
4. `npm run test:run` — CI one-shot.
5. Manual (`/run`): start a combat; confirm Breath Weapon / Healer's Kit / Divine
   Spark / Flurry of Blows now appear in the action tray and dispatch; confirm two
   runs from different seeds open in visibly different formations.
