/**
 * React bridge to the run state machine. Holds the GameStateManager in a ref and mirrors its
 * snapshot into React state; the UI dispatches GameActions through `execute`.
 *
 * @module ui/context/GameContext
 */

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { GameStateManager, type RunSnapshot } from '../../game/state/GameStateManager';
import type { GameAction } from '../../game/state/actions';
import type { Party } from '../../game/party/Party';
import type { DungeonMap } from '../../game/dungeon/types';
import type { CombatEvent } from '../../game/combat/events';
import { generateDungeon } from '../../game/dungeon/generator';
import { DEFAULT_DUNGEON, SLICE_DUNGEON } from '../../game/dungeon/config';
import { initializeRNG, wireDiceToSeededRng } from '../../game/rng/seed';

interface GameContextValue {
  snapshot: RunSnapshot | null;
  map: DungeonMap | null;
  party: Party | null;
  notes: string[];
  lastCombat: CombatEvent[];
  startRun: (party: Party, seed: string, length?: 'full' | 'slice') => void;
  execute: (action: GameAction) => Promise<void>;
  reset: () => void;
}

const GameContext = createContext<GameContextValue | null>(null);

export function GameProvider({ children }: { children: ReactNode }) {
  const gsmRef = useRef<GameStateManager | null>(null);
  const [snapshot, setSnapshot] = useState<RunSnapshot | null>(null);
  const [map, setMap] = useState<DungeonMap | null>(null);
  const [party, setParty] = useState<Party | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [lastCombat, setLastCombat] = useState<CombatEvent[]>([]);

  const startRun = useCallback((p: Party, seed: string, length: 'full' | 'slice' = 'full') => {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const dungeon = generateDungeon(seed, length === 'slice' ? SLICE_DUNGEON : DEFAULT_DUNGEON);
    const gsm = new GameStateManager(p, dungeon, seed);
    gsmRef.current = gsm;
    setParty(p);
    setMap(dungeon);
    setSnapshot(gsm.snapshot());
    setNotes(['You enter the dungeon.']);
    setLastCombat([]);
  }, []);

  const execute = useCallback(async (action: GameAction) => {
    const gsm = gsmRef.current;
    if (!gsm) return;
    const result = await gsm.execute(action);
    setSnapshot(gsm.snapshot());
    if (result.notes?.length) setNotes(result.notes);
    if (!result.ok && result.error) setNotes([`⚠ ${result.error}`]);
    const log = gsm.combatLog();
    if (log) setLastCombat([...log.events]);
    // Party mutated in place; force a re-render by cloning the ref.
    setParty((prev) => prev);
  }, []);

  const reset = useCallback(() => {
    gsmRef.current = null;
    setSnapshot(null);
    setMap(null);
    setParty(null);
    setNotes([]);
    setLastCombat([]);
  }, []);

  const value = useMemo(
    () => ({ snapshot, map, party, notes, lastCombat, startRun, execute, reset }),
    [snapshot, map, party, notes, lastCombat, startRun, execute, reset],
  );

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used within a GameProvider');
  return ctx;
}
