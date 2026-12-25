---
title: "feat: Slotted equipment system"
date: 2026-09-04
type: feat
depth: deep
status: implemented
deepened: 2026-09-04
---

# feat: Slotted equipment system

## Summary

Turn the flat `accessory` inventory bucket into a real slotted equipment system: named
equipment slots for the item types that actually create side-grade contention (`ring`,
`cloak`, `boots`, `gloves`), attunement-cap enforcement (declared but currently unenforced),
an in-run equip/swap panel (only a read-only creation-preview panel exists today), a
non-breaking save migration, and — as a deferrable final unit — looted body armor that
recomputes AC.

Split out from the original bundled plan (`2026-09-04-001` before revision) on doc-review
advice: the interactive Divine Trial is now its own plan
(`docs/plans/2026-09-04-001-feat-interactive-divine-trial-plan.md`) and shares no code with
this work.

**Deferrable unit:** U4 (rated armor + `recomputeAC`) re-derives `this.ac` at runtime and
re-baselines every AC assertion in `tests/engine/`; U1, U2, U3, U5, U6 stand alone with
armor remaining a single-slot `acBonus` delta if U4 slips to a follow-up.

---

## Problem Frame

`InventoryItem.slot` (`src/engine/character.ts:190`) has one catch-all `'accessory'` value
which is **not** in `SLOT_CAPS` (`:248`), so it is uncapped — a character can wear five Rings
of Protection. ~27 of the ~50 `MAGIC_ITEMS` entries use `slot: 'accessory'` regardless of
whether they are rings, cloaks, belts, gauntlets, or headbands.

`attunement: true` is declared on ~20 items with the comment *"party is capped at 3 attuned
items total"* (`src/game/loot/magicItems.ts:27`) but nothing enforces it.

Body armor is a flat `+N` `acBonus` delta on a base AC baked into `this.ac` at build time
(`addItem` rejects `slot:'armor'` items with `acBonus > 5`), so looted or shop armor can
never change a character's real AC.

There is no in-run UI to equip, unequip, or compare gear — only a read-only `InventoryPanel`
in the creation wizard (`src/ui/screens/creation/PartyWizard.tsx:1250`). Loot is placed by
`awardItem` (`src/game/loot/generate.ts:161`), which auto-equips any slotted item and lets
`makeRoomInSlot` silently evict whatever was worn.

`docs/core-gameplay-design.md` names the attunement cap (§362, as a Forge upgrade that raises
it 3→4) and treats gear as a magic-item-centric reward stream (§8).

---

## Requirements

| ID | Requirement | Source |
|----|-------------|--------|
| R1 | `ring`, `cloak`, `boots`, `gloves` become named equipment slots; caps: `armor` 1, `shield` 1, `weapon` 2, `ring` 2, `cloak` 1, `boots` 1, `gloves` 1; `accessory` stays a real value, capped at 2 (was uncapped), for genuinely slot-less worn items | this plan (KTD-1) |
| R2 | `SLOT_CAPS` is exported so tests and other modules can read it | doc-review (scope-guardian) |
| R3 | Every equippable `MAGIC_ITEMS` entry has a slot in the cap table; no ring/cloak/boots/gloves item is still `'accessory'`; every non-consumable item is enumerated (no implicit "leave it") | doc-review (feasibility, adversarial) |
| R4 | The new `slot` value is carried through **every** item-creation path (`awardItem`, shop `buy`, Forge reforge) — not only `awardItem` | doc-review (feasibility) |
| R5 | Equipping past a slot cap evicts the oldest-equipped item(s) in that slot **down to the cap** (`makeRoomInSlot` sheds `length - cap + 1`), and the player is told which items came off | `makeRoomInSlot` behavior; doc-review (adversarial) |
| R6 | The party cannot have more than `TUNING.ATTUNEMENT_CAP` (default 3) attuned items equipped at once; a blocked equip surfaces a reason. Existing over-cap loadouts are grandfathered — the cap only gates the *next* attuned equip | `magicItems.ts:27`; `docs/core-gameplay-design.md` §362; doc-review (adversarial) |
| R7 | A per-character run-screen equipment panel lets the player equip/unequip items grouped by slot, showing the stat delta vs the currently-equipped slot item and an `n/3 attuned` counter. Defined states: empty slot, empty backpack, a full multi-capacity slot, an item blocked by the attunement cap, and whether the panel opens for a downed PC | this plan; doc-review (design-lens) |
| R8 | `awardItem` auto-equips only into an **empty** slot; when the slot is occupied the item lands in the backpack with a note. This behavior is contingent on U5 shipping | this plan (KTD-4); doc-review (product-lens) |
| R9 | Existing saves whose items use `slot: 'accessory'` (or are un-slotted but name-match a catalog item) load with each item re-slotted, still equipped, AC unchanged; a Forge-renamed item (`"Longsword +2"`) resolves to its base name for the lookup | non-breaking migration; doc-review (adversarial) |
| R10 | (U4, deferrable) Worn body armor and shield carry ratings; equipping different armor recomputes AC = armorRating + DEX (capped) + shieldRating + item/trait `acBonus`; the Unarmored Defense path is unaffected; `+N Armor` / `+N Shield` magic items remain `acBonus` deltas that do **not** consume the single armor/shield slot | `docs/core-gameplay-design.md` §5, §345; doc-review (adversarial, feasibility) |
| R11 | (U4, deferrable) Before AC math changes, `tests/playthrough.sim.test.ts` is re-run and its naive-win band re-baselined against a **stated target** (~65%), not "accept/adjust deliberately" | `MEMORY.md` balance-sim guard; doc-review (product-lens) |

