/**
 * A minimal, attribute-based focus trap for {@link module:ui/keybinds/OverlayPanel}. No layout
 * reads (`getBoundingClientRect` / `offsetParent`) so it behaves the same under jsdom and a real
 * browser — the trade-off is that a control hidden purely by CSS (`display:none` via a class,
 * `visibility:hidden`) is not filtered out here. The overlay's content is a small, known surface
 * (the map view + one close button), so that gap is acceptable; see the plan's U3 risks.
 *
 * @module ui/keybinds/focusTrap
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  '[tabindex]',
  '[contenteditable="true"]',
].join(',');

/** Tabbable descendants of `container`, in DOM order. Skips disabled, `tabindex<0`, `[hidden]`,
 *  and `aria-hidden="true"` (on the element or any ancestor within the container). */
export function focusableWithin(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    if (el.hasAttribute('hidden')) return false;
    const tabindex = el.getAttribute('tabindex');
    if (tabindex !== null && Number(tabindex) < 0) return false;
    // An `aria-hidden` or `hidden` ancestor (up to and including the container) hides it too.
    for (let node: HTMLElement | null = el; node && node !== container.parentElement; node = node.parentElement) {
      if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden')) return false;
    }
    return true;
  });
}

/**
 * Keep Tab / Shift+Tab focus inside `container`. Call from a `keydown` handler on the container;
 * a no-op for any key but `Tab`. Wraps at both ends; if focus has somehow left the container it
 * is pulled back to the appropriate edge. With no focusable children, focus goes to the
 * container itself (which the panel makes focusable with `tabIndex={-1}`).
 */
export function trapTab(container: HTMLElement, event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;

  const focusables = focusableWithin(container);
  const active = container.ownerDocument.activeElement as HTMLElement | null;

  if (focusables.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const inside = active !== null && container.contains(active);

  if (event.shiftKey) {
    if (!inside || active === first) {
      event.preventDefault();
      last.focus();
    }
  } else if (!inside || active === last) {
    event.preventDefault();
    first.focus();
  }
}
