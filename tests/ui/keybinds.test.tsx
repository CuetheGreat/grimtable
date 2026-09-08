import { describe, test, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, cleanup, act } from '@testing-library/react';
import {
  KeybindProvider,
  useKeybind,
  useKeybinds,
  type Keybind,
} from '../../src/ui/keybinds/KeybindProvider';

/**
 * The run-screen keybind registry (U1): one window keydown listener owned by the provider,
 * bindings added/removed by mounted components via `useKeybind`, letter shortcuts suppressed
 * while a text field is focused (R2) or a modifier is held. `Escape` precedence + the overlay
 * slot arrive in U2 and are tested there.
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