---

## High-Level Technical Design

```
InventoryItem.slot :  'armor' | 'shield' | 'weapon'
                    |  'ring' | 'cloak' | 'boots' | 'gloves'
                    |  'accessory'   ← real value, now capped at 2; home for amulets,
                                       belts, headbands, and true miscellany (Censer,
                                       Stone of Good Luck, Lantern of Revealing…)

SLOT_CAPS (exported) = { armor:1, shield:1, weapon:2, ring:2,
                         cloak:1, boots:1, gloves:1, accessory:2 }

equip path  (GSM action → Character):
  equipItem(pcName, itemName)
    ├─ attunement gate (GSM, party-scoped):
    │     item not attunement  OR  partyAttunedCount(party) < TUNING.ATTUNEMENT_CAP
    │     else → reject { ok:false, error:"The party can attune to no more items (3/3)." }
    ├─ Character.equipItem(name) → makeRoomInSlot evicts oldest-in-slot down to cap
    │                              (returns the evicted names)
    └─ Character.recomputeAC()   (U4 only; no-op stub until then)

recomputeAC()  (U4):
  wornArmor  = equipped item with armorRating != null
  wornShield = equipped item with shieldRating != null      ← kit shield now rated too
  base = wornArmor
           ? wornArmor.armorRating + min(DEXmod, wornArmor.armorDexCap ?? ∞)
           : this.unarmoredDefenseAbilities            ← NEW persisted field
               ? 10 + Σ mods(unarmoredDefenseAbilities)
               : 10 + DEXmod
  base += wornShield ? wornShield.shieldRating : 0
  this.ac = base
  # effectiveAC() still adds equippedBonusSum('acBonus') + traitBonusSum('acBonus'),
  # which is where +N Armor / +N Shield deltas land (they carry no *Rating field and are
  # excluded from makeRoomInSlot's armor/shield eviction — see U4).
```

**Attunement is party-scoped**, so the cap check lives in the GSM equip action and in
`awardItem`; `Character.equipItem` stays slot-only and unaware of the party.

---

## Key Technical Decisions

### KTD-1: Trimmed slot taxonomy — name only the slots with real contention

Three reviewers converged: the full `ring/amulet/cloak/boots/gloves/helm/belt` set forces
genuinely slot-less items (Everburning Censer, Stone of Good Luck, Mantle of Spell
Resistance, Lantern of Revealing) into a cap-1 bucket, making items that coexist today
mutually exclusive — a gameplay regression to satisfy a plan-invented "no `accessory`"
rule. `helm` (Headband of Intellect, Eyes of the Eagle) and `belt` (Hill vs Fire Giant
Strength) hold only rarity-ladder pairs nobody double-wears. So: name `ring` (cap 2),
`cloak`, `boots`, `gloves` — the item types with 2+ genuine side-grades — and keep
`accessory` as a real, now-**capped-at-2** slot for amulets, belts, headbands, and
miscellany. This closes the "wear five rings" hole (R1) without the eviction surprises and
with a much smaller catalog pass (R3). The `skill-check-gear` subsystem keeps effective
capacity because amulets/headbands/eyes stay in the roomy `accessory` slot.

### KTD-2: The catalog pass is exhaustive and slot travels every award path

