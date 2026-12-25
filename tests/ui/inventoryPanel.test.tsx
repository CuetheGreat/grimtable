import { describe, test, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { useState } from 'react';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';
import { installSrdShims, removeSrdShims, makeParty } from '../helpers/simRun';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import type { GameAction } from '../../src/game/state/actions';
import { KeybindProvider } from '../../src/ui/keybinds/KeybindProvider';
import { InventoryPanel } from '../../src/ui/inventory/InventoryPanel';

/* A real run behind the panel; only the React context around it is stood in for. jsdom has no
 * WebGL, so this also covers the fallback: the slots must work without the 3D figure. Dragging
 * needs real layout and is checked in a browser. */
let gsm: GameStateManager;
let refresh = () => {};
vi.mock('../../src/ui/context/GameContext', () => ({
  useGame: () => {
    const [notes, setNotes] = useState<string[]>([]);
    const [, tick] = useState(0);
    refresh = () => tick((n) => n + 1);
    return {
      party: gsm.party,
      snapshot: gsm.snapshot(),
      notes,
      actionsNow: () => gsm.availableActions(),
      execute: async (a: GameAction) => {
        const r = await gsm.execute(a);
        setNotes(r.notes ?? [r.error ?? '']);
      },
    };
  },
}));

beforeAll(async () => {
  installSrdShims();
  gsm = new GameStateManager(
    await makeParty('panel'),
    generateDungeon('panel', SLICE_DUNGEON),
    'panel',
  );
});
afterAll(removeSrdShims);
afterEach(cleanup);

function Harness() {
  const [who, setWho] = useState<string | null>('Bram');
  return (
    <KeybindProvider>
      <InventoryPanel who={who} onWho={setWho} />
    </KeybindProvider>
  );
}
const click = (name: string | RegExp) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })));

describe('InventoryPanel', () => {
  test('equips, takes off and hands over from the keyboard, with no WebGL', async () => {
    await act(async () => void render(<Harness />));
    expect(await screen.findByText(/needs WebGL/)).toBeInTheDocument();
    const [bram, sable] = gsm.party.members;
    const hand = (name: string) => bram.inventory.find((i) => i.name === name)?.equipped;

    await click(/^Flail/);
    expect(screen.getByText(/Takes off Greatsword/)).toBeInTheDocument();
    await click('Equip');
    expect([hand('Flail'), hand('Greatsword')]).toEqual([true, false]);
    expect(screen.getByRole('status')).toHaveTextContent('Bram equips Flail');

    await click('Take off');
    expect(hand('Flail')).toBe(false);
    await click('Give to Sable');
    expect(hand('Flail')).toBeUndefined();
    expect(sable.inventory.some((i) => i.name === 'Flail')).toBe(true);
  });

  test('outside exploration and rest it is look, don’t touch', async () => {
    await act(async () => void render(<Harness />));
    (gsm as unknown as { phase: string }).phase = 'shop';
    act(() => refresh());
    expect(screen.getByText(/only be changed between rooms/)).toBeInTheDocument();
    await click('Chain Mail');
    expect(screen.queryByRole('button', { name: 'Take off' })).not.toBeInTheDocument();
  });
});
