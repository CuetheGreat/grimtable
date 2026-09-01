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

import { generateDungeon } from '../../game/dungeon/generator';
import { DEFAULT_DUNGEON, SLICE_DUNGEON } from '../../game/dungeon/config';
import { initializeRNG, wireDiceToSeededRng } from '../../game/rng/seed';
import { saveRun, loadRun, deleteSave, getSaveMeta, type SaveMeta } from '../../game/save/saveSystem';

type CombatView = NonNullable<ReturnType<GameStateManager['combatView']>>;

interface GameContextValue {
  snapshot: RunSnapshot | null;
  map: DungeonMap | null;
  party: Party | null;
  notes: string[];
  combat: CombatView | null;
  saveMeta: SaveMeta | null;
  startRun: (party: Party, seed: string, length?: 'full' | 'slice') => void;
  continueRun: () => boolean;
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
  const [combat, setCombat] = useState<CombatView | null>(null);
  const [saveMeta, setSaveMeta] = useState<SaveMeta | null>(() => getSaveMeta());

  const mount = useCallback((gsm: GameStateManager) => {
    gsmRef.current = gsm;
    setParty(gsm.party);
    setMap(gsm.map);
    setSnapshot(gsm.snapshot());
    setCombat(gsm.combatView());
  }, []);

  const startRun = useCallback(
    (p: Party, seed: string, length: 'full' | 'slice' = 'full') => {
      initializeRNG(seed);
      wireDiceToSeededRng();
      const dungeon = generateDungeon(seed, length === 'slice' ? SLICE_DUNGEON : DEFAULT_DUNGEON);
      const gsm = new GameStateManager(p, dungeon, seed);
      mount(gsm);
      setNotes(['You enter the dungeon.']);
      saveRun(gsm);
      setSaveMeta(getSaveMeta());
    },
    [mount],
  );

  const continueRun = useCallback(() => {
    const { gsm, error } = loadRun();
    if (!gsm) {
      if (error) setNotes([`⚠ ${error}`]);
      return false;
    }
    initializeRNG(gsm.seed);
    wireDiceToSeededRng();
    mount(gsm);
    setNotes(['You return to the dungeon.']);
    return true;
  }, [mount]);

  const execute = useCallback(async (action: GameAction) => {
    const gsm = gsmRef.current;
    if (!gsm) return;
    const result = await gsm.execute(action);
    setSnapshot(gsm.snapshot());
    if (result.notes?.length) setNotes(result.notes);
    if (!result.ok && result.error) setNotes([`⚠ ${result.error}`]);
    setCombat(gsm.combatView());
    setParty((prev) => prev); // party mutated in place — force a re-render
    if (gsm.canSave()) {
      saveRun(gsm);
      setSaveMeta(getSaveMeta());
    }
  }, []);

  const reset = useCallback(() => {
    deleteSave();
    gsmRef.current = null;
    setSnapshot(null);
    setMap(null);
    setParty(null);
    setNotes([]);
    setCombat(null);
    setSaveMeta(null);
  }, []);

  const value = useMemo(
    () => ({ snapshot, map, party, notes, combat, saveMeta, startRun, continueRun, execute, reset }),
    [snapshot, map, party, notes, combat, saveMeta, startRun, continueRun, execute, reset],
  );

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used within a GameProvider');
  return ctx;
}
