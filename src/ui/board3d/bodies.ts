/**
 * Which of a handful of generic bodies stands in for a creature, and in what colour. The bestiary
 * has hundreds of entries and the board fifteen models, so this reads the name first ("giant
 * spider", "red dragon wyrmling") and falls back on the creature type.
 *
 * @module ui/board3d/bodies
 */

import type { CreatureLook } from '../../game/state/GameStateManager';

export type Body =
  | 'humanoid'
  | 'giant'
  | 'beast'
  | 'cat'
  | 'bear'
  | 'lizard'
  | 'horse'
  | 'rat'
  | 'dragon'
  | 'winged'
  | 'bat'
  | 'serpent'
  | 'crawler'
  | 'blob'
  | 'blade';

export interface Build {
  body: Body;
  color: string;
  wings: boolean;
  horns: boolean;
  /** A swarm is several small ones on one base. */
  swarm: boolean;
}

/** First match wins, so the odd ones out come before the broad words. */
const BY_NAME: [RegExp, Body][] = [
  [/flying sword/, 'blade'],
  [/half-red dragon|dragonborn/, 'humanoid'],
  [/(wolf|boar) form/, 'beast'],
  [/\btiger\b|\blion\b|panther|\bcat\b|sphinx|griffon|manticore|chimera/, 'cat'],
  [/\bbear\b|badger/, 'bear'],
  [/\blizard\b|crocodile|basilisk|\bfrog\b|\btoad\b|dragon turtle/, 'lizard'],
  [/tyrannosaurus|triceratops|tarrasque|bulette/, 'lizard'],
  [/\brats?\b|weasel/, 'rat'],
  [/\bbats?\b|wasp|stirge|cloaker|darkmantle/, 'bat'],
  [
    /mist form|will-o|wisp|ooze|pudding|jelly|cube|mouther|mimic|otyugh|roper|octopus|kraken/,
    'blob',
  ],
  [/(air|fire|water) elemental|stalker|shrieker|fungus|shrub|mound|lemure|rug of/, 'blob'],
  [/raven|hawk|eagle|owl\b|owls|vulture|\broc\b/, 'winged'],
  [/cockatrice|blood hawk/, 'winged'],
  [/snake|naga|worm|couatl|behir|remorhaz|salamander|marilith|grick|aboleth|hydra/, 'serpent'],
  [/shark|whale|quipper|sea horse|plesiosaurus/, 'serpent'],
  [
    /spider|scorpion|centipede|crab|beetle|insect|ankheg|ettercap|drider|chuul|rust monster|xorn/,
    'crawler',
  ],
  [/doppelganger|medusa|harpy|merrow|lamia/, 'humanoid'],
  [/minotaur|owlbear|treant|awakened tree|\bape\b|golem|guardian|earth elemental/, 'giant'],
  [/horse|pony|mule|camel|centaur|nightmare|unicorn|pegasus|hippogriff/, 'horse'],
  [/\bgoat\b|\belk\b|\bdeer\b/, 'horse'],
  [/hell hound|blink dog/, 'beast'],
];

const BY_TYPE: Record<string, Body> = {
  aberration: 'blob',
  beast: 'beast',
  dragon: 'dragon',
  giant: 'giant',
  monstrosity: 'beast',
  ooze: 'blob',
  plant: 'blob',
};

const COLOR_WORDS: [RegExp, string][] = [
  [/\bred\b|hell hound|balor|pit fiend|efreeti/, '#b83a2c'],
  [/\bblue\b|water|djinni|storm giant/, '#3f74b5'],
  [/\bgreen\b|lizard|crocodile|troll\b|hag\b|frog|toad/, '#4f8a4a'],
  [/\bwhite\b|polar|winter|frost|\bice\b|unicorn|pegasus/, '#d7e2e4'],
  [/\bblack\b|raven|panther|shadow|nightmare/, '#41464f'],
  [/\bgold\b|lion\b|couatl/, '#d9ab3a'],
  [/\bbrass\b/, '#c79a4a'],
  [/\bbronze\b/, '#9a7a3e'],
  [/\bcopper\b/, '#bd6d3d'],
  [/\bsilver\b|iron|\bsword\b|animated armor|shield guardian/, '#a9b4ba'],
  [/fire|magma|magmin|azer|salamander/, '#e0762c'],
  [/stone|earth|gargoyle|gray|grey|elephant|rhino|shark|whale|\brat\b|rats\b|wererat/, '#848a86'],
  [/skeleton|lich\b|mummy/, '#e2dbc2'],
  [/zombie|ghoul|ghast|wight/, '#8a9a78'],
  [/ghost|specter|wraith|stalker|\bair\b|mist|wisp/, '#b9d3dc'],
  [/goblin|orc\b|ogre/, '#7d9a4e'],
  [/tiger|\bfox\b|deer|\belk\b/, '#c97f3a'],
  [/treant|tree|shrub/, '#6f5a37'],
];

const TYPE_COLOR: Record<string, string> = {
  aberration: '#8a5a8f',
  celestial: '#e6d9a8',
  construct: '#9a8f7e',
  dragon: '#7f5a8a',
  elemental: '#8a9aa0',
  fey: '#6fa58a',
  fiend: '#a5453f',
  giant: '#b0906f',
  monstrosity: '#8c6f4a',
  ooze: '#7f9a3e',
  plant: '#5f8246',
  undead: '#a9b0a0',
};
/** People and animals with nothing in the name to go on: the same few every time, by name. */
const PLAIN = ['#8f6844', '#a98256', '#6f5340', '#7d7460'];

const FLESHY_WINGS = new Set(['celestial', 'dragon', 'fiend', 'monstrosity', 'fey', 'elemental']);

export function buildOf({ name, type, size, flies }: CreatureLook): Build {
  const n = name.toLowerCase();
  const swarm = type.startsWith('swarm');
  const big = /large|huge|gargantuan/i.test(size);
  const body =
    BY_NAME.find(([re]) => re.test(n))?.[1] ??
    BY_TYPE[swarm ? 'beast' : type] ??
    (big ? 'giant' : 'humanoid');
  const hash = [...n].reduce((h, c) => h + c.charCodeAt(0), 0);
  return {
    body,
    color:
      COLOR_WORDS.find(([re]) => re.test(n))?.[1] ?? TYPE_COLOR[type] ?? PLAIN[hash % PLAIN.length],
    wings: flies && FLESHY_WINGS.has(type) && !['winged', 'bat', 'blob', 'serpent'].includes(body),
    horns:
      /goat|\belk\b|deer|gorgon|triceratops|rhino|unicorn|minotaur|chimera|balor|devil|bulette/.test(
        n,
      ),
    swarm,
  };
}
