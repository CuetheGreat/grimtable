# Core gameplay design — rooms, rewards, navigation, boons, puzzles, forges

Status: **design proposal** (partly built — Phase A, the run-structure rework, **Phase B
(God Rooms & Blessings, §5)**, **Phase C (Forge Rooms & Emberstone, §7)**, **Phase D
(Puzzle Rooms, §6)**, **Phase E1 (magic-item expansion, §8)**, **Phase E2 (locked doors +
map telegraph, §9)**, and **Phase F clusters 1–8 (the whole of §12 — chance/hazard/risk events,
the Blood Altar, Quiet Room, Stash, a Relics tier, temp party combatants, the Gauntlet, Trapped
Corridor, Arena of Echoes, Hall of Darkness, Collapsing Cavern, and the Cartographer + minimal
foresight)**, **Phase Z (the balance/tuning pass, §11)**, **Phase G (the deferred §12 items —
the Oath Stone, §12.1 conditional spawns, and the §12.7 specials cap)**, and **Phase H (the
§9.2 nav additions — elite toll + one-way shortcuts)** have landed. The core-gameplay layer is
now complete.
Companion to `structured-imagining-feather.md` (the phased build plan),
`src/game/progression/deferredMechanics.md` (parked engine subsystems), and
`src/game/rooms/deferredBlessings.md` (Blessings punted from Phase B's cheap set).

> **Run structure (updated):** the dungeon is **15 floors** (3 acts of 5), not 20. Leveling is
> **hybrid** — a milestone level per floor guarantees `party level ≥ floor`, and raw
> encounter/event XP is banked so a greedy clear earns extra levels (capped at 20). Difficulty
> is keyed off *party level*, not floor fraction. Floor/act references below written for 20 are
> historical — read them as thirds of 15.

The run skeleton already works: a 15‑floor seeded graph, hybrid milestone/XP leveling,
band combat, a rarity‑capped magic‑item table, a shop, an `applyBoons` cross‑run meta layer.
What was thin is everything *between* the fights. Phases A–D fill that middle layer: `event`
rooms are opt‑in gambles, `god` rooms grant Blessings off a skill‑challenge trial, `forge`
rooms spend Emberstone to Enhance/Reforge/Temper gear, and `puzzle` rooms are interactive
X‑successes‑before‑Y‑failures challenges where the player assigns a PC per obstacle for an
outcome‑scaled reward. `shrine` (a flat heal + Favor faucet) and the shop round it out.

---

## 1. What the good roguelikes actually do (research synthesis)

| Game | Mechanism | The lesson for grimtable |
|---|---|---|
| **Hades** | 12 gods, each a *themed* effect family (Ares = Doom/damage, Aphrodite = Weak/Charm/survivability, Artemis = crits). Rewards are visible on the door *before* you commit. | God Rooms should grant a **coherent package**, not a random stat. Telegraph the reward type on the map node so routing is a real choice. |
| **Slay the Spire** | 7 node types; "?" is a weighted bag (event / monster / shop / treasure). **Dynamic weighting**: a type not seen recently gets more likely; seeing it resets the counter. Rest site guaranteed before boss; treasure guaranteed at act midpoints. | Replace flat per‑floor weights with a **debt‑based bag** so every run feels varied but never starves the player of shops/rests. Hard‑guarantee a rest before the boss and a treasure mid‑act. |
| **Darkest Dungeon** | Curios: optional interactables, each a gamble. Using the *right consumable* (torch, key, holy water) swings the odds. You can always walk past. | Event/shrine rooms should be **opt‑in gambles** with a "bring the right tool" angle (a key, a Potion, a party member with a skill proficiency), never a forced bad outcome. |
| **4e / 5e skill challenges** | Accumulate *N successes before 3 failures*; DC ≈ `10 + ½ party level` for a medium task; stop at 8 successes before tension plateaus. | Puzzle and God rooms resolve as **X‑before‑Y skill challenges** using the party's spread of ability mods, not a single coin‑flip. |
| **DMG magic‑item tiers** | Rarity gates by tier: uncommon (lv 1–4), rare (5–10), very rare (11–16), legendary (17+). | Already modeled in `itemsForLevel`. Keep every new reward source inside that ramp. |

**Design principles that fall out of this:**

1. **Every non‑combat room is a decision, and most are skippable.** The player routes *toward*
   or *around* rooms. A room the player can't avoid (boss, forced rest cadence) must be
   unambiguously good or neutral.
2. **Reward types are telegraphed on the node.** You should be able to plan a path "shop → god →
   forge" from the map.
3. **Rewards come in three currencies** so choices don't collapse to "more gold":
   gold (shop), **Favor** (God Rooms → Blessings), and **Emberstone** (Forge → gear upgrades).
4. **Risk is bounded.** The worst outcome of a gamble room is "wasted the visit + minor HP/gold
   cost," never "run over." Puzzle *failure* still pays out a consolation.
5. **Seeded and deterministic.** Everything rolls off `new Seed(\`${seed}:${roomId}:...\`)` so a
   seed reproduces the whole run, saves stay small, and tests are stable.

---

## 2. The room economy — pacing model

### 2.1 Replace flat weights with a debt bag

`roomTypeWeights(progress)` in `dungeon/config.ts` returns static weights. Swap the generator's
`pickKind` for a **weighted bag with debt**:

```
base weight  w0(kind, progress)          // the current table, tuned below
debt         d(kind)  += w0 each floor a kind is NOT placed
pick         P(kind)  ∝ w0 * (1 + d(kind) * DEBT_GAIN)   // DEBT_GAIN ≈ 0.6
on place     d(kind) = 0
```

This keeps the run's *flavor* (early floors combat‑heavy) while guaranteeing the player sees a
shop / god / forge within a bounded window instead of "seed 9F3 had zero shops."

### 2.2 Hard guarantees (post‑process pass, like the existing rest‑cadence convert)

| Guarantee | Rule |
|---|---|
| Rest before boss | Floor `totalFloors‑1` always contains ≥1 `rest`. (Extends the current `restEveryFloors` convert.) |
| Mid‑act treasure | Floors `⌈N/3⌉` and `⌈2N/3⌉` contain ≥1 `treasure` or `forge`. |
| One God Room per act | Exactly one `god` room in each third of the run, floor picked by seed. |
| Merchants | At least one shop in each third where a fight can be spared, never a floor's last fight. Floor `totalFloors‑2` always has one, the last market before the boss, beside at least one other room (skipped under 8 floors). |
| Forge availability | ≥1 `forge` in acts 2 and 3 (upgrades are meaningless at level 1–3). |
| No two "big" rooms adjacent on one path | god / forge / shop don't stack on a single edge — spreads routing value. |

### 2.3 Target room mix over a full 20‑floor run

Roughly 45–55 rooms on the critical path + branches. Target distribution:

```
combat    ~48%     elite     ~10%     boss       1 room
rest       ~8%     treasure   ~9%     shop       ~6%
god        ~5%     forge      ~4%     puzzle     ~6%
event      ~5%     shrine     ~3%
```

Acts shift it: **Act 1 (fl 1–7)** combat 62 / treasure 12 / rest 9 / event 8 / shop 5 / god 4.
**Act 2 (fl 8–14)** adds elite 14 / forge 6 / puzzle 7 / shop 8. **Act 3 (fl 15–20)** elite 20 /
puzzle 9 / god 6 / shrine 5, treasure down to 8.

---

## 3. Skill‑check resolution framework

A shared module — `src/game/rooms/skillCheck.ts` — that every non‑combat room uses. Built on
`Character.rollAbilityCheck(ability, dc, { proficient, advantage, disadvantage })`, which already
handles conditions, exhaustion, Halfling Luck and Heroic Inspiration.

### 3.1 Three check shapes

| Shape | Use | Resolution |
|---|---|---|
| **Solo check** | "One hero squeezes through the gap." | Party picks the best `ability` mod; roll vs DC. |
| **Party check** ("everyone rolls") | "The bridge is rotten — all cross." | Each living PC rolls; succeed if `≥ ⌈members/2⌉` pass. Failures take a rider (HP loss, a level of exhaustion, Frightened). |
| **Skill challenge** | Puzzles, God trials, complex events. | Need **X successes before 3 failures**. Each "round" the player assigns one PC + one ability to the next obstacle; DC per obstacle. Running tally shown. |

### 3.2 DC ladder (keyed to party level `L`, milestone‑locked to floor)

```
trivial   8 + ⌊L/4⌋
easy     10 + ⌊L/3⌋
medium   12 + ⌊L/2⌋        ← default; ≈ 5e "10 + ½ level"
hard     14 + ⌊L/2⌋ + 1
brutal   16 + ⌊L/2⌋ + 2
```

Proficiency counts when the assigned PC has a relevant skill/tool proficiency (checked against
the character's `skills` / feat‑granted proficiencies). A thematically perfect assignment (e.g.
Wizard + INT on an arcane seal) grants **advantage**; a nonsensical one grants disadvantage.

### 3.3 Skill‑challenge sizing (from the 4e/5e research — never exceed 8)

| Room tier | Successes needed | Failures allowed | Obstacles authored |
|---|---|---|---|
| minor (event, common puzzle) | 2 | 3 | 4 |
| standard (puzzle, God trial) | 3 | 3 | 5 |
| major (act‑gate puzzle, greater God) | 4 | 3 | 6 |
| set‑piece (rare vault) | 5 | 3 | 7 |

Partial success (hit some successes, then 3 failures) → **consolation payout** (§6.4), so a
failed puzzle is never a dead visit.

---

## 4. Room catalog

Existing `RoomKind` union: `entrance | combat | elite | boss | rest | treasure | shop | event |
puzzle | shrine`. **Add:** `god`, `forge`. (`vault` is modeled as a rare `puzzle` sub‑type via a
`variant` field, not a new kind.)

> For the **full** variety menu — ~25 further room types (risk/sacrifice, chance/luck, NPC &
> companion, hazard, meta/utility), their rarity, and which are full rooms vs event-table
> entries — see **§12**. This section covers the load-bearing kinds; §12 is the long tail.

### 4.1 Rooms that already exist — keep, deepen

- **combat / elite / boss** — unchanged; `encounterBuilder` already curves CR + difficulty.
- **rest** — add a **choice** on entry: *Long Rest* (full restore, but a wandering‑monster roll:
  20% an easy ambush next room) vs *Short Rest* (current behavior) vs *Fortify* (skip healing,
  gain party‑wide +1 AC until next combat — rewards a healthy party). Keeps rest from being a
  no‑brainer.
- **treasure** — unchanged roll, but the node art/telegraph shows a rough tier (glint = uncommon,
  hoard = rare+). A **hoard** treasure (seeded 15%) uses `rollTreasure(..., { hoard: true })`.
- **shop** — add a **reroll stock** button (escalating gold cost) and one **guaranteed
  consumable** slot. Crafter discount already wired.
- **shrine** — becomes a small **Favor** source, not just a heal: choose *Mend* (+25% HP, current)
  or *Offering* (pay 15% max HP or 50 gp → 1 Favor). Ties shrines into the God economy.

### 4.2 `event` — the opt‑in gamble (Darkest‑Dungeon curios)

A seeded pick from an **event table** (~24 entries, weighted by act). Each event is:

```ts
interface DungeonEvent {
  id: string;
  title: string;
  body: string;                 // flavor
  weight: (act: 1 | 2 | 3) => number;
  options: EventOption[];        // 2–4; always one "Leave" that is strictly safe
}
interface EventOption {
  label: string;
  requires?: { item?: string; feat?: string; ability?: Ability; gold?: number };
  check?: { ability: Ability; dc: Tier; proficientSkill?: string };
  outcomes: { onPass: EventEffect[]; onFail?: EventEffect[] };
}
```

`EventEffect` is a small union reused everywhere: `gainGold | loseGold | gainItem | gainFavor |
gainEmberstone | healPct | damagePct | exhaustion | condition | grantBlessing | levelDrainXp
(cosmetic) | curse`. All applied through `Party` / existing helpers.

**Sample entries:**

| Event | Options |
|---|---|
| *The Bound Merchant* | Free him (CHA medium → +1 Favor & a discount voucher / fail → he robs 10% gold) · Ignore |
| *Shrieking Mushrooms* | Harvest (CON medium → 2× Potion of Healing / fail → party Poisoned next fight) · Burn them (safe, nothing) |
| *A Gambling Imp* | Wager 50 gp on a d20 vs the imp (WIS check, prof: Insight) · Decline |
| *Cracked Sarcophagus* | Pry it (STR hard → rare item / fail → undead ambush, easy) · Use a Thieves' Tools proficiency (auto‑open) · Leave |
| *The Weeping Statue* | Offer a magic item → convert its rarity to Favor (uncommon 1 / rare 2 / very‑rare 4) · Leave |
| *Whispering Well* | Drop 100 gp → random Blessing · Drink (CON medium → heal full / fail → 1 exhaustion) · Leave |

Design rule: **"Leave" is always present and always costless.** The gamble is whether the upside
beats the resource you'd spend.

### 4.3 `puzzle` — problem‑solving for gear

See §6. Puzzle rooms are **not skippable if on the only path**, but the generator's "no two big
rooms adjacent" + branch guarantee means there's always a bypass on the map; a puzzle you're
forced into is authored to be tier `minor` and pays out even on failure.

### 4.4 `god` — the boon rooms

See §5.

### 4.5 `forge` — weapon/armor upgrades

See §7.

---

## 5. God Rooms & Blessings

> Naming: the cross‑run meta layer already owns the word **Boon** (`metaStore.ts` `BOONS`,
> "Echoes" currency). To avoid collision, the *in‑run* divine rewards are **Blessings**, granted
> by **God Rooms**, bought/earned with **Favor**.

### 5.1 The encounter

Entering a God Room presents a **mythic figure** (seeded from a pantheon table) and a **trial**
— a `standard` or `major` skill challenge (§3.3) themed to that god's domain. Outcome:

| Result | Reward |
|---|---|
| Pass the trial | Choose 1 of **3 offered Blessings** from that god's family (Hades‑style visible choice). |
| Partial (some successes) | Choose 1 of **2** lesser Blessings, or take the Favor value as currency. |
| Decline the trial | Leave; may **spend 2 Favor** to petition for 1 random lesser Blessing instead. |
| Anger the god (nat‑1 heavy fail on a `major`) | A **minor curse** (removable at a shrine or by a later god) + the room still offers a consolation Blessing. Never run‑ending. |

Favor is earned from: shrines (Offering), some events, partial God trials, and selling magic
items to the Weeping Statue. It is **run‑scoped** (not saved across runs — that's Echoes' job).

### 5.2 Pantheon (SRD‑safe archetypes, not WotC deity names)

Six domains, each a coherent effect family à la Hades. Each god offers a pool of ~5 Blessings;
the room rolls 3.

| God (archetype) | Domain | Blessing family |
|---|---|---|
| **The Warlord** | war, martial prowess | +1 attack; crit range 19–20 for one PC; first hit each combat deals +2d6; Rage‑like "bloodied → +damage." |
| **The Veiled Lady** | luck, fate, trickery | 1 free reroll per combat (party pool); enemies roll first attack each fight at disadvantage; treasure rooms roll one rarity higher; +10% gold. |
| **The Dawnfather** | light, healing, protection | Party +1 AC; start each combat with temp HP = level; downed PCs stabilize automatically once/floor; +25% healing received. |
| **The Deep Mother** | nature, poison, endurance | +2 max HP/level party‑wide; advantage on CON saves; resistance to poison; short rests also clear 1 exhaustion. |
| **The Stormcaller** | storm, motion, wrath | Casters: +1 spell DC; martials: extra 5 ft band‑step (free "near→melee"); enemies that hit you take 1d8 lightning; +1 initiative. |
| **The Keeper of Doors** | secrets, arcana, the dungeon itself | Reveal all room types 2 floors ahead; one free shop reroll per shop; puzzle DCs −2; open one locked door per floor free. |

### 5.3 Blessing data shape

```ts
interface Blessing {
  id: string;
  god: GodId;
  name: string;
  rarity: 'lesser' | 'greater';
  desc: string;
  // Applied as a persistent run modifier; most map onto existing hooks:
  apply: (ctx: RunModifiers) => void;
}
```

`RunModifiers` is a new small struct the `GameStateManager` consults — the same pattern as
`BoonEffects` from `applyBoons.ts`, but mutable during the run. Fields it needs first:
`partyAcBonus`, `partyAttackBonus`, `extraRerolls`, `startOfCombatTempHpПерLevel`,
`healReceivedMult`, `goldMult`, `treasureRarityStep`, `puzzleDcDelta`, `mapRevealFloors`,
`enemyFirstAttackDisadvantage`. Most already have a natural consumption point in
`resolveAttack` / `CombatSession` / `rollTreasure` / the move handler.

Cap: **6 Blessings per run** (roughly one per God/shrine visit available), so they stay
memorable and the modifier math stays legible.

---

## 6. Puzzle Rooms

### 6.1 Purpose

Puzzles are the **skill‑check counterpart to combat**: they exercise the *other* half of the
character sheet (INT/WIS/CHA, tool & skill proficiencies, species utility traits) that band
combat barely touches. Reward is **magic items** — including the item categories the shop
under‑stocks (utility, movement, save‑boosters).

### 6.2 Puzzle archetypes (each = a `PuzzleVariant`)

| Variant | Fiction | Mechanic (all resolve via the §3 challenge engine) |
|---|---|---|
| **Sigil Lock** | An arcane door with rotating glyphs. | 3 obstacles, each an INT (Arcana) check; a Wizard/Sorcerer gets advantage; wrong PC = disadvantage. |
| **Pressure Floor** | Weighted plates; step wrong and darts fire. | Party check (§3.1) DEX; each failure = `damagePct 8%` to that PC. Powerful Build / a heavy item lets one PC "hold a plate" (auto‑success on one obstacle). |
| **The Riddle** | A sphinx‑style voice. | Single WIS or INT check at `hard`, but the player is shown 3 in‑fiction answer choices; picking the flavor‑correct one grants advantage. (Authored riddle pool, seeded.) |
| **Broken Bridge** | Chasm; rig a crossing. | Skill challenge mixing STR (climb), DEX (jump), INT (rig a pulley). Rewards varied party ability spread. |
| **Cursed Tome** | A book that fights being read. | CHA or WIS challenge; each failure = a `condition` (Frightened) until next long rest; success = a spell scroll / caster item. |
| **Mirror Hall** | Navigate by reflection. | WIS (Perception/Insight) challenge; Keen Senses / Darkvision‑range traits give advantage on one obstacle. |
| **Vault** *(rare)* | A sealed treasure vault. | `set‑piece` challenge (5 before 3). Reward is a **guaranteed rare+ item** or a **choice of 3**. Needs a *Vault Key* (from an event/elite drop) to *attempt* at full odds; without the key every obstacle is +2 DC. |

### 6.3 Difficulty & telegraph

Puzzle node shows its variant icon + a difficulty pip. Tier scales with act (minor in Act 1,
standard in Act 2, major/vault in Act 3). `Keeper of Doors` Blessing and some feats shave DC.

### 6.4 Rewards & consolation

| Outcome | Payout |
|---|---|
| Full success | 1 magic item rolled one rarity step **above** a treasure room of the same floor, or a choice of 3 at treasure parity. |
| Partial (≥1 success) | Gold ≈ a treasure room's gold roll, + a `common`/`uncommon` consumable. |
| Zero success (3 straight fails) | The room's trap fires: party `damagePct 10%`; you still take the gold. No item. |

Puzzle failure never blocks progress — the door opens after resolution regardless; you just paid
for the fumble.

### 6.5 The Pressure Floor board (2026-12)

The first puzzle to be played rather than rolled through, and the pattern for the rest: **thinking
decides what is rolled, who rolls and what is at stake; the dice decide how well it goes.**
Rules in `rooms/pressureFloor.ts`, numbers in `TUNING.PUZZLE.FLOOR`.

- Cross an 8 by 5 floor. Plates stepped on show how many traps touch them. A way across without
  traps always exists, and the first step can always be proved safe.
- **A safe plate never asks for a roll.** Step: Acrobatics if it was a trap. Pin: Athletics if it
  was a trap; the plate then bears weight, but its holder is out until the end. Study: always
  Perception, one look per plate.
- Failing hurts, and raises the danger, which makes every later spike hurt more. A failed leap also
  drops nearby plates, never the last way across. No failure ends the room, and the last hero able
  to act is never dropped.
- **Natural 20:** leaping shows the next row, pinning wedges the plate for good, studying shows
  every plate around. **Natural 1:** double danger, and neighbouring traps go off.
- The choices open beside the plate and the result shows there too: the eye stays on the board.
- Crossing always pays gear. *Run for it* swaps the board for the §6.2 checks and a plainer item.
- Simulated at 55% a roll: careful play costs 7 to 14% of one hero's hit points by act, stepping
  blindly 34 to 50%.

### 6.6 The Hall of Mirrors board (2026-12)

Same bargain as §6.5, and the same screen (`PuzzleBoard`, with each room's words in `puzzleKinds`).
Rules in `rooms/mirrorHall.ts`, numbers in `TUNING.PUZZLE.HALL`.

- Light enters a 9 by 6 hall from a lamp on the left and has to reach the eye on the right. Each
  mirror leans one of two ways. A way through always exists, and never through fewer than four.
- **A dark mirror turns for free, without a roll.** The thinking is in setting those first, so that
  as few turns as possible are made with the light on the glass.
- Turning a lit mirror: Sleight of Hand to get clear of the light. It turns either way.
  Smashing one: Athletics, refused when the light has no way through without it.
  Looking into one: Insight, one look per mirror, tells whether it is false.
- **False glass bends light the other way from how it leans.** Each row says how many are still
  unfound, light shows any it touches, and a row its count settles is shown at once.
- Failing hurts, raises the danger, and swings a dark mirror round. **Natural 20:** shows the whole
  row. **Natural 1:** double danger, two mirrors swing.
- Pointing at a lit mirror draws where the light would seem to go, taking all glass at its word.
- Simulated at 55% a roll: careful play costs 17 to 19% of one hero's hit points by act, taking the
  glass at its word 28 to 33%.

### 6.7 The Collapsing Span board (2026-12)

Same bargain and same screen as §6.5. Rules in `rooms/collapsingSpan.ts`, numbers in
`TUNING.PUZZLE.SPAN`. Nothing is hidden here: the thinking is in who goes, in what order and where.

- Everyone still standing has to cross a 9 by 4 bridge. Each slab shows the weight it will still
  bear. Heroes weigh 1, or 2 in heavy armour, and wear that much off every slab they cross.
- **A slab that will bear you never asks for a roll.** The bridge never bears the whole party: the
  best crossing still owes two rolls, or three in act 3.
- Crossing a slab that will not hold: Acrobatics. Leaping two squares onto one that will: Athletics,
  and only the landing wears. Wedging a slab that bears 1 or less: Investigation, one try each, and
  it bears 2 more.
- A failed crossing hurts and cracks slabs nearby, and cracked ones fall, but the hero still gets
  there. Falls do not get worse: the bridge does. The last way over never falls.
- **Natural 20:** the slab is no worse for it, or the wedge steadies everything around.
  **Natural 1:** twice as much stone cracks.
- Simulated at 55% a roll, without leaps or wedges: planned crossings cost 16 to 24% of one hero's
  hit points by act, good routes in any old order 19 to 29%, ignoring the numbers 84 to 93%.

### 6.8 The Sigil Lock board (2026-12)

Same bargain and same screen as §6.5. Rules in `rooms/sigilLock.ts`, numbers in
`TUNING.PUZZLE.LOCK`. The thinking is in cause and effect: every ring moves others.

- Three rings, each with a sigil that stands at one of eight notches. All three have to be at the
  gate at once. Turning a ring one notch drags one or both of the others a notch, either way round.
- **A turn that moves nothing burning is free.** A sigil at the gate burns, and moving it, directly
  or by dragging, takes Arcana. The rings turn either way. The best order of turns always owes one
  roll: three rings never owe more.
- Hold a ring still through the next turn: Athletics. Some rings start unread, and say how many
  they drag but not which: listening (Perception, one try) tells, and so does turning them.
- Burns do not get worse. **Natural 20:** every ring is read. **Natural 1:** a ring that was not
  moving slips a notch.
- Pointing at a ring shows where a turn would take every sigil, as far as is known.
- Simulated at 55% a roll: the best order costs 10 to 16% of one hero's hit points by act, planning
  three turns ahead 30 to 46%, going one turn at a time over 100%. Four rings were tried and were
  too tangled to think through.

### 6.9 The Sealed Vault board (2026-12)

Same bargain and same screen as §6.5. Rules in `rooms/codeVault.ts`, numbers in
`TUNING.PUZZLE.VAULT`. The thinking is in deduction: make every pull of the lever count.

- Four dials, five glyphs (six in Act 3), no glyph twice. Setting a dial is free, and a glyph that
  is already on another dial trades places with it.
- **A wrong pull always answers**: how many glyphs are in place, how many belong on another dial.
  It also springs the blades: Acrobatics, or take what the floor's spikes do. The right code takes
  no roll. Every pull is written on the floor, under one left by somebody who failed here before,
  so even the first pull can be reasoned out.
- Each dial can be felt once (Sleight of Hand: is this glyph right here?) and studied once
  (Investigation: is it in the code at all?). A miss costs a dart and teaches nothing.
- **Natural 20 on the lever:** a dial drops home and stays. **Natural 1:** the blades cut twice.
- **A Vault Key** starts one dial home, and is spent when the door opens. Without one every DC is
  +2. Rolls here sit at the act's own tier or a little under; forcing the door is still brutal.
- Opening it offers three pieces of gear, one to keep. Forced, the three are plainer.
- Simulated: checking each code against every line costs 10 to 25% of one hero's hit points,
  against only the newest line 18 to 93%, guessing over 75%. A key about halves it.

### 6.10 The Hall of Darkness board (2026-12)

Same bargain and same screen as §6.5. Rules in `rooms/darkHall.ts`, numbers in
`TUNING.PUZZLE.DARK`. The thinking is in where to make a noise, when, and who makes it.

- Something blind hunts by sound. The door is barred until somebody pulls the chain in its den,
  which clanks and brings it running. Then anyone who reaches the door opens it for everybody.
- **Creeping is free**, two squares or three with darksight, unless the way runs right beside the
  creature: then it takes Stealth. Those squares are striped.
- Dashing always takes Acrobatics, goes four squares and can pass the creature, so nobody is ever
  walled in. A failed roll hurts, and it comes to the noise.
- Throwing a stone takes Sleight of Hand and draws it off. It is slow to go home. A fumbled stone
  lands at the thrower's own feet. **Natural 20:** the stone is not spent.
- Nothing is hidden: pointing at a choice shows where the creature would go.
- Simulated: careful play costs 3 to 8% of one hero's hit points, running for it 23 to 34%.

### 6.11 The Cursed Tome board (2026-12)

Same bargain and same screen as §6.5. Rules in `rooms/cursedTome.ts`, numbers in
`TUNING.PUZZLE.TOME`. The thinking is in finding a route: read every rune in as few lines as possible.

- The line runs from rune to rune and never crosses itself or a blot. **Drawing on is free.**
- Lifting the quill to start again elsewhere takes Arcana, and the quill moves whether or not the
  roll holds. Every page needs at least one lift, two in Act 3.
- Scraping a blot away (Religion) or unsaying part of the line (Persuasion) can save a lift. A miss
  on either costs a dart.
- **Whoever fails is shaken**, and cannot act again until another hero has rolled.
- Simulated: planning the route costs 8 to 16% of one hero's hit points, drawing without a plan 29
  to 42%.

### 6.12 The Riddle Door board (2026-12)

Same bargain and same screen as §6.5. Rules in `rooms/stoneFaces.ts`, numbers in
`TUNING.PUZZLE.FACES`. The thinking is in deduction: who is lying, and so who keeps the door.

- Six stone faces, one of them the keeper. The party is told how many lie, not which. Most have
  spoken already; the silent ones speak when asked.
- **Naming the keeper takes no roll.** A wrong name does, Athletics, and each one hurts more.
- Asking a face (Persuasion) gets words out of it. Reading a face (Insight) tells whether it lies.
- What has been said always leaves several keepers possible at first, and enough to settle it.
- The written riddles are kept as the forced way through.
- Simulated: working it out costs 12 to 13% of one hero's hit points, guessing 23 to 33%.

---

## 7. Forge Rooms

### 7.1 The upgrade system

A Forge lets the party **spend Emberstone to add a permanent enhancement bonus** to one
equipped weapon, armor, or shield: `+1 → +2 → +3`. This is the SRD "+X weapon/armor" line
(`magicItems.ts` already defines `+1/+2/+3 Weapon`, `+1/+2/+3 Armor`, `+1..+3 Shield` with the
right `bonus` fields) — the Forge just lets the player *target* the ramp instead of hoping a
treasure roll hands them the right slot.

```
Emberstone cost:   base → +1 : 2      +1 → +2 : 4      +2 → +3 : 7
Gold co‑cost:      +1 : 150 gp        +2 : 600 gp      +3 : 1800 gp   (tier‑scaled with itemValue)
Cap:               +3. Only ONE weapon and ONE armor/shield per party may exceed +1
                   (the "signature gear" rule — keeps power concentrated & legible).
```

### 7.2 Emberstone economy

Emberstone is the **third currency** (gold / Favor / Emberstone). Sources:

- **Elite kills**: 1 Emberstone each (guaranteed — makes elites worth the risk).
- **Forge‑adjacent event** (*The Cold Anvil*): salvage a magic item you own → Emberstone equal
  to its rarity rank (uncommon 1 … legendary 5). The item is consumed.
- **Boss**: 3 Emberstone.
- **Treasure hoards**: 15% include 1–2 Emberstone instead of a second item.

Over a full run a player nets roughly **10–14 Emberstone** → enough to take one signature weapon
to +3 *and* one armor piece to +2, or spread it thinner. Deliberately not enough for everything.

### 7.3 The Smith's Wager (2026-12)

A forge is played on the puzzle rooms' board (`rooms/forge.ts`). Something goes on the anvil and is
paid for, and then the party does the work, heat by heat.

| Work | Cost | Gives |
|---|---|---|
| **Enhance** | 2 Emberstone and 150 gp to +2, 4 and 600 to +3 | one step on an equipped weapon, armor or shield |
| **Reforge** | 2 Emberstone | another item of its rarity and slot, rid of any flaws |
| **Temper** | 1 Emberstone | +2 damage for everyone until the next long rest |

- **Three good strikes finish it and five make a masterwork** (+1 damage, +1 to saves on armor, +1 to
  checks on anything else). Unfinished work gives the Emberstone back, but not the gold.
- **The metal** goes on red, which is too cold to strike. Yellow is worth one strike, white two. It
  cools a step every heat; the bellows (Constitution) heat it two, or one on a failure.
- **A missed strike** (Athletics) leaves a flaw, two at white heat. The next one is always shown. A
  flaw gives and takes: *Heavy* is +2 damage and −1 to hit. Three at most, never the same twice on one
  thing, and Sleight of Hand can work the last one back out.
- **The imp** sets out for the party's Emberstone three heats away, and takes one if it gets there.
  With none to take, it leaves a flaw. Acrobatics sends it back.
- **Whoever works one heat rests the next**, so four heroes do about two jobs a heat.
  A lone survivor only has to wait for the next heat.
- The rolls are easy for the party's level in every act. In simulation, careful play finishes in 4 to
  5 heats with no flaw about 60% of the time, and makes a masterwork in 7 to 8.
- The forge is saved with the run, with whatever is on the anvil.

### 7.4 Interaction with the existing item flow

`awardItem` currently equips a slot upgrade automatically. Forge enhancements are applied to the
**already‑equipped** item by bumping its `attackBonus/damageBonus` or `acBonus` fields in place
and renaming it (`Longsword` → `Longsword +2`). Serialization already round‑trips inventory
bonus fields, so no save‑format change.

---

## 8. Magic‑item reward system — expansion

### 8.1 The gap

`MAGIC_ITEMS` is 21 entries, almost all flat `acBonus/attackBonus/damageBonus/saveBonus`. Combat
is the only axis. Puzzles, God trials and events need items that reward and enable the *other*
pillars: skill checks, movement, survivability, utility.

### 8.2 New item categories to author (mapped to real hooks)

| Category | Examples | Hook |
|---|---|---|
| **Skill‑check gear** | *Gloves of Thievery* (+prof to Thieves' Tools), *Lantern of Revealing* (advantage on Mirror Hall / Perception obstacles), *Eyes of the Eagle* (+5 passive Perception), *Cloak of the Diplomat* (advantage on CHA challenges) | `abilityCheckBonus` + a new `checkTags: string[]` on `InventoryItem` consulted by `skillCheck.ts`. |
| **Consumable utility** | *Vault Key*, *Torch* (auto‑pass one darkness obstacle), *Rope of Climbing* (auto‑pass one STR/climb obstacle), *Dust of Disappearing* (skip one combat's first round) | New consumable kinds in the item bag; checked by rooms via `requires.item`. |
| **Movement / band** | *Boots of Striding* (free near→melee step once/combat), *Winged Boots* (ignore first AoO), *Cloak of Billowing* (reposition a full band once/combat) | `CombatSession` band‑move handler. |
| **Save & resist** | *Periapt of Proof against Poison*, *Ring of Resistance (element)*, *Brooch of Shielding* | `damageResistances` / `savingThrowBonus` — same fields species traits already use. |
| **Party‑wide** | *Banner of the Vanguard* (party +1 to hit round 1), *Everburning Censer* (party regen 1 HP/round while > 0) | New `RunModifiers`‑style aura, one attuned bearer. |

Target: bring `MAGIC_ITEMS` to ~55 entries, still hand‑authored, still rarity‑capped by
`itemsForLevel`.

> **Shipped in Phase E1:** `MAGIC_ITEMS` is now 46 rows across all five categories.
> `InventoryItem` / `MagicItem` gained `checkTags` / `checkTagBonus` / `checkTagAdvantage`
> (routed by `skillCheck.ts` via `taggedGearFor` + puzzle‑obstacle `tags`), per‑item
> `damageResistances` / `saveAdvantageAbilities` / `saveAdvantageVs` (read by
> `Character.resistsDamageType` / `hasSaveAdvantageAgainst` / save rolls), and combat auras
> `auraRegenPerRound` / `auraAttackBonusRound1` / `auraSpeedBonus` (a `CombatSession` `aura`
> option — synthetic `Vanguard` trait for round 1, per‑round regen, wearer speed). A real
> consumable flow landed: `game/loot/consumables.ts` (`consumeFromParty`, `applyConsumable`),
> a `{ type: 'useConsumable' }` exploration action, and `{ type: 'puzzleBypass' }` letting a
> Torch / Grappling Hook / Dust clear a matching obstacle. `potionHeal` dice are finally rolled.

### 8.3 Drop‑source matrix (who gives what)

| Source | Gold | Common/uncmn item | Rare+ item | Consumable/utility | Favor | Emberstone |
|---|---|---|---|---|---|---|
| combat | — | rare | — | — | — | — |
| elite | small | 40% | 10% | sometimes | — | **1** |
| treasure | ✔ | ✔ | 25% | 20% | — | hoard 15% |
| hoard treasure | ✔✔ | ✔✔ | ✔ | ✔ | — | 1–2 |
| shop | spend, or sell | buy | buy (lv‑gated) | **guaranteed slot** | — | — |
| event | swing | swing | rare option | common | ✔ | via salvage |
| puzzle | ✔ | partial payout | **full‑success payout** | ✔ | — | — |
| vault (rare puzzle) | — | — | **guaranteed / choice of 3** | — | — | — |
| god room | — | — | — | — | trial payout | — |
| shrine | — | — | — | — | Offering | — |
| forge | spend | Reforge | — | Temper buff | — | spend |
| boss | ✔✔✔ | ✔ | ✔ | ✔ | — | **3** |

Reading it as columns tells you the game has a clean source for every reward currency and no
single room type is the answer to everything.

---

## 9. Map navigation

### 9.1 What exists

`DungeonMap` is a layered graph; `RoomNode.exits` point forward; `state` is
`locked → available → active → cleared`; `unlockExits` opens neighbors on entry. The UI has a
descent map. **Movement is forward‑only and every step is a commit.**

> **Shipped in Phase E2:** `RoomNode.lock?: { tier; forceTried?; pickTried?; opened? }`
> (per‑node, not per‑edge — no `exits` change, no save migration). The generator's `(e)` pass
> gates one branch landmark per act‑third (forge / god / hoard‑treasure / Sealed Vault) on a
> ≥2‑room floor that keeps an unlocked bypass sibling. A new `'gate'` phase: **one** Force
> (Athletics) + **one** Pick (Sleight of Hand) attempt; miss both and the room seals for the
> run unless the party carries a **Skeleton Key** (a rollable bypass consumable). The
> `Insight of the Threshold` Keeper blessing now also flags `mods.freeLockOpen`, opening any
> lock on entry. `MapView` shows a 🔒 badge (red when sealed); move labels read "— locked" /
> "— sealed". (Foresight/fog shipped in F8; elite‑toll + one‑way shortcuts in H — see §9.2.)

### 9.2 Additions

> **Shipped in Phase H** — the last two rows (Foresight/fog landed in F8, locked doors in E2):
> - **Elite toll.** A generator sub-pass `(f)` (`generator.ts` `guarantee()`, gated `N >= 8`,
>   appended after the lock pass so no existing seed's layout shifts) gates one edge per
>   act-third into a forge / god / hoard-treasure / vault-puzzle behind an elite fight, keeping
>   an unguarded sibling edge as the bypass; `everyRoomEscapesTollFree()` guarantees a
>   lock-free, toll-free path to the boss always exists. Implemented **per-edge** as
>   `RoomNode.guardedExits?: string[]` (destination ids) rather than the §9.3 `exits`-object
>   union — same semantics, none of the ~16-consumer churn. A new `'toll'` phase +
>   `pendingTollRoomId` mirrors the `gate` flow; `move()` early-returns on a guarded edge,
>   `payToll()` runs a `hard`/`elite` `buildEncounter` via `startCombat`, and
>   `settleCombatVariant` re-enters `move()` on victory (edge dropped via a transient
>   `tollTarget`, `+1` Emberstone). `'toll'` is not a saveable phase. UI: a dashed oxblood
>   `⚔️` edge in `MapView`, a `— elite toll` move-label suffix, and a `TollRoomView`.
> - **One-way shortcut.** `maybeRevealShortcut()` — a seeded 15% roll when a room is cleared
>   (skipped on the pre-boss floor) sets `RoomNode.shortcut?: string[]` to the next floor's
>   non-boss rooms and `revealed`-flags them; the player picks one via a `shortcutDrop` action
>   that calls `dropToNextFloor(landId)` (the Collapsing-Cavern helper, now taking an optional
>   explicit landing). No new phase.

| Feature | Design |
|---|---|
| **Foresight** | Room `kind` is shown on the node from the start of the floor *for the current + next floor* (Slay‑the‑Spire routing). Rooms 2+ floors out show only a silhouette unless *Keeper of Doors* Blessing / a *Map Fragment* item reveals them. |
| **Reward telegraph** | God / forge / treasure nodes show a reward glyph (Favor / ember / rarity pip) so "route toward the forge" is a real plan. |
| **Locked doors** | Some edges are `locked: true` — need a *Key* item, a STR/Thieves'‑Tools check, or the *Keeper of Doors* free‑open. They gate the higher‑value branch (a forge, a vault, a hoard). |
| **Elite toll** | An edge can be `guardedBy: 'elite'` — taking it forces the elite fight but leads to the best rooms. Explicit risk/reward routing. |
| **One‑way shortcuts** | After clearing a room, a seeded 15% chance it reveals a one‑way drop to a room on the next floor (skips content — sometimes you *want* to skip). |
| **No backtracking** (keep) | Forward‑only stays; it keeps runs tight and the graph small. "Skipped a shop" is a real, seeded consequence — mitigated by the §2 debt bag. |

### 9.3 Data changes

`RoomNode` gains: `variant?: string` (puzzle/event sub‑type), `revealDepth` handled by the UI
from `floor` delta, and edges become objects when non‑trivial:
`exits: Array<string | { to: string; locked?: boolean; guardedBy?: 'elite'; key?: string }>`.
Keep the plain‑string form as the common case so the generator and `validateConnectivity` barely
change.

---

## 10. Balance targets & new tuning knobs

Add to `TUNING` (`config/tuning.ts`):

```ts
ROOM_DEBT_GAIN: 0.6,          // §2.1 pacing bag
FAVOR_PER_SHRINE_OFFERING: 1,
EMBERSTONE_PER_ELITE: 1,
EMBERSTONE_PER_BOSS: 3,
BLESSING_CAP_PER_RUN: 6,
FORGE_EMBER_COST: [2, 4, 7],  // base→+1, +1→+2, +2→+3
FORGE_GOLD_COST:  [150, 600, 1800],
SIGNATURE_GEAR_LIMIT: 1,      // items above +1, per weapon / per armor
PUZZLE_DC: { minor: 'easy', standard: 'medium', major: 'hard', vault: 'brutal' },
SKILL_CHALLENGE_SIZE: {       // successes / failures / authored obstacles
  minor:    [2, 3, 4],
  standard: [3, 3, 5],
  major:    [4, 3, 6],
  setpiece: [5, 3, 7],
},
```

**Run‑level power budget** (sanity targets, to check against `encounterBuilder` output):

- By floor 10 a "signature" weapon should be ~+2 and the party should hold 2–3 Blessings; total
  to‑hit inflation over baseline ≈ +3 (prof +1 from level, +2 gear). Difficulty ramp
  (`DIFFICULTY_RAMP`) already assumes gear creep — validate that `MONSTER_DAMAGE_SCALE 0.8` still
  holds with Blessings stacked by running the existing sim harness.
- Favor income over a run: ~8–10; Blessing cost model should let a player *see* ~9 and *keep* 6.
- Emberstone income: ~10–14; enough for one +3 line and one +2 line.

---

## 11. Phased implementation plan

Each phase is independently shippable, green tests, no half‑wired room kinds.

### Phase A — skill‑check engine + event rooms (no new currencies)
- `src/game/rooms/skillCheck.ts` — solo / party / challenge resolvers, DC ladder, `Tier` type.
- `src/game/rooms/events.ts` — `DungeonEvent` / `EventOption` / `EventEffect` types + a ~16‑entry
  table + `applyEventEffect(party, effect)`.
- `GameStateManager`: `event` room → new `'event'` phase; `availableActions` surfaces the options;
  `execute` handles an `{ type: 'eventChoose', optionId }` action.
- `actions.ts`: extend `GamePhase` + `GameAction`.
- UI: an EventView in `RunScreen.tsx`.
- Tests: `tests/game/events.test.ts` — every option's outcomes apply; "Leave" is always safe;
  seeded table is deterministic.

### Phase B — God Rooms & Blessings
- Add `'god'` to `RoomKind`; generator guarantee (§2.2); `dungeon/config.ts` weights.
- `src/game/rooms/pantheon.ts` — 6 gods, Blessing pools, trial definitions.
- `src/game/rooms/blessings.ts` — `Blessing` + `RunModifiers` struct + `applyBlessing`.
- `GameStateManager`: `runModifiers` field; consult it in `move` (gold/treasure/reveal),
  wire the combat‑facing fields through `CombatSession` construction.
- Favor: `party.favor` (run‑scoped, in `RunSave.run`).
- `'god'` phase + trial UI (reuses the skill‑challenge component from Phase A).
- Tests: trial pass/partial/fail branches; Blessing modifiers reach `resolveAttack` /
  `rollTreasure`; Favor economy; cap enforced.

### Phase C — Forge Rooms & Emberstone
- Add `'forge'` to `RoomKind` + guarantees.
- `party.emberstone`; award in `settleCombatIfOver` (elite/boss) and `rollTreasure` (hoard).
- `src/game/rooms/forge.ts` — Enhance / Reforge / Temper / Attune‑anchor; the `+1→+2→+3` in‑place
  bump on equipped items; signature‑gear limit check.
- `'forge'` phase + UI.
- Tests: cost gating; cap at +3; signature limit; save round‑trips an upgraded item;
  `SIGNATURE_GEAR_LIMIT` respected.

### Phase D — Puzzle Rooms
- `PuzzleVariant` table in `src/game/rooms/puzzles.ts` (7 variants incl. `vault`), each mapping to
  a skill‑challenge config + reward tier + optional `requires.item`.
- Generator sets `RoomNode.variant` when `kind === 'puzzle'`.
- `'puzzle'` phase; reuse the challenge UI; consolation payouts via `rollTreasure`.
- Riddle pool (authored, seeded).
- Tests: each variant resolves; partial → consolation; vault needs/penalizes missing key;
  DC scales with floor.

### Phase E — magic‑item expansion + navigation polish
- Grow `MAGIC_ITEMS` to ~55; add `checkTags` to `InventoryItem`; `skillCheck.ts` reads gear tags.
- New consumable kinds + `requires.item` plumbing.
- `RoomNode` edge objects (`locked` / `guardedBy` / `key`); generator emits them on high‑value
  branches; `validateConnectivity` updated; UI foresight + reward glyphs.
- Tests: locked edge needs a key/check; connectivity validator still passes; item tags affect a
  skill check.

### Phase F — extended room catalog (§12)
- Purely additive: data tables in `src/game/rooms/` + rows in `events.ts`, no engine changes.
- Spawn-condition predicates in the generator post-process pass (§12.1).
- Ship in clusters of 3–4 (one PR per §12.x subsection); ~10 get a phase+view, the rest are events.
- Tests: each room's outcomes apply; conditional rooms only spawn when their predicate holds;
  rarity budget (≤6 specials/run) is respected; every risk room has a safe Leave.

### Phase Z — tuning pass (runs after every phase, final sweep here)
- Run the existing balance sim with Blessings + Forge creep + specials enabled; adjust
  `DIFFICULTY_RAMP` / `MONSTER_DAMAGE_SCALE` / the new knobs; document deviations in `TUNING`.

> **Shipped in Phase Z.** Built `tests/helpers/simRun.ts` (returns a `RunResult`) +
> `tests/playthrough.sim.test.ts` — 24 full runs under the naive auto-player, aggregating win
> rate / level-at-boss / TPK-floor spread / currency income, asserting a `[0.5, 0.78]` win
> band. Fixes/changes:
> - **`settleCombatIfOver` banked the raw DMG XP sum, not the `XP_DISPLAY_SCALE`d value** — a
>   wiring slip that made one deadly fight worth 1-3 bonus levels, so the party hit L20 by
>   floor ~10 and every mid/late room ramped to deadly. Now banks the scaled value; a run
>   reaches the boss at level 16-19.
> - `MONSTER_DAMAGE_SCALE` **0.8 → 0.9**: with the leveling fixed, 0.8 left naive play winning
>   ~92%; 0.9 lands it at ~67%, with TPKs spread across floors 7-15 instead of piled at 15.
> - `DIFFICULTY_RAMP` / `ENCOUNTER_BUDGET_SCALE` left as-is — the two changes above were
>   sufficient and touching the ramp risked generator-fixture drift for no gain.
> - Extracted the inline §12 room literals (Shrine-Mend %, Stash interest, ally gold cut,
>   Trophy kills-per-tier, Collapsing-Cavern successes/rounds/timeout %/prize step) into
>   `TUNING.ROOMS`. Event-table content percentages (`damagePct` etc.) stay inline as authored
>   content. The `§10` Favor/Emberstone income targets (~9 Favor kept 6, ~10-14 Emberstone)
>   describe *deliberate* play; the naive sim banks far less (~1.4 Blessings, ~3 Emberstone),
>   so the sim only floor-checks those faucets rather than fitting to them.

---

## 12. Extended room catalog — maximum variety

The Phase A–D engines (skill-check resolver, event/effect union, `RunModifiers`, the three
currencies) are deliberately generic so that **most new room types are data, not code**. This
section is the full menu. Each entry names its **category**, **rarity**, whether it's a **full
room** (own phase/UI) or an **event-table entry** (reuses the EventView), and its grimtable hook.

### 12.1 Spawn conditions (Binding-of-Isaac style — variety through context)

Some rooms should only appear when the party's *state* makes them meaningful. The generator's
post-process pass checks a predicate before placing conditional kinds:

| Condition | Rooms it gates |
|---|---|
| Party avg HP ≥ 80% | Gauntlet, Blood Altar (the "you can afford to bleed" rooms) |
| Party holds ≥ 2 Keys | Dice Room, Vault |
| Party gold ≥ 300 | Gambling Den, Stash, Cartographer |
| A PC is dead / downed at floor start | Confessional, Mercenary Camp, Shrine of the Fallen |
| Party has 0 Blessings by Act 2 | bump God Room / Reliquary weight (catch-up) |
| Caster in party | Quiet Room weight up; Elemental Font up |

This alone multiplies *perceived* variety — the same 30 kinds produce different floors for
different parties.

> **Shipped in Phase G** as **lazy suppression on approach**, not a generator pass — the
> generator has no `Party`, and the interesting predicates only mean anything against *live*
> mid-run state. `src/game/dungeon/spawnConditions.ts` (`isConditionalSpecial` +
> `specialPreconditionMet`); `GameStateManager.move()` rewrites a gated special to `combat`
> when its precondition fails (the map glyph updates on the next snapshot). Wired: HP ≥ 80% →
> Gauntlet / Blood Altar; gold ≥ 300 → Stash / Cartographer; a dead PC → Mercenary Camp. The
> "0 Blessings by Act 2 → weight bump" row is a *gen-time* nudge and stays deferred (it can't
> be evaluated lazily); the Keys / caster rows were never blocking.

### 12.2 Risk / sacrifice rooms

> **Shipped in Phase F cluster 2:** a narrow **run-effect channel** — `resolveEventOption` now
> also returns `runEffects: RunEffect[]` (`{ kind: 'curse' }` / `{ kind: 'grantGreaterBlessing' }`)
> that the GSM applies; `curseIds` is generalized to carry non-god ids (`curse:reliquary`).
> **Cursed Reliquary** (rare+ item + a removable generic curse), **Blood Sacrifice Shrine** (one
> PC to half HP → a party `Blood Rite` +damage trait, stripped at the next long rest), **The
> Tithe** (`burnMaxHp` 10% + a random `greater` blessing, no trial). Plus the **Blood Altar** —
> a full `bloodAltar` `RoomKind` / `GamePhase`: repeatable HP-for-loot pulls, each pull
> `BASE + pulls*STEP` % of max HP (floored at 1) for a `rarityStep:1` item.
>
> **Shipped in Phase G:** the **Oath Stone** (`oath-stone` event row + a `swearOath` RunEffect).
> One oath at a time, stored on the GSM (`OathState { kind, floorSworn, actSworn }`,
> serialized). Swearing grants a random unowned *lesser* blessing (`lesserBlessings()`).
> Break-hooks: `no-long-rest` → `doLongRest` within 2 floors; `no-shop` → the `buy` handler in
> the sworn act; `melee-only` → `settleCombatIfOver` reads a new
> `CombatSession.pcUsedRangedOrSpell()`. A break lays the generic `curse:oathbreaker`
> (−1 saves, party-wide); a kept oath expires quietly on floor advance.

| Room | Rarity | Form | Design → hook |
|---|---|---|---|
| **Blood Altar** | uncommon | full room | Pay 15% max HP (or a PC takes 1 exhaustion) → one pull on a rarity+1 item table. Repeatable; each pull +5% HP cost. Stop any time. → `damagePct` + `rollTreasure` with a rarity step. |
| **Cursed Reliquary** | uncommon | event | Take a guaranteed rare+ item **and** a `curse` (persistent debuff, cleared at a shrine / by a god). Or Leave. → Dead-Cells cursed-chest analog; `curse` is a `RunModifiers` negative. |
| **The Tithe** | rare | full room | Permanently burn one party attunement slot this run → a `greater` Blessing with no god trial. → `party.attunementCap--`. |
| **Oath Stone** | uncommon | event | Swear an oath ("no long rests 2 floors", "no shop buys this act", "melee only next fight") → immediate lesser Blessing. Break it → the oath's curse fires. → a run flag checked in the relevant handler. |
| **Blood Sacrifice Shrine** | uncommon | event | One PC drops to half HP → party +2 damage until next long rest. → `healPct` negative + a `RunModifiers` field. |

### 12.3 Chance / luck rooms

> **Shipped in Phase F cluster 1** (`events.ts`, no engine changes beyond two pure
> `EventEffect` kinds): **Wheel of Fortune** (`wheelSpin` — 8 seeded `WHEEL_SEGMENTS`, gold /
> item / hp / exhaustion / poison, no Blessing segment), **Arcade Beggars** (a CHA gamble;
> `onFail` docks a gold cut + hurts a PC), plus **Poison Garden** (§12.5 — a CON check, or a
> safe path when a Periapt is held) and **The Locksmith** (§12.6 — `gainNamedItem` sells a
> Skeleton Key / Vault Key for gold). The §12.7 specials cap is still deferred — these join the
> weighted `pickEvent` pool and can recur.

| Room | Rarity | Form | Design → hook |
|---|---|---|---|
| **Dice Room** | rare | full room | Costs 2 Keys. Reroll one axis (player picks): every equipped item's identity within rarity · the next floor's room kinds · current Blessings (redraw same count) · party HP to `1d(max)` each. High variance, seeded. |
| **Gambling Den** | uncommon | full room | Spend gold on: a d20 duel vs the house (double or nothing) · shell game (WIS/Insight check, 3× on win) · slot lever (pure RNG table). Escalating "the house cuts you off" after 3 wins. |
| **Wheel of Fortune** | uncommon | event | One free spin, 8 telegraphed segments from `+200 gp` → `random Blessing` → `nothing` → `1 exhaustion`. Commit-then-reveal. |
| **The Wager Imp** | common | event | (already in §4.2 event table) — keep. |
| **Arcade Beggars** | common | event | Feed gold repeatedly; each feed a rising chance of an item/Blessing, then the beggar leaves (or turns hostile on a bad roll — Isaac's beggar-to-enemy). |

### 12.4 NPC / companion / roleplay rooms

> **Shipped (F3, F5, F8):** Wandering Sage, Shrine of the Fallen (a banked
> `autoStabilizeCharges` consulted in `CombatSession`), Trophy Hall (a `Trophy` trait scaled off
> `RunStats.monstersDefeated`) as events. **Bound Ally** / **Mercenary Camp** as full rooms —
> `BandEncounter.allies` places an AI SRD Monster on the party side for N floors
> (`pendingAlly`), departing with a gold cut. **Cartographer** + the minimal §9.2 foresight:
> `RoomNode.revealed`, rooms >1 floor out render as a silhouette in `MapView` until a
> Cartographer purchase or a `Map Fragment` (`consumable: 'scout'`) reveals them. Confessional
> (dead-PC resurrect) is folded into Mercenary Camp's `mercRecruit`.

| Room | Rarity | Form | Design → hook |
|---|---|---|---|
| **Bound Ally** | uncommon | full room | Free a captive (STR/DEX check or a Key) → a temporary 5th combatant (an SRD ally stat-block via `Monster`/`BandEncounter` on the party side) for 3 floors, then they depart with a cut of gold. |
| **Mercenary Camp** | uncommon | full room | Hire a temp combatant for gold (1 fight or 1 floor). If a PC is dead: recruit a replacement at `partyLevel − 2`. → the "don't lose the run to one death" valve. |
| **Wandering Sage** | uncommon | event | 3-obstacle INT challenge → permanent map foresight +1 floor, or a spell scroll, or lore that reveals the boss's resistances. |
| **The Cartographer** | uncommon | full room (gold-gated) | Buy Map Fragments: reveal a chosen far branch · mark the lowest-combat path · show reward glyphs 3 floors out. |
| **Confessional** | conditional | event | A dead PC's shade: pay Favor → resurrect at `−1 level`; or accept their sacrifice → a `greater` Blessing. |
| **Shrine of the Fallen** | conditional | event | Leave an offering (gold/Favor) → the next PC to drop this floor auto-stabilizes once. |

### 12.5 Environmental / hazard / combat-variant rooms

> **Shipped (F1, F3, F6, F7):** Poison Garden, Elemental Font as events (the Font adds a
> permanent `Elemental: <X>` damage trait). **Gauntlet** — three `buildEncounter` waves via a
> shared `startCombat` helper + a `settleCombatVariant` post-fight hook; clear all three → +3
> Emberstone + a rare-plus item. **Trapped Corridor** — a Perception probe swings party
> initiative ±; a treasure chest follows. **Arena of Echoes** — `characterToStatBlock` turns a
> PC into a `Monster` shade; a win grants a permanent `Echo-Tempered` trait. **Hall of
> Darkness** is an 8th `PUZZLE_VARIANTS` entry with a `nonsenseWithoutTrait` (no Darkvision →
> disadvantage). **Collapsing Cavern** — a timed X-in-Y challenge; failure = `damagePct` + a
> one-way `dropToNextFloor`.

| Room | Rarity | Form | Design → hook |
|---|---|---|---|
| **Gauntlet** | uncommon | full room (HP-gated) | Opt-in: 3 escalating combat waves, no rest between → choice of 3 items or an Emberstone cache. Reuses `CombatSession` back-to-back. |
| **Trapped Corridor** | common | full room | Looks like `treasure` on the node. WIS (Perception) check on entry: pass → surprise round on the ambush; fail → enemies get it. Chest still pays out. |
| **Hall of Darkness** | uncommon | full room | Scoped light model (just this room — the cheapest slice of the deferred vision system): non-Darkvision PCs roll the navigation challenge at disadvantage; a *Torch* item negates. Reward behind the challenge. |
| **Collapsing Cavern** | uncommon | full room | Timed challenge: X successes in Y rounds or the party takes `damagePct` **and** is dropped via a one-way edge to a random next-floor room. |
| **Poison Garden** | common | event | CON save on entry and on exit; a good reward sits in the middle. Poison resistance / a Periapt trivializes it — rewards build diversity. |
| **Arena of Echoes** | rare | full room | Mirror match: fight a "shade" of one chosen PC (their own stat-block as a `Monster`). Win → that PC gains a small permanent buff this run. |
| **Elemental Font** | uncommon | event | Lock party weapons to one element (`+1d4` of it) for the rest of the run — free, permanent, one choice. Lighter cousin of the Forge's Temper. |

### 12.6 Meta / utility rooms

> **Shipped (F1, F4):** The Locksmith (`gainNamedItem` sells keys) as an event. **Reliquary** —
> a `game/rooms/relics.ts` tier (8 Relics, no god/trial/cap; `relicIds` feed `mods` like
> blessings, rebuilt on restore), choice of 3. **Quiet Room** — `restoreAllSlots` + refill every
> resource, no HP. **Stash** — `stashedGold` deposits pay out +5% in the `settleCombatIfOver`
> boss branch, no withdrawal. Trophy Hall / Whispering Library folded into F3's Trophy Hall
> event.

| Room | Rarity | Form | Design → hook |
|---|---|---|---|
| **Reliquary (Relic Room)** | uncommon | full room | Choice of 3 **Relics** — a non-god passive tier below Blessings: "+2 passive Perception", "4th attunement slot", "initiative advantage", "first short rest each floor is free". Curse-of-the-Dead-Gods relic room. |
| **Quiet Room** | uncommon | full room (caster-gated weight) | Rest variant: restores spell slots + limited-use class features, **not HP**. For caster-heavy parties between elites. |
| **The Locksmith** | common | event | Buy Keys; craft a *Vault Key* from 3 Keys. Feeds Dice Room / Vault / locked edges. |
| **Stash** | uncommon | full room (gold-gated) | Deposit gold — immune to theft events, +5% by the boss. No withdrawal (forward-only), so it's a "bank it now" call. |
| **Trophy Hall** | rare | event | Convert accumulated monster "trophies" (a `RunStats` counter) → a one-time buff scaled to `monstersDefeated`. |
| **Whispering Library** | uncommon | full room | Isaac's library. Trade a magic item → a spell scroll of equal rarity, or read a tome (INT check) → permanent +1 to one ability check type. Low combat value, high build value. |

### 12.7 Keeping 30 room kinds balanced

> **Shipped in Phase G:** a `capSpecials` sub-pass in `generator.ts` `guarantee()` — walks
> rooms in floor order and demotes to `combat` any §12 special that repeats a kind already seen
> or that exceeds `SPECIALS_BUDGET` (6) for the run. Pure `kind` mutation (no RNG draw), so
> determinism + connectivity hold. `tests/game/dungeon.test.ts` asserts ≤6 specials and no
> repeated special kind across the seed set. Blood Altar's "repeatable" is intra-room pulls, so
> it too is one *room* per run.

- **Rarity budget per run** (on top of §2.3's core mix): at most ~6 "special" rooms across a
  20-floor run — roughly 2 per act — drawn from 12.2–12.6 via the debt bag, each capped at
  **one appearance per run** unless noted repeatable. Specials never replace a guaranteed room
  (§2.2).
- **One free "no" everywhere.** Every risk/chance/hazard room keeps the strictly-safe Leave.
- **No new resource sinks without a matching faucet.** Keys get the Locksmith; trophies get the
  Trophy Hall; curses get shrines + gods. If a room introduces a cost, another room must spend it.
- **Full room vs event-entry.** ~10 get their own phase + view (the ones with real sub-choices:
  Blood Altar, Dice Room, Gambling Den, Bound Ally, Mercenary Camp, Cartographer, Gauntlet,
  Trapped Corridor, Hall of Darkness, Reliquary, Quiet Room). The rest are rows in `events.ts` —
  no new UI, no new `GamePhase`.
- **Implementation order:** these are **Phase G**, after A–F prove the engines. Ship them in
  clusters of 3–4 (one PR per 12.x subsection), each a data table + tests, no engine changes.

### 12.8 `RoomKind` after the full build

```
core:        entrance combat elite boss rest treasure shop
Phase B–D:   god forge puzzle event
Phase G:     bloodAltar diceRoom gamblingDen boundAlly mercCamp cartographer
             gauntlet trappedCorridor hallOfDarkness reliquary quietRoom
event-only:  (no kind — resolved inside an `event` room via the events table)
```

`shrine` stays but is folded into the God/Favor economy (§4.1). ~18 map kinds + a deep event
table is the target — enough that no two runs feel alike, few enough that the node icons stay
legible.

---

## Critical files (touched across phases)

| File | Change |
|---|---|
| `src/game/dungeon/types.ts` | `RoomKind` += `god`/`forge`; `RoomNode.variant`; edge objects. |
| `src/game/dungeon/config.ts` | debt‑bag weights; new guarantees; puzzle/god/forge weights per act. |
| `src/game/dungeon/generator.ts` | `pickKind` → debt bag; post‑process guarantees; emit variants & locked edges. |
| `src/game/state/actions.ts` | `GamePhase` += `event`/`god`/`forge`/`puzzle`; new `GameAction` members. |
| `src/game/state/GameStateManager.ts` | room handlers; `runModifiers`; currency fields; award hooks. |
| `src/game/config/tuning.ts` | the §10 knobs. |
| `src/game/loot/magicItems.ts` | ~34 new items; `checkTags`; consumable kinds. |
| `src/game/loot/generate.ts` | consolation rolls; emberstone in hoards; rarity‑step helper. |
| `src/game/party/Party.ts` | `favor`, `emberstone`; serialize in `toJSON`/`fromJSON`. |
| `src/game/rooms/*` | **new dir**: `skillCheck.ts`, `events.ts`, `pantheon.ts`, `blessings.ts`, `forge.ts`, `puzzles.ts`. |
| `src/ui/screens/RunScreen.tsx` | EventView / GodTrialView / PuzzleView; map foresight + glyphs. |
| `tests/game/` | one spec per new module. |
</content>
</invoke>

---

## 15. Combat depth, spoils, Burden and heirlooms (2026-12)

**Monsters.** `monsterActions.ts` reads save-based attacks, recharges, on-hit riders, Pack Tactics,
Magic Resistance, Regeneration and Legendary Resistance out of the SRD prose. A special is
announced through `MonsterIntent.special` before it is used, and the board stripes the squares it
would cover. It re-aims on the monster's turn, so the counter is to spread out. Conditions a
monster inflicts last at most three rounds, with a save each turn.

**The player's turn** has an action and a bonus action. Bonus: Rage, Second Wind, Bardic
Inspiration, Cunning Action, Flurry of Blows, bonus-action spells, potions. Shove and Trip replace
one attack; a shove into a hazard triggers it. One levelled spell a turn.

**Elites** carry one modifier (`eliteAffixes.ts`) and pay a pick of three: a piece of gear, a second
item, or gold and Emberstone.

**The boss** is drawn at random from a CR band, acts between turns, and enrages at half hit points.

**The map** has a merchant in most acts, up to two special rooms in each of acts 2 and 3, and more
exits per room. Debt (§2.1) is now counted in floors owed.

**Burden** (`TUNING.BURDEN`) is the difficulty ladder. The first win opens level 1; each win at the
top opens the next, up to 8.

**Heirlooms** (`meta/heirlooms.ts`) are 15 cross-run unlocks, three carried at a time. Some open
through play, some cost Echoes. They are not the in-run Relics of the Reliquary (§12).

- *High Ground Instinct* counts half cover, and standing above the target (§17).
- *Quick-Draw Belt* covers potions only: swapping weapons already costs nothing.

## 16. Gear (2026-12)

Built from `docs/plans/2026-09-04-002-feat-slotted-equipment-system-plan.md`. Rules live in
`loot/equipment.ts`; the panel (`ui/inventory/`, key I) shows them on a 3D figure.

- **What is equipped is what counts.** Combat fights with the weapon in hand, not the best one in
  the pack, and AC follows the armor and shield worn. `InventoryItem.equipped` is the only stored
  state.
- **Slots:** weapon, ranged, armor, shield, cloak, hands, feet, two rings, two trinkets. A
  two-handed weapon and a shield displace each other.
- **`+N` and Adamantine gear** goes over the mundane piece in its slot.
- **Attunement:** three items across the party (`TUNING.ATTUNEMENT_CAP`). Older saves keep what
  they already wear.
- **Loot** goes on whoever has a free slot, else into a pack.
- Gear changes, and hand-overs between members, happen while exploring or at rest.

Differences from the plan: armor ratings are a table keyed by name (`ARMOR_AC`), not fields on the
item, so saves needed no new data; a DEX increase now raises AC.

## 17. Elevation (2026-12)

`Battlefield.elevation` holds each square's ground height in 5 ft steps. About two boards in five have
height, from three layouts: a **ledge** along one side (10 ft, two sets of steps), a **dais** between
the lines (5 ft, then 10 ft) and a **sunken pit** (10 ft down, steps on both sides). Neighbouring
squares never differ by more than 10 ft, so the slowest walker can always make the climb.

- **Climbing** costs 5 ft extra per step, up or down. One step down is free. Creatures with a climb or
  fly speed ignore it. Nothing is too steep to climb, so height can never cut a board in two.
- **Falling** happens only when pushed: 1d6 bludgeoning per 10 ft, and the target lands Prone. A 5 ft
  drop is harmless, flyers don't fall, and nothing can be shoved uphill. A hazard at the bottom
  resolves after the fall.
- **High ground** is +2 to hit anyone standing lower, with weapons and spell attacks.
- **Reach**: height counts as distance. A creature is as tall as it is wide, so an ogre reaches a
  10 ft ledge and a goblin does not.
- **Sight**: ground that hides a target's feet gives cover; ground above its head blocks sight.
- **Areas** fill their squares at every height.

**How monsters use the ground.** Costs are the same for everyone; these are only choices.

- **High ground**: a monster with a ranged attack climbs before it shoots if it can get above its target
  this turn, at better odds than from where it stands (cover, long range and foes beside it count).
  It won't leave a foe's reach or touch a hazard to do it, or give up a weaker target. Once above its
  target it stays. The intent preview says "Moves to high ground, then attacks".
- **Hazards**: a monster walks up to 10 ft further per hazard square to go round, and stops on safe
  ground if it can get there this turn. If it must cross, it waits at the edge until its next turn when
  it can't clear the hazard in one move, then goes. A boss never ends an out-of-turn move in one.
  A hazard that can't hurt it is ignored. Heroes on auto-play don't avoid hazards.

### Board scenery (2026-12)

The 3D boards are drawn as places rather than grids; the rules still run on squares.

- The floor (`board3d/floor.ts`) is irregular flagstone, worn to dirt in places, that ignores the
  grid. Faint marks where four squares meet are enough to count by. Each room shows its own stretch.
- Walls, cover, rough ground and what lies round the edge are models from the KayKit dungeon pack
  (CC0, `board3d/dungeon.LICENSE.txt`). A lone wall square is a pillar, a straight run a wall, and
  anything thicker a rockfall. Scenery is picked by square, and only ever stands for its rule.
- Where a hero can move is one outlined area, not a box per square. Loose plates keep their boxes:
  there, each square is a choice.
- Nothing is outlined. One lamp throws real shadows, torches warm the corners, and metal reflects a
  room (`lightUp` in `inventory/figure.ts`); paint is muted and worn by a little noise in the shader.
  The stone and dirt carry the grain of two CC0 photographs. Highlights and numbers stay the
  brightest things on the board: realism stops where it would hide a rule.
- Miniatures are about seven heads tall with modelled faces, hands and hanging cloth. Pale stone
  bases are the party's, red ones their foes'.

## 18. Themed rooms (2026-12)

A theme picks who is in a fight, then cuts the board to suit them (`dungeon/themes.ts`). It covers one
room, not a stretch of floors. There is one so far; the rest are drawn from everything of a fitting
challenge rating, as before.

- **Crypt**: undead only, in a pillared hall or round a dais, with two pockets of noxious gas and no
  fire vents. Most undead can't be poisoned, so they stand in air the party has to avoid. Cover is
  stone tombs.
- One fight in four is a crypt (`TUNING.THEMES`), wherever at least three sorts of undead suit the
  party's level. A boss room also needs one strong enough to lead it, which rules out levels 5-8 and
  15 up: the last boss is never in a crypt.

**Who can turn up at all.** Monsters move at the faster of their walk and their flight. Anything that
lives in water and can barely leave it (`aquatic` in the monster index: sharks, whales, merfolk, the
aboleth) is never drawn, until there is a room with water in it.

## 19. Treasure rooms and marks (2026-12)

**The Stolen Cup** (`rooms/hoard.ts`, on the puzzle rooms' board). Seven pieces lie round something
asleep, eight in a hoard. Lifting one is a Sleight of Hand roll; it puts its dark stones in a bag of
ten pale ones (twice as many on a slip, none on a natural 20), and then one stone is drawn and put
back. A dark stone makes the sleeper stir, a second wakes it. The first piece owes no draw, so the
question is what to spend it on: the loudest piece is also what makes every later draw worse.

- What is lifted is paid out at once and kept. Waking the sleeper is a fight at elite difficulty, and
  what was still lying there is lost. Leaving is always free.
- One of three shut chests has teeth: no loot, four dark stones, and a bite on a failed roll. A look
  (Investigation, one each) tells, and adds a stone if it fails.
- One tune for the room (Performance) takes three dark stones out, or puts one in.
- A hero carries two pieces, so the best thief cannot do it all.
- The sleeper's prize is gear one rarity step up. Leave with it and the party is marked.

**Marks**: what the dungeon remembers. At most three, saved with the run and shown on the map.
*Hunted* comes due two floors on: the sleeper is in the first fight from there, which is of elite
difficulty if it would have been an ordinary one. Killing the sleeper in its own room leaves no mark.

The simulated player lifts what is in plain sight while the odds of a stir are 35% or less and never
touches the prize. Over 400 runs it wins 58%, against 60% before.

**How hard a board's rolls are.** Easy in the first act and medium after it, never hard: the boards
get harder by act on their own, and are laid out for rolls made about 55% of the time. Over 100
simulated runs the best hero for a job makes it about 80, 61 and 55% of the time by act; with hard
rolls the last act was 39%, and as low as 7% for the talking ones. Forcing the way past a board still
meets the act's own difficulty.

## 20. Rest rooms (2026-12)

**The Long Watch** (`rooms/camp.ts`, on the puzzle rooms' board). The night is three watches: dusk,
midnight, before dawn. Everybody sleeps through a watch unless they are given a job in it.

- **Sleep is the price.** Two watches asleep are a long rest. One mends to half, refreshes what a
  short rest does, and brings no spell slots back. None is a level of Exhaustion.
  Hit points come back as they sleep, so the fallen are up by midnight and can take a turn.
- **Eyes in the dark** start 3 paces off and come closer each watch. At the camp, they
  attack: whoever is asleep is ten slower to act, and everyone has mended only as far as they slept.
  Win, and the party sleeps through what is left of the night, and dawn pays.
- **The fire** burns low, steady or high, for 0, 1 or 2 logs a watch, out of five. It can be changed
  at any time, by anybody.

| Paces closer | Low | Steady | High |
|---|---|---|---|
| Beasts | 2 | 1 | 0 |
| Raiders | 0 | 1 | 2 |

- One more if nobody is awake, and one more for a racket. Keeping watch (Perception) tells which they
  are; so does seeing how they take a low fire or a high one. What each fire would bring is always
  shown.

| Job | Roll | Logs | At dawn |
|---|---|---|---|
| Keep watch | Perception | none | nothing: it is what keeps the camp safe |
| Gather wood | Athletics | brings 2 | a failure brings 1, and makes a racket |
| Cook | Survival | 2 | temporary hit points: 3 and one a level, half on a failure |
| Brew | Nature | 2 | a good consumable, or a plain Potion of Healing |
| Tell a tale | Performance | 1 | Inspiration for everyone, or nothing |
| Pray (when cursed) | Religion | 1 | lifts one curse, or nothing |
| Size up the stranger | Insight | none | says at once who they are |
| Let them keep watch | no roll | 1 | all the heroes can sleep that watch |

- The jobs are as hard for the party's level in the last act as in the first.
- Each job is done once a night, but for keeping watch. Cooking, brewing, tales and prayers need a
  fire that is not low.
- Half of all camps have a stranger. A pilgrim leaves +1 Favor, a mapmaker a sketch of the next
  floors, and a thief takes 15% of the gold, unless a hero was up in the same watch: then they drop
  their bag.
- Breaking camp is always open, and gives nothing at all. The camp is saved with the run.

## 21. Shops (2026-12)

**The Goblin Market** (`rooms/market.ts`, on the puzzle rooms' board): a plain shop, and a contest
beside it.

- **The counter** buys and sells at any time, with no rolls and no turns used. It sells what shops
  always have, and pays half of what a thing is worth. The shopkeeper has 150 gp to spend, and 50 more
  a level. Each rarity is worth ten times the last, so without that limit one spare rare item would buy
  out every shop in the run.
- **Three stalls** each have one piece of gear, for four bells. Each hero has one turn a bell there.
- **The rival** needs two bells to get to a stall, and buys what is on it. Where they are going, and
  what they like, is always shown.
- **The watchman** looks at one stall a bell, and which is next is shown too.

| At the stalls | Roll | What comes of it |
|---|---|---|
| Buy it | none | at its price |
| Trade | none | the keeper takes one sort of thing at its full worth, and gives no change |
| Haggle | Persuasion | a quarter off, or 15% more. Once for each thing |
| Steal it | Sleight of Hand, 5 harder | free. Caught, and the stalls shut and a hunter comes in two floors. One try, and never under the lantern |
| Keep the rival talking | Deception | they lose a bell, or take no notice |
| Offer the rival something | none | they pay three quarters of its worth, and lose a bell |

- A masterwork is worth a quarter more, and each flaw takes 15% off. Plain gear fetches 5 gp, and plain
  gear in use is not offered. Keys are not for sale.
- The market is saved with the run. The Fate Token changes what is at the counter, not the stalls.