R3 requires every non-consumable `MAGIC_ITEMS` row to be named explicitly (Lantern of
Revealing, Brooch of Shielding, Boots of Striding and Springing, Eyes of the Eagle included
— the ones the first draft missed). R4: `magicItemToInventoryFields` currently does **not**
copy `slot`; `awardItem` passes it separately. Shop `buy` and Forge reforge build inventory
items through other paths and must be verified to stamp the new slot value, or a
shop-bought Ring of Protection lands slot-less and uncapped.

### KTD-3: Attunement enforced at the party layer; existing loadouts grandfathered

`Character.equipItem` has no party reference. The cap check goes in the GSM equip action and
`awardItem`. `TUNING.ATTUNEMENT_CAP = 3` (new key). The migration (U6) re-slots items but
never force-unequips — a restored party wearing 4 attuned items keeps them; the cap blocks
only the next attuned equip. `partyAttunedCount(party)` can therefore legitimately return a
value `>= cap` on restore; no code may assume `count <= cap` as an invariant. The Forge
"Attune-anchor" (3→4, §362) is out of scope.

### KTD-4: `awardItem` stops evicting a worn item — but only once U5 ships

New behavior: auto-equip only into an **empty** slot; otherwise backpack + note. The only
way to then equip it is the U5 panel, so **KTD-4 is contingent on U5**. If U5 is deferred,
`awardItem` keeps its current auto-equip-with-oldest-eviction so no drop becomes
unreachable, and the naive-play sim is unaffected. When KTD-4 does land, U5 carries an
explicit `tests/playthrough.sim.test.ts` gate (the sim's auto-player never opens the panel,
so stranded upgrades would push the naive-win rate toward the `[0.55, 0.78]` floor) — either
re-baseline the band against a stated target or give the sim auto-player a "equip a strict
stat upgrade" step.

### KTD-5: `makeRoomInSlot` eviction is kept; over-cap slots re-normalize in one step

It evicts `slice(0, length - cap + 1)` oldest-by-`equippedAt` and returns the names. When
KTD-3 grandfathering leaves 3 rings in a cap-2 slot and the player equips a 4th, that is 2
items unequipped, not 1 — R5 and the U6 test say "item(s) down to cap". The panel surfaces
every evicted name from the return value.

### KTD-6: U4 keeps `+N Armor` / `+N Shield` out of the armor/shield slot machinery

Once U4 emits rated kit armor as a `slot:'armor'` item, a looted `+1 Armor` (catalog slot
`armor`, cap 1) would evict the rated base via `makeRoomInSlot`, and `recomputeAC` would
fall through to `10 + DEX`. Fix: `makeRoomInSlot` skips eviction for `slot:'armor'` /
`slot:'shield'` items whose `armorRating` / `shieldRating` is null — they layer as pure
`acBonus` modifiers alongside the rated base. `awardItem`'s `equipped = !!item.slot`
auto-equip then adds the `+1` without disturbing the base.

---

## Scope Boundaries

**In scope:** the trimmed named-slot set + cap table + `SLOT_CAPS` export; exhaustive
catalog slot pass carried through every award path; attunement-cap enforcement (fixed cap
of 3, grandfathered); non-breaking save migration; in-run equipment panel with equip/unequip
+ stat-delta compare; rated body armor + `recomputeAC` (U4, deferrable).

### Deferred to Follow-Up Work
- **Forge "Attune-anchor"** (4 Emberstone → attunement cap 3→4), `docs/core-gameplay-design.md` §362 — a Forge-room change.
- **Magic body armor as rated items** — the three catalog `+N armor` entries stay `acBonus` deltas; only kit/shop/forge base armor carries `armorRating` in U4.
- **Blocking "choose which item to unequip" prompt** on a full slot — auto-evict oldest (KTD-5).
- **`helm` / `belt` as named slots** — revisit if the catalog grows real per-slot side-grades; for now they live in the capped `accessory` slot.

**Out of scope:** blessing/Favor/pantheon changes; weapon rating model (weapons work via
`resolvePrimaryWeapon` + `attackBonus`).

---

## Implementation Units

### U1. Slot taxonomy + exported cap table

**Goal:** Add the named slots and extend/export `SLOT_CAPS`.

**Requirements:** R1, R2, R5

**Dependencies:** none

**Files:**
- `src/engine/character.ts` — widen `InventoryItem['slot']`; `export const SLOT_CAPS` with the new entries incl. `accessory: 2`
- `tests/engine/character.test.ts` — `SLOT_CAPS` describe block

