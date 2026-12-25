/**
 * Heirlooms: permanent, cross-run unlocks the player chooses between before each descent. They
 * open through play (floors reached, elites slain, runs won) or are bought with Echoes, and only
 * {@link HEIRLOOM_SLOTS} can be carried at once. Distinct from the in-run Relics of `rooms/relics`.
 *
 * @module game/meta/heirlooms
 */

import type { Ability, Character } from '../../engine/character';
import type { Party } from '../party/Party';
import { MAGIC_ITEMS } from '../loot/magicItems';
import { awardItem, isConsumable } from '../loot/generate';
import { applyClassFeatures, featureState, type FeatureState } from '../progression/classFeatures';
import { Seed } from '../rng/seed';
import type { MetaState } from './metaStore';

export const HEIRLOOM_SLOTS = 3;

export type HeirloomId =
  | 'vanguards-stride'
  | 'tactical-reposition'
  | 'high-ground'
  | 'flanking-mastery'
  | 'opening-gambit'
  | 'heirloom-potion'
  | 'arcane-battery'
  | 'quick-draw'
  | 'second-wind-reserve'
  | 'cross-class'
  | 'expanded-armory'
  | 'veterans-background'
  | 'fate-token'
  | 'scavengers-eye'
  | 'mercenary-contract';

/** A lifetime tally an heirloom can hang its unlock on. */
type MetaTally =
  | 'runsCompleted'
  | 'runsWon'
  | 'bestFloor'
  | 'monstersSlain'
  | 'elitesSlain'
  | 'bestBurdenWon';

export interface Heirloom {
  id: HeirloomId;
  group: 'Ground' | 'Reserves' | 'Training' | 'Fortune';
  name: string;
  desc: string;
  unlock: { cost: number } | { tally: MetaTally; at: number; text: string };
}

export const HEIRLOOMS: Heirloom[] = [
  {
    id: 'vanguards-stride',
    group: 'Ground',
    name: "Vanguard's Stride",
    desc: 'Everyone moves 10 feet farther on the first turn of each fight.',
    unlock: { tally: 'bestFloor', at: 5, text: 'Reach floor 5' },
  },
  {
    id: 'tactical-reposition',
    group: 'Ground',
    name: 'Tactical Reposition',
    desc: 'Once per run, swap places with an adjacent ally. It costs nothing.',
    unlock: { tally: 'bestFloor', at: 8, text: 'Reach floor 8' },
  },
  {
    id: 'high-ground',
    group: 'Ground',
    name: 'High Ground Instinct',
    desc: '+1 to attack rolls while standing next to cover or above the target.',
    unlock: { cost: 120 },
  },
  {
    id: 'flanking-mastery',
    group: 'Ground',
    name: 'Flanking Mastery',
    desc: 'Melee hits against a flanked enemy deal 2 more damage.',
    unlock: { tally: 'monstersSlain', at: 60, text: 'Slay 60 monsters' },
  },
  {
    id: 'opening-gambit',
    group: 'Ground',
    name: 'Opening Gambit',
    desc: 'The party rolls Initiative with Advantage in the first fight of the run.',
    unlock: { tally: 'runsCompleted', at: 1, text: 'Finish a run' },
  },
  {
    id: 'heirloom-potion',
    group: 'Reserves',
    name: 'Heirloom Potion',
    desc: 'Start with a Potion of Healing.',
    unlock: { tally: 'runsCompleted', at: 1, text: 'Finish a run' },
  },
  {
    id: 'arcane-battery',
    group: 'Reserves',
    name: 'Arcane Battery',
    desc: 'Once per run, recover a level 1 slot, a Focus Point or a Rage as a bonus action.',
    unlock: { tally: 'bestFloor', at: 10, text: 'Reach floor 10' },
  },
  {
    id: 'quick-draw',
    group: 'Reserves',
    name: 'Quick-Draw Belt',
    desc: 'The first potion drunk in each fight costs no bonus action.',
    unlock: { cost: 150 },
  },
  {
    id: 'second-wind-reserve',
    group: 'Reserves',
    name: 'Second Wind Reserve',
    desc: 'Everyone starts with temporary hit points equal to level plus Constitution modifier.',
    unlock: { cost: 90 },
  },
  {
    id: 'cross-class',
    group: 'Training',
    name: 'Cross-Class Training',
    desc: 'One adventurer learns a Fighting Style or a cantrip from another class.',
    unlock: { tally: 'runsWon', at: 1, text: 'Win a run' },
  },
  {
    id: 'expanded-armory',
    group: 'Training',
    name: 'Expanded Armory',
    desc: 'One adventurer starts with a halberd, whip, hand crossbow or alchemical bombs.',
    unlock: { tally: 'elitesSlain', at: 12, text: 'Slay 12 elites' },
  },
  {
    id: 'veterans-background',
    group: 'Training',
    name: "Veteran's Background",
    desc: 'One adventurer gains proficiency in another saving throw or skill.',
    unlock: { tally: 'runsCompleted', at: 5, text: 'Finish 5 runs' },
  },
  {
    id: 'fate-token',
    group: 'Fortune',
    name: 'Fate Token',
    desc: "Once per run, reroll an elite's spoils or a merchant's stock.",
    unlock: { cost: 200 },
  },
  {
    id: 'scavengers-eye',
    group: 'Fortune',
    name: "Scavenger's Eye",
    desc: 'Elites leave 25% more gold and sometimes drop a potion or tool as well.',
    unlock: { tally: 'elitesSlain', at: 5, text: 'Slay 5 elites' },
  },
  {
    id: 'mercenary-contract',
    group: 'Fortune',
    name: 'Mercenary Contract',
    desc: 'Start with an uncommon magic item. Every enemy has 10% more hit points.',
    unlock: { tally: 'bestBurdenWon', at: 1, text: 'Win a run at Burden 1 or higher' },
  },
];

