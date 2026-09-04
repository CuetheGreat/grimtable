# Playtest bug report — 2026-09-04

Browser playthrough (Playwright, seed `bughunt-1`), fresh party creation → floor 7. Default
party (Bram Dwarf Fighter / Sable Wood-Elf Rogue / Wren Human Wizard / Piety Halfling Cleric).
No console errors on the running app.

## High — rules / mechanics

### 1. Caster action economy: free weapon attack after a spell
**Repro:** any caster's turn → cast a leveled spell (e.g. Magic Missile) → an "Attack
(Dagger)[+1]" button remains and resolves a full weapon attack the same turn.
**Observed:** log showed `Wren → Animated Armor: Magic Missile … hit 11 force` immediately
followed by `Wren → Animated Armor: Dagger [2] miss`, same turn.
**Cause:** `CombatSession.act()` `case 'cast'` sets `this.turn.hasActed = true` but never
touches `this.turn.attacksLeft`. `choices()`' `canAttack` is
`(!hasActed || attacksLeft > 0) && attacksLeft > 0` → still true (attacksLeft is 1 for a
non-Extra-Attack PC). The suffix logic then even advertises it as `[+1]`.
**Fix:** in `case 'cast'` (and `case 'breathWeapon'`, `case 'secondWind'`, `case 'healKit'`
if they're meant to be Actions) set `this.turn.attacksLeft = 0`. Or gate `canAttack` on
`!this.turn.hasActed`.

### 2. Class-kit armor is not equipped
**Repro:** create a Fighter with class equipment choice A ("Chain Mail, Greatsword, Flail,
8 Javelins"), leave the separate "Armor (optional)" dropdown at "— none —". Descend.
**Observed:** Bram enters at **AC 12** (should be 16 — Chain Mail). Piety (Cleric kit "Chain
Shirt, Shield") enters at **AC 10** (should be ~15). Confirmed persistent through floor 7.
**Impact:** every melee character is ~4 AC below intent for the whole run unless the player
notices and re-selects the same armor in the optional dropdown. Sable (kit "Leather Armor")
shows AC 14 where 11 + DEX(+4) = 15 — also 1 low.
**Cause:** party-creation only equips armor chosen in the "Armor (optional)" control; armor
listed in the class starting-equipment kit is added to inventory but not worn.

## Medium

### 3. A PC downed at combat-end is stuck in limbo
**Repro:** let a PC drop during a fight the party then wins.
**Observed:** after the elite-toll fight, Bram sat at `0 / 44 HP`, `DOWN (Unconscious)`,
`0✗ death saves` on the party panel with **no player-facing way to stabilize or heal him**
between rooms. He only recovered because the next room was combat and the Cleric auto-healed
him. Had the next room been non-combat, he'd have stayed a frozen unconscious body (death
saves don't tick outside combat).
**Suggested:** on combat end, either auto-stabilize any downed PC (so they're merely
unconscious until healed), or surface an out-of-combat "tend the wounded" action, or let them
bleed out on a timer. Right now the state is undefined.

### 4. "Magic Initiate" origin feat surfaces no choices
**Repro:** any character whose background grants Magic Initiate (Sage → Wizard, Acolyte →
Cleric).
**Observed:** the feat text ("two cantrips of your choice", "choose a level 1 spell",
"choose [INT/WIS/CHA]") appears, but there is **no picker** for the cantrips, the spell, or
the ability. The character is marked ready anyway.
**Impact:** a "choose" feat gives the player nothing to choose; spells are auto-assigned or
dropped. (Also check Crafter / Musician / Skilled sub-choices from the Versatile human feat.)

### 5. No ranged-weapon option in combat
**Repro:** Sable (carries Shortbow + 20 Arrows) in the `near` band, enemies in `melee`.
**Observed:** only "Move toward melee" / "Move back" / "End turn" — no ranged attack. Sable
can't act at range even though she's holding a bow.
**Cause:** `resolvePrimaryWeapon` picks exactly one weapon (martial melee wins), and combat
only ever offers that one. A Rogue/Ranger who wants to kite has no path.

## Low / cosmetic

### 6. Raw `RoomKind` strings in UI text
Move buttons: `Go to trappedCorridor (floor 7)`, and the room header reads `trappedCorridor`.
Same for `bloodAltar`, `quietRoom`, `mercCamp`, `arenaEchoes`, `collapsingCavern`,
`boundAlly`. `explorationActions` / the room header use `room.kind` verbatim — needs a
label map or a camel→Title-Case helper.

### 7. Elite-toll phase header still says "combat"
During the toll prompt (`phase === 'toll'`) the room-kind header label reads `Combat — round
1` (leftover from the prior room) while the scene glyph correctly shows the treasure room.
Should show the target kind or "toll".

### 8. Elite-toll ⚔️ map marker is illegible
In the Descent `MapView`, the guarded-edge `<text>⚔️</text>` is `fontSize={5}` inside a
`viewBox="0 0 100 {vbH}"` (~2.5 px/unit) → renders as a faint colorless smudge. Only the red
dashed edge is actually visible. Bump the size, or drop the emoji and just style the edge +
a legend entry.

### 9. Foresight fog leaks routing structure
`MapView` draws every edge — including the distinctive red-dashed elite-toll edges — for the
whole map regardless of fog. A player on floor 2 can see "there is an elite toll near floor
5" while floor 5's room kinds are still `unscouted` dots. Arguably edges are structure not
content, but a *toll* edge is content (telegraphs an elite fight).

### 10. Peril climbs fast
`Peril` hit 22% after one easy floor-2 fight (party ~lightly wounded), 55% by floor 5.
Subjective, but the curve feels aggressive for how hurt the party actually was.

## Working well (verified in-browser)

- Elite toll, full flow: `— elite toll` move suffix → `TollRoomView` ("Fight through" /
  "Pull back") → elite warband fight → "The warband breaks. The way is open." + `+1
  Emberstone` → the gated treasure hoard resolves normally.
- Puzzle rooms: riddle → advantage → per-obstacle PC assignment → reward.
- Trapped Corridor: Perception probe → surprise-round initiative advantage → treasure payout.
- Foresight fog: floors > current+1 show `unscouted` dots; near floors show kinds.
- Weapon range: melee attack correctly gated to the attacker's band (no attack offered from
  `near` at a `melee` target; appears after "Move toward melee").
- Combat target-picker, band strip, spell menus (heal spells listed for the Cleric).
- About / Credits screen with the verbatim CC-BY-4.0 SRD 5.2 attribution; start-screen hook
  line.
