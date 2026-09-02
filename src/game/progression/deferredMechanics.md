# Deferred mechanics — Tier 3 backlog

Traits / feats that are recorded on the character but have no mechanical effect because each
needs an engine subsystem that doesn't exist yet. Companion to `featureCoverage.md` (which
tracks what _is_ wired). Nothing here is blocked on data — only on new systems.

## 1. Vision & lighting

No light model exists; rooms have no illumination state.

- **Darkvision** (Dwarf, Elf, Gnome, Orc, Tiefling; lineage rows tweak the range) — only the
  range is parsed onto the trait name today. Needs a per-room light level, "can I see / act"
  checks, and disadvantage on Perception in darkness.

## 2. Sleep & rest interruption

`longRest()` / `shortRest()` are atomic; there's no "asleep" state.

- **Trance** (Elf) — 4-hour long rest; immunity to magical sleep. Needs a rest that models
  sleep plus a sleep condition for spells to target.

## 3. Reaction window in the turn loop

`CombatSession` turns are act-once; there is no reaction step.

- **Giant Ancestry reaction boons** (Goliath) — Stone's Endurance (reaction: reduce damage),
  Storm's Thunder (reaction: thunder damage to whoever hit you), Cloud's Jaunt (bonus-action
  teleport 30 ft — partly covered by band moves). Only the three _rider_ boons (Fire's Burn /
  Frost's Chill / Hill's Tumble) are wired.
- **Magic Initiate / lineage free-casts** — modelled as a generic bonus spell slot for a
  non-caster. A true "once per long rest without a slot" needs a per-spell use counter.

## 4. Creature size, grapple & carrying capacity

No size stat beyond monster stat blocks; no grapple or encumbrance.

- **Powerful Build** (Goliath) — count as one size larger for carry / drag / lift and grapple.
- **Large Form** (Goliath, if the trait is present) — grow to Large for a short duration.

## 5. Flight

No fly speed / vertical position.

- **Draconic Flight** (Dragonborn, level 5) — temporary fly speed equal to walking speed.

## 6. Sub-band movement & stealth

Movement is band-abstract (melee / near / far / distant); no positions within a band.

- **Naturally Stealthy** (Halfling) — Hide while obscured only by a creature one size larger.
- **Halfling Nimbleness** — move through the space of a larger creature.
- **Frost's Chill speed rider** (Goliath Giant's Might) — its −10 ft speed reduction is
  skipped; only the +1d6 cold lands.

## 7. Terrain awareness / tremorsense

No terrain tags, no tremorsense.

- **Stonecunning** (Dwarf) — tremorsense 60 ft while on stone; History/Survival on stonework.

## 8. Tool & crafting economy

No tool-proficiency checks and no crafting loop; the shop sells only finished magic items.

- **Crafter** (Artisan bg) — Artisan's Tools proficiencies and the faster-crafting clause.
  Only the 20% shop discount is modelled (`crafterDiscount`, `generate.ts`).
- **Rock Gnome clockwork "Mechanical Device"** — build small utility gadgets.

## 9. AI support for the new interactive actions

`turnLoop.ts` auto-resolve doesn't pull the newer `CombatSession` choices.

- **Breath Weapon** (Dragonborn) and **Healer's `healKit`** (Hermit bg) are offered only in
  the interactive session; the auto-resolver never chooses them.

## 10. Small riders with no hook

- **Musician** — the non-rest uses of the feat (rally in combat).
- **Tavern Brawler** — the push / shove rider; only the 1d4 unarmed die is wired.