export function heirloomUnlocked(meta: MetaState, h: Heirloom): boolean {
  return 'cost' in h.unlock ? meta.heirlooms.includes(h.id) : meta[h.unlock.tally] >= h.unlock.at;
}

/** Buy an Echoes-priced heirloom. Unchanged state when it can't be bought. */
export function buyHeirloom(meta: MetaState, id: string): MetaState {
  const h = HEIRLOOMS.find((x) => x.id === id);
  if (!h || !('cost' in h.unlock) || heirloomUnlocked(meta, h)) return meta;
  if (meta.currency < h.unlock.cost) return meta;
  return {
    ...meta,
    currency: meta.currency - h.unlock.cost,
    heirlooms: [...meta.heirlooms, h.id],
  };
}

/** Pack or unpack an heirloom for the next run. Unchanged when locked or the pack is full. */
export function toggleCarried(meta: MetaState, id: string): MetaState {
  if (meta.carried.includes(id)) {
    return { ...meta, carried: meta.carried.filter((x) => x !== id) };
  }
  const h = HEIRLOOMS.find((x) => x.id === id);
  if (!h || !heirloomUnlocked(meta, h) || meta.carried.length >= HEIRLOOM_SLOTS) return meta;
  return { ...meta, carried: [...meta.carried, id] };
}

/* -- start-of-run effects -- */

/** Applies the carried heirlooms that act once, on the fresh party. */
export function applyHeirlooms(party: Party, carried: readonly string[], seed: string): void {
  if (carried.includes('heirloom-potion')) party.members[0].addItem({ name: 'Potion of Healing' });
  if (carried.includes('second-wind-reserve')) {
    for (const m of party.members) {
      m.addTempHP(Math.max(1, (m.level ?? 1) + m.abilityModifier('con')), {
        source: 'Second Wind Reserve',
      });
    }
  }
  if (carried.includes('mercenary-contract')) {
    const pool = MAGIC_ITEMS.filter(
      (i) => i.rarity === 'uncommon' && !isConsumable(i) && !i.utility,
    );
    awardItem(party, new Seed(`${seed}:contract`).choice(pool));
  }
}

