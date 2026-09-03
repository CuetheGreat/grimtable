# grimtable

**If you know 5e, you already know how to play.**

A faithful 5e-SRD party roguelike. Draft four adventurers, take a seed, descend.

Grimtable is a run-based party roguelike built on the 5e System Reference Document. You build a
party of four — real classes, real spell slots, real death saves — and descend a fifteen-floor
dungeon of encounters cut to genuine XP budgets. Advantage, concentration, saving throws, the
twelve SRD classes to level 20. Hybrid leveling: a milestone level per floor, plus extra levels
earned from banked encounter/event XP (capped at 20). Every run is a seed you can share.

Four souls. Fifteen floors. One way down.

Built on a rules engine vendored from the sibling project [`dnd_mcp`](../dnd_mcp)
(`character` + `dice` + `encounter`), a bundled SRD data set, and a spellcasting layer built on
top. React 19 + Vite, deployed to GitHub Pages.

## Status

Early build. See `docs/core-gameplay-design.md` for the room/reward/navigation design and its
per-phase "Shipped in…" notes; `docs/positioning.md` for the locked marketing language.

- **Phase 0 — done:** project skeleton, engine vendor (`src/engine/`), seeded RNG wired to the
  dice, 337 tests green.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on :3000 |
| `npm run build` | production build to `dist/` (runs the SRD/monster index generators first) |
| `npm run test` | Vitest (watch) |
| `npm run test:run` | Vitest once |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | oxlint |
| `npm run format` | prettier |

## Layout

```
src/engine/   rules core, vendored from dnd_mcp (dice, character, encounter, srd2024 parsers)
src/data/     async SRD data loader + bundled JSON access, spell parser/effects  (later phases)
src/game/     roguelike systems: rng, dungeon, combat, loot, progression, state, save, meta
src/ui/       React — renders game state, dispatches actions
public/srd2024/  bundled SRD class/species/spell/... JSON + generated index.json  (Phase 1)
public/srd/monsters/  2014 SRD monster stat blocks + index.json                   (Phase 1)
```
