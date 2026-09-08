---
date: 2026-09-07
topic: run-screen-keybind-overlays
---

# Run-screen keybind registry + overlay panels — Map (M) first

## Summary

Introduce a central keybinding registry for the run screen and a reusable overlay-panel shell,
then move the dungeon descent map into an `m`-key overlay as the first consumer. The fixed
right-hand map column is removed and the run screen reclaims that width. Inventory (`i`) and
Character Sheet (`c`) are planned next consumers of the same registry and shell; this pass builds
only the Map panel.

---

## Problem Frame

The descent map (`MapView` + `MapLegend` in `src/ui/screens/RunScreen.tsx`) occupies a fixed
third column of the run screen — a 210–260px `<aside>` in the 3-column grid. During combat that
column competes with the battlemap, party panel, and action tray for horizontal space while being
the least time-critical of the four. On narrow layouts (`useIsNarrow()`, `max-width: 720px`) the
grid collapses to one scrolling column and the map falls far below the fold — effectively
unreachable mid-fight.

Keyboard access to secondary panels is also unmanaged. The only keydown handling today is a local
`window` listener inside `CombatView` that binds `Escape` to cancel a pending move/target aim.
Adding `m` for the map, and later `i` and `c`, with ad-hoc listeners would produce colliding
`Escape` semantics and scattered shortcut definitions with no single source of truth for what the
keys are or whether they should fire while the player is typing.

---

## Key Decisions

- **Registry first, not a one-off modal.** Because Inventory and Character Sheet are planned
  next, this pass builds the shared keybinding registry and the reusable overlay-panel shell up
  front. The Map panel is consumer #1 and proves the pattern.
- **Centered overlay, not a full-screen takeover.** `m` opens a large centered panel over a
  dimmed backdrop with the run screen still visible around the edges. The player can cross-check
  the board against the map. Accepts a smaller map than a full-viewport takeover would allow.
- **Map is modal-only; the column is removed for good.** No persistent minimap, no dockable
  sidebar. Full space reclaim.
- **An open overlay owns `Escape`.** While any registry overlay is open, `Escape` closes the
  topmost overlay and does not propagate. `CombatView`'s move/aim-cancel only sees `Escape` when
  no overlay is open.
- **Bindings are static declarations.** The registry maps a key to an action with a
  human-readable label. No user remapping in this pass; the label is the single source the
  topbar affordance (and a future help view) reads from.
- **Overlays are visual only.** Combat is turn-based and exploration is not real-time, so opening
  a panel changes nothing about game state underneath — no pause, no turn consumed.

---

## Requirements

### Keybinding registry

- R1. A single registry declares run-screen key bindings as `{ key, action, label }`, with one
  global keydown listener driving them. No component binds its own `window` keydown for a
  registered shortcut.
- R2. A registered shortcut does not fire while a text input or textarea (or contenteditable) has
  focus — typing an answer into a puzzle, a note, or any future field never triggers a panel.
- R3. The registry resolves `Escape` by precedence: if one or more overlays are open, `Escape`
  closes the topmost and stops; otherwise `Escape` is left for whatever else handles it (today,
  `CombatView`'s move/aim cancel).
- R4. Each binding's `label` is readable by other UI (the topbar affordance now; a shortcuts/help
  surface later) so shortcut names are defined once.
- R5. The registry is active whenever the run screen is mounted, across every run phase (combat,
  exploration, shop, event, puzzle, and the rest).

### Overlay-panel shell

- R6. A reusable overlay-panel component renders centered content over a dimmed backdrop, with
  the run screen visible behind it.
- R7. The shell traps focus while open, moves focus into the panel on open, and returns focus to
  the element that opened it on close. It exposes the panel as a modal dialog to assistive tech.
- R8. The shell closes on its bound key, on `Escape` (via R3), and on a backdrop click.
- R9. Multiple overlays may exist as a concept (for future panels), but only one is open at a
  time in this pass — opening a second closes the first, or the registry simply routes each key
  to its own panel with last-open-wins. Planning picks the mechanism; the behavior is "one panel
  visible at a time."

### Map panel (first consumer)

- R10. `m` toggles the map panel open and closed. The panel renders `MapView` and `MapLegend`
  at a larger scale than the old column allowed.
- R11. A "Map (M)" entry in the topbar masthead meta row (alongside Floor / rooms / XP / Dread)
  opens the panel on click and shows the shortcut key. It is the discoverability cue and the
  mouse path.
- R12. The map panel is available in every run phase (R5) — it is not gated to combat or
  exploration.

### Layout and responsive

- R13. The fixed right-hand map column is removed from the run-screen grid; the grid becomes two
  columns (party + main content) and that content reclaims the freed width.
- R14. On narrow layouts the map is not rendered inline anywhere; the same `m` / topbar affordance
  opens the same centered overlay (near-full-width with margins at that size).

---

## Key Flows

- F1. Open the map during combat
  - **Trigger:** the player's turn, `m` pressed (or "Map (M)" clicked).
  - **Steps:** the map panel opens centered over a dimmed backdrop → the board and party stay
    visible behind it → the player reads the descent graph → `m`, `Escape`, or a backdrop click
    closes it → focus returns to the topbar affordance → the turn is exactly where it was.
  - **Covers:** R6, R7, R8, R10, R11.

