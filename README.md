# grimtable

A faithful 5e SRD **party dungeon roguelike**. You build and control a party of four
adventurers, descend a fifteen-floor dungeon of encounters built to real DMG XP budgets, and try
to survive to the boss. Real 5e rules: advantage/disadvantage, saving throws, spell slots,
concentration, death saves, the twelve SRD classes to level 20. Hybrid leveling: a milestone
level per floor, plus extra levels earned from banked encounter/event XP (capped at 20).

Built on a rules engine vendored from the sibling project [`dnd_mcp`](../dnd_mcp)
(`character` + `dice` + `encounter`), a bundled SRD data set, and a spellcasting layer built on
top. React 19 + Vite, deployed to GitHub Pages.

## Status

Early build. See `~/.claude/plans/structured-imagining-feather.md` for the phased plan.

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
