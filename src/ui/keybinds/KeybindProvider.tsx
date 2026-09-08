/**
 * Run-screen keybinding registry. The provider owns exactly one `window` keydown listener and a
 * map of bindings that mounted components add through {@link useKeybind}. Letter shortcuts are
 * suppressed while a text field is focused (R2) and while a Ctrl/Meta/Alt chord is held. `Escape`
 * precedence — an open overlay closing before anything else sees the key — lands in a later unit
 * together with the current-overlay slot; this unit deliberately leaves `Escape` alone.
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

interface KeybindContextValue {
  /** Add a binding; returns its unregister. Last registration for a key wins. */
  register: (b: RegisteredBinding) => () => void;
  /** Live snapshot keyed by lowercase key — for label/key reads and routing the masthead click. */
  bindings: Map<string, BindingView>;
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Escape precedence is added with the overlay slot in a later unit.
      if (e.key === 'Escape') return;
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
    () => ({ register, bindings: bindingViews }),
    [register, bindingViews],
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
