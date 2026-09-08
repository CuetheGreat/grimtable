import { describe, test, expect, afterEach } from 'vitest';
import { useRef, useState } from 'react';
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react';
import { KeybindProvider } from '../../src/ui/keybinds/KeybindProvider';
import { MapPanel, MapButton } from '../../src/ui/keybinds/MapPanel';

/**
 * MapPanel + MapButton (U4). The real map content (`MapView` / `MapLegend`) needs a live
 * `GameProvider` + dungeon; here it is stubbed — these tests are about the overlay shell,
 * the `m` toggle, the masthead entry, and focus return, none of which touch map internals.
 */

afterEach(cleanup);

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init })));

/** Mirrors RunScreen's wiring: a shared ref between the masthead button and the panel, plus a
 *  sibling holding "combat sub-state" to prove opening the map never disturbs it (KTD6). */
function Harness() {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [aim, setAim] = useState<'idle' | 'aiming'>('idle');
  return (
    <KeybindProvider>
      <MapButton openerRef={btnRef} />
      <button onClick={() => setAim('aiming')}>start aim</button>
      <span data-testid="aim">{aim}</span>
      <input data-testid="field" />
      <MapPanel openerRef={btnRef}>
        <div data-testid="map-body">the descent map</div>
      </MapPanel>
    </KeybindProvider>
  );
}

const mapBtn = () => screen.getByRole('button', { name: /Map\s*M/i });

describe('MapPanel — the m toggle (R10 / AE6 / R12)', () => {
  test('m opens the overlay, m again closes it', () => {
    render(<Harness />);
    expect(screen.queryByTestId('map-body')).not.toBeInTheDocument();

    press('m');
    expect(screen.getByTestId('map-body')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    press('m');
    expect(screen.queryByTestId('map-body')).not.toBeInTheDocument();
  });

  test('m is inert while a text field is focused (inherited from U1)', () => {
    render(<Harness />);
    screen.getByTestId('field').focus();
    press('m');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('opening the map leaves unrelated combat sub-state untouched (F1 / KTD6)', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'start aim' }));
    expect(screen.getByTestId('aim')).toHaveTextContent('aiming');

    press('m');
    expect(screen.getByTestId('aim')).toHaveTextContent('aiming');
    press('m');
    expect(screen.getByTestId('aim')).toHaveTextContent('aiming');
  });
});

describe('MapButton — masthead entry (R11 / KTD5)', () => {
  test('shows the label + key and tracks the open state via aria-pressed', () => {
    render(<Harness />);
    const btn = mapBtn();
    expect(btn).toHaveTextContent('Map');
    expect(btn).toHaveTextContent('M');
    expect(btn).toHaveAttribute('aria-pressed', 'false');

    press('m');
    expect(mapBtn()).toHaveAttribute('aria-pressed', 'true');
  });

  test('clicking the button opens the map, and clicking it again while open closes it', () => {
    render(<Harness />);
    fireEvent.click(mapBtn());
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.click(mapBtn());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('MapPanel — focus return (AE4)', () => {
  test('closing via Escape returns focus to the masthead button', () => {
    render(<Harness />);
    press('m');
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);

    press('Escape'); // registry's Escape branch → panel onClose
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(mapBtn());
  });

  test('closing via the m key returns focus to the masthead button', () => {
    render(<Harness />);
    press('m');
    press('m');
    expect(document.activeElement).toBe(mapBtn());
  });

  test('closing via a backdrop click returns focus to the masthead button', () => {
    render(<Harness />);
    press('m');
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement;
    fireEvent.click(backdrop);
    expect(document.activeElement).toBe(mapBtn());
  });
});