**Approach:**
- Union: `'armor' | 'shield' | 'weapon' | 'ring' | 'cloak' | 'boots' | 'gloves' | 'accessory'`.
- `export const SLOT_CAPS = { armor: 1, shield: 1, weapon: 2, ring: 2, cloak: 1, boots: 1, gloves: 1, accessory: 2 }`.
- `MagicItem['slot']` already aliases `InventoryItem['slot']` — picks up the new values.
- `makeRoomInSlot` reads `SLOT_CAPS[slot]` already; no change (its `slice(0, length - cap + 1)` is the R5 "down to cap" behavior).

**Test scenarios** (`tests/engine/character.test.ts`):
- Covers R1. Two rings equipped both stay; a third equips and the first (oldest `equippedAt`) is returned in `unequipped` and unequipped.
- Covers R1. Equipping a cloak while two rings are worn disturbs neither ring.
- Covers R1. `accessory` now caps at 2: a third `accessory` item evicts the oldest (was uncapped before).
- Covers R5. Equipping into a slot holding 3 items at cap 2 returns **two** names in `unequipped`.
- Regression: `weapon` caps at 2, `armor`/`shield` at 1; `slot: undefined` stays uncapped.

**Verification:** `npx vitest run tests/engine/character.test.ts`; `tsc` clean.

---

### U2. Exhaustive magic-item catalog slot pass

**Goal:** Give every equippable `MAGIC_ITEMS` entry a real slot; carry `slot` through every
award path.

**Requirements:** R3, R4

**Dependencies:** U1

**Files:**
- `src/game/loot/magicItems.ts` — reassign `slot` on the relevant entries; ensure `magicItemToInventoryFields` copies `slot`
- `src/game/loot/generate.ts` — verify `awardItem` and any shop/reforge item-creation path stamp `slot`
- `src/game/state/GameStateManager.ts` — shop `buy` path, if it builds the inventory item itself
- `tests/game/loot.test.ts`, `tests/game/forge.test.ts` — catalog invariant + Forge pool re-baseline

**Approach:**
- Re-slot to named slots: `Ring of *` → `ring`; `Cloak of *` → `cloak`; `Winged Boots`, `Slippers of Spider Climbing`, `Boots of Striding and Springing` → `boots`; `Gauntlets of Ogre Power`, `Bracers of Defense` → `gloves`.
- Leave on `accessory` (now cap 2): all `Amulet / Periapt / Medallion / Scarab / Brooch`, `Belt of * Strength`, `Headband of Intellect`, `Eyes of the Eagle`, `Stone of Good Luck`, `Everburning Censer`, `Horn of *`, `Mantle of Spell Resistance`, `Lantern of Revealing`, `Banner of the Vanguard` (single-bearer aura — verify `CombatSession` aura wiring reads `equipped`, not a specific slot).
- Enumerate the full non-consumable list in the diff; no row left implicit — R3's invariant test is "no equippable entry lacks a `SLOT_CAPS` slot".
- `magicItemToInventoryFields`: add `slot: item.slot` to the returned fields so paths that spread it (not just `awardItem`, which passes `slot` explicitly) get it.
- Trace `buy` (shop) and Forge reforge item creation; add `slot` where an inventory item is built without going through `magicItemToInventoryFields`.

**Patterns to follow:** existing catalog rows; `magicItemToInventoryFields`
(`src/game/loot/magicItems.ts`).

**Test scenarios:**
- Covers R3. Every `MAGIC_ITEMS` entry that is not a consumable and has a `slot` uses a slot in `SLOT_CAPS`; a spot-check maps `Ring of Protection→ring`, `Cloak of Protection→cloak`, `Winged Boots→boots`, `Gauntlets of Ogre Power→gloves`, `Amulet of Health→accessory`, `Belt of Hill Giant Strength→accessory`.
- Covers R4. A shop-bought slotted item and a Forge-reforged item both come out with `slot` set.
- Covers R4 (regression). `awardItem` still stamps `slot`; consumables still slot-less.
- Forge: `reforgePool` (`generate.ts` filters `i.slot === current.slot`) — `forge.test.ts` pool-size assertions re-baselined for the new slot partitioning; `forgeView`'s empty-pool guard still holds.

**Verification:** `npx vitest run tests/game/loot.test.ts tests/game/forge.test.ts
tests/playthrough.sim.test.ts` green.

---

### U3. Attunement-cap enforcement

**Goal:** Block a party's 4th attuned equip; grandfather existing over-cap loadouts.

**Requirements:** R6

**Dependencies:** U1

