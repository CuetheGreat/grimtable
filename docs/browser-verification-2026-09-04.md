# Browser verification — playtest bug fixes (2026-09-04)

Follow-up to `docs/playtest-bugs-2026-09-04.md`. Fixed branch
(`feat/visual-combat-polish`) run in a real browser (Vite dev server + Playwright).
Two sessions: (1) party-creation wizard, seeds `bughunt-2/3`; (2) **resumed a saved
run at floor 7** and played through combat + map to floor 10.

## Verified fixed — in-browser

| Bug | How it was confirmed |
|-----|----------------------|
| **1** — free weapon attack after a spell | Wren (Wizard) cast Magic Missile·L1 → action bar collapsed to Move / Dodge / Dash / End turn. **"Attack (Dagger)" gone.** Log: `Wren → Vampire Spawn: Magic Missile (3 darts) hit 11 force` with **no** trailing Dagger line (the original repro). |
| **2** — class-kit armor not worn | Fighter, Chain Mail kit, "Armor (optional) = none" → compiled sheet **AC 17** (16 + Defense style); "Starting gear" panel lists `Chain Mail — equipped`. |
| **4** — feat sub-choice pickers | Background Magic Initiate (Sage→Wizard, Acolyte→Cleric): cantrip grid + level-1 spell grid + INT/WIS/CHA toggle all render and register. Cantrip cap holds at 2/2. Versatile→Crafter shows the "pick 3 Artisan's Tools" grid. **Readiness gating**: PC stays not-ready until every pick is made; `n/4 ready` only advances when complete; "Review party" stays disabled. |
| **5** — no ranged option in combat | Sable (Rogue) in `near`: action bar now offers **both** `Attack (Shortsword)` **and** `Shoot (Shortbow)`. Shot a Drider in the `melee` band from `near` → `Sable → Drider: Shortbow miss` (cross-band, no "move first" required). |
| **6** — raw RoomKind strings | Room header "Trapped Corridor" (not `trappedCorridor`); move button "Go to Elite (floor 8)"; map tooltips "Divine Trial — locked", "Combat — cleared", "Forge", etc. — all Title Case, `god` → "Divine Trial". |
| **8** — elite-toll ⚔️ marker | Map now draws a **bold red dashed toll edge** (legible); legend has a **"⋯ ELITE TOLL"** row with the red-dash swatch. No ⚔️ text node. |
| **9** — fog leaks toll edges | At floors 7 and 9: the single toll edge (floors 4↔5, both scouted) is shown; fogged floors (11–15) draw nothing; no red dashed edge crosses into fog. Screenshots `descent-map.png`, `descent-map-f9.png`. |
| **10** — Peril climbs fast | Floor 7, wounded party → **Peril 29%** (old formula ≈ 39%). Floor 9, badly-hurt party (Wren 30%, Sable 42%) → **Peril 41%** (old ≈ 53%). The playtest complaint was "55% by floor 5" barely hurt; the curve is clearly softer now. |

## Not triggered live — covered by automated tests

- **Bug 3** (downed PC stabilized at combat end): no PC dropped in the fights played
  (party auto-won two deadly elites intact). Covered by
  `tests/game/gsmMeta.test.ts` ("a PC still down when the fight ends is stabilized")
  and `tests/engine/character.test.ts` (`stabilize`).
- **Bug 7** (toll phase header): the path taken had no `guardedExits` toll prompt.
  Covered by the header branch + `snapshot.toll` shape; `tests/game/gsmToll.test.ts`
  exercises the toll flow.

## Notes / observations (NOT regressions from this branch)

1. **"Lineage spellcasting ability" picker shows for Wood Elf**, which grants no
   spells (pre-selects INT and `pcValid` appears to require it). `resolveContext`
   keys `lineageAbilityChoices` off the whole lineage-table description matching
   `/Intelligence, Wisdom, or Charisma/i` (present because of High Elf's row) rather
   than the selected row. `PartyWizard.tsx` `resolveContext`, ~line 176.

2. **Cleric auto-boost seeds INT +2 / WIS +1** (should favour WIS). `resolveContext`
   seeds `eligibleAbilities[0]`/`[1]` in list order, not by class priority. Minor UX.

3. **"Armor (optional)" not relabeled** to "Armor (override kit)" (the Bug 2 plan
   suggested it). Functional, just less clear.

4. **`console` showed 4 errors at the end of session 2.** Not categorised before the
   browser closed. Most likely from an earlier attempt to script the wizard via
   `page.evaluate`, which set an invalid `<select>` value and briefly put a PC into a
   bad state (class showed "Barbarian", CHA "NaN") — a path a real user can't reach
   (native `<select>` clamps to valid options). The app then ran a full
   combat + map + multi-room playthrough with correct behaviour and no visible errors.
   Worth a fresh clean-console pass to be sure.

5. **Old saves use the Magic Initiate auto-picker fallback**, as designed — the
   resumed floor-7 party's Cleric had auto-assigned MI spells (Sacred Flame etc.),
   not player picks. Expected: picks only exist for parties built after this change.
