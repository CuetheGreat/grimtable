import { describe, test, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, cleanup, act } from '@testing-library/react';
import {
  KeybindProvider,
  useKeybind,
  useKeybinds,
  useOverlay,
  useOverlayRef,
  type Keybind,
  type OverlayEntry,
} from '../../src/ui/keybinds/KeybindProvider';

/**
 * The run-screen keybind registry.
 *  - U1: one window keydown listener owned by the provider, bindings added/removed via
 *    `useKeybind`, letter shortcuts suppressed while a text field is focused (R2) or a modifier
 *    is held.
 *  - U2: the single current-overlay slot + `Escape` precedence — an open panel closes and
 *    consumes the key before any binding or `CombatView`'s own cancel handler acts on it.
 *
 * jsdom note: `window.dispatchEvent(new KeyboardEvent('keydown', …))` drives the listener
 * directly — no layout or real focus-nav needed for anything here.
 */

// RTL auto-cleans with vitest `globals: true`, but these tests toggle real focus, so be explicit.
afterEach(cleanup);

function press(key: string, init: KeyboardEventInit = {}) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  });
}

/** Registers one binding; `action` is re-created every render unless a stable one is passed. */
function Bind({ bind }: { bind: Keybind }) {
  useKeybind(bind);
  return null;
}

describe('useKeybind — text-entry suppression (R2 / F3 / AE2)', () => {
  test('a focused <input> swallows a letter shortcut; blurring restores it', () => {
    const action = vi.fn();
    render(
      <KeybindProvider>
        <input data-testid="field" />
        <Bind bind={{ key: 'm', label: 'Map', action }} />
      </KeybindProvider>,
    );
    const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!;

    field.focus();
    press('m');
    expect(action).not.toHaveBeenCalled();

    field.blur();
    press('m');
    expect(action).toHaveBeenCalledTimes(1);
  });

  test('a focused <select> also suppresses the shortcut', () => {
    const action = vi.fn();
    render(
      <KeybindProvider>
        <select data-testid="sel">
          <option>a</option>
        </select>
        <Bind bind={{ key: 'm', label: 'Map', action }} />
      </KeybindProvider>,
    );
    document.querySelector<HTMLSelectElement>('[data-testid="sel"]')!.focus();
    press('m');
    expect(action).not.toHaveBeenCalled();
  });
});

describe('useKeybind — dispatch', () => {
  test('the bound key fires the action once per keydown, case-insensitively', () => {
    const action = vi.fn();
    render(
      <KeybindProvider>
        <Bind bind={{ key: 'm', label: 'Map', action }} />
      </KeybindProvider>,
    );
    press('m');
    press('M');
    expect(action).toHaveBeenCalledTimes(2);
  });

  test('a Ctrl / Meta / Alt chord is not a shortcut', () => {
    const action = vi.fn();
    render(
      <KeybindProvider>
        <Bind bind={{ key: 'm', label: 'Map', action }} />
      </KeybindProvider>,
    );
    press('m', { ctrlKey: true });
    press('m', { metaKey: true });
    press('m', { altKey: true });
    expect(action).not.toHaveBeenCalled();
  });

  test('an unbound key passes through untouched', () => {
    const action = vi.fn();
    render(
      <KeybindProvider>
        <Bind bind={{ key: 'm', label: 'Map', action }} />
      </KeybindProvider>,
    );
    press('q');
    expect(action).not.toHaveBeenCalled();
  });
});

