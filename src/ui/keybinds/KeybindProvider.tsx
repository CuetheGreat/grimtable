/**
 * Run-screen keybinding registry. The provider owns the **only** run-screen `window` keydown
 * listener (R1) and a map of bindings that mounted components add through {@link useKeybind}.
 * Letter shortcuts are suppressed while a text field is focused (R2) and while a Ctrl/Meta/Alt
 * chord is held.
 *
 * The provider also holds a single current-overlay slot (KTD4). `Escape` is resolved by
 * precedence (KTD3): if a panel is open, its `onClose` runs and the key is consumed; otherwise
 * `Escape` is dispatched to a registered `Escape` binding (e.g. `CombatView`'s move/aim cancel),
 * bypassing the typing-suppression / modifier checks. Because the cancel handler is now a
 * registry binding rather than a sibling `window` listener, the provider's overlay check alone
 * guarantees a panel-closing `Escape` never also cancels an aim — no second listener, no guard
 * ref needed on the consumer side. ({@link useOverlayRef} is still exported for any *other*
 * foreign `window` handler that needs to bail while a panel is open.)
 *
 * Pattern mirrors {@link module:ui/context/GameContext} (provider + `useX` + "must be used
 * within" throw) and {@link module:ui/hooks/useMediaQuery} (the add/remove-listener effect).
 *
 * @module ui/keybinds/KeybindProvider
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/** What a component passes to {@link useKeybind}. */
export interface Keybind {
  /** One character, matched case-insensitively against `KeyboardEvent.key`. */
  key: string;
  /** Run when the key fires outside a text field / modifier chord. */
  action: () => void;
  /** Human-readable name — for the masthead entry and any future shortcuts/help surface. */
  label: string;
}

/** The registry's stored form: the caller's `action` / `label` behind refs so the single
 *  listener closure and the label reads always see the latest render's values without the
 *  binding re-subscribing. */
interface RegisteredBinding {
  key: string;
  actionRef: { readonly current: () => void };
  labelRef: { readonly current: string };
}

/** A flattened, render-safe view of one binding. */
export interface BindingView {
  key: string;
  label: string;
  action: () => void;
}

/** The one panel that currently owns the screen. `id` identifies it (KTD4 one-at-a-time);
 *  `onClose` is what the registry's `Escape` branch and the masthead toggle call. */
export interface OverlayEntry {
  id: string;
  onClose: () => void;
}

interface KeybindContextValue {
  /** Add a binding; returns its unregister. Last registration for a key wins. */
  register: (b: RegisteredBinding) => () => void;
  /** Live snapshot keyed by lowercase key — for label/key reads and routing the masthead click. */
  bindings: Map<string, BindingView>;
  /** The open panel, or null. Render-time state — drives `aria-pressed`, pressed styling. */
  openOverlay: OverlayEntry | null;
  /** Claim the slot for a panel. A second call overwrites (KTD4 — one at a time). */
  setOverlay: (entry: OverlayEntry) => void;
  /** Release the slot. Pass the caller's `id` so a panel unmounting *after* a newer one opened
   *  does not clear the newer panel's claim. */
  clearOverlay: (id?: string) => void;
  /** Live mirror of `openOverlay` for reading inside a foreign `window` handler without a
   *  re-render or a deps entry (KTD3). Truthy ⇒ a panel is open. */
  overlayRef: { readonly current: OverlayEntry | null };
}

const KeybindContext = createContext<KeybindContextValue | null>(null);

function isTextEntry(el: Element | null | undefined): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable === true;
}

function snapshot(map: Map<string, RegisteredBinding>): Map<string, BindingView> {
  const out = new Map<string, BindingView>();
  for (const [k, b] of map) {
    out.set(k, { key: b.key, label: b.labelRef.current, action: () => b.actionRef.current() });
  }
  return out;
}

