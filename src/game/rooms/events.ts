/**
 * Event rooms — Darkest-Dungeon-style opt-in gambles. A seeded pick from `EVENT_TABLE` (weighted
 * by act); each event offers 2-4 options, always including one strictly-safe "Leave". An option
 * may gate on a resource (`requires`) and/or resolve a skill check (`check`) whose pass/fail
 * picks which `EventEffect[]` lands.
 *
 * Persistence: only the event **id** is stored on the run save; the `DungeonEvent` (with its
 * `weight` function) is re-looked-up from `EVENT_TABLE`. Once resolved the room returns to
 * exploration, so a save/restore mid-event can never double-apply an outcome.
 *
 * @module game/rooms/events
 */

import { withArmorClass } from '../loot/equipment';
import type { Ability } from '../../engine/character';
import type { Party } from '../party/Party';
import { Seed } from '../rng/seed';
import { weightedPick } from '../../utils/weightedPick';
import { awardItem, rollOneItem, rollTreasure } from '../loot/generate';
import { MAGIC_ITEMS, itemValue } from '../loot/magicItems';
import { TUNING } from '../config/tuning';
import { resolveSoloCheck, type Thematic, type Tier } from './skillCheck';

export type Act = 1 | 2 | 3;

export type EventEffect =
  | { kind: 'gainGold'; amount: number }
  | { kind: 'gainGoldRoll' }
  | { kind: 'loseGold'; amount: number; pct?: boolean }
  | { kind: 'gainItem'; rarityStep?: number; consumable?: boolean }
  | { kind: 'healPct'; pct: number; target?: 'party' | 'one' }
  | { kind: 'damagePct'; pct: number; target?: 'party' | 'one' }
  | { kind: 'exhaustion'; levels: number; target?: 'party' | 'one' }
  | { kind: 'condition'; name: string; target?: 'party' | 'one' }
  | { kind: 'gainEmberstone'; amount: number }
  | { kind: 'salvageItem' } // consume the least-valuable held magic item → Emberstone by rarity
  | { kind: 'wheelSpin' } // seeded pick of one WHEEL_SEGMENTS entry, then apply its effects
  | { kind: 'gainNamedItem'; name: string } // award a specific MAGIC_ITEMS entry (incl. utility/quest)
  | { kind: 'burnMaxHp'; pct: number } // permanent −pct% max HP this run (pure — mutates party)
  | { kind: 'partyDamageBuff'; amount: number } // a 'Blood Rite' trait, +dmg until the next long rest
  | { kind: 'elementalWeapons'; element: 'fire' | 'cold' | 'lightning'; amount: number } // permanent
  | { kind: 'applyCurse'; id: string; label: string } // → runEffects (the GSM owns curseIds)
  | { kind: 'grantGreaterBlessing' } // → runEffects (the GSM owns blessingIds / mods)
  | { kind: 'grantAutoStabilize' } // → runEffects (the GSM owns the charge counter)
  | { kind: 'swearOath'; oath: OathKind } // → runEffects (the GSM owns the active oath)
  | { kind: 'trophyBuff' }; // → runEffects (the GSM scales it off RunStats.monstersDefeated)

/** The Oath Stone's three self-restrictions (docs/core-gameplay-design.md §12.2). */
export type OathKind = 'no-long-rest' | 'no-shop' | 'melee-only';

/** Run-scoped effects an event asks the GameStateManager to apply (it owns curse/blessing state). */
export type RunEffect =
  | { kind: 'curse'; id: string; label: string }
  | { kind: 'grantGreaterBlessing' }
  | { kind: 'grantAutoStabilize' }
  | { kind: 'swearOath'; oath: OathKind }
  | { kind: 'trophyBuff' };

export interface EventRequirement {
  item?: string;
  feat?: string;
  ability?: Ability;
  gold?: number;
}

export interface EventCheck {
  ability?: Ability;
  skill?: string;
  tier: Tier;
  thematic?: Thematic;
  /** Ability-check tags routing skill-check gear (see game/rooms/skillCheck). */
  tags?: string[];
}