- F2. `Escape` while the map is open mid-aim
  - **Trigger:** the player has started a move/target aim in `CombatView`, then opens the map,
    then presses `Escape`.
  - **Steps:** `Escape` closes the map panel only → the pending aim is untouched → a second
    `Escape` (no overlay open) reaches `CombatView` and cancels the aim.
  - **Covers:** R3.

- F3. Typing does not trigger a panel
  - **Trigger:** the player focuses a text field (e.g. a puzzle riddle answer) and types a word
    containing `m`, `i`, or `c`.
  - **Steps:** each keystroke goes to the field → no panel opens.
  - **Covers:** R2.

---

## Acceptance Examples

- AE1. **Covers R3.** During a combat move-aim, `m` then `Escape` leaves the aim active and closes
  the map; the next `Escape` cancels the aim.
- AE2. **Covers R2.** With a puzzle answer field focused, typing "climb" does not open any panel;
  blurring the field and pressing `c` opens the (future) character panel or, in this pass, does
  nothing.
- AE3. **Covers R8.** Clicking the dimmed area outside the map panel closes it.
- AE4. **Covers R7.** Opening the panel moves keyboard focus inside it; Tab cycles within the
  panel and does not reach the run screen behind; closing returns focus to "Map (M)".
- AE5. **Covers R13, R14.** At desktop width the run screen shows two columns and no map column;
  at ≤720px the single scrolling column contains no map, and `m` still opens the overlay.
- AE6. **Covers R10.** Pressing `m` while the map panel is open closes it.

---

## Success Criteria

- The run screen has no always-on map surface; the reclaimed width goes to party + main content
  at every viewport size.
- A player can open, read, and dismiss the map without losing combat aim state or advancing the
  turn.
- Adding the Inventory and Character Sheet panels later requires only a new registry binding and
  a new panel body — no change to the registry's `Escape`/typing/focus handling or the overlay
  shell.
- Shortcut keys and their labels are defined in exactly one place.

---

## Scope Boundaries

### Deferred for later

- The Inventory (`i`) and Character Sheet (`c`) panels themselves — separate features that wire
  into this registry and shell. This pass must not preclude them but does not build or stub them.
- A shortcuts / help overlay (e.g. `?`) that lists all registered bindings.
- User-remappable keybindings.
- Any per-panel open/close animation beyond a simple fade — a polish call for planning.

### Outside this feature's scope

- Changes to what `MapView` / `MapLegend` compute or render — they display as-is, only larger.
- A general modal/dialog system beyond the run screen (party creation, end screen, etc. keep
  their current markup).
- Touch-specific gestures (swipe-to-open, bottom sheet). The topbar entry is tappable and the
  overlay works on touch; nothing more.

---

## Dependencies / Assumptions

- `MapView` and `MapLegend` already scale to their container width, so they drop into a larger
  centered panel unchanged. Verified in `src/ui/screens/RunScreen.tsx`.
- The only existing run-screen keydown handler is `CombatView`'s local `window` listener for
  `Escape`; it is the one handler R3's precedence must coordinate with. Verified in
  `src/ui/screens/RunScreen.tsx`.
- No modal/portal/focus-trap component exists in the codebase today; the overlay shell is net
  new. Verified.
- `useMediaQuery` / `useIsNarrow` (`src/ui/hooks/useMediaQuery.ts`) is the existing responsive
  hook; the layout change reuses it.
- The topbar masthead meta row already wraps on narrow, so adding a "Map (M)" entry is safe.

---

## Outstanding Questions

### Deferred to planning

- Registry surface: a hook, a context provider, or a module singleton — and how a panel
  registers/unregisters its binding and open state.
- Focus-trap implementation: hand-rolled vs a tiny dependency; whether to use the native
  `<dialog>` element or a portal + manual trap.
- Exact panel sizing (max-width / max-height / viewport insets) and whether the map gets a
  larger internal scale or just more room.
- Where "Map (M)" sits in the masthead order, and its exact visual treatment (button vs text
  entry with a key badge).
- Whether opening a panel should also close any transient combat sub-state (e.g. a half-picked
  action tray) or leave it exactly as-is (F1 assumes leave-as-is).

---

## Sources / Research

- `src/ui/screens/RunScreen.tsx` — the 3-column grid (`S.grid`, ~L138–249, template
  `minmax(250px,300px) minmax(0,1fr) minmax(210px,260px)`), `MapView()` (~L2774) and
  `MapLegend()` (~L2936), the masthead meta row (~L111–135), and `CombatView`'s local `Escape`
  keydown handler (~L692–703).
- `src/ui/hooks/useMediaQuery.ts` — `useIsNarrow` at `max-width: 720px`.
- `docs/ideation/2026-09-07-map-modal-and-access-ideation.html` — origin ideation; survivor #1
  (centered overlay, column removed) is the chosen shape, survivor #2 (retained minimap) was
  weighed and rejected here.
- `docs/positioning.md` — grim / terse voice; the overlay and topbar entry should stay plain.
- Visual probe: `/tmp/compound-engineering/ce-brainstorm-visual/map-modal-1189/screens/001-map-modal-layout.html`
  (disposable) — layout options A/B/C; the user chose A.