**Files:**
- `src/game/config/tuning.ts` — `ATTUNEMENT_CAP: 3`
- `src/engine/character.ts` — `InventoryItem` gains `attunement?: boolean`
- `src/game/loot/magicItems.ts` — `magicItemToInventoryFields` carries `attunement`
- `src/game/state/GameStateManager.ts` — `partyAttunedCount(party)` helper; the equip action (U5) consults it
- `src/game/loot/generate.ts` — `awardItem` respects the cap when auto-equipping
- `tests/game/equipment.test.ts` (new)

**Approach:**
- `partyAttunedCount(party) = Σ members, equipped items with attunement === true`.
- Equip flow: if the incoming item is `attunement` and `partyAttunedCount() >= TUNING.ATTUNEMENT_CAP`, return `{ ok:false, error:"The party can attune to no more items (3/3)." }` and do not equip. A non-attunement item is never blocked.
- `awardItem`: when the recipient's slot is empty but the item is attunement and the party is at cap, leave it in the backpack with a note.
- No invariant may assume `partyAttunedCount() <= cap` — grandfathering (U6) can leave it higher.

**Patterns to follow:** `requirementUnmet` in `src/game/rooms/events.ts` (human string or
null); `TUNING` keys.

**Test scenarios** (`tests/game/equipment.test.ts`):
- Covers R6. With 3 attuned items equipped across the party, a 4th attuned equip is rejected with a message containing "attune"; the item stays unequipped.
- Covers R6. A non-attunement item equips freely at 3/3.
- Covers R6. Unequipping one attuned item frees a slot; the previously-blocked equip then succeeds.
- Edge: two members each equipping attuned items count toward the same party cap.
- Regression: `awardItem` into an empty slot below cap still auto-equips.

**Verification:** `npx vitest run tests/game/equipment.test.ts`; `tsc` clean.

---

### U4. Rated body armor + `recomputeAC` (deferrable)

**Goal:** Worn armor and shield carry ratings so swaps change AC; Unarmored Defense
survives; `+N` deltas do not collide with the slot.

**Requirements:** R10, R11

**Dependencies:** U1

**Execution note:** Characterization-first. Pin `effectiveAC()` for every standard-party kit
and a Barbarian (Unarmored Defense) **before** touching AC math; keep those numbers stable
for the no-swap case. State the target naive-win rate (~65%) before running the sim.

**Files:**
- `src/engine/character.ts` — `InventoryItem` gains `armorRating?`, `armorDexCap?`, `shieldRating?`; `Character` gains persisted `unarmoredDefenseAbilities?: Ability[]` (round-tripped in `toJSON`/`fromJSON` with an old-save back-fill); new `recomputeAC()`; `makeRoomInSlot` skips eviction for `armor`/`shield` items with a null rating; relax the `addItem` `acBonus > 5` guard so it only checks `acBonus`, not `armorRating`
- `src/engine/characterBuilder.ts` — emit kit armor as `{ slot:'armor', armorRating, armorDexCap }` and kit shield as `{ slot:'shield', shieldRating }`; stop baking either into the seeded `ac`; set `unarmoredDefenseAbilities` from `parseUnarmoredDefenseAbilities`; reuse the Bug-2 `KIT_BODY_ARMOR` / `kitArmorPieces` detection (in `characterBuilder.ts`, see `docs/browser-verification-2026-09-04.md`)
- `src/game/state/GameStateManager.ts` — call `recomputeAC()` after every equip/unequip and after Forge `enhance`
- `tests/engine/character.test.ts`, `tests/engine/characterBuilder.test.ts`, `tests/playthrough.sim.test.ts`

**Approach:**
- `recomputeAC()` per the HTD block: worn armor's `armorRating` + `min(DEXmod, armorDexCap ?? ∞)`, else `unarmoredDefenseAbilities ? 10 + Σ mods : 10 + DEXmod`, then `+ shieldRating`; write `this.ac`. `effectiveAC()` unchanged below that line.
- `fromJSON`: if a restored character has a numeric `ac` but no rated armor item and no `unarmoredDefenseAbilities`, treat `ac` as the pre-U4 baked value and leave it (back-compat).
- Magic `+N Armor` / `+N Shield` catalog entries: no `*Rating` field, excluded from armor/shield eviction (KTD-6), so they stack as `acBonus` on the rated base.

**Patterns to follow:** `computeArmorClass` / `parseArmorClassDisplay` /
`parseUnarmoredDefenseAbilities` (`src/engine/characterBuilder.ts`,
`src/engine/srd2024parse.ts`); `effectiveSpeed()` as a recompute-on-read precedent.

