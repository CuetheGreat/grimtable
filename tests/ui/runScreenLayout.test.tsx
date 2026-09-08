import { describe, test, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { useEffect } from 'react';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import { GameProvider, useGame } from '../../src/ui/context/GameContext';
import { RunScreen } from '../../src/ui/screens/RunScreen';
import { installSrdShims, removeSrdShims, makeParty } from '../helpers/simRun';
import type { Party } from '../../src/game/party/Party';

/**
 * First full-`RunScreen` render test (U5). The map column is gone — `MapView` / `MapLegend`
 * only mount inside the closed-by-default `MapPanel` overlay — and the run-screen grid drops
 * from three tracks to two. No snapshot infra exists, so this guards the deletion structurally;
 * the visual "columns aren't squeezed / misaligned" check stays a manual browser pass.
 */

const SEED = 'layout-seed';
let party: Party;

beforeAll(async () => {
  installSrdShims();
  party = await makeParty(SEED);
});
afterAll(removeSrdShims);
afterEach(cleanup);

function Boot({ onReady }: { onReady?: () => void }) {
  const { startRun, snapshot } = useGame();
  useEffect(() => {
    startRun(party, SEED, 'slice');
    onReady?.();
    // one-shot boot
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return snapshot ? <RunScreen /> : null;
}

async function mountRun() {
  const utils = render(
    <GameProvider>
      <Boot />
    </GameProvider>,
  );
  await waitFor(() => screen.getByRole('button', { name: /Map\s*M/i }));
  return utils;
}

/** The run-screen content grid — the `.gt-gutter` element whose inline style is `display:grid`. */
function contentGrid(container: HTMLElement): HTMLElement {
  const grid = [...container.querySelectorAll<HTMLElement>('.gt-gutter')].find(
    (el) => el.style.display === 'grid',
  );
  if (!grid) throw new Error('content grid not found');
  return grid;
}

describe('RunScreen layout — map column reclaimed (R13 / R14 / AE5)', () => {
  test('the content grid has two column tracks, not three', async () => {
    const { container } = await mountRun();
    const tracks = contentGrid(container).style.gridTemplateColumns;
    // Two `minmax()` tracks: party rail + main content. The old map track is gone.
    expect(tracks.match(/minmax\(/g) ?? []).toHaveLength(2);
  });

  test('no map view renders inline while the overlay is closed', async () => {
    await mountRun();
    // MapLegend's tell — only ever rendered now inside the (closed) MapPanel overlay.
    expect(screen.queryByText('elite toll')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Descent' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('m still opens the map overlay with the column gone', async () => {
    await mountRun();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('elite toll'); // MapLegend now lives here
  });
});

describe('RunScreen layout — narrow viewport (R14 / AE5)', () => {
  const realMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  test('at ≤720px the single column carries no map section and m still opens the overlay', async () => {
    // useIsNarrow() reads window.matchMedia('(max-width: 720px)').
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('720'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    await mountRun();
    expect(screen.queryByText('elite toll')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