export interface EventOption {
  label: string;
  requires?: EventRequirement;
  check?: EventCheck;
  outcomes: { onPass: EventEffect[]; onFail?: EventEffect[] };
  /** The always-present, strictly-safe "Leave" — no check, no requirement, no effect. */
  safe?: true;
}

export interface DungeonEvent {
  id: string;
  title: string;
  body: string;
  weight: (act: Act) => number;
  options: EventOption[];
}

/* -- serializable projections for the UI (no functions) -- */

export interface EventOptionView {
  label: string;
  disabled: boolean;
  hint?: string;
}

export interface DungeonEventView {
  id: string;
  title: string;
  body: string;
  options: EventOptionView[];
}

/* -- the table -- */

const LEAVE: EventOption = { label: 'Leave', safe: true, outcomes: { onPass: [] } };

export const EVENT_TABLE: DungeonEvent[] = [
  {
    id: 'bound-merchant',
    title: 'The Bound Merchant',
    body: 'A trader hangs trussed in a net, cut off mid-journey by something with teeth.',
    weight: (a) => [0, 3, 2, 1][a],
    options: [
      {
        label: 'Cut him down and hear him out',
        check: { skill: 'Persuasion', ability: 'cha', tier: 'medium' },
        outcomes: {
          onPass: [{ kind: 'gainGold', amount: 60 }, { kind: 'gainItem', consumable: true }],
          onFail: [{ kind: 'loseGold', amount: 10, pct: true }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'shrieking-mushrooms',
    title: 'Shrieking Mushrooms',
    body: 'A cluster of fungus wails when your torchlight touches it. Some caps look potent.',
    weight: (a) => [0, 3, 2, 1][a],
    options: [
      {
        label: 'Harvest the caps',
        check: { skill: 'Nature', ability: 'con', tier: 'medium' },
        outcomes: {
          onPass: [
            { kind: 'gainItem', consumable: true },
            { kind: 'gainItem', consumable: true },
          ],
          onFail: [{ kind: 'condition', name: 'Poisoned', target: 'party' }],
        },
      },
      { label: 'Burn them from a distance', outcomes: { onPass: [] } },
      LEAVE,
    ],
  },
  {
    id: 'gambling-imp',
    title: 'A Gambling Imp',
    body: 'A pot-bellied imp rattles a single die in a cup and grins up at you.',
    weight: () => 2,
    options: [
      {
        label: 'Wager 50 gp on its roll',
        requires: { gold: 50 },
        check: { skill: 'Insight', ability: 'wis', tier: 'medium' },
        outcomes: {
          onPass: [{ kind: 'gainGold', amount: 100 }],
          onFail: [{ kind: 'loseGold', amount: 50 }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'cracked-sarcophagus',
    title: 'Cracked Sarcophagus',
    body: 'The lid is fissured and something glints in the dark seam.',
    weight: (a) => [0, 1, 2, 3][a],
    options: [
      {
        label: 'Force it open',
        check: { ability: 'str', tier: 'hard' },
        outcomes: {
          onPass: [{ kind: 'gainItem', rarityStep: 1 }],
          onFail: [{ kind: 'damagePct', pct: 12, target: 'party' }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'weeping-statue',
    title: 'The Weeping Statue',
    body: 'A weathered saint weeps real water. A collection bowl waits at its feet.',
    weight: () => 2,
    options: [
      {
        label: 'Leave an offering (75 gp)',
        requires: { gold: 75 },
        outcomes: {
          onPass: [{ kind: 'loseGold', amount: 75 }, { kind: 'gainItem' }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'whispering-well',
    title: 'Whispering Well',
    body: 'Voices rise from the shaft in no language you know. The water is very clear.',
    weight: () => 2,
    options: [
      {
        label: 'Drink deep',
        check: { ability: 'con', tier: 'medium' },
        outcomes: {
          onPass: [{ kind: 'healPct', pct: 100, target: 'party' }],
          onFail: [{ kind: 'exhaustion', levels: 1, target: 'one' }],
        },
      },
      {
        label: 'Toss in a coin (100 gp)',
        requires: { gold: 100 },
        outcomes: {
          onPass: [{ kind: 'loseGold', amount: 100 }, { kind: 'gainItem', rarityStep: 1 }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'abandoned-campfire',
    title: 'Abandoned Campfire',
    body: 'Embers still glow. Whoever sat here left in a hurry, and left their packs.',
    weight: (a) => [0, 3, 2, 1][a],
    options: [
      {
        label: 'Search the packs',
        check: { skill: 'Investigation', ability: 'int', tier: 'easy' },
        outcomes: { onPass: [{ kind: 'gainGoldRoll' }], onFail: [] },
      },
      { label: 'Warm the party by the fire', outcomes: { onPass: [{ kind: 'healPct', pct: 15, target: 'party' }] } },
      LEAVE,
    ],
  },
  {
    id: 'caged-familiar',
    title: 'The Caged Familiar',
    body: 'A small creature paces a locked cage, watching your hands, not your faces.',
    weight: () => 2,
    options: [
      {
        label: 'Pick the lock',
        check: { skill: 'Sleight of Hand', ability: 'dex', tier: 'medium' },
        outcomes: {
          onPass: [
            { kind: 'gainItem', consumable: true },
            { kind: 'healPct', pct: 10, target: 'party' },
          ],
          onFail: [{ kind: 'condition', name: 'Frightened', target: 'one' }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'runic-obelisk',
    title: 'Runic Obelisk',
    body: 'A black needle of stone, every face crawling with shifting script.',
    weight: (a) => [0, 1, 2, 3][a],
    options: [
      {
        label: 'Study the script',
        check: { skill: 'Arcana', ability: 'int', tier: 'hard', thematic: 'perfect' },
        outcomes: {
          onPass: [{ kind: 'gainItem', rarityStep: 1 }],
          onFail: [{ kind: 'exhaustion', levels: 1, target: 'one' }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'blood-slick-altar',
    title: 'Blood-Slick Altar',
    body: 'The stone is dark and tacky underfoot. It wants a price paid in kind.',
    weight: (a) => [0, 1, 2, 3][a],
    options: [
      {
        label: 'Pay the altar in blood',
        outcomes: {
          onPass: [
            { kind: 'damagePct', pct: 15, target: 'party' },
            { kind: 'gainItem', rarityStep: 1 },
          ],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'lost-adventurer',
    title: 'The Lost Adventurer',
    body: 'A gaunt figure slumped against the wall — barely alive, or not alive at all.',
    weight: (a) => [0, 3, 2, 1][a],
    options: [
      {
        label: 'Share your rations (25 gp)',
        requires: { gold: 25 },
        outcomes: { onPass: [{ kind: 'loseGold', amount: 25 }, { kind: 'gainItem' }] },
      },
      {
        label: 'Search the body',
        check: { skill: 'Insight', ability: 'wis', tier: 'medium' },
        outcomes: {
          onPass: [{ kind: 'gainGold', amount: 40 }],
          onFail: [{ kind: 'condition', name: 'Frightened', target: 'party' }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'mimic-chest',
    title: 'The Chest That Watches',
    body: 'A fine chest sits alone in the middle of the room. The lid is slightly ajar.',
    weight: () => 2,
    options: [
      {
        label: 'Open it',
        check: { skill: 'Perception', ability: 'dex', tier: 'medium' },
        outcomes: {
          onPass: [{ kind: 'gainGoldRoll' }, { kind: 'gainItem' }],
          onFail: [
            { kind: 'damagePct', pct: 15, target: 'party' },
            { kind: 'condition', name: 'Frightened', target: 'one' },
          ],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'cold-anvil',
    title: 'The Cold Anvil',
    body: 'A forge-shrine gone cold. The anvil still hungers — feed it steel and it gives back emberstone.',
    weight: (a) => [0, 0, 3, 3][a], // acts 2-3 only, where forges exist
    options: [
      {
        label: 'Salvage a trinket you can spare',
        outcomes: { onPass: [{ kind: 'salvageItem' }] },
      },
      {
        label: 'Offer gold to rekindle it (120 gp)',
        requires: { gold: 120 },
        outcomes: {
          onPass: [{ kind: 'loseGold', amount: 120 }, { kind: 'gainEmberstone', amount: 2 }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'wheel-of-fortune',
    title: 'The Wheel of Fortune',
    body:
      'A tall iron wheel, its rim painted in eight worn wedges: 200 gp · a fine trinket · a ' +
      'useful draught · a fat purse · dust and cobwebs · a jolt · a wave of weariness · a ' +
      'sickly haze. One free pull. It will not stop where you want it to.',
    weight: (a) => [0, 3, 4, 3][a],
    options: [
      { label: 'Give the wheel a spin', outcomes: { onPass: [{ kind: 'wheelSpin' }] } },
      LEAVE,
    ],
  },
  {
    id: 'poison-garden',
    title: 'The Poison Garden',
    body:
      'A walled plot choked with black nightshade and weeping sap. A single luminous bloom sits ' +
      'at the centre — and the air between here and there is thick enough to chew.',
    weight: (a) => [0, 4, 3, 2][a],
    options: [
      {
        label: 'Wade to the bloom at the centre',
        check: { ability: 'con', tier: 'medium', tags: ['survival'] },
        outcomes: {
          onPass: [{ kind: 'gainItem', rarityStep: 1 }],
          onFail: [
            { kind: 'condition', name: 'Poisoned', target: 'party' },
            { kind: 'damagePct', pct: 8, target: 'party' },
          ],
        },
      },
      {
        label: 'Walk it calmly — your ward holds',
        requires: { item: 'Periapt of Proof against Poison' },
        outcomes: { onPass: [{ kind: 'gainItem', rarityStep: 1 }] },
      },
      LEAVE,
    ],
  },
  {
    id: 'the-locksmith',
    title: 'The Locksmith',
    body:
      'A hunched artisan at a bench of blanks and files. "Doors, doors, always doors," she ' +
      'mutters. "I can shape you a way through most of them — for coin."',
    weight: (a) => [0, 2, 4, 4][a],
    options: [
      {
        label: 'Buy a Skeleton Key (120 gp)',
        requires: { gold: 120 },
        outcomes: {
          onPass: [
            { kind: 'loseGold', amount: 120 },
            { kind: 'gainNamedItem', name: 'Skeleton Key' },
          ],
        },
      },
      {
        label: 'Commission a Vault Key (400 gp)',
        requires: { gold: 400 },
        outcomes: {
          onPass: [
            { kind: 'loseGold', amount: 400 },
            { kind: 'gainNamedItem', name: 'Vault Key' },
          ],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'arcade-beggars',
    title: 'The Arcade Beggars',
    body:
      'A knot of ragged figures around a cracked lantern, palms out. Feed them and their luck ' +
      'might rub off on you — or a bad throw sours the whole lot and they turn on you.',
    weight: (a) => [0, 3, 2, 2][a],
    options: [
      {
        label: 'Feed the beggars and press your luck (40 gp)',
        requires: { gold: 40 },
        check: { skill: 'Persuasion', ability: 'cha', tier: 'medium', tags: ['social'] },
        outcomes: {
          onPass: [
            { kind: 'loseGold', amount: 40 },
            { kind: 'gainItem' },
            { kind: 'gainItem', consumable: true },
          ],
          onFail: [
            { kind: 'loseGold', amount: 20, pct: true },
            { kind: 'damagePct', pct: 6, target: 'one' },
          ],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'cursed-reliquary',
    title: 'The Cursed Reliquary',
    body:
      'A reliquary of black iron sits open on a bier, and inside it something valuable glints. ' +
      'The air around it is wrong — a low, patient hunger.',
    weight: (a) => [0, 2, 3, 3][a],
    options: [
      {
        label: 'Take the reliquary and bear its weight',
        outcomes: {
          onPass: [
            { kind: 'gainItem', rarityStep: 1 },
            { kind: 'applyCurse', id: 'reliquary', label: "the Reliquary's Hunger" },
          ],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'blood-sacrifice-shrine',
    title: 'The Blood Sacrifice Shrine',
    body:
      'A basin of dark stone, a groove worn into its lip by a thousand offerings. It wants one ' +
      "of you, and it will pay the whole party back in fury — until you next lie down to sleep.",
    weight: (a) => [0, 3, 3, 2][a],
    options: [
      {
        label: 'Open a vein on the altar-stone',
        outcomes: {
          onPass: [
            { kind: 'damagePct', pct: 50, target: 'one' },
            { kind: 'partyDamageBuff', amount: 2 },
          ],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'the-tithe',
    title: 'The Tithe',
    body:
      'A faceless collector waits by a ledger. "A tithe," it says, "paid in living flesh — a ' +
      'tenth of what keeps you all standing. In return, a gift no god need weigh you for."',
    weight: (a) => [0, 1, 2, 3][a],
    options: [
      {
        label: 'Pay the tithe in living flesh',
        outcomes: {
          onPass: [{ kind: 'burnMaxHp', pct: 10 }, { kind: 'grantGreaterBlessing' }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'wandering-sage',
    title: 'The Wandering Sage',
    body:
      'An old traveller sits cross-legged by the path, ringed by rubbings and broken tablets. ' +
      '"Sit," she says. "Answer three questions about what these walls remember, and I will pay you."',
    weight: (a) => [0, 3, 3, 2][a],
    options: [
      {
        label: 'Sit and answer her riddles of history',
        check: { ability: 'int', skill: 'Arcana', tier: 'hard', tags: ['lore', 'arcana'] },
        outcomes: {
          onPass: [{ kind: 'gainItem', rarityStep: 1 }, { kind: 'gainItem', consumable: true }],
          onFail: [],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'elemental-font',
    title: 'The Elemental Font',
    body:
      'A basin of restless energy — flame, frost and stormlight braided together. Dip your steel ' +
      'and it takes on one of them, for the rest of the descent. You may only choose once.',
    weight: (a) => [0, 3, 3, 3][a],
    options: [
      {
        label: 'Bind your steel to fire',
        outcomes: { onPass: [{ kind: 'elementalWeapons', element: 'fire', amount: 2 }] },
      },
      {
        label: 'Bind your steel to cold',
        outcomes: { onPass: [{ kind: 'elementalWeapons', element: 'cold', amount: 2 }] },
      },
      {
        label: 'Bind your steel to lightning',
        outcomes: { onPass: [{ kind: 'elementalWeapons', element: 'lightning', amount: 2 }] },
      },
      LEAVE,
    ],
  },
  {
    id: 'shrine-of-the-fallen',
    title: 'The Shrine of the Fallen',
    body:
      'A cairn of helms and notched blades, tended by no one. Leave something of worth and the ' +
      'dead will spare one of you a bad death — once.',
    weight: (a) => [0, 3, 3, 3][a],
    options: [
      {
        label: 'Leave an offering (60 gp)',
        requires: { gold: 60 },
        outcomes: {
          onPass: [{ kind: 'loseGold', amount: 60 }, { kind: 'grantAutoStabilize' }],
        },
      },
      LEAVE,
    ],
  },
  {
    id: 'trophy-hall',
    title: 'The Trophy Hall',
    body:
      "A gallery of mounted horns, skulls and hides — a tally of everything the dungeon's thrown " +
      'at you. Claim a trophy and wear the kills like armour.',
    weight: (a) => [0, 2, 3, 3][a],
    options: [
      { label: 'Claim a trophy scaled to your kill-count', outcomes: { onPass: [{ kind: 'trophyBuff' }] } },
      LEAVE,
    ],
  },
  {
    id: 'oath-stone',
    title: 'The Oath Stone',
    body:
      'A worn menhir carved with vows in a dozen hands. Lay your palm to it and swear a hardship ' +
      "aloud — the stone answers with a boon. Break the oath and something in you gives.",
    weight: (a) => [0, 2, 2, 2][a],
    options: [
      {
        label: 'Swear to take no long rest for two floors',
        outcomes: { onPass: [{ kind: 'swearOath', oath: 'no-long-rest' }] },
      },
      {
        label: 'Swear to buy nothing from a merchant this act',
        outcomes: { onPass: [{ kind: 'swearOath', oath: 'no-shop' }] },
      },
      {
        label: 'Swear to fight your next battle in melee only',
        outcomes: { onPass: [{ kind: 'swearOath', oath: 'melee-only' }] },
      },
      LEAVE,
    ],
  },
];

/* -- resolution -- */

/** Which act (1-3) a floor sits in, by thirds of the run. */
export function actOf(floor: number, totalFloors: number): Act {
  if (floor <= Math.ceil(totalFloors / 3)) return 1;
  if (floor <= Math.ceil((2 * totalFloors) / 3)) return 2;
  return 3;
}

export function eventById(id: string): DungeonEvent | undefined {
  return EVENT_TABLE.find((e) => e.id === id);
}

/** Seeded pick from the table, weighted for the current act. */
export function pickEvent(seed: string, act: Act): DungeonEvent {
  return weightedPick(
    EVENT_TABLE.map((e) => [e, Math.max(0, e.weight(act))] as [DungeonEvent, number]),
    { nextFloat: () => new Seed(seed).nextFloat() },
  );
}

function avgLevel(party: Party): number {
  return Math.round(
    party.members.reduce((a, m) => a + (m.level ?? 1), 0) / Math.max(1, party.members.length),
  );
}

function living(party: Party) {
  return party.members.filter((m) => m.hp > 0 && !m.isDead());
}

function requirementUnmet(req: EventRequirement | undefined, party: Party): string | null {
  if (!req) return null;
  if (req.gold !== undefined && party.gold < req.gold) return `needs ${req.gold} gp`;
  if (req.feat && !party.members.some((m) => (m.feats ?? []).includes(req.feat!)))
    return `needs the ${req.feat} feat`;
  if (
    req.item &&
    !party.members.some((m) => (m.inventory ?? []).some((it) => it.name === req.item))
  )
    return `needs ${req.item}`;
  return null;
}

/** A serializable view of the event for the current party state. */
export function eventView(ev: DungeonEvent, party: Party): DungeonEventView {
  return {
    id: ev.id,
    title: ev.title,
    body: ev.body,
    options: ev.options.map((opt) => {
      const unmet = requirementUnmet(opt.requires, party);
      const hintParts: string[] = [];
      if (unmet) hintParts.push(unmet);
      if (opt.check) hintParts.push(`${opt.check.skill ?? opt.check.ability} check`);
      return {
        label: opt.label,
        disabled: unmet !== null,
        hint: hintParts.length ? hintParts.join(' · ') : undefined,
      };
    }),
  };
}

/** The Wheel of Fortune's eight rim segments (docs/core-gameplay-design.md §12.3). Telegraphed
 * in the event body; the spin picks one seeded. No Emberstone/salvage so it stays pure. */
export const WHEEL_SEGMENTS: Array<{ label: string; effects: EventEffect[] }> = [
  { label: '200 gp', effects: [{ kind: 'gainGold', amount: 200 }] },
  { label: 'a fine trinket', effects: [{ kind: 'gainItem', rarityStep: 1 }] },
  { label: 'a useful draught', effects: [{ kind: 'gainItem', consumable: true }] },
  { label: 'a fat purse', effects: [{ kind: 'gainGoldRoll' }] },
  { label: 'dust and cobwebs', effects: [] },
  { label: 'a jolt', effects: [{ kind: 'damagePct', pct: 8, target: 'party' }] },
  { label: 'a wave of weariness', effects: [{ kind: 'exhaustion', levels: 1, target: 'one' }] },
  { label: 'a sickly haze', effects: [{ kind: 'condition', name: 'Poisoned', target: 'party' }] },
];

/** Apply one effect, returning human-readable log lines. */
export function applyEventEffect(party: Party, effect: EventEffect, seed: string): string[] {
  const notes: string[] = [];
  const targets = (t?: 'party' | 'one') => {
    const alive = living(party);
    if (t === 'one') {
      const pick = new Seed(`${seed}:one`).choice(alive);
      return pick ? [pick] : [];
    }
    return alive;
  };

  switch (effect.kind) {
    case 'gainGold': {
      party.addGold(effect.amount);
      notes.push(`+${effect.amount} gp.`);
      break;
    }
    case 'gainGoldRoll': {
      const g = rollTreasure(`${seed}:goldroll`, avgLevel(party)).gold;
      party.addGold(g);
      notes.push(`+${g} gp.`);
      break;
    }
    case 'loseGold': {
      const raw = effect.pct ? Math.floor((party.gold * effect.amount) / 100) : effect.amount;
      const pay = Math.min(Math.max(0, raw), party.gold);
      if (pay >= 1) {
        party.spendGold(pay);
        notes.push(`−${pay} gp.`);
      }
      break;
    }
    case 'gainItem': {
      const item = rollOneItem(`${seed}:gainitem`, avgLevel(party), {
        rarityStep: effect.rarityStep,
        consumable: effect.consumable,
      });
      const { recipient, equipped } = awardItem(party, item);
      notes.push(`${item.name} (${item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`);
      break;
    }
    case 'healPct': {
      for (const m of targets(effect.target)) m.heal(Math.ceil((m.maxHP * effect.pct) / 100));
      notes.push(`The party recovers ${effect.pct}% HP.`);
      break;
    }
    case 'damagePct': {
      for (const m of targets(effect.target))
        m.hp = Math.max(0, m.hp - Math.ceil((m.maxHP * effect.pct) / 100));
      notes.push(`The party takes ${effect.pct}% damage.`);
      break;
    }
    case 'exhaustion': {
      for (const m of targets(effect.target))
        m.addCondition('Exhaustion', { level: effect.levels });
      notes.push(`Exhaustion sets in.`);
      break;
    }
    case 'condition': {
      const hit = targets(effect.target);
      for (const m of hit) m.addCondition(effect.name);
      notes.push(`${effect.name}: ${hit.map((m) => m.name).join(', ')}.`);
      break;
    }
    case 'burnMaxHp': {
      for (const m of party.members) {
        const cut = Math.ceil((m.maxHP * effect.pct) / 100);
        m.maxHP = Math.max(1, m.maxHP - cut);
        if (m.hp > m.maxHP) m.hp = m.maxHP;
      }
      notes.push(`The tithe is paid in flesh — everyone's maximum HP falls ${effect.pct}%.`);
      break;
    }
    case 'partyDamageBuff': {
      for (const m of living(party)) {
        if (m.traits.some((t) => t.name === 'Blood Rite')) m.removeTrait('Blood Rite');
        m.addTrait({ name: 'Blood Rite', source: 'feat', damageBonus: effect.amount });
      }
      notes.push(`Blood answers blood — +${effect.amount} damage until the next long rest.`);
      break;
    }
    case 'elementalWeapons': {
      const cap = effect.element[0].toUpperCase() + effect.element.slice(1);
      const name = `Elemental: ${cap}`;
      for (const m of living(party)) {
        if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
        m.addTrait({ name, source: 'feat', damageBonus: effect.amount });
      }
      notes.push(`The party's weapons drink deep of ${effect.element} — +${effect.amount} damage, for good.`);
      break;
    }
    case 'applyCurse':
    case 'grantGreaterBlessing':
    case 'grantAutoStabilize':
    case 'swearOath':
    case 'trophyBuff':
      break; // routed to runEffects by resolveEventOption (the GSM owns that state)
    case 'wheelSpin': {
      const seg =
        WHEEL_SEGMENTS[new Seed(`${seed}:wheel`).nextInt(0, WHEEL_SEGMENTS.length - 1)];
      notes.push(`The wheel clicks to a stop on: ${seg.label}.`);
      for (let i = 0; i < seg.effects.length; i++) {
        notes.push(...applyEventEffect(party, seg.effects[i], `${seed}:wheel:${i}`));
      }
      break;
    }
    case 'gainNamedItem': {
      const it = MAGIC_ITEMS.find((m) => m.name === effect.name);
      if (!it) {
        notes.push(`Nothing here matches "${effect.name}".`);
        break;
      }
      const { recipient } = awardItem(party, it);
      notes.push(`${it.name} → ${recipient}.`);
      break;
    }
    case 'gainEmberstone':
    case 'salvageItem':
      break; // Emberstone is tallied by resolveEventOption, which can see the return channel.
  }
  return notes;
}

const SALVAGE_RANK: Record<string, number> = {
  common: 0,
  uncommon: 1,
  rare: 2,
  'very-rare': 4,
  legendary: 5,
};

/** Consume the party's least-valuable held magic item (rarity rank ≥ 1) → Emberstone by rarity.
 * Deterministic: cheapest `itemValue` first, tie-broken by name. Null when nothing qualifies. */
function salvage(party: Party): { name: string; amount: number } | null {
  const owned: Array<{ member: Party['members'][number]; name: string; value: number; amount: number }> =
    [];
  for (const m of party.members) {
    for (const it of m.inventory) {
      const cat = MAGIC_ITEMS.find((mi) => mi.name === it.name);
      if (!cat || cat.utility) continue; // quest items (Vault Key) aren't salvage
      const amount = SALVAGE_RANK[cat.rarity] ?? 0;
      if (amount <= 0) continue;
      owned.push({ member: m, name: it.name, value: itemValue(cat), amount });
    }
  }
  if (owned.length === 0) return null;
  owned.sort((a, b) => a.value - b.value || a.name.localeCompare(b.name));
  const pick = owned[0];
  withArmorClass(pick.member, () => pick.member.removeItem(pick.name));
  return { name: pick.name, amount: pick.amount };
}

/**
 * Resolve the chosen option. Returns log lines and the XP it contributes to the run's bank
 * (a passed check feeds hybrid leveling; the safe option and failed checks give none).
 */
export function resolveEventOption(
  party: Party,
  ev: DungeonEvent,
  index: number,
  seed: string,
  partyLevel: number,
): { notes: string[]; xp: number; emberstone: number; runEffects: RunEffect[] } {
  const opt = ev.options[index];
  if (!opt) return { notes: ['Nothing happens.'], xp: 0, emberstone: 0, runEffects: [] };
  if (opt.safe) return { notes: ['You move on.'], xp: 0, emberstone: 0, runEffects: [] };

  const unmet = requirementUnmet(opt.requires, party);
  if (unmet) return { notes: [`You can't — it ${unmet}.`], xp: 0, emberstone: 0, runEffects: [] };

  let effects: EventEffect[];
  let xp = 0;
  let emberstone = 0;
  const notes: string[] = [];
  const runEffects: RunEffect[] = [];

  if (opt.check) {
    const res = resolveSoloCheck(
      party,
      {
        ability: opt.check.ability,
        skill: opt.check.skill,
        tier: opt.check.tier,
        thematic: opt.check.thematic,
        tags: opt.check.tags,
      },
      partyLevel,
    );
    notes.push(
      `${res.who} attempts a ${res.skill ?? res.ability} check (DC ${res.dc}) — ` +
        `rolled ${res.roll.total}: ${res.success ? 'success' : 'failure'}.`,
    );
    effects = res.success ? opt.outcomes.onPass : (opt.outcomes.onFail ?? []);
    if (res.success) xp = TUNING.EVENT_XP_ON_SUCCESS;
  } else {
    effects = opt.outcomes.onPass;
  }

  for (const fx of effects) {
    if (fx.kind === 'gainEmberstone') {
      emberstone += fx.amount;
      notes.push(`+${fx.amount} Emberstone.`);
      continue;
    }
    if (fx.kind === 'salvageItem') {
      const got = salvage(party);
      if (got) {
        emberstone += got.amount;
        notes.push(`Salvaged ${got.name} → +${got.amount} Emberstone.`);
      } else {
        notes.push('Nothing worth salvaging.');
      }
      continue;
    }
    if (fx.kind === 'applyCurse') {
      runEffects.push({ kind: 'curse', id: fx.id, label: fx.label });
      notes.push(`Something latches on: ${fx.label}.`);
      continue;
    }
    if (fx.kind === 'grantGreaterBlessing') {
      runEffects.push({ kind: 'grantGreaterBlessing' });
      continue;
    }
    if (fx.kind === 'grantAutoStabilize') {
      runEffects.push({ kind: 'grantAutoStabilize' });
      continue;
    }
    if (fx.kind === 'trophyBuff') {
      runEffects.push({ kind: 'trophyBuff' });
      continue;
    }
    if (fx.kind === 'swearOath') {
      runEffects.push({ kind: 'swearOath', oath: fx.oath });
      continue;
    }
    notes.push(...applyEventEffect(party, fx, `${seed}:opt${index}:fx`));
  }
  return { notes, xp, emberstone, runEffects };
}