describe('useKeybind — lifecycle (KTD1)', () => {
  test('a fresh-closure action every render still fires and does not re-register', () => {
    const spy = vi.fn();
    let bumpOuter = () => {};

    // `action` closes over `n` with no useCallback — a new function identity every render.
    function Consumer() {
      const [n, setN] = useState(0);
      bumpOuter = () => setN((x) => x + 1);
      useKeybind({ key: 'm', label: 'Map', action: () => spy(n) });
      return null;
    }

    const addSpy = vi.spyOn(window, 'addEventListener');
    render(
      <KeybindProvider>
        <Consumer />
      </KeybindProvider>,
    );
    const keydownListenersAtStart = addSpy.mock.calls.filter((c) => c[0] === 'keydown').length;

    act(() => bumpOuter());
    act(() => bumpOuter());

    // No extra window keydown listeners from re-renders (the register effect keys only on `key`).
    const keydownListenersAfter = addSpy.mock.calls.filter((c) => c[0] === 'keydown').length;
    expect(keydownListenersAfter).toBe(keydownListenersAtStart);

    press('m');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith(2); // latest closure, not the mount-time one
    addSpy.mockRestore();
  });

  test('unmounting the consumer unregisters its binding', () => {
    const action = vi.fn();
    const { rerender } = render(
      <KeybindProvider>
        <Bind bind={{ key: 'm', label: 'Map', action }} />
      </KeybindProvider>,
    );
    press('m');
    expect(action).toHaveBeenCalledTimes(1);

    rerender(<KeybindProvider>{null}</KeybindProvider>);
    press('m');
    expect(action).toHaveBeenCalledTimes(1); // no further calls — binding gone
  });

  test('two consumers claim one key: the last registration wins', () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <KeybindProvider>
        <Bind bind={{ key: 'm', label: 'First', action: first }} />
        <Bind bind={{ key: 'm', label: 'Second', action: second }} />
      </KeybindProvider>,
    );
    press('m');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('useKeybinds — single-source label/key read (KTD5)', () => {
  test('exposes the registered label and key', () => {
    let seen: ReturnType<typeof useKeybinds> | null = null;
    function Reader() {
      seen = useKeybinds();
      return null;
    }
    render(
      <KeybindProvider>
        <Bind bind={{ key: 'm', label: 'Map', action: () => {} }} />
        <Reader />
      </KeybindProvider>,
    );
    const view = seen!.get('m');
    expect(view).toBeDefined();
    expect(view!.key).toBe('m');
    expect(view!.label).toBe('Map');
  });
});

describe('KeybindProvider — one listener', () => {
  test('attaches exactly one window keydown listener regardless of binding count, removed on unmount', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const { unmount } = render(
      <KeybindProvider>
        <Bind bind={{ key: 'm', label: 'Map', action: () => {} }} />
        <Bind bind={{ key: 'i', label: 'Inventory', action: () => {} }} />
        <Bind bind={{ key: 'c', label: 'Character', action: () => {} }} />
      </KeybindProvider>,
    );
    expect(addSpy.mock.calls.filter((c) => c[0] === 'keydown')).toHaveLength(1);

    unmount();
    expect(removeSpy.mock.calls.filter((c) => c[0] === 'keydown')).toHaveLength(1);

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });
});

/* ---------------------------------------------------------------------------- *
 *  U2 — current-overlay slot + Escape precedence
 * ---------------------------------------------------------------------------- */

/** Test handle onto the overlay slot API. */
function OverlayControls({ apiRef }: { apiRef: { current: ReturnType<typeof useOverlay> | null } }) {
  apiRef.current = useOverlay();
  return null;
}

/**
 * How `CombatView` now cancels a pending move/aim: an `Escape` binding on the registry. The
 * provider dispatches to it only when no panel is open (KTD3), so no sibling `window` listener
 * and no guard ref are needed on this side. `onCancel` stands in for "cleared the aim".
 */
function EscapeCancel({ onCancel }: { onCancel: () => void }) {
  useKeybind({ key: 'Escape', label: 'Cancel', action: onCancel });
  return null;
}

describe('overlay slot — Escape precedence (R3 / AE1)', () => {
  test('an open panel consumes Escape; a closed slot lets it pass through', () => {
    const api = { current: null as ReturnType<typeof useOverlay> | null };
    const onClose = vi.fn();
    const binding = vi.fn();
    const downstream = vi.fn(); // a sibling window listener standing in for browser/default paths

    window.addEventListener('keydown', downstream);
    render(
      <KeybindProvider>
        <OverlayControls apiRef={api} />
        <Bind bind={{ key: 'm', label: 'Map', action: binding }} />
      </KeybindProvider>,
    );

    act(() => api.current!.setOverlay({ id: 'map', onClose }));
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(binding).not.toHaveBeenCalled();

    act(() => api.current!.clearOverlay());
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1); // not called again
    expect(downstream).toHaveBeenCalled(); // event was not consumed

    window.removeEventListener('keydown', downstream);
  });

  test('a second setOverlay overwrites the slot; Escape closes only the current one (R9 / KTD4)', () => {
    const api = { current: null as ReturnType<typeof useOverlay> | null };
    const closeA = vi.fn();
    const closeB = vi.fn();

    render(
      <KeybindProvider>
        <OverlayControls apiRef={api} />
      </KeybindProvider>,
    );

    act(() => api.current!.setOverlay({ id: 'A', onClose: closeA }));
    act(() => api.current!.setOverlay({ id: 'B', onClose: closeB }));
    expect(api.current!.openOverlay?.id).toBe('B');

    press('Escape');
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled(); // A's own panel unmounts on its `open` prop going false
  });

  test('a stale panel unmounting after a newer one opened does not clear the newer claim', () => {
    const api = { current: null as ReturnType<typeof useOverlay> | null };
    render(
      <KeybindProvider>
        <OverlayControls apiRef={api} />
      </KeybindProvider>,
    );
    act(() => api.current!.setOverlay({ id: 'A', onClose: () => {} }));
    act(() => api.current!.setOverlay({ id: 'B', onClose: () => {} }));
    // A's delayed cleanup fires clearOverlay('A') — guarded, so B stays.
    act(() => api.current!.clearOverlay('A'));
    expect(api.current!.openOverlay?.id).toBe('B');
    // B releasing its own slot clears it.
    act(() => api.current!.clearOverlay('B'));
    expect(api.current!.openOverlay).toBeNull();
  });
});

