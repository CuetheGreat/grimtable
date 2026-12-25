/**
 * The dungeon descent map as an `m`-key overlay (U4). Owns its own open/close state, registers
 * the `m` binding (toggle — AE6), and renders whatever map content it's handed inside an
 * {@link OverlayPanel}. The content is passed as `children` (rather than imported here) so this
 * module stays free of a `RunScreen` import cycle; `RunScreen` already has `MapView` / `MapLegend`
 * in scope.
 *
 * Mounted at the `RunScreen` level, so `m` works in every in-run phase — combat, exploration,
 * shop, event, puzzle… (R12). The victory / game_over screen is an earlier return in `RunScreen`,
 * outside `KeybindProvider`, so `m` is correctly inert there.
 *
 * @module ui/keybinds/MapPanel
 */

import { useState, type ReactNode, type RefObject } from 'react';
import { useKeybind, useKeybinds, useOverlay } from './KeybindProvider';
import { OverlayPanel } from './OverlayPanel';

export const MAP_OVERLAY_ID = 'map';

export function MapPanel({
  openerRef,
  children,
}: {
  /** The masthead "Map (M)" button — focus returns here on close (AE4). */
  openerRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // No useCallback: KeybindProvider stores the latest action in a ref (KTD1).
  const toggle = () => setOpen((o) => !o);
  useKeybind({ key: 'm', label: 'Map', action: toggle });

  return (
    <OverlayPanel
      open={open}
      onClose={() => setOpen(false)}
      id={MAP_OVERLAY_ID}
      title="Map"
      openerRef={openerRef}
    >
      {children}
    </OverlayPanel>
  );
}

/**
 * Masthead entry for the map overlay. Reads the label + key from the keybind registry and
 * invokes the `m` binding's *own* action on click, so the button and the key are one code path
 * (KTD5 — clicking while open toggles closed, AE6); `aria-pressed` tracks the registry's
 * current-overlay slot.
 */
export function MapButton({ openerRef }: { openerRef: RefObject<HTMLButtonElement | null> }) {
  return <OverlayButton bindKey="m" overlayId={MAP_OVERLAY_ID} openerRef={openerRef} />;
}

/** The same masthead entry for any overlay opened by a single key. */
export function OverlayButton({
  bindKey,
  overlayId,
  openerRef,
}: {
  bindKey: string;
  overlayId: string;
  openerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const binds = useKeybinds();
  const { openOverlay } = useOverlay();
  const bind = binds.get(bindKey);
  const isOpen = openOverlay?.id === overlayId;
  return (
    <button
      ref={openerRef}
      className="gt-tool"
      aria-pressed={isOpen}
      onClick={() => bind?.action()}
    >
      {bind?.label} <kbd>{bindKey.toUpperCase()}</kbd>
    </button>
  );
}
