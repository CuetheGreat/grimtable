import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { buildOf } from '../../src/ui/board3d/bodies';
import type { SrdStatBlock } from '../../src/data/monsterSource';

const DIR = 'public/srd/monsters';
const looks = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as SrdStatBlock)
  .filter((b) => b.type)
  .map((b) => ({
    name: b.name,
    type: b.type,
    size: b.size ?? 'Medium',
    flies: !!b.speed.fly,
    actions: [],
  }));
const named = (name: string) => buildOf(looks.find((l) => l.name === name)!);

describe('generic monster bodies', () => {
  test('the whole bestiary is covered, and every body is used', () => {
    expect(looks.length).toBeGreaterThan(300);
    const used = new Set(looks.map((l) => buildOf(l).body));
    expect([...used].sort()).toEqual([
      'beast',
      'blade',
      'blob',
      'crawler',
      'dragon',
      'giant',
      'humanoid',
      'serpent',
      'winged',
    ]);
    for (const l of looks) expect(buildOf(l).color, l.name).toMatch(/^#[0-9a-f]{6}$/);
  });

  test('a dragon is always a dragon in its own colour', () => {
    for (const l of looks.filter((d) => / Dragon( Wyrmling)?$/.test(d.name)))
      expect(buildOf(l).body, l.name).toBe('dragon');
    expect(named('Adult Red Dragon').color).toBe(named('Red Dragon Wyrmling').color);
    expect(named('Adult Red Dragon').color).not.toBe(named('Adult Blue Dragon').color);
  });

  test.each([
    ['Goblin', 'humanoid'],
    ['Ogre', 'giant'],
    ['Wolf', 'beast'],
    ['Werewolf, Wolf Form', 'beast'],
    ['Werewolf, Hybrid Form', 'humanoid'],
    ['Giant Spider', 'crawler'],
    ['Giant Eagle', 'winged'],
    ['Purple Worm', 'serpent'],
    ['Gelatinous Cube', 'blob'],
    ['Skeleton', 'humanoid'],
    ['Warhorse Skeleton', 'beast'],
    ['Swarm of Bats', 'winged'],
    ['Swarm of Rats', 'beast'],
    ['Half-Red Dragon Veteran', 'humanoid'],
    ['Animated Armor', 'humanoid'],
  ])('%s is a %s', (name, body) => expect(named(name).body).toBe(body));
});
