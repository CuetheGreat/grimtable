---
title: "feat: Run-screen keybind registry + overlay panels — Map (M) first"
date: 2026-09-08
type: feat
status: ready
origin: docs/brainstorms/2026-09-07-run-screen-keybind-overlays-requirements.md
depth: standard
---

# feat: Run-screen keybind registry + overlay panels — Map (M) first

## Summary

Add a central keybinding registry for the run screen and a reusable centered overlay-panel
shell, then move the dungeon descent map into an `m`-key overlay as the first consumer. The
fixed right-hand map column is removed and the run screen's grid goes from three columns to
two. The registry owns one `window` keydown listener, suppresses shortcuts while a text field
is focused, and resolves `Escape` by precedence (an open overlay closes first; only then does
`CombatView`'s move/aim-cancel see it). Inventory (`i`) and Character Sheet (`c`) are named
future consumers — the registry and shell are built so they wire in with just a new binding and
a new panel body; this pass builds only the Map panel.

---

## Problem Frame

`MapView` + `MapLegend` sit in a fixed 210–260px `<aside>` — the third slot of the run screen's
`S.grid` (`minmax(250px,300px) minmax(0,1fr) minmax(210px,260px)`). During combat that column
competes with the battlemap, party panel, and action tray while being the least time-critical
of the four, and on narrow layouts (`useIsNarrow()`, 720px) the grid collapses to one scrolling
column and the map falls below the fold, unreachable mid-fight.

Keyboard access to secondary panels is also unmanaged. The only run-screen keydown handler is a
local `window` listener inside `CombatView` bound to `Escape` for move/target-aim cancel.
Adding `m` — and later `i` and `c` — with ad-hoc listeners would produce colliding `Escape`
semantics and scattered shortcut definitions with no single source of truth for the keys or for
whether they fire while the player is typing (see origin: Problem Frame).

---

## Key Technical Decisions

### KTD1 — Registry is a React context provider plus a `useKeybind` hook

A `KeybindProvider` wraps the run screen's content. It owns the binding map, the current-overlay
slot (KTD4), and a single `window` keydown listener attached from its own effect. Components
call `useKeybind({ key, action, label })`, which registers on mount and unregisters on cleanup,
so stale bindings never accumulate and test isolation is automatic (the provider resets when a
test unmounts it). `useKeybind` stores the latest `action` and `label` in a ref updated every
render, and the register/unregister effect keys **only on `key`** — so a caller whose action
closes over state without `useCallback` never causes register churn, and the "prove the pattern"
consumers stay footgun-free (`i` / `c` reuse the hook as-is).

*Rejected:* a module singleton with a reference-counted listener and a `resetKeybinds()` test
helper. It matches the repo's `resetRNG()` / `resetDiceRng()` convention but carries the
ref-counting and reset helper as extra moving parts, and a UI-lifecycle concern (bindings owned
by mounted components) is a natural fit for context (see origin: Outstanding Questions —
"Registry surface").

### KTD2 — Overlay shell is `createPortal` + a hand-rolled focus trap, not native `<dialog>`

`OverlayPanel` portals its content to `document.body`, renders a dimmed backdrop plus a centered
panel, and manages focus itself: focus the first focusable element (or the panel) on open, trap
Tab within the panel, restore focus to the previously-focused element on close. It sets
`role="dialog"` and `aria-modal="true"`.

*Rejected:* the native `<dialog>` element with `showModal()`. The repo styles everything with
inline `style` objects (`::backdrop` is a CSS pseudo-element, awkward here), jsdom does not
implement `showModal()` / `close()` (component tests would need a polyfill), and `Escape`
handling is already owned by the registry per KTD3 — so `<dialog>`'s built-ins are redundant
here while its test friction is real (see origin: Outstanding Questions — "Focus-trap
implementation").

### KTD3 — An open overlay owns `Escape`; the `CombatView` guard is the load-bearing coordination

The provider's keydown listener resolves `Escape` first: if an overlay is open, it calls that
overlay's `onClose` and `preventDefault()`s (suppresses the browser default), then returns
before dispatching any letter binding.

**`CombatView`'s own `Escape` `window` listener is not suppressed by this.** Two listeners on
the same `window` both fire on every `Escape`; `stopPropagation()` only stops *other targets*,
not a sibling listener on the same target. So the mechanism that keeps a consumed `Escape` from
*also* cancelling a pending move/aim is a single guard: `CombatView`'s `onKey` reads
`overlayOpenRef.current` at call time and returns early when an overlay is open. This ref is
read live (no closure capture, no dependency-array entry, no re-render), which is why it — not a
context value — is the chosen form: a context value read inside the `[pending, moving]`-keyed
effect would be stale exactly in flow F2 (aim started, *then* map opened, `pending`/`moving`
unchanged so the effect never re-ran). U2's tests exercise the guard as the sole mechanism, not
a redundancy (see origin: R3, F2).

*Considered:* migrating `CombatView`'s `Escape` into a `useKeybind` registration so the registry
owns the only `window` keydown listener (fully satisfying R1). Deferred — it entangles this pass
with `CombatView`'s aim/move state machine, which the tactical-overlay work just stabilised; the
ref guard is the smaller change. Noted as follow-up.

### KTD4 — One panel open at a time via a single current-overlay slot

The provider holds `openOverlay: { id, onClose } | null`, not a stack. `OverlayPanel` calls
`setOverlay({ id, onClose })` on open and `clearOverlay()` on close; opening a second panel
overwrites the slot (its `OverlayPanel` renders, the previous one's `open` prop goes false and
it unmounts). `overlayOpenRef.current` mirrors `openOverlay !== null` for KTD3. This satisfies
R3 / R8 / R9 ("one panel visible at a time") with no stack machinery. With only the Map panel
this pass, the slot never holds more than one thing anyway. Whether `i` / `c` *replace* the map
or *layer over* it (Escape returning to the map) is a UX decision that belongs with those
designs — this plan does not pre-decide it; it just leaves the slot promotable to a stack when a
genuine second concurrent panel exists (see origin: R9).

### KTD5 — Bindings are static; the `label` is the single source of truth; the masthead button routes through the registry

`useKeybind` takes a human-readable `label` (`"Map"`). The "Map (M)" masthead entry reads the
`label` and `key` from the registry (never a second copy), **invokes the `m` binding's
registered `action`** on click (so the button and the key are one code path — clicking while
open toggles closed, matching AE6), and reads `openOverlay?.id === 'map'` from the registry for
its `aria-pressed` and pressed-styling. A future shortcuts/help surface reads the same registry.
No user remapping in this pass (see origin: Key Decisions — "Bindings are static").

### KTD6 — Overlays are visual only

Opening a panel does not pause, advance the turn, or touch any transient combat sub-state (a
half-picked action tray, an active move-mode). `CombatView` keeps its state exactly as-is while
a panel is open and after it closes (see origin: F1, and Outstanding Questions — "Whether
opening a panel should also close any transient combat sub-state" resolved to leave-as-is).

---

## High-Level Technical Design

### Keydown resolution in the registry listener

```mermaid
flowchart TD
  K[window keydown] --> ESC{key is Escape AND an overlay is open?}
  ESC -- yes --> C[openOverlay.onClose; preventDefault; return<br/>note: does NOT stop CombatView's sibling window listener —<br/>its overlayOpenRef guard is what prevents double-handling]
  ESC -- no --> T{target is input / textarea / select / contenteditable?}
  T -- yes --> P[ignore — let it type]
  T -- no --> M{a Ctrl / Meta / Alt modifier is held?}
  M -- yes --> P2[ignore — a modifier chord is not a shortcut]
  M -- no --> B{key matches a registered binding?}
  B -- yes --> A[run that binding's action]
  B -- no --> F[do nothing — pass through]
```

Escape is checked **before** the typing-suppression branch so it always resolves through the
precedence rule — a text field focused *inside* the panel must not swallow the Escape that
closes the panel. Letter shortcuts stay suppressed while typing.

### Component relationships

```mermaid
flowchart LR
  RS[RunScreen] --> KP[KeybindProvider<br/>bindings map · openOverlay slot · overlayOpenRef · one window listener]
  KP --> UK[useKeybind key/action/label]
  UK --> MP[MapPanel]
  MP --> OP[OverlayPanel<br/>createPortal · backdrop+scroll-lock · focus trap · aria-modal]
  OP --> MV[MapView + MapLegend]
  KP --> MB["Masthead 'Map (M)' button<br/>reads label+key · invokes the m binding's action · aria-pressed from openOverlay"]
  KP -. overlayOpenRef.current .-> CV[CombatView Escape onKey<br/>reads the ref live; early-returns while a panel is open]
```

---

## Implementation Units

### U1. `KeybindProvider` + `useKeybind` hook

**Goal:** A context provider that owns a single `window` keydown listener and a binding
registry, plus a `useKeybind({ key, action, label })` hook that registers on mount and
unregisters on cleanup. Mounted in `RunScreen` with no consumers yet (idle listener, harmless).

**Requirements:** R1, R2, R4, R5. See KTD1, KTD5.

**Dependencies:** none.

**Files:**
- `src/ui/keybinds/KeybindProvider.tsx` — new: the context, provider, and `useKeybind` hook
  (co-located; split later only if it grows).
- `src/ui/screens/RunScreen.tsx` — wrap the run-screen return in `<KeybindProvider>`.
- `tests/ui/keybinds.test.tsx` — new (`.tsx` — scenarios mount components / an `<input>`).

**Approach:**
- Context value: `register(binding) -> unregister`, `bindings` (for label reads); the
  current-overlay API (`setOverlay` / `clearOverlay` / `openOverlay`) is added in U2.
- One `useEffect` in the provider attaches `window.addEventListener('keydown', ...)` and returns
  the removal. Bindings live in a `useRef`'d `Map<string, { actionRef, labelRef }>` so the
  listener closure always sees the current set without re-subscribing.
- `useKeybind` stores the current `action` and `label` in a `useRef` updated on every render;
  its `useEffect` registers `{ key, actionRef, labelRef }` and keys **only on `key`** (cleanup
  unregisters). No `useCallback` contract on callers — see KTD1.
- Escape is checked before typing-suppression (see HLD). For non-Escape keys: if
  `document.activeElement` is an `<input>`, `<textarea>`, `<select>`, or `isContentEditable`,
  return (R2); if a Ctrl/Meta/Alt modifier is held, return.
- Key matching is case-insensitive on `e.key` for letter shortcuts.
- Collision policy: plain last-registration-wins (the `Map` overwrites any prior binding for its
  key). A dev-only collision `console.warn` is deferred (see Scope Boundaries).

**Patterns to follow:** `src/ui/context/GameContext.tsx` for the provider + `useX()` +
"must be used within" throw shape; `src/ui/hooks/useMediaQuery.ts` for the add/remove-listener
effect shape.

**Test scenarios:**
- Covers F3 / AE2. With a mounted `<input>` focused (`document.activeElement`), dispatching a
  `keydown` for a registered letter key does **not** call its action; blurring and
  re-dispatching does.
- A `<select>` focused also suppresses a letter shortcut.
- A registered `{ key: 'm', action }` fires `action` once per `keydown` of `m` / `M`.
- Ctrl+`m` / Meta+`m` does not fire the binding.
- An action that is a fresh closure every render (no `useCallback`) still fires and does **not**
  cause the binding to unregister/re-register (spy `register`/`unregister` call counts across
  re-renders).
- Unmounting the component that called `useKeybind` unregisters — a later `keydown` does not
  call the stale action.
- Two components register the same key: the second registration wins; the first's action no
  longer fires (last-registration-wins asserted concretely).
- `bindings` exposes the `label` and `key` for a registered shortcut (single-source read).
- The provider attaches exactly one `window` keydown listener regardless of binding count, and
  removes it on unmount (spy on `add/removeEventListener`).

**Verification:** `keybinds.test.tsx` green; `RunScreen` still renders (provider wrap is inert
with no consumers); `tsc --noEmit` + lint clean.

---

### U2. Current-overlay slot + `Escape` precedence

**Goal:** The provider holds one `openOverlay: { id, onClose } | null` slot and an
`overlayOpenRef` mirroring it; its keydown listener resolves `Escape` first — an open overlay
closes and stops. `CombatView`'s local `Escape` handler reads `overlayOpenRef.current` live and
early-returns while an overlay is open.

**Requirements:** R3, R9; F2; AE1. See KTD3, KTD4.

**Dependencies:** U1.

**Files:**
- `src/ui/keybinds/KeybindProvider.tsx` — add `setOverlay({ id, onClose })` / `clearOverlay()` /
  `openOverlay` state, an `overlayOpenRef` updated alongside, and the `Escape`-first branch in
  the listener.
- `src/ui/screens/RunScreen.tsx` — `CombatView`'s existing `Escape` `useEffect` reads
  `overlayOpenRef.current` (via a `useKeybindOverlayRef()` hook or the context) inside `onKey`
  and returns early when set.
- `tests/ui/keybinds.test.tsx` — extend.

**Approach:**
- Slot: `openOverlay: { id, onClose } | null`. `OverlayPanel` (U3) calls `setOverlay` on open
  and `clearOverlay` on close; a second `setOverlay` overwrites (KTD4).
- `overlayOpenRef` is a `useRef<boolean>` written on every `setOverlay` / `clearOverlay` so a
  live read (`.current`) is always current without a re-render or a dependency-array entry.
- Listener `Escape` branch: if `openOverlay` is set, call its `onClose`, `e.preventDefault()`,
  and return before typing-suppression and binding dispatch. If not set, do nothing — the event
  reaches `CombatView`'s own `window` listener and browser defaults (R3's "left for whatever
  else handles it").
- `CombatView` coordination: `stopPropagation()` on a `window` listener does **not** stop a
  sibling `window` listener — `CombatView`'s `onKey` fires on every `Escape` regardless. So the
  guard is the mechanism: `onKey` starts with `if (overlayOpenRef.current) return;`, read live
  so it is never stale (KTD3). Without the ref (e.g. a context value in the `[pending, moving]`
  effect) F2 fails when the aim starts *before* the map opens.

**Patterns to follow:** the U1 listener; `CombatView`'s current `Escape` `useEffect` in
`src/ui/screens/RunScreen.tsx` (guard-clause style).

**Test scenarios:**
- Covers R3 / AE1. `setOverlay` a fake entry; dispatch `Escape` → its `onClose` runs and no
  registered letter binding fires. `clearOverlay`; dispatch `Escape` again → `onClose` is not
  called and the event is not consumed (a spy on a downstream `window` `keydown` listener still
  sees it).
- Covers R9 / KTD4. `setOverlay` A, then `setOverlay` B → `openOverlay.id === 'B'`; `Escape`
  runs B's `onClose`; A's `onClose` was never invoked by the slot (A's own panel unmounts on
  its `open` prop going false).
- `overlayOpenRef.current` is `false` with `openOverlay === null`, `true` when set, back to
  `false` after `clearOverlay`.
- Covers F2. With an overlay open, an `Escape` reaching `CombatView`'s `onKey` does not clear
  `moving` / `pending`; with no overlay it does (existing behavior preserved). Exercise the
  ordering "aim started, THEN overlay set, THEN Escape" specifically — the guard reads live so
  it sees the open overlay even though the `[pending, moving]` effect never re-ran.

**Verification:** `keybinds.test.tsx` green; the tactical-overlay tests
(`tests/ui/tacticalOverlay.test.ts`) and `tests/game/gsmCombatView.test.ts` still pass;
`tsc --noEmit` + lint clean.

---

### U3. `OverlayPanel` shell — portal, backdrop, focus trap

**Goal:** A reusable component that renders centered content over a dimmed backdrop via a
portal, traps focus while open, restores focus on close, exposes itself as a modal dialog to
assistive tech, and closes on `Escape` (through U2), a backdrop click, or its own close control.

**Requirements:** R6, R7, R8; F1; AE3, AE4. See KTD2, KTD4.

**Dependencies:** U2.

**Execution note:** U3/U4/U5 add the **first component-render tests in the repo**. Before U3's
component work, stand up the render-test harness: confirm the `vitest` jsdom env + RTL are
wired (they are — `vitest.config.ts`, `@testing-library/react` v16), add an `afterEach(cleanup)`
convention for `tests/ui/*.test.tsx`, and verify a portal mounted into `document.body` is torn
down between tests. Record in the test file a short comment listing what jsdom **cannot** verify
here: real sequential Tab navigation (jsdom does not implement it — the trap is testable only by
asserting `trapTab`'s explicit `.focus()` targets), CSS-visibility filtering, and pointer
hit-testing geometry. Those move to the manual browser pass.

**Files:**
- `src/ui/keybinds/OverlayPanel.tsx` — new: the portal + backdrop + panel + focus trap + a
  labelled close button + body scroll-lock.
- `src/ui/keybinds/focusTrap.ts` — new: a small pure helper — `focusableWithin(container) ->
  HTMLElement[]` (attribute-based, no layout), and a `trapTab(container, event)` that cycles
  Tab / Shift-Tab.
- `tests/ui/focusTrap.test.ts` — new (pure helper).
- `tests/ui/overlayPanel.test.tsx` — new (portal render).

**Approach:**
- Props: `open`, `onClose`, `id` (for the overlay slot), `title` (visible heading +
  `aria-labelledby`), `children`.
- `createPortal(<div backdrop>…</div>, document.body)` rendered only while `open`. The backdrop
  and panel carry an explicit `zIndex` above the run screen's `z1`–`z5` layers (`PointerAim`,
  combat overlays) — a named constant, e.g. `Z.overlay = 50`.
- On open: capture `document.activeElement` as `previouslyFocused`; move focus to the panel's
  first focusable element, or the panel container (`tabIndex={-1}`) if none. Lock background
  scroll — `document.body.style.overflow = 'hidden'`, restored on close. The backdrop swallows
  `wheel` / `touchmove` whose `target` is outside the panel (so a scroll gesture over the dim
  area does not move the run screen — matters most on narrow, where the whole screen is one
  scroll column).
- On `keydown` within the panel: `Tab` / `Shift+Tab` runs `trapTab` (wrap at the ends). The
  panel does **not** handle `Escape` — the registry listener owns it (U2); this component's
  `onClose` is what the slot's `onClose` points at.
- On close (any path): move focus to the **"Map (M)" masthead button** — passed in as an
  `openerRef` or resolved by a stable selector — never `document.body`. This is deterministic
  and matches AE4 / F1 for both the keyboard-open (`m`) and click-open paths, where
  `previouslyFocused` would otherwise be whatever combat control had focus.
- Close control: a real `<button aria-label="Close map">` (or a visible "Close"), inside the
  focus-trap tab order, rendering a visible focus outline (`:focus-visible` or an explicit
  `outline` in its inline style — the repo suppresses UA outlines). The panel container renders
  a focus outline too while it holds focus.
- Backdrop click (target is the backdrop element, not a descendant) → `onClose`. Panel is
  `role="dialog"` `aria-modal="true"` `aria-labelledby={titleId}`.
- Registers via `setOverlay({ id, onClose })` on open, `clearOverlay()` on close — so `Escape`
  precedence and one-at-a-time (KTD4) work without the caller wiring anything.
- Sizing: a starting spec — panel `max-width: min(920px, 92vw)`, `max-height: 80vh`, centered
  with flexbox, `overflow: auto` on the panel body when content exceeds it; ~16px inset on
  narrow. Exact numbers are polish (Open Questions).
- Transition: an **enter-only** fade (opacity/backdrop). On close the portal unmounts
  immediately — no closing state, no deferred unmount. "Nothing elaborate" (see origin: Scope
  Boundaries).

**Patterns to follow:** `src/ui/screens/RunScreen.tsx` `PointerAim` for an in-app overlay layer
and inline-style conventions; `src/ui/context/GameContext.tsx` for hook usage inside a
component; `src/ui/art/SceneBackdrop.tsx` for a full-bleed `position:absolute; inset:0` layer.

**Test scenarios:**
- `focusTrap`: `focusableWithin` returns tabbable elements in DOM order, skips
  `disabled` / `tabIndex=-1` / `[hidden]` / `aria-hidden`; empty container → `[]`.
- `focusTrap`: `trapTab` given the last focusable + `Tab` calls `.focus()` on the first; given
  the first + `Shift+Tab` calls `.focus()` on the last; with one focusable, both keep it.
- Covers R7 / AE4 (render). Rendering `<OverlayPanel open>` moves `document.activeElement` into
  the panel; `open=false` / unmount moves focus to the "Map (M)" button. (The negative "Tab
  cannot leave the panel" is a manual-only check per the Execution note.)
- Covers R6 (render). The portal mounts under `document.body`; backdrop + panel present; the run
  screen behind is still in the document (not unmounted); `document.body.style.overflow` is
  `'hidden'` while open and restored on close.
- Covers R8 / AE3 (render). A click whose `target` is the backdrop element calls `onClose`; a
  click on a panel child does not. A `wheel` event dispatched on the backdrop does not scroll
  `document.scrollingElement` (assert `scrollTop` unchanged / `preventDefault` called).
- Covers R8. The close `<button>` calls `onClose`, has accessible name "Close map", and is in
  the tab order (`focusableWithin` includes it).
- The panel exposes `role="dialog"`, `aria-modal="true"`, and `aria-labelledby` pointing at the
  title element.
- Opening sets the overlay slot; closing clears it (spy the provider API or assert
  `overlayOpenRef.current`).

**Verification:** `focusTrap.test.ts` + `overlayPanel.test.tsx` green; `tsc --noEmit` + lint
clean; manual keyboard check in the browser — Tab does not escape the panel, Escape closes it,
focus lands on "Map (M)", a scroll gesture over the dim area does not move the board.

---

### U4. Map panel + `m` binding + "Map (M)" masthead entry

**Goal:** A `MapPanel` that renders `MapView` + `MapLegend` inside `OverlayPanel`, bound to `m`
via `useKeybind`, toggled open/closed. A "Map (M)" button in the masthead meta row opens it and
displays the shortcut.

**Requirements:** R10, R11, R12; F1; AE4, AE6. See KTD5, KTD6.

**Dependencies:** U1, U3.

**Files:**
- `src/ui/keybinds/MapPanel.tsx` — new: `MapView` + `MapLegend` in an `OverlayPanel`, plus the
  `m` binding and open/close state.
- `src/ui/screens/RunScreen.tsx` — render `<MapPanel />` inside `KeybindProvider`; add the
  "Map (M)" button to the masthead meta row (after `SoundToggle`).
- `tests/ui/mapPanel.test.tsx` — new.

**Approach:**
- `MapPanel` owns `const [open, setOpen] = useState(false)` and a toggle `const toggle = () =>
  setOpen(o => !o)`. `useKeybind({ key: 'm', label: 'Map', action: toggle })` — `m` toggles
  (AE6). No `useCallback` needed on `toggle` (U1's hook stores the latest action in a ref).
- The masthead button (rendered by `RunScreen`, not `MapPanel`, since it sits in the header):
  reads `label` + `key` from the registry, **invokes the `m` binding's registered `action`** on
  click (one code path with the key — clicking while open toggles closed), and sets
  `aria-pressed` + a pressed inline style from `openOverlay?.id === 'map'`. Renders "Map " + a
  small "M" key badge; plain styling per `docs/positioning.md`. Exact order relative to
  `SoundToggle` / `DreadMeter` is polish (Open Questions).
- `OverlayPanel` gets `id="map"` and, for AE4's focus return, the masthead button's ref (or a
  stable selector) so close-focus lands there.
- `MapView` / `MapLegend` render unchanged inside the panel; the larger box gives them more room
  (they already scale to container width — origin: Dependencies).
- `MapPanel` lives at the `RunScreen` level (not inside `CombatView` or a phase branch), so `m`
  works across every in-run phase — combat, exploration, shop, event, puzzle, etc. (R12). Note:
  the end screen (victory / game_over) is an early return in `RunScreen` *before* the
  `KeybindProvider` wrap, so `m` is correctly inert there; "every run phase" means the in-run
  phases, not the terminal screens.
- No pause / no turn effect (KTD6) — `MapPanel` only sets its own `open` state.

**Patterns to follow:** `SoundToggle` in `src/ui/screens/RunScreen.tsx` for a small masthead
control; `MapView` / `MapLegend` call sites (currently the third `<aside>`).

**Test scenarios:**
- Covers R10 / AE6 (render). `m` opens the panel; `m` again closes it; `MapView` + `MapLegend`
  are in the DOM while open, absent while closed.
- Covers R11 (render). The "Map (M)" masthead button is present, shows the "M" key, has
  `aria-pressed="false"` when closed and `"true"` when open, and **clicking it while the panel
  is open closes it** (same toggle as the key).
- Covers AE4. Opening via the `m` key, then closing (via `m` / Escape / backdrop), moves focus
  to the "Map (M)" button — not to whatever combat control had focus at open time.
- Covers R12. `MapPanel` renders and `m` opens it under a non-combat `snapshot.phase` fixture
  (e.g. `exploration`, `shop`).
- Covers F1 / KTD6. Opening the panel while `CombatView` has a pending action or `moving` state
  does not clear that state; closing the panel leaves it unchanged.
- `m` typed into a focused text field does not open the panel (inherited from U1 — assert once
  here at the integration level).

**Verification:** `mapPanel.test.tsx` green; `tsc --noEmit` + lint clean; manual browser check —
`m` and the masthead button both open/close the map in combat and in an exploration room; the
map reads larger than the old column.

---

### U5. Reclaim the map column

**Goal:** Remove the fixed map `<aside>` from the run-screen grid; the grid becomes two columns
(party + main) and the freed width goes to the main content. Narrow layouts render no inline
map.

**Requirements:** R13, R14; AE5. See origin: Key Decisions — "Map is modal-only".

**Dependencies:** U4 (the map has a home before its column is removed).

**Files:**
- `src/ui/screens/RunScreen.tsx` — delete the third `<aside>` (the one wrapping `<MapView />`
  + `<MapLegend />`, ~L244–253) and its "Descent" heading; change `S.grid`
  `gridTemplateColumns` from three tracks to two (`minmax(250px,300px) minmax(0,1fr)`).
- `src/ui/screens/RunScreen.tsx` styles (`S.grid`, and `S.gridNarrow` if it references the
  third track — it is `1fr`, so likely unchanged).
- `tests/ui/` — a render assertion (existing `runScreenTray.test.ts` or a small new file) that
  no `MapView` renders inline.

**Approach:**
- Pure deletion + a one-line grid-template change. `MapView` / `MapLegend` are no longer
  rendered by `RunScreen` directly — only by `MapPanel` (U4).
- `S.gridNarrow` is `gridTemplateColumns: '1fr'` — collapsing 2 tracks to 1 is unaffected; the
  narrow single column just no longer contains a map section (R14).
- Check for any layout assumptions that depended on three columns (e.g. `S.col` padding, the
  `gt-scroll` class on the removed aside) and clean them up.

**Patterns to follow:** the existing `S.grid` / `S.gridNarrow` / `S.col` objects in
`src/ui/screens/RunScreen.tsx`.

**Test scenarios:**
- Covers R13 / AE5 (render). Mounting `RunScreen` at desktop width renders two grid columns and
  no `MapView` in the tree (the only `MapView` is inside `MapPanel`, which is closed by
  default).
- Covers R14 / AE5. At `≤720px` (`useIsNarrow` true, mockable via `matchMedia`), the single
  scrolling column contains no map section, and `m` still opens the overlay.
- The main content column visibly widens — assert the grid template has two tracks, not three
  (a computed-style or the `S.grid` object shape).

**Verification:** UI tests green; `tsc --noEmit` + lint clean; manual browser check at desktop
and ≤720px — no map column, main content reclaims the width, party/main columns are not
squeezed or misaligned, `m` opens the overlay at both sizes. (No snapshot infra exists; the
grid change is guarded by the structural assertion above plus this manual pass across a combat
room and an exploration room.)

---

## Key Flows

Carried from origin.

- F1 — Open the map during combat. PC's turn → `m` (or "Map (M)" click) → panel opens centered
  over a dimmed backdrop, board + party visible behind → read the graph → `m` / `Escape` /
  backdrop click closes → focus returns to the opener → the turn is exactly where it was.
  Covers R6, R7, R8, R10, R11.
- F2 — `Escape` while the map is open mid-aim. Player has a move/target aim in `CombatView`,
  opens the map, presses `Escape` → the map closes only, the aim is untouched → a second
  `Escape` (no overlay open) reaches `CombatView` and cancels the aim. Covers R3.
- F3 — Typing does not trigger a panel. A text field is focused; typing a word containing `m` /
  `i` / `c` → each keystroke goes to the field, no panel opens. Covers R2.

---

## Acceptance Examples

| ID | Example | Enforced in |
|----|---------|-------------|
| AE1 | During a combat move-aim, `m` then `Escape` leaves the aim active and closes the map; the next `Escape` cancels the aim. | U2 tests |
| AE2 | With a puzzle answer field focused, typing "climb" opens no panel; blurring and pressing `c` does nothing this pass (no `c` binding yet). | U1 tests |
| AE3 | Clicking the dimmed area outside the map panel closes it. | U3 tests |
| AE4 | Opening the panel moves focus inside it; Tab cycles within the panel and does not reach the run screen behind (Tab-out is a manual browser check — jsdom has no sequential focus nav); closing moves focus to the "Map (M)" button. | U3 tests (focus-in, restore) / U4 tests (close focus on the `m`-key path) / manual (Tab-out) |
| AE5 | Desktop width shows two columns and no map column; at ≤720px the single scrolling column contains no map and `m` still opens the overlay. | U5 tests + manual |
| AE6 | Pressing `m` while the map panel is open closes it. | U4 tests |

---

## Success Criteria

- The run screen has no always-on map surface; the reclaimed width goes to party + main content
  at every viewport size.
- A player can open, read, and dismiss the map without losing combat aim state or advancing the
  turn.
- Adding the Inventory / Character Sheet panels later needs only a new `useKeybind` binding and
  a new panel body — no change to the registry's `Escape` / typing / focus handling or the
  `OverlayPanel` shell.
- Shortcut keys and their labels are defined in exactly one place (the `useKeybind` call).

---

## Scope Boundaries

### Deferred for later (from origin)

- The Inventory (`i`) and Character Sheet (`c`) panels — separate features that wire into this
  registry and shell. This pass must not preclude them but does not build or stub them.
- A shortcuts / help overlay (e.g. `?`) listing all registered bindings.
- User-remappable keybindings.
- Any per-panel open/close animation beyond a simple fade.

### Outside this feature's scope (from origin)

- Changes to what `MapView` / `MapLegend` compute or render — displayed as-is, only larger.
- A general modal/dialog system beyond the run screen — party creation, the end screen, etc.
  keep their current markup.
- Touch-specific gestures (swipe-to-open, bottom sheet). The masthead entry is tappable and the
  overlay works on touch; nothing more.

### Deferred to follow-up work (plan-local)

- Extracting `OverlayPanel` / `focusTrap` / `KeybindProvider` out of `src/ui/keybinds/` into a
  more general `src/ui/overlay/` location if a second non-run-screen consumer ever appears —
  not now; the origin explicitly scopes this to the run screen.
- A `useKeybind` collision warning (dev-only `console.warn` when two bindings claim one key) —
  nice-to-have once `i` / `c` land; a plain last-wins policy is enough for one binding.

---

## Open Questions (deferred to implementation)

- Exact `OverlayPanel` sizing — `max-width` / `max-height` / viewport insets, and whether the
  map gets a larger internal scale or just more room (the components already scale to width, so
  "more room" is likely enough).
- "Map (M)" masthead placement — exact order relative to `SoundToggle` / the `DreadMeter`. It is
  a real focusable `<button>` (settled — AE4's close-focus and the click/key parity depend on
  it); only its position in the meta row and the badge's exact look are open.

---

## Risks & Dependencies

| Risk | Impact | Mitigation |
|------|--------|------------|
| The `overlayOpenRef` guard in `CombatView`'s `onKey` is the *sole* mechanism keeping a consumed `Escape` from also cancelling a pending aim — `stopPropagation()` does not stop a sibling `window` listener. | Medium — F2 breaks (single `Escape` does both, or a stale ref swallows the aim-cancel `Escape`). | The ref is written on every `setOverlay`/`clearOverlay` and read live in `onKey` (no closure, no deps entry), so it is never stale. U2 tests the guard as load-bearing, including the "aim started → overlay opened → Escape" ordering. Follow-up: migrate `CombatView`'s `Escape` into `useKeybind` so the registry owns the only listener (fully satisfies R1). |
| A hand-rolled focus trap misses an edge (a focusable added after open, an iframe, a `contenteditable` inside the panel). | Medium — keyboard focus escapes the modal (R7 / AE4 fail). | `focusableWithin` recomputes on each `Tab` (not cached at open); the Map panel's content is static SVG + one close button, a small surface. jsdom cannot verify the negative Tab-out case, so that is a manual browser check (see U4 Execution note). |
| Removing the map column shifts other run-screen layout that quietly assumed three tracks. | Low–Medium — visual regression in party / main columns, and no snapshot infra to catch it. | U5 audits `S.col` / `S.gridNarrow` / the removed aside's classes; structural test asserts two tracks; manual browser check at desktop and ≤720px across a combat and an exploration room. |
| jsdom does not implement layout or sequential focus navigation, so `focusableWithin`'s visibility filter, backdrop-click hit-testing, and "Tab cannot escape" are only meaningfully verified in a real browser. | Low–Medium — green tests do not prove the trap / backdrop work. | Keep `focusTrap` DOM-attribute-based (no `getBoundingClientRect`); scope automated assertions to `trapTab`'s explicit `.focus()` targets, focus-in-on-open, and focus-restore-on-close; the negatives are per-unit manual browser checks (U3/U4 Verification, U4 Execution note). |
| `MapPanel` placed outside `GameProvider` — `MapView` calls `useGame()` transitively and would throw "must be used within a GameProvider". | Medium if mis-placed. | `App.tsx` wraps `RunScreen` in `GameProvider` at the top; `MapPanel` renders from inside `RunScreen`; `createPortal` moves the DOM node, not the React tree, so context still flows. U4 verification confirms `MapView` renders inside the portal without throwing — an implementer would have to actively hoist `MapPanel` above the provider to break it. |
| `OverlayPanel` portals to `document.body` with no pinned stacking order. | Low — a future high-`z-index` layer could paint over the modal. | The backdrop/panel carry an explicit `Z.overlay` constant above the run screen's `z1`–`z5` layers (U3). |

**Dependencies / assumptions (verified this session):**

- No `createPortal` / `<dialog>` / focus-trap / `useId` usage exists anywhere in `src/` — the
  shell is net-new.
- The run screen is a 3-column CSS grid (`S.grid`); the map `<aside>` is the third slot;
  `S.gridNarrow` is a single `1fr` track.
- `CombatView`'s local `Escape` `useEffect` currently clears `pending` / `moving` / `aimPx` /
  `hoverIdx` / `hoveredEnemyId` and is *today* the only run-screen keydown handler; this plan
  adds a second (the registry's `window` listener) and coordinates the two via KTD3's live-ref
  guard rather than removing `CombatView`'s.
- `MapView` / `MapLegend` scale to container width and render inside `GameProvider` (they call
  `useGame()` transitively).
- `useMediaQuery` / `useIsNarrow` (`src/ui/hooks/useMediaQuery.ts`) is the responsive hook; the
  masthead meta row already wraps on narrow.
- `@testing-library/react` (v16) + jsdom are configured (`vitest.config.ts`), but no component
  render tests exist yet — U3/U4/U5 add the first ones; RTL renders portals into
  `document.body`, so `OverlayPanel` is testable.

---

## Sources & Research

- `src/ui/screens/RunScreen.tsx` — `RunScreen()` (the 3-column grid ~L143, the map `<aside>`
  ~L244–253, the masthead meta row ~L116–140, `SoundToggle`), `CombatView`'s `Escape`
  `useEffect`, `MapView()` (~L2992) / `MapLegend()` (~L3154), the `S` style objects (`grid`
  ~L3427, `gridNarrow` ~L3445, `col` ~L3437).
- `src/ui/context/GameContext.tsx` — the provider + `useGame()` + "must be used within" pattern
  to mirror for `KeybindProvider` / `useKeybind`.
- `src/ui/hooks/useMediaQuery.ts` — `useIsNarrow` (720px) and the add/remove-listener effect
  shape.
- `src/ui/art/SceneBackdrop.tsx` — a full-bleed `position:absolute; inset:0` layer with a
  scrim, for the backdrop treatment.
- `docs/positioning.md` — grim / terse voice; the overlay and masthead entry stay plain.
- `docs/ideation/2026-09-07-map-modal-and-access-ideation.html` — origin ideation; survivor #1
  (centered overlay, column removed) is the chosen shape.
- `docs/brainstorms/2026-09-07-run-screen-keybind-overlays-requirements.md` — origin document
  (problem frame, R1–R14, F1–F3, AE1–AE6, key decisions, deferred-to-planning questions).
