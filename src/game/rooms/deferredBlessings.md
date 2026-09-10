# Deferred Blessings — Phase B backlog

Phase B ships the **cheap** Blessing set: 18 blessings (3 per god) that map to a synthetic PC
`Trait`, a `RunModifiers` field, or the one new start-of-combat `CombatSession` hook. See
`blessings.ts` and `pantheon.ts`.

The blessings below are part of the design (`docs/core-gameplay-design.md` §5.2) but each needs a
subsystem that doesn't exist yet — a bespoke per-combat `featureState` hook, a new `Character`
field, or a room feature from a later phase. Companion to `deferredMechanics.md`.

## The Warlord
- **Crit range 19–20 for one PC** — needs a per-combatant crit-range override on the attacker
  side of `resolveAttack` (today only Champion's `featureState.critRange` is read).
- **First hit each combat deals +2d6** — needs per-combat "has this PC landed a hit yet" state on
  `CombatSession` plus a damage rider.
- **Bloodied → +damage** — needs an attacker-HP-fraction check in the PC damage path.

## The Veiled Lady
- **Enemy first attack each fight rolls at disadvantage** — needs a `CombatSession`
  `hasAttacked: Set<string>` and a disadvantage inject in `runMonsterTurn` (the adv/dis plumbing
  exists; the per-combat state does not).
- **One free shop reroll per shop** — needs a shop-reroll action (Phase E) and per-shop state.

## The Dawnfather
- **Downed PCs auto-stabilize once per floor** — needs per-floor state + a hook in the death-save
  path.
- **+25% healing received** — needs a `healingReceivedMultiplier` field on `Character` applied in
  `heal()` (the single choke point) plus serialization.

## The Deep Mother
- **Regenerate N HP per round while above 0** — needs a per-round combat hook (start/end of the
  party's turn).

## The Stormcaller
- **Casters: +1 spell save DC** — needs a spell-DC hook in `resolveSpell` keyed to a run flag.
- **Martials: free extra band-step (near→melee)** — needs `TurnState.bandStepsLeft` seeded higher
  from a run flag.
- **Attackers that hit you take 1d8 lightning** — the *mechanism* is now wired: a budget-exempt
  `lightning-retaliation` reaction (`game/combat/reactions.ts`), gated on
  `RunModifiers.meleeRetaliationLightning` → `CombatOptions.reactionAuras`. Not yet slotted into
  the Stormcaller catalogue — the god has its full 1-greater/2-lesser complement, so shipping it
  means displacing an existing Stormcaller blessing (a product call for a follow-up).

## The Keeper of Doors
- **Reveal all room types 2 floors ahead** — no-op today (the descent map already shows every
  room kind); needs map fog-of-war first.
- **Open one locked door per floor free** — needs the locked-door edge system (Phase E
  navigation).
- **Puzzle DCs −2** — `RunModifiers.checkDcDelta` already exists and is wired into god trials;
  extend the same delta into puzzle rooms when Phase D lands.
