/**
 * Blessings — persistent in-run modifiers granted by God Rooms (docs/core-gameplay-design.md §5).
 * Two mechanisms, both cheap:
 *   - **trait** blessings add a synthetic `Trait` to every living PC (`"Blessing: <name>"`,
 *     `source: 'feat'`). These flow through the existing combat math and serialize for free.
 *   - **mod** blessings set a field on the run's `RunModifiers`, consulted by the
 *     `GameStateManager` (gold, treasure rarity, initiative, trial DC, start-of-combat boons,
 *     per-level HP, short-rest exhaustion clear).
 *
 * `apply()` must be **pure and idempotent** — it is replayed on every save-restore. Trait writes
 * use `removeTrait` then `addTrait`; mod writes set absolute values. One-time party mutations
 * (e.g. an immediate HP bump) live in `onGrant`, which restore does NOT call.
 *
 * @module game/rooms/blessings
 */

import { Seed } from '../rng/seed';
import type { Party } from '../party/Party';
import type { Ability } from '../../engine/character';
import type { GodId } from './pantheon';

export interface RunModifiers {
  goldMult: number;
  treasureRarityStep: number;
  partyInitiativeBonus: number;
  checkDcDelta: number;
  startOfCombatTempHpPerLevel: number;
  freeRerollPerCombat: number;
  bonusMaxHpPerLevel: number;
  shortRestClearsExhaustion: boolean;
  /** The Keeper's Passkey: locked doors open on entry with no check. */
  freeLockOpen: boolean;
  /** The Stormcaller's Thornmantle: a melee attacker that hits a PC takes 1d8 lightning
   *  (a budget-exempt retaliation reaction — see game/combat/reactions). */
  meleeRetaliationLightning: boolean;
}

export const defaultRunModifiers = (): RunModifiers => ({
  goldMult: 1,
  treasureRarityStep: 0,
  partyInitiativeBonus: 0,
  checkDcDelta: 0,
  startOfCombatTempHpPerLevel: 0,
  freeRerollPerCombat: 0,
  bonusMaxHpPerLevel: 0,
  shortRestClearsExhaustion: false,
  freeLockOpen: false,
  meleeRetaliationLightning: false,
});

export type BlessingRarity = 'lesser' | 'greater';

export interface BlessingContext {
  party: Party;
  mods: RunModifiers;
}

export interface Blessing {
  id: string;
  god: GodId;
  name: string;
  rarity: BlessingRarity;
  desc: string;
  /** Pure + idempotent — replayed on restore. */
  apply(ctx: BlessingContext): void;
  /** One-time party mutation on first grant — NOT replayed on restore. */
  onGrant?(ctx: BlessingContext): void;
}

export interface BlessingView {
  id: string;
  name: string;
  rarity: BlessingRarity;
  desc: string;
}

type ChallengeOutcome = 'full' | 'partial' | 'zero';

/* -- trait helper -- */

interface TraitFields {
  acBonus?: number;
  attackBonus?: number;
  damageBonus?: number;
  savingThrowBonus?: number;
  abilityCheckBonus?: number;
  saveAdvantageAbilities?: Ability[];
  damageResistances?: string[];
}

/** Idempotently (re)apply a named synthetic trait to every living party member. */
function setTrait(party: Party, name: string, fields: TraitFields): void {
  for (const m of party.members) {
    if (m.isDead()) continue;
    if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
    m.addTrait({ name, source: 'feat', ...fields });
  }
}

const traitBlessing = (
  id: string,
  god: GodId,
  name: string,
  rarity: BlessingRarity,
  desc: string,
  fields: TraitFields,
): Blessing => ({
  id,
  god,
  name,
  rarity,
  desc,
  apply: (ctx) => setTrait(ctx.party, `Blessing: ${name}`, fields),
});

const modBlessing = (
  id: string,
  god: GodId,
  name: string,
  rarity: BlessingRarity,
  desc: string,
  set: (mods: RunModifiers) => void,
  onGrant?: (ctx: BlessingContext) => void,
): Blessing => ({ id, god, name, rarity, desc, apply: (ctx) => set(ctx.mods), onGrant });

/* -- the catalogue -- */

