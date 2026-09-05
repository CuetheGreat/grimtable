/**
 * Shared builder for grid-combat unit tests. Replaces the per-file copies of `CHOICES` /
 * `makeParty` / `goblins(n)` / ad-hoc `new BandEncounter({...})` that the band model needed.
 *
 * `scenario(...)` returns a live `GridEncounter` + `CombatSession` with combatants placed on the
 * board — either auto (party left, monsters right) or at explicit `{x,y}` squares.
 *
 * @module tests/helpers/combatScenario
 */
import { srdFsFetch } from './srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { initializeRNG, wireDiceToSeededRng } from '../../src/game/rng/seed';
import { Monster } from '../../src/game/combat/Monster';
import { Party } from '../../src/game/party/Party';
import { Character } from '../../src/engine/character';
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import { CombatSession, type CombatOptions } from '../../src/game/combat/CombatSession';
import { blankBattlefield, type Battlefield } from '../../src/game/combat/battlefield';
import { loadSpellbook } from '../../src/game/combat/spellbook';
import { applyClassFeatures } from '../../src/game/progression/classFeatures';
import { hydrateSpellcasting } from '../../src/game/progression/hydrateSpellcasting';
import type { Coord } from '../../src/game/combat/grid';

const HIT_DIE: Record<string, number> = {
  Barbarian: 12,
  Fighter: 10,
  Paladin: 10,
  Ranger: 10,
  Bard: 8,
  Cleric: 8,
  Druid: 8,
  Monk: 8,
  Rogue: 8,
  Warlock: 8,
  Sorcerer: 6,
  Wizard: 6,
};

/** Bring a party to `level`: HP / PB via `levelUp`, then re-hydrate slots + class features. */
export async function levelParty(party: Party, level: number): Promise<void> {
  for (const m of party.members as Character[]) {
    while ((m.level ?? 1) < level) m.levelUp(HIT_DIE[m.characterClass ?? 'Fighter'] ?? 8, { roll: false });
    await hydrateSpellcasting(m);
    applyClassFeatures(m);
  }
}

export function installSrdShims(): void {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
}
export function removeSrdShims(): void {
  __setSrdFetch(null);
  __setMonsterFetch(null);
}

/** The canonical 4-PC party: Dwarf Fighter / Elf Rogue / Human Wizard / Halfling Cleric. */
export const CHOICES: PartyMemberChoice[] = [
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

export async function makeParty(seed = 'scenario'): Promise<Party> {
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

/** N goblin instances labelled "Goblin 1..N". */
export async function goblins(n: number): Promise<Monster[]> {
  const b = (await loadStatBlock('goblin')) as SrdStatBlock;
  return Array.from({ length: n }, (_, i) => new Monster(b, { instanceLabel: `Goblin ${i + 1}` }));
}

export interface MonsterSpec {
  /** SRD monster slug, e.g. "goblin", "brown-bear". */
  slug: string;
  /** Instance label; defaults to a numbered name from the slug. */
  label?: string;
  /** Start square; auto-placed on the right edge when omitted. */
  at?: Coord;
}

export interface ScenarioOptions {
  seed?: string;
  /** Prebuilt party; a fresh level-1 canonical party is used otherwise. */
  party?: Party;
  /** Bring the (default) party to this level before the fight. Ignored when `party` is passed. */
  level?: number;
  /** Monster instances, or specs to load by slug. Defaults to 3 goblins. */
  monsters?: Monster[] | MonsterSpec[];
  /** Explicit PC start squares by name. */
  partyAt?: Record<string, Coord>;
  /** Explicit monster start squares by instance label (overrides a spec's `at`). */
  monsterAt?: Record<string, Coord>;
  battlefield?: Battlefield;
  /** Pass `true` to load the party's real spellbook, or a prebuilt one. */
  spellbook?: boolean | CombatOptions['spellbook'];
  /** Extra CombatSession options (aura, autoStabilizeCharges, startOfCombat). */
  combat?: Omit<CombatOptions, 'spellbook'>;
}

export interface Scenario {
  enc: GridEncounter;
  session: CombatSession;
  party: Party;
  monsters: Monster[];
}

function isSpecList(m: Monster[] | MonsterSpec[]): m is MonsterSpec[] {
  return m.length > 0 && !(m[0] instanceof Monster);
}

/** Build a placed GridEncounter + CombatSession. Seeds the global RNG and wires dice. */
export async function scenario(opts: ScenarioOptions = {}): Promise<Scenario> {
  const seed = opts.seed ?? 'scenario';
  initializeRNG(seed);
  wireDiceToSeededRng();

  const party = opts.party ?? (await makeParty(seed));
  if (!opts.party && opts.level && opts.level > 1) await levelParty(party, opts.level);

  let monsters: Monster[];
  const spec = opts.monsters ?? (await goblins(3));
  if (spec instanceof Array && spec.length > 0 && isSpecList(spec)) {
    monsters = [];
    let n = 1;
    for (const s of spec) {
      const block = (await loadStatBlock(s.slug)) as SrdStatBlock;
      monsters.push(new Monster(block, { instanceLabel: s.label ?? `${block.name} ${n++}` }));
    }
  } else {
    monsters = spec as Monster[];
  }

  const monsterAt: Record<string, Coord> = { ...(opts.monsterAt ?? {}) };
  if (opts.monsters && isSpecList(opts.monsters)) {
    (opts.monsters as MonsterSpec[]).forEach((s, i) => {
      if (s.at && !monsterAt[monsters[i].name]) monsterAt[monsters[i].name] = s.at;
    });
  }

  const enc = new GridEncounter({
    party,
    monsters,
    seed,
    battlefield: opts.battlefield ?? blankBattlefield(),
    partyStart: opts.partyAt,
    monsterStart: Object.keys(monsterAt).length ? monsterAt : undefined,
  });

  let spellbook: CombatOptions['spellbook'];
  if (opts.spellbook === true) spellbook = await loadSpellbook(party);
  else if (opts.spellbook) spellbook = opts.spellbook;

  const session = new CombatSession(enc, { spellbook, ...(opts.combat ?? {}) });
  return { enc, session, party, monsters };
}

/** Step `endTurn()` until it is `name`'s turn (or combat ends / the guard trips). */
export function advanceTo(session: CombatSession, name: string, guard = 40): void {
  let n = 0;
  while (session.turnState().actorId !== name && !session.isOver() && n++ < guard) {
    session.endTurn();
  }
}

/**
 * Drives a `GridEncounter` to a terminal state via `CombatSession.runToEnd()` and mirrors the
 * events into `log`. A thin stand-in for the deleted `turnLoop.runAutoEncounter` so the older
 * combat tests keep their shape.
 */
export function runAutoEncounter(
  enc: GridEncounter,
  log: import('../../src/game/combat/events').CombatLog,
  opts?: { maxRounds?: number; spellbook?: CombatOptions['spellbook'] },
): { outcome: 'party-victory' | 'party-defeat'; xpEarned: number; rounds: number } {
  const session = new CombatSession(enc, { spellbook: opts?.spellbook });
  session.runToEnd((opts?.maxRounds ?? 40) * 60);
  for (const e of session.log.events) log.push(e);
  const outcome = session.outcome() === 'party-defeat' ? 'party-defeat' : 'party-victory';
  const xpEarned = session.xpEarned();
  log.push({ kind: 'end', outcome, xpEarned });
  return { outcome, xpEarned, rounds: session.turnState().round };
}
