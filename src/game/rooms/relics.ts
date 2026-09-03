/**
 * Relics (docs/core-gameplay-design.md §12.6) — a passive tier *below* Blessings: no god, no
 * trial, no cap. Granted only by the Reliquary room (choice of 3). Like a `mod` Blessing, a
 * Relic's `apply` is pure + idempotent and is replayed on every save-restore (`rebuildRelics`).
 *
 * @module game/rooms/relics
 */

import { Seed } from '../rng/seed';
import type { Party } from '../party/Party';
import type { RunModifiers } from './blessings';

export interface RelicContext {
  party: Party;
  mods: RunModifiers;
}

export interface Relic {
  id: string;
  name: string;
  desc: string;
  /** Pure + idempotent — replayed on restore. */
  apply(ctx: RelicContext): void;
}

export interface RelicView {
  id: string;
  name: string;
  desc: string;
}

/** Idempotently (re)apply a named synthetic trait to every living party member. */
function setRelicTrait(
  party: Party,
  name: string,
  fields: { acBonus?: number; savingThrowBonus?: number; abilityCheckBonus?: number },
): void {
  for (const m of party.members) {
    if (m.isDead()) continue;
    if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
    m.addTrait({ name, source: 'feat', ...fields });
  }
}

const trait = (
  id: string,
  name: string,
  desc: string,
  fields: { acBonus?: number; savingThrowBonus?: number; abilityCheckBonus?: number },
): Relic => ({
  id,
  name,
  desc,
  apply: (ctx) => setRelicTrait(ctx.party, `Relic: ${name}`, fields),
});

const mod = (id: string, name: string, desc: string, set: (m: RunModifiers) => void): Relic => ({
  id,
  name,
  desc,
  apply: (ctx) => set(ctx.mods),
});

const LIST: Relic[] = [
  trait('perceptive', 'The Watcher’s Eye', '+1 to every ability check, party-wide.', {
    abilityCheckBonus: 1,
  }),
  trait('warded', 'The Ninefold Ward', '+1 to all saving throws, party-wide.', {
    savingThrowBonus: 1,
  }),
  trait('platemind', 'The Iron Mantle', '+1 AC, party-wide.', { acBonus: 1 }),
  mod('swift', 'The Fleet Standard', '+3 to party initiative.', (m) => {
    m.partyInitiativeBonus += 3;
  }),
  mod('restful', 'The Quiet Bell', 'Short rests also shed a level of exhaustion, party-wide.', (m) => {
    m.shortRestClearsExhaustion = true;
  }),
  mod('greedy', 'The Miser’s Coin', '+15% gold from every source.', (m) => {
    m.goldMult *= 1.15;
  }),
  mod('hardy', 'The Deep Root', '+1 max HP per character level gained.', (m) => {
    m.bonusMaxHpPerLevel += 1;
  }),
  mod('keeneyed', 'The Cartomancer’s Lens', 'Every skill check DC is 1 lower.', (m) => {
    m.checkDcDelta -= 1;
  }),
];

export const RELICS: Record<string, Relic> = Object.fromEntries(LIST.map((r) => [r.id, r]));

export function relicById(id: string): Relic | undefined {
  return RELICS[id];
}

export function relicView(r: Relic): RelicView {
  return { id: r.id, name: r.name, desc: r.desc };
}

/** Three relics not already held, seeded. Fewer if the pool is nearly exhausted. */
export function offerRelics(seed: string, ownedIds: string[]): Relic[] {
  const owned = new Set(ownedIds);
  const pool = LIST.filter((r) => !owned.has(r.id));
  return new Seed(seed).shuffle([...pool]).slice(0, 3);
}