describe('Escape as a registry binding — CombatView cancel (KTD3 / F2 / R1)', () => {
  test('an open panel consumes Escape; a closed slot dispatches it to the Escape binding', () => {
    const api = { current: null as ReturnType<typeof useOverlay> | null };
    const onCancel = vi.fn();
    const onClose = vi.fn();

    render(
      <KeybindProvider>
        <OverlayControls apiRef={api} />
        <EscapeCancel onCancel={onCancel} />
      </KeybindProvider>,
    );

    // No panel: Escape runs the cancel binding.
    press('Escape');
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Panel open: the panel closes and the cancel binding does NOT fire — even though the aim
    // ("EscapeCancel") was already registered before the panel opened (F2).
    act(() => api.current!.setOverlay({ id: 'map', onClose }));
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1); // unchanged

    // Panel closed again: Escape resumes reaching the cancel binding.
    act(() => api.current!.clearOverlay());
    press('Escape');
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  test('Escape reaches its binding even while a text field is focused (unlike a letter shortcut)', () => {
    const onCancel = vi.fn();
    render(
      <KeybindProvider>
        <input data-testid="field" />
        <EscapeCancel onCancel={onCancel} />
        <Bind bind={{ key: 'm', label: 'Map', action: () => {} }} />
      </KeybindProvider>,
    );
    document.querySelector<HTMLInputElement>('[data-testid="field"]')!.focus();
    press('Escape');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('Escape with no binding registered and no panel open is a harmless no-op', () => {
    render(<KeybindProvider>{null}</KeybindProvider>);
    expect(() => press('Escape')).not.toThrow();
  });
});

describe('useOverlayRef — live slot mirror for a foreign window handler', () => {
  test('overlayRef.current tracks the slot synchronously', () => {
    const api = { current: null as ReturnType<typeof useOverlay> | null };
    let refSeen: { readonly current: OverlayEntry | null } | null = null;
    function RefReader() {
      refSeen = useOverlayRef();
      return null;
    }
    render(
      <KeybindProvider>
        <OverlayControls apiRef={api} />
        <RefReader />
      </KeybindProvider>,
    );
    expect(refSeen!.current).toBeNull();
    act(() => api.current!.setOverlay({ id: 'map', onClose: () => {} }));
    expect(refSeen!.current?.id).toBe('map');
    act(() => api.current!.clearOverlay());
    expect(refSeen!.current).toBeNull();
  });
});