export function KeybindProvider({ children }: { children: ReactNode }) {
  // The listener closure reads `bindingsRef` live; `bindingViews` is the render-safe mirror,
  // rebuilt only on an actual register/unregister (component mount/unmount), never on a plain
  // re-render — so `bindings` consumers stay current without per-render churn.
  const bindingsRef = useRef<Map<string, RegisteredBinding>>(new Map());
  const [bindingViews, setBindingViews] = useState<Map<string, BindingView>>(() => new Map());

  const register = useCallback((b: RegisteredBinding) => {
    const k = b.key.toLowerCase();
    bindingsRef.current.set(k, b);
    setBindingViews(snapshot(bindingsRef.current));
    return () => {
      // Last-wins: only clear the slot if a later registration hasn't already taken it.
      if (bindingsRef.current.get(k) === b) {
        bindingsRef.current.delete(k);
        setBindingViews(snapshot(bindingsRef.current));
      }
    };
  }, []);

  // Current-overlay slot (KTD4). `overlayRef` mirrors the state and is written *synchronously*
  // in these callbacks so a live `.current` read in a foreign handler is never stale (KTD3).
  const [openOverlay, setOpenOverlay] = useState<OverlayEntry | null>(null);
  const overlayRef = useRef<OverlayEntry | null>(null);

  const applyOverlay = useCallback((next: OverlayEntry | null, guardId?: string) => {
    setOpenOverlay((cur) => {
      // A panel unmounting after a newer one took the slot must not clear the newer claim.
      if (guardId !== undefined && cur !== null && cur.id !== guardId) return cur;
      overlayRef.current = next;
      return next;
    });
  }, []);
  const setOverlay = useCallback(
    (entry: OverlayEntry) => applyOverlay(entry),
    [applyOverlay],
  );
  const clearOverlay = useCallback((id?: string) => applyOverlay(null, id), [applyOverlay]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Precedence (KTD3): an open panel closes and consumes the key. Checked before typing-
        // suppression so a text field focused *inside* the panel can't swallow the close.
        const entry = overlayRef.current;
        if (entry) {
          entry.onClose();
          e.preventDefault();
          return;
        }
        // No panel open — hand Escape to a registered `Escape` handler (e.g. CombatView's
        // move/aim cancel). Escape is not a shortcut: it fires even from a focused field and
        // ignores modifier state, so it skips the checks below.
        bindingsRef.current.get('escape')?.actionRef.current();
        return;
      }
      if (isTextEntry(document.activeElement)) return; // R2 — let the field type
      if (e.ctrlKey || e.metaKey || e.altKey) return; // a modifier chord is not a shortcut
      const binding = bindingsRef.current.get(e.key.toLowerCase());
      if (!binding) return;
      binding.actionRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const value = useMemo<KeybindContextValue>(
    () => ({ register, bindings: bindingViews, openOverlay, setOverlay, clearOverlay, overlayRef }),
    [register, bindingViews, openOverlay, setOverlay, clearOverlay],
  );

  return <KeybindContext.Provider value={value}>{children}</KeybindContext.Provider>;
}

/** Internal — the raw context, for hooks in this module and later units. */
export function useKeybindContext(): KeybindContextValue {
  const ctx = useContext(KeybindContext);
  if (!ctx) throw new Error('useKeybind must be used within a KeybindProvider');
  return ctx;
}

/**
 * Register a keybinding for the lifetime of the calling component. The `action` / `label` may be
 * fresh values every render — they are stored in refs, and the registration effect re-runs only
 * when `key` changes — so callers need no `useCallback`.
 */
export function useKeybind({ key, action, label }: Keybind): void {
  const ctx = useKeybindContext();
  const actionRef = useRef(action);
  const labelRef = useRef(label);
  actionRef.current = action;
  labelRef.current = label;

  useEffect(() => {
    return ctx.register({ key, actionRef, labelRef });
    // `ctx.register` is stable; re-subscribe only when the key itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** Read the registered bindings (keyed by lowercase key) — label/key reads, masthead routing. */
export function useKeybinds(): Map<string, BindingView> {
  return useKeybindContext().bindings;
}

/** The current-overlay slot API — `OverlayPanel` claims/releases it; the masthead reads it. */
export function useOverlay(): Pick<
  KeybindContextValue,
  'openOverlay' | 'setOverlay' | 'clearOverlay'
> {
  const { openOverlay, setOverlay, clearOverlay } = useKeybindContext();
  return { openOverlay, setOverlay, clearOverlay };
}

/**
 * The live current-overlay ref. Read `.current` inside a foreign `window` keydown handler (e.g.
 * `CombatView`'s `Escape` cancel) and bail while it is set — a panel owns `Escape` then (KTD3).
 * Stable across renders; never put it in a dependency array.
 */
export function useOverlayRef(): { readonly current: OverlayEntry | null } {
  return useKeybindContext().overlayRef;
}