**Test scenarios:**
- Characterization: `effectiveAC()` for Fighter (Chain Mail kit), Cleric (Chain Shirt + Shield kit), Rogue (Leather kit), Wizard (unarmored), Barbarian (Unarmored Defense) — pinned before, unchanged after for the no-swap case.
- Covers R10. Equipping Plate over Leather → AC = 18 (no DEX); unequipping → `10 + DEX`.
- Covers R10. Scale Mail (rating 14, cap 2) with DEX +4 → AC 16.
- Covers R10. A rated shield adds its rating on top; a magic `+1 Shield` `acBonus` stacks further; equipping the `+1 Shield` does **not** evict the rated base shield.
- Covers R10. Equipping `+1 Armor` over a rated base armor keeps the base and adds +1 (no eviction, no fall-through to `10 + DEX`).
- Regression: Barbarian Unarmored Defense (`unarmoredDefenseAbilities` set) — equip/unequip of a non-armor item does not rewrite AC to `10 + DEX`.
- Covers R11. `tests/playthrough.sim.test.ts` re-run; band re-baselined against the stated ~65% target.

**Verification:** full `npx vitest run` green (several `tests/engine` AC assertions
re-baselined on purpose); `tsc` clean.

---

### U5. Equipment panel + equip/unequip actions

**Goal:** A per-character run-screen panel to view slots, equip/unequip from the backpack,
compare stat deltas, see the attunement count.

**Requirements:** R5, R7, R8

**Dependencies:** U1, U2, U3 (U4 optional — panel works with delta-only armor)

**Files:**
- `src/game/state/actions.ts` — `{ type: 'equipItem'; pcName; itemName }`, `{ type: 'unequipItem'; pcName; itemName }`
- `src/game/state/GameStateManager.ts` — `execute()` cases → attunement gate (U3) → `Character.equipItem` / `unequipItem` → `recomputeAC()` (U4) ; surface `unequipped` names as notes; `availableActions()` gates equip/unequip to `exploration` / `rest` phases only
- `src/game/loot/generate.ts` — `awardItem` auto-equips only into an empty slot (KTD-4); else backpack + note
- `src/ui/screens/RunScreen.tsx` — the panel
- `tests/game/equipment.test.ts`, `tests/playthrough.sim.test.ts`

**Approach — panel spec (design states are requirements, not "mirror PuzzleView"):**
- **Presentation:** a **modal** opened from a control on `PartyCard` in the `Party` aside. Focus trap; `Esc` and backdrop dismiss; equip/unequip result notes render **inside the modal** (the centre-column notes feed is occluded by the modal). Not an inline expansion.
- **Left column — slots** in a fixed order. Each slot renders one **row per capacity** (`ring 1` / `ring 2`, `weapon 1` / `weapon 2`), each row independently unequippable. An **empty slot row** shows the slot label + an "empty" marker and is non-interactive (a click focuses the matching backpack group).
- **Right column — backpack** (unequipped items) grouped by slot. Each item: an "Equip" button + an **always-visible** delta line (`AC +1`, `saves +1`, `to-hit +1`) vs the currently-equipped item in that slot — not hover-gated, so keyboard/touch users get it. For an **empty target slot** the delta is the item's absolute bonus (`AC +1`, no prior item). An **empty backpack** shows "Nothing carried." (reuse `InventoryPanel`'s string). Slot groups with no backpack items are omitted.
- **Attunement:** an `n/3 attuned` badge; a backpack item whose equip would exceed the cap shows a disabled "Equip" labelled "attunement full".
- **Downed PC:** the panel opens for a downed (not dead) PC; equip/unequip is permitted (gear management is out-of-combat bookkeeping).
- Equip action result includes any `unequipped` name → a note ("Ring of Jumping was set aside").
- Reuse the read-only `InventoryPanel` (`src/ui/screens/creation/PartyWizard.tsx:1250`) as the visual starting point.
- **KTD-4 / R8 sim gate:** re-run `tests/playthrough.sim.test.ts` after `awardItem` stops evicting; if the naive-win rate drops toward the floor, add a "equip a strict stat upgrade" step to the sim's auto-player (`tests/helpers/simRun.ts`) rather than accepting the regression.

**Patterns to follow:** `InventoryPanel` (creation); `RestView` action wiring
(`src/ui/screens/RunScreen.tsx:554`); `PartyCard` (`:1106`).

