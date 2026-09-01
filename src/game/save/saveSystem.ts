/**
 * localStorage save/load for a run. Ported from dungeon-roguelike/src/game/saveSystem.ts's
 * infrastructure: a guarded `ls` handle, a versioned MIGRATIONS chain with a loop guard, a
 * recursive prototype-pollution guard, and a corrupt-blob quarantine so there is always a clean
 * restart path. The serialized shapes are grimtable's own (RunSave from GameStateManager).
 *
 * @module game/save/saveSystem
 */

import { GameStateManager, type RunSave } from '../state/GameStateManager';

const SAVE_KEY = 'grimtable_save';
const SAVE_VERSION = 1;
const MIGRATION_GUARD = 20;

/** A localStorage handle that is null in SSR / private mode / disabled-storage contexts. */
const ls: Storage | null = (() => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
})();

/** Test seam. */
let store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> | null = ls;
export function __setSaveStore(s: typeof store): void {
  store = s;
}

/** Version-to-version upgraders, applied in sequence. Empty at v1. */
const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {};

function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  let guard = 0;
  while ((raw.version as number) < SAVE_VERSION && guard++ < MIGRATION_GUARD) {
    const from = raw.version as number;
    const up = MIGRATIONS[from];
    if (!up) break;
    raw = up(raw);
    if ((raw.version as number) <= from) break; // migration must advance the version
  }
  return raw;
}

/** Recursively rejects a blob carrying prototype-pollution keys. */
function hasPollutionKeys(value: unknown, depth = 0): boolean {
  if (depth > 12 || value === null || typeof value !== 'object') return false;
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
    if (hasPollutionKeys((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function isRunSave(x: unknown): x is RunSave {
  if (!x || typeof x !== 'object') return false;
  const s = x as Partial<RunSave>;
  return (
    typeof s.seed === 'string' &&
    !!s.party &&
    typeof s.party === 'object' &&
    Array.isArray((s.party as { members?: unknown[] }).members) &&
    !!s.map &&
    typeof (s.map as { entranceId?: unknown }).entranceId === 'string' &&
    !!s.run &&
    typeof (s.run as { floor?: unknown }).floor === 'number'
  );
}

function quarantine(raw: string): void {
  if (!store) return;
  try {
    store.setItem(`${SAVE_KEY}_corrupt_${Date.now()}`, raw);
    store.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}

/** Persist the current run. Returns false when it can't be saved (mid-combat) or storage is unavailable. */
export function saveRun(gsm: GameStateManager): boolean {
  if (!store || !gsm.canSave()) return false;
  try {
    store.setItem(SAVE_KEY, JSON.stringify(gsm.serialize()));
    return true;
  } catch {
    return false;
  }
}

export interface LoadResult {
  gsm: GameStateManager | null;
  error?: string;
}

/** Load the saved run, running migrations and validation. Quarantines a corrupt blob. */
export function loadRun(): LoadResult {
  if (!store) return { gsm: null };
  const raw = safeGet(SAVE_KEY);
  if (!raw) return { gsm: null };
  try {
    let parsed = JSON.parse(raw) as Record<string, unknown>;
    if (hasPollutionKeys(parsed)) {
      quarantine(raw);
      return { gsm: null, error: 'save rejected (unsafe keys)' };
    }
    parsed = migrate(parsed);
    if (!isRunSave(parsed)) {
      quarantine(raw);
      return { gsm: null, error: 'save is not a valid run' };
    }
    return { gsm: GameStateManager.restore(parsed) };
  } catch {
    quarantine(raw);
    return { gsm: null, error: 'save could not be parsed' };
  }
}

export function hasSave(): boolean {
  return !!safeGet(SAVE_KEY);
}

export function deleteSave(): void {
  try {
    store?.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}

export interface SaveMeta {
  seed: string;
  floor: number;
  level: number;
  party: string[];
}

/** Lightweight metadata for a "Continue" button without deserializing the whole run. */
export function getSaveMeta(): SaveMeta | null {
  const raw = safeGet(SAVE_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as RunSave;
    if (!isRunSave(s)) return null;
    const members = s.party.members;
    return {
      seed: s.seed,
      floor: s.run.floor,
      level: Math.max(...members.map((m) => m.level ?? 1)),
      party: members.map((m) => m.name),
    };
  } catch {
    return null;
  }
}

function safeGet(key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
