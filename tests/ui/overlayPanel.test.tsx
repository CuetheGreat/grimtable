import { describe, test, expect, afterEach } from 'vitest';
import { useRef, useState } from 'react';
import { render, cleanup, fireEvent, createEvent, screen } from '@testing-library/react';
import { KeybindProvider, useOverlayRef } from '../../src/ui/keybinds/KeybindProvider';
import { OverlayPanel } from '../../src/ui/keybinds/OverlayPanel';
import { focusableWithin } from '../../src/ui/keybinds/focusTrap';

/**
 * OverlayPanel (U3) — portal + backdrop + focus trap + scroll-lock, wired into the registry's
 * current-overlay slot.
 *
 * jsdom cannot verify: real sequential Tab navigation across elements (only `trapTab`'s explicit
 * `.focus()` targets — see focusTrap.test.ts), CSS-visibility filtering, and pointer hit-test
 * geometry. Those are the manual browser pass in U3 Verification.
 */

afterEach(cleanup);

/** Opener button + a toggled OverlayPanel, mirroring how MapPanel will use it (U4). The panel
 *  is opened by clicking "Map (M)" and closed by its own controls — real interaction, since a
 *  prop change alone would not flip the internal `open` state. */
function Harness() {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  return (
    <KeybindProvider>
      <button ref={openerRef} onClick={() => setOpen(true)}>
        Map (M)
      </button>
      <main data-testid="behind">run screen behind</main>
      <OverlayPanel
        open={open}
        onClose={() => setOpen(false)}
        id="map"
        title="Map"
        openerRef={openerRef}
      >
        <p>map contents</p>
        <a href="#somewhere">a link inside</a>
      </OverlayPanel>
    </KeybindProvider>
  );
}

const openIt = () => fireEvent.click(screen.getByRole('button', { name: 'Map (M)' }));

function OverlayRefProbe({ onRef }: { onRef: (r: ReturnType<typeof useOverlayRef>) => void }) {
  onRef(useOverlayRef());
  return null;
}

describe('OverlayPanel — portal & structure (R6)', () => {
  test('portals a backdrop + dialog under document.body without unmounting the page behind it', () => {
    render(<Harness />);
    openIt();
    const dialog = screen.getByRole('dialog');
    expect(document.body.contains(dialog)).toBe(true);
    expect(dialog.closest('[data-testid="behind"]')).toBeNull(); // portalled out of the React root
    expect(screen.getByTestId('behind')).toBeInTheDocument();
  });

  test('locks body scroll while open and restores it on close', () => {
    document.body.style.overflow = 'scroll';
    render(<Harness />);
    openIt();
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Close map' }));
    expect(document.body.style.overflow).toBe('scroll');
    document.body.style.overflow = '';
  });

  test('exposes role=dialog, aria-modal, and an aria-labelledby pointing at the visible title', () => {
    render(<Harness />);
    openIt();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledby = dialog.getAttribute('aria-labelledby');
    expect(labelledby).toBeTruthy();
    expect(document.getElementById(labelledby!)).toHaveTextContent('Map');
  });
});

describe('OverlayPanel — focus (R7 / AE4)', () => {
  test('moves focus into the panel on open and back to the opener on close', () => {
    render(<Harness />);
    openIt();
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Close map' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Map (M)' }));
  });
});

describe('OverlayPanel — close paths (R8 / AE3)', () => {
  test('a click on the backdrop itself closes; a click on panel content does not', () => {
    render(<Harness />);
    openIt();
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement;

    fireEvent.click(screen.getByText('map contents'));
    expect(screen.queryByRole('dialog')).toBeInTheDocument();

    fireEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('the close button has the accessible name "Close map", sits in the tab order, and closes', () => {
    render(<Harness />);
    openIt();
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: 'Close map' });
    expect(focusableWithin(dialog)).toContain(close);

    fireEvent.click(close);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a wheel gesture over the dim area is prevented (does not scroll the page)', () => {
    render(<Harness />);
    openIt();
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement;
    const wheel = createEvent.wheel(backdrop, { bubbles: true, cancelable: true });
    fireEvent(backdrop, wheel);
    expect(wheel.defaultPrevented).toBe(true);
  });

  test('a wheel gesture over the panel content is left alone', () => {
    render(<Harness />);
    openIt();
    const content = screen.getByText('map contents');
    const wheel = createEvent.wheel(content, { bubbles: true, cancelable: true });
    fireEvent(content, wheel);
    expect(wheel.defaultPrevented).toBe(false);
  });
});

describe('OverlayPanel — registry slot (KTD4)', () => {
  test('claims the overlay slot on open and releases it on close', () => {
    let ref: ReturnType<typeof useOverlayRef> | null = null;
    function Wrapped({ open }: { open: boolean }) {
      return (
        <KeybindProvider>
          <OverlayRefProbe onRef={(r) => (ref = r)} />
          <OverlayPanel open={open} onClose={() => {}} id="map" title="Map">
            <p>x</p>
          </OverlayPanel>
        </KeybindProvider>
      );
    }
    const { rerender } = render(<Wrapped open />);
    expect(ref!.current?.id).toBe('map');
    rerender(<Wrapped open={false} />);
    expect(ref!.current).toBeNull();
  });
});