**Test scenarios** (`tests/game/equipment.test.ts`):
- Covers R7. `equipItem` on a backpack item equips it and (for a full slot) returns the evicted item name(s); the snapshot reflects the new set.
- Covers R5. Equipping a 3rd ring into a grandfathered cap-2 slot returns **two** names.
- Covers R7. `unequipItem` moves an item to the backpack; bonuses / `effectiveAC()` update.
- Covers R6 (integration). Equipping a 4th attuned item via the action is rejected with a message; nothing changes.
- Covers R8. `awardItem` for an occupied slot leaves the item unequipped + emits a note; an empty slot still auto-equips.
- Covers R11. `tests/playthrough.sim.test.ts` re-run after KTD-4; band re-baselined or the sim auto-player gains an upgrade step.
- Edge: equip/unequip actions absent from `availableActions()` during `combat` and room-event phases; present during `exploration` / `rest`.
- Edge: equipping an item the character does not hold → `ok:false`.

**Verification:** `npx vitest run tests/game/equipment.test.ts tests/game/loot.test.ts
tests/playthrough.sim.test.ts`; manual run — open a PC's equipment modal from the party
list, swap a ring, see AC / notes / attunement badge update.

---

### U6. Save migration for `slot: 'accessory'`

**Goal:** Old saves load with items re-slotted, still equipped, AC unchanged; Forge-renamed
items resolve.

**Requirements:** R9

**Dependencies:** U2

**Files:**
- `src/game/state/GameStateManager.ts` — `restore()` runs a one-time re-slot pass
- `src/game/loot/magicItems.ts` — a `name → catalog slot` lookup that strips a trailing `" +N"` before matching
- `tests/game/saveSystem.test.ts`

**Approach:**
- On restore, for each member, for each inventory item: if `slot === 'accessory'` **and** the name (with any trailing `" +1"`/`" +2"`/`" +3"` stripped) matches a `MAGIC_ITEMS` entry whose catalog slot is one of the *named* slots (`ring`/`cloak`/`boots`/`gloves`), set `slot` to that value. Amulets/belts/headbands correctly stay `accessory`. Also handle an item with no `slot` but a catalog-name match.
- Carry `attunement` from the catalog if absent on the stored item.
- Idempotent: an item already on a named slot is skipped.
- **Never force-unequip.** If the re-slot leaves two items in a now-cap-1 slot, both stay equipped; `makeRoomInSlot` only runs on the next equip (KTD-3, KTD-5).
- Mirror `enrichPartyTraits` (`src/game/progression/createParty.ts:107`).

**Patterns to follow:** `enrichPartyTraits`; `Character.fromJSON` conditions back-fill
(`src/engine/character.ts:1227`).

**Test scenarios** (`tests/game/saveSystem.test.ts`):
- Covers R9. A save with a `slot:'accessory'` ring + cloak (both `equipped`) restores with `slot:'ring'` / `'cloak'`, both still `equipped`, `effectiveAC()` unchanged.
- Covers R9. An un-slotted item whose name is in `MAGIC_ITEMS` gets its catalog slot.
- Covers R9. A stored `"Ring of Protection +1"` resolves to `Ring of Protection` → `slot:'ring'`.
- Edge: a save already on the new slots restores unchanged (idempotent).
- Edge: three `accessory` rings all equipped restore as three `ring` items all still equipped (no force-unequip); a later 4th ring equip evicts down to cap 2 (two names returned).
- Edge: an `Amulet of Health` at `slot:'accessory'` stays `accessory` (not moved).
- Regression: `serialize → restore` for a fresh post-U2 party is a no-op.

**Verification:** `npx vitest run tests/game/saveSystem.test.ts`; load a real pre-change
`localStorage` save in the browser and confirm party-panel AC is unchanged and gear shows on
the right slots.

---

## System-Wide Impact