/* -- party-creation choices -- */

export type CreationHeirloom = 'cross-class' | 'expanded-armory' | 'veterans-background';

/** Who receives a creation heirloom, and which of its options. */
export type HeirloomPicks = Partial<Record<CreationHeirloom, { pc: string; option: string }>>;

const STYLES: Array<[NonNullable<FeatureState['fightingStyle']>, string]> = [
  ['defense', 'Defense'],
  ['dueling', 'Dueling'],
  ['archery', 'Archery'],
  ['great-weapon', 'Great Weapon Fighting'],
  ['protection', 'Protection'],
];
const CANTRIPS: Array<[string, string]> = [
  ['fire-bolt', 'Fire Bolt'],
  ['ray-of-frost', 'Ray of Frost'],
  ['sacred-flame', 'Sacred Flame'],
  ['eldritch-blast', 'Eldritch Blast'],
];
const ARMORY = ['Halberd', 'Whip', 'Hand Crossbow', 'Alchemical Bombs'];
const SAVES: Array<[Ability, string]> = [
  ['str', 'Strength'],
  ['dex', 'Dexterity'],
  ['con', 'Constitution'],
  ['int', 'Intelligence'],
  ['wis', 'Wisdom'],
  ['cha', 'Charisma'],
];
const SKILLS = ['Athletics', 'Acrobatics', 'Stealth', 'Arcana', 'Perception', 'Persuasion'];

/** What `pc` could take from a creation heirloom: nothing they already have. */
export function heirloomOptions(
  id: CreationHeirloom,
  pc: Character,
): Array<{ value: string; label: string }> {
  if (id === 'expanded-armory') return ARMORY.map((w) => ({ value: w, label: w }));
  if (id === 'cross-class') {
    return [
      ...(featureState(pc).fightingStyle ? [] : STYLES).map(([v, l]) => ({
        value: `style:${v}`,
        label: `Fighting Style: ${l}`,
      })),
      ...CANTRIPS.filter(([slug]) => !pc.cantripsKnown.includes(slug)).map(([v, l]) => ({
        value: `cantrip:${v}`,
        label: `Cantrip: ${l}`,
      })),
    ];
  }
  return [
    ...SAVES.filter(([a]) => !(pc.savingThrowProficiencies ?? []).includes(a)).map(([v, l]) => ({
      value: `save:${v}`,
      label: `${l} saves`,
    })),
    ...SKILLS.filter((s) => !(pc.proficiencies ?? []).includes(s)).map((s) => ({
      value: `skill:${s}`,
      label: s,
    })),
  ];
}

export function applyHeirloomPicks(party: Party, picks: HeirloomPicks): void {
  for (const [id, pick] of Object.entries(picks)) {
    const pc = party.member(pick.pc);
    if (!pc) continue;
    if (id === 'expanded-armory') {
      // Weapons are used in pack order, so it goes on top. No slot: a +1 Weapon's must stay free.
      pc.inventory.unshift({ name: pick.option, equipped: true });
      continue;
    }
    const [kind, value] = pick.option.split(':');
    if (kind === 'style') {
      pc.featureState = { ...pc.featureState, fightingStyle: value };
      applyClassFeatures(pc);
    } else if (kind === 'cantrip') {
      pc.cantripsKnown = [...pc.cantripsKnown, value];
      const best = (['int', 'wis', 'cha'] as const).reduce((a, b) =>
        pc.abilityModifier(b) > pc.abilityModifier(a) ? b : a,
      );
      pc.addTrait({ name: 'Cross-Class Training', source: 'feat', spellcastingAbility: best });
    } else if (kind === 'save') {
      pc.savingThrowProficiencies = [...(pc.savingThrowProficiencies ?? []), value as Ability];
    } else if (kind === 'skill') {
      pc.proficiencies = [...(pc.proficiencies ?? []), value];
    }
  }
}
