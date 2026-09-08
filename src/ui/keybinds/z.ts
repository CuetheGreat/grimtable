/**
 * Stacking order for keybind-registry overlays. The run screen's own layers sit at
 * `zIndex` 1–5; overlays portal to `document.body` and paint above all of it.
 *
 * @module ui/keybinds/z
 */
export const Z = {
  /** Backdrop + panel for an {@link module:ui/keybinds/OverlayPanel}. */
  overlay: 50,
} as const;