- **AC read sites:** `effectiveAC()` feeds `characterToStatBlock` (combat), `resolveAttack` / `resolveSpell` `targetAC`, `tests/playthrough.sim.test.ts`, `awardItem`'s recipient ranking, the creation preview. U4 changes *when* `this.ac` is derived; the no-swap value must stay identical (characterization tests gate this).
- **Save format:** U3 adds `attunement`, U4 adds `armorRating`/`armorDexCap`/`shieldRating` to `InventoryItem` and `unarmoredDefenseAbilities` to `Character` — plain fields, round-trip automatically. U6 is a load-time migration, not a break.
- **Forge:** U2's slot partitioning changes `reforgePool` composition (`generate.ts` filters by `slot`); `forge.test.ts` pool assertions re-baseline. U4's `recomputeAC` must fire after Forge `enhance` bumps an equipped item.
- **Balance sim:** U4 (AC math) and KTD-4 (loot no longer force-equips) both touch `tests/playthrough.sim.test.ts` — each carries an explicit re-baseline-against-target or sim-auto-player-fix gate (R11, KTD-4).
- **Players:** new equipment modal reachable during exploration/rest; no change to combat, routing, economy.
- **`docs/core-gameplay-design.md`:** §362 attunement cap partially realized (fixed 3; Forge raise deferred).

---

## Risks & Dependencies

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| U4 re-baselines many `tests/engine` AC assertions and shifts the balance sim | High | Characterization-first; U4 is last and droppable; R11 requires a stated win-rate target, not "adjust deliberately" |
| KTD-4 strands loot / shifts the naive-win rate | Medium | KTD-4 contingent on U5; explicit sim gate in U5 (re-baseline or add an upgrade step to `simRun.ts`) |
| `+N Armor` / `+N Shield` evicts the rated base armor (U4) | Medium | KTD-6 — `makeRoomInSlot` skips eviction for rating-less armor/shield items; explicit coexistence test |
| `recomputeAC` can't distinguish Barbarian 10+DEX+CON from Wizard 10+DEX | Medium | U4 adds a persisted `unarmoredDefenseAbilities` field with an old-save back-fill |
| Kit shield's baked +2 lost on the first armor swap | Medium | U4 also de-bakes the shield and emits a rated shield item; Cleric characterization test |
| `slot` not carried through shop/reforge, leaving items uncapped | Medium | R4 / U2 — `magicItemToInventoryFields` copies `slot`; shop `buy` + reforge paths audited |
| Grandfathered over-cap slot sheds multiple items on next equip | Low | KTD-5 — expected; R5 and U6 tests assert "item(s) down to cap" with multiple names |
| Attunement cap strands a restored over-cap party | Low | Grandfathered — migration never force-unequips; cap gates only the next equip (KTD-3) |
| An aura item (`Banner of the Vanguard`, `Everburning Censer`) mis-slotted, breaking `CombatSession` wiring | Low | U2 keeps aura items on `accessory`; verify aura fields read `equipped`, not `slot` |

**Sequencing:** U1 → U2 → {U3, U4} → U5 → U6. U4 may be cut; U5/U6 do not depend on it
(KTD-4 stays off until U5 ships).

---

## Sources & Research

- `src/engine/character.ts` — `InventoryItem` (`:187`), `SLOT_CAPS` (`:248`, non-exported today), `makeRoomInSlot` (`:973`, `slice(0, length - cap + 1)`), `equipItem` / `addItem` (`:992-1030`), `effectiveAC` + `equippedBonusSum` (`:895-909`).
- `src/game/loot/magicItems.ts` — `MagicItem` (`:23`), `attunement` + the "cap 3" comment (`:27`), `magicItemToInventoryFields` (does **not** copy `slot`).
- `src/game/loot/generate.ts` — `awardItem` (`:161`, `equipped = !!item.slot`), `reforgePool` filter by `slot` (`:101`).
- `src/engine/characterBuilder.ts` — `computeArmorClass`, `parseUnarmoredDefenseAbilities`, the Bug-2 `KIT_BODY_ARMOR` / `kitArmorPieces` detection.
- `src/ui/screens/creation/PartyWizard.tsx:1250` — read-only `InventoryPanel` (visual starting point).
- `docs/core-gameplay-design.md` §5, §8, §345-368 (Forge, signature-gear, attunement cap 3→4).
- `MEMORY.md` — balance-sim harness, naive-win target ~65%, band `[0.55, 0.78]`.
- Doc-review findings folded in (2026-09-04): trimmed slot taxonomy (scope-guardian, product-lens, adversarial); exhaustive catalog + `slot` through every award path + `SLOT_CAPS` export (feasibility, scope-guardian); attunement grandfathering + over-cap multi-eviction wording (adversarial); U4 `unarmoredDefenseAbilities` field + de-baked shield + `+N` delta collision (adversarial, feasibility); KTD-4 contingent on U5 + explicit sim gate (product-lens, adversarial); full panel-state spec — empty slot, empty backpack, multi-cap rows, keyboard/touch delta, modal choice, downed-PC access (design-lens); U6 Forge-renamed name resolution (adversarial).