const LIST: Blessing[] = [
  // The Warlord
  traitBlessing('warlord-edge', 'warlord', "Warlord's Edge", 'lesser', '+1 to all attack rolls, party-wide.', { attackBonus: 1 }),
  traitBlessing('warlord-guard', 'warlord', 'Disciplined Guard', 'lesser', '+1 AC, party-wide.', { acBonus: 1 }),
  traitBlessing('warlord-onslaught', 'warlord', 'Onslaught', 'greater', '+2 to weapon damage rolls, party-wide.', { damageBonus: 2 }),

  // The Veiled Lady
  modBlessing('veiled-fortune', 'veiled-lady', "Fortune's Favor", 'greater', 'Every PC starts each combat with Heroic Inspiration (one free reroll).', (m) => { m.freeRerollPerCombat = 1; }),
  modBlessing('veiled-hoard', 'veiled-lady', 'Hidden Hoard', 'lesser', 'Treasure rooms roll one rarity step higher.', (m) => { m.treasureRarityStep = 1; }),
  modBlessing('veiled-purse', 'veiled-lady', 'Silvered Purse', 'lesser', '+25% gold from treasure and events.', (m) => { m.goldMult = 1.25; }),

  // The Dawnfather
  modBlessing('dawn-succor', 'dawnfather', "Dawn's Succor", 'greater', 'The party starts every combat with temporary HP equal to character level.', (m) => { m.startOfCombatTempHpPerLevel = 1; }),
  traitBlessing('dawn-ward', 'dawnfather', 'Warding Light', 'lesser', '+1 to all saving throws, party-wide.', { savingThrowBonus: 1 }),
  traitBlessing('dawn-resolve', 'dawnfather', 'Unbowed Resolve', 'lesser', 'Advantage on Wisdom saving throws, party-wide.', { saveAdvantageAbilities: ['wis'] }),

  // The Deep Mother
  modBlessing(
    'deep-vigor',
    'deep-mother',
    'Deep Vigor',
    'greater',
    '+3 maximum HP per character level, party-wide.',
    (m) => { m.bonusMaxHpPerLevel = 3; },
    (ctx) => {
      for (const mem of ctx.party.members) {
        if (mem.isDead()) continue;
        const bump = 3 * (mem.level ?? 1);
        mem.maxHP += bump;
        if (mem.hp > 0) mem.hp += bump;
      }
    },
  ),
  traitBlessing('deep-hide', 'deep-mother', 'Toxic Hide', 'lesser', 'Resistance to poison damage, party-wide.', { damageResistances: ['poison'] }),
  modBlessing('deep-rest', 'deep-mother', 'Rooted Endurance', 'lesser', 'Short rests also remove one level of exhaustion, party-wide.', (m) => { m.shortRestClearsExhaustion = true; }),

  // The Stormcaller
  modBlessing('storm-haste', 'stormcaller', "Storm's Haste", 'lesser', '+4 to party initiative.', (m) => { m.partyInitiativeBonus = 4; }),
  traitBlessing('storm-surge', 'stormcaller', 'Tempest Surge', 'greater', '+1 to attack and +1 to weapon damage, party-wide.', { attackBonus: 1, damageBonus: 1 }),
  traitBlessing('storm-reflex', 'stormcaller', 'Tempest Reflexes', 'lesser', 'Advantage on Dexterity saving throws, party-wide.', { saveAdvantageAbilities: ['dex'] }),

  // The Keeper of Doors
  modBlessing('keeper-threshold', 'keeper-of-doors', 'Insight of the Threshold', 'lesser', 'Future god trials roll at −2 DC, and locked doors open at your touch.', (m) => { m.checkDcDelta = -2; m.freeLockOpen = true; }),
  traitBlessing('keeper-lore', 'keeper-of-doors', 'Borrowed Lore', 'lesser', '+1 to all ability checks, party-wide.', { abilityCheckBonus: 1 }),
  traitBlessing('keeper-wards', 'keeper-of-doors', 'Unseen Wards', 'greater', '+1 AC and +1 to all saving throws, party-wide.', { acBonus: 1, savingThrowBonus: 1 }),
];

export const BLESSINGS: Record<string, Blessing> = Object.fromEntries(LIST.map((b) => [b.id, b]));

export function blessingById(id: string): Blessing | undefined {
  return BLESSINGS[id];
}

export function blessingsForGod(godId: GodId): Blessing[] {
  return LIST.filter((b) => b.god === godId);
}

/** All `greater` blessings — the pool The Tithe draws a no-trial boon from. */
export function greaterBlessings(): Blessing[] {
  return LIST.filter((b) => b.rarity === 'greater');
}

/** All `lesser` blessings — the pool the Oath Stone grants from when an oath is sworn. */
export function lesserBlessings(): Blessing[] {
  return LIST.filter((b) => b.rarity === 'lesser');
}

export function blessingView(b: Blessing): BlessingView {
  return { id: b.id, name: b.name, rarity: b.rarity, desc: b.desc };
}

/**
 * What a god room offers, given the trial outcome and what the party already owns:
 *   full    → up to 3 (any rarity)
 *   partial → up to 2 lesser
 *   zero    → up to 1 lesser (consolation)
 * Never offers an owned blessing; shrinks if the pool is exhausted. Deterministic per `seed`.
 */
export function offerBlessings(
  godId: GodId,
  outcome: ChallengeOutcome,
  ownedIds: string[],
  seed: string,
): Blessing[] {
  const owned = new Set(ownedIds);
  let pool = blessingsForGod(godId).filter((b) => !owned.has(b.id));
  const count = outcome === 'full' ? 3 : outcome === 'partial' ? 2 : 1;
  if (outcome !== 'full') pool = pool.filter((b) => b.rarity === 'lesser');

  return new Seed(`${seed}:offer`).shuffle([...pool]).slice(0, count);
}
