/**
 * A reusable centered overlay panel: portalled to `document.body`, dimmed backdrop, focus trap,
 * focus restore on close, exposed to assistive tech as a modal dialog. It does **not** handle
 * `Escape` — the keybind registry owns that (KTD3); this component just wires its `onClose` into
 * the registry's current-overlay slot (KTD4) so `Escape`, backdrop click, and the close button
 * all funnel through one path.
 *
 * Not a native `<dialog>`: the repo styles with inline objects, jsdom lacks `showModal()`, and
 * `Escape` is already the registry's job — so `<dialog>`'s built-ins are redundant here while its
 * test friction is real (KTD2).
 *
 * @module ui/keybinds/OverlayPanel
 */

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useOverlay } from './KeybindProvider';
import { focusableWithin, trapTab } from './focusTrap';
import { Z } from './z';

export interface OverlayPanelProps {
  open: boolean;
  /** Close request from Escape (via the registry), a backdrop click, or the close button. */
  onClose: () => void;
  /** Slot id — one panel at a time (KTD4). */
  id: string;
  /** Visible heading; also the dialog's accessible name and the close button's label. */
  title: string;
  /** Element focus returns to on close — the "Map (M)" masthead button. Falls back to whatever
   *  had focus at open time (never `document.body`). */
  openerRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

export function OverlayPanel({ open, onClose, id, title, openerRef, children }: OverlayPanelProps) {
  const { setOverlay, clearOverlay } = useOverlay();
  const panelRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [entered, setEntered] = useState(false);
  // The repo strips UA focus rings globally; drive a visible one from focus state instead.
  const [closeFocused, setCloseFocused] = useState(false);

  useEffect(() => {
    if (!open) return;

    const doc = document;
    const previouslyFocused = doc.activeElement as HTMLElement | null;
    const prevBodyOverflow = doc.body.style.overflow;

    setOverlay({ id, onClose });
    doc.body.style.overflow = 'hidden';
    setEntered(true);

    const panel = panelRef.current;
    if (panel) {
      const first = focusableWithin(panel)[0];
      (first ?? panel).focus();
    }

    // React's onWheel/onTouchMove are passive — preventDefault() there is a no-op. Attach a
    // non-passive native listener so a scroll gesture over the dim area can't move the page.
    const backdrop = backdropRef.current;
    const blockOutsideScroll = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) e.preventDefault();
    };
    backdrop?.addEventListener('wheel', blockOutsideScroll, { passive: false });
    backdrop?.addEventListener('touchmove', blockOutsideScroll, { passive: false });

    return () => {
      backdrop?.removeEventListener('wheel', blockOutsideScroll);
      backdrop?.removeEventListener('touchmove', blockOutsideScroll);
      doc.body.style.overflow = prevBodyOverflow;
      clearOverlay(id);
      setEntered(false);
      // `openerRef` points at the always-mounted masthead button — reading `.current` at close
      // time is exactly what we want (focus returns there), not the value captured at open.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      const back = openerRef?.current ?? previouslyFocused;
      if (back && back !== doc.body && doc.contains(back)) back.focus();
    };
    // `onClose` identity may change per render; re-running teardown/setup on that is wrong.
    // The registry always holds the latest via `setOverlay` on the next open; within one open
    // session the first `onClose` is fine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  if (!open) return null;

  const onBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab' && panelRef.current) trapTab(panelRef.current, e.nativeEvent);
  };

  return createPortal(
    <div
      ref={backdropRef}
      style={{ ...styles.backdrop, opacity: entered ? 1 : 0 }}
      onClick={onBackdropClick}
      onKeyDown={onKeyDown}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={styles.panel}
      >
        <div style={styles.header}>
          <h2 id={titleId} style={styles.title}>
            {title}
          </h2>
          <button
            type="button"
            aria-label={`Close ${title.toLowerCase()}`}
            onClick={onClose}
            onFocus={() => setCloseFocused(true)}
            onBlur={() => setCloseFocused(false)}
            style={{
              ...styles.close,
              outlineColor: closeFocused ? 'var(--brass-lit)' : 'transparent',
            }}
          >
            Close
          </button>
        </div>
        <div style={styles.body}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: Z.overlay,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    background: 'color-mix(in srgb, var(--pitch) 72%, transparent)',
    transition: 'opacity 120ms ease',
  },
  panel: {
    display: 'flex',
    flexDirection: 'column',
    maxWidth: 'min(920px, 92vw)',
    maxHeight: '80vh',
    width: '100%',
    background: 'var(--panel, #17140f)',
    border: '1px solid var(--line-lit)',
    boxShadow: '0 12px 48px color-mix(in srgb, var(--pitch) 70%, transparent)',
    outline: 'none',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '10px 12px',
    borderBottom: '1px solid var(--line)',
  },
  title: { margin: 0, font: '600 13px/1.4 var(--ui, system-ui)', letterSpacing: '0.08em' },
  close: {
    font: '600 11px/1 var(--ui, system-ui)',
    letterSpacing: '0.06em',
    padding: '6px 10px',
    color: 'var(--ash)',
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    cursor: 'pointer',
    outline: '2px solid transparent',
    outlineOffset: 2,
  },
  body: { padding: 12, overflow: 'auto' },
};
