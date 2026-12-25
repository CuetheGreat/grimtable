/**
 * React bridge to the run state machine. Holds the GameStateManager in a ref and mirrors its
 * snapshot into React state; the UI dispatches GameActions through `execute`.
 *
 * @module ui/context/GameContext
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { GameStateManager, type RunSnapshot } from '../../game/state/GameStateManager';
import type { GameAction } from '../../game/state/actions';
import type { Party } from '../../game/party/Party';
import type { DungeonMap } from '../../game/dungeon/types';

import { generateDungeon } from '../../game/dungeon/generator';
import { DEFAULT_DUNGEON, SLICE_DUNGEON } from '../../game/dungeon/config';
import { TUNING } from '../../game/config/tuning';
import { initializeRNG } from '../../game/rng/seed';
import {
  saveRun,
  loadRun,
  deleteSave,
  getSaveMeta,
  type SaveMeta,
} from '../../game/save/saveSystem';
import { enrichPartyTraits } from '../../game/progression/createParty';
import { srdFinders } from '../../data/srdFinders';
import {
  loadMeta,
  saveMeta as persistMeta,
  buyBoon as buyBoonPure,
  awardRunRewards,
  type MetaState,
} from '../../game/meta/metaStore';
import { applyBoons } from '../../game/meta/applyBoons';
import {
  applyHeirlooms,
  buyHeirloom as buyHeirloomPure,
  toggleCarried as toggleCarriedPure,
} from '../../game/meta/heirlooms';

type CombatView = NonNullable<ReturnType<GameStateManager['combatView']>>;

interface GameContextValue {
  snapshot: RunSnapshot | null;
  map: DungeonMap | null;
  party: Party | null;
  notes: string[];
  combat: CombatView | null;
  saveMeta: SaveMeta | null;
  meta: MetaState;
  lastReward: number | null;
  startRun: (party: Party, seed: string, length?: 'full' | 'slice', burden?: number) => void;
  continueRun: () => Promise<boolean>;
  execute: (action: GameAction) => Promise<void>;
  /** Leave a finished fight. Until CombatView calls this, `combat` holds the fight's last state. */
  leaveFight: () => void;
  /** Fresh action list from the live state machine — call during render. */
  actionsNow: () => GameAction[];
  /** Live AoE aim preview for the combat reticle. Read-only — safe to call on pointer-move. */
  aoePreview: GameStateManager['aoePreview'];
  /** Live Breath Weapon aim preview. Read-only. */
  breathPreview: GameStateManager['breathPreview'];
  buyBoon: (id: string) => void;
  buyHeirloom: (id: string) => void;
  toggleCarried: (id: string) => void;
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
  const [meta, setMeta] = useState<MetaState>(() => loadMeta());
  const [lastReward, setLastReward] = useState<number | null>(null);
  const runCredited = useRef(false);

  /** Everything the screen should show once the finished fight has been played out. */
  const afterFight = useRef<(() => void) | null>(null);

  const mount = useCallback((gsm: GameStateManager) => {
    afterFight.current = null;
    gsmRef.current = gsm;
    setParty(gsm.party);
    setMap(gsm.map);
    setSnapshot(gsm.snapshot());
    setCombat(gsm.combatView());
  }, []);

  const startRun = useCallback(
    (p: Party, seed: string, length: 'full' | 'slice' = 'full', burden = 0) => {
      // Seed the global RNG for the reproducible world systems (dungeon graph, encounters, loot,
      // ability scores, battlefield). Dice are deliberately NOT wired to it — combat and
      // skill-check rolls stay on the engine's Math.random default so a reload re-randomises and
      // a shared seed reproduces the world, not the playthrough. Tests opt in via enableSeededDice.
      initializeRNG(seed);
      const current = loadMeta();
      const { extraShortRests } = applyBoons(p, current);
      applyHeirlooms(p, current.carried, seed);
      const dungeon = generateDungeon(seed, length === 'slice' ? SLICE_DUNGEON : DEFAULT_DUNGEON);
      const gsm = new GameStateManager(p, dungeon, seed, {
        shortRestsPerFloor: TUNING.SHORT_RESTS_PER_FLOOR + extraShortRests,
        burden,
        heirlooms: current.carried,
      });
      runCredited.current = false;
      setLastReward(null);
      mount(gsm);
      setNotes(['You enter the dungeon.']);
      saveRun(gsm);
      setSaveMeta(getSaveMeta());
    },
    [mount],
  );

  const continueRun = useCallback(async () => {
    const { gsm, error } = loadRun();
    if (!gsm) {
      if (error) setNotes([`⚠ ${error}`]);
      return false;
    }
    // Re-seed the global RNG for the reproducible world systems (see startRun). Dice are not
    // wired — a reload re-randomises upcoming combat / skill-check rolls, which is intended.
    initializeRNG(gsm.seed);
    // Retrofit species traits / origin feats onto saves made before those systems existed.
    await enrichPartyTraits(gsm.party, srdFinders);
    mount(gsm);
    setNotes(['You return to the dungeon.']);
    return true;
  }, [mount]);

  const execute = useCallback(async (action: GameAction) => {
    const gsm = gsmRef.current;
    if (!gsm) return;
    const fight = gsm.lastFight;
    const result = await gsm.execute(action);
    const publish = () => {
      afterFight.current = null;
      setSnapshot(gsm.snapshot());
      if (result.notes?.length) setNotes(result.notes);
      if (!result.ok && result.error) setNotes([`⚠ ${result.error}`]);
      setCombat(gsm.combatView());
      setParty((prev) => prev); // party mutated in place — force a re-render
    };
    if (action.type === 'combatChoice' && gsm.lastFight !== fight) {
      afterFight.current = publish;
      setCombat(gsm.lastFight);
    } else publish();
    const snap = gsm.snapshot();
    if (gsm.canSave()) {
      saveRun(gsm);
      setSaveMeta(getSaveMeta());
    }
    // Credit meta rewards once, when the run first reaches a terminal phase.
    if ((snap.phase === 'victory' || snap.phase === 'game_over') && !runCredited.current) {
      runCredited.current = true;
      deleteSave();
      setSaveMeta(null);
      const level = Math.max(...gsm.party.members.map((m) => m.level ?? 1));
      const { state, earned } = awardRunRewards(loadMeta(), {
        floorsCleared: snap.stats.floorsCleared,
        won: snap.phase === 'victory',
        level,
        burden: snap.burden,
        monstersSlain: snap.stats.monstersDefeated,
        elitesSlain: snap.stats.elitesDefeated,
      });
      persistMeta(state);
      setMeta(state);
      setLastReward(earned);
    }
  }, []);

  const leaveFight = useCallback(() => afterFight.current?.(), []);

  const actionsNow = useCallback(() => gsmRef.current?.availableActions() ?? [], []);

  const aoePreview = useCallback<GameStateManager['aoePreview']>(
    (slug, cell) => gsmRef.current?.aoePreview(slug, cell) ?? null,
    [],
  );
  const breathPreview = useCallback<GameStateManager['breathPreview']>(
    (cell) => gsmRef.current?.breathPreview(cell) ?? null,
    [],
  );

  const buyBoon = useCallback((id: string) => {
    setMeta((prev) => {
      const { state, ok } = buyBoonPure(prev, id);
      if (ok) persistMeta(state);
      return ok ? state : prev;
    });
  }, []);

  const updateMeta = useCallback((change: (prev: MetaState) => MetaState) => {
    setMeta((prev) => {
      const next = change(prev);
      if (next !== prev) persistMeta(next);
      return next;
    });
  }, []);
  const buyHeirloom = useCallback(
    (id: string) => updateMeta((m) => buyHeirloomPure(m, id)),
    [updateMeta],
  );
  const toggleCarried = useCallback(
    (id: string) => updateMeta((m) => toggleCarriedPure(m, id)),
    [updateMeta],
  );

  const reset = useCallback(() => {
    deleteSave();
    afterFight.current = null;
    gsmRef.current = null;
    setSnapshot(null);
    setMap(null);
    setParty(null);
    setNotes([]);
    setCombat(null);
    setSaveMeta(null);
  }, []);

  const value = useMemo(
    () => ({
      snapshot,
      map,
      party,
      notes,
      combat,
      saveMeta,
      meta,
      lastReward,
      startRun,
      continueRun,
      execute,
      leaveFight,
      actionsNow,
      aoePreview,
      breathPreview,
      buyBoon,
      buyHeirloom,
      toggleCarried,
      reset,
    }),
    [
      snapshot,
      map,
      party,
      notes,
      combat,
      saveMeta,
      meta,
      lastReward,
      startRun,
      continueRun,
      execute,
      leaveFight,
      actionsNow,
      aoePreview,
      breathPreview,
      buyBoon,
      buyHeirloom,
      toggleCarried,
      reset,
    ],
  );

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used within a GameProvider');
  return ctx;
}
