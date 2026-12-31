import { beforeAll, describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { Box3, Mesh, type MeshStandardMaterial } from 'three';
import { bake } from '../../src/ui/board3d/bake';
import { buildMonster } from '../../src/ui/board3d/monsters';
import { readSculpts } from '../../src/ui/board3d/sculpts';
import { TONES } from '../../src/ui/inventory/complexion';
import { buildFigure, MELEE } from '../../src/ui/inventory/figure';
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
      'bat',
      'bear',
      'beast',
      'blade',
      'blob',
      'cat',
      'crawler',
      'dragon',
      'giant',
      'horse',
      'humanoid',
      'lizard',
      'rat',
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
    ['Warhorse Skeleton', 'horse'],
    ['Sea Horse', 'serpent'],
    ['Lizardfolk', 'humanoid'],
    ['Owlbear', 'giant'],
    ['Werebear, Bear Form', 'bear'],
    ['Goat', 'horse'],
    ['Vampire, Bat Form', 'bat'],
    ['Swarm of Bats', 'bat'],
    ['Swarm of Rats', 'rat'],
    ['Half-Red Dragon Veteran', 'humanoid'],
    ['Animated Armor', 'humanoid'],
  ])('%s is a %s', (name, body) => expect(named(name).body).toBe(body));
});

describe('miniatures', () => {
  beforeAll(async () => {
    for (const name of ['dragon', 'beasts', 'heroes'])
      await readSculpts(new Uint8Array(readFileSync(`src/ui/board3d/${name}.glb`)).buffer);
  });

  const meshes = (root: ReturnType<typeof buildMonster>) => {
    bake(root);
    const all: Mesh[] = [];
    root.traverse((o) => o instanceof Mesh && all.push(o));
    return all;
  };

  test('baking keeps metal, mail and paint apart, and the wear on all of them', () => {
    const { root } = buildFigure({
      species: 'Dwarf',
      cls: 'Fighter',
      weapon: 'battleaxe',
      armor: 'chain mail',
      shield: true,
      magic: [],
      rings: 0,
      accessories: [],
    });
    const worn = meshes(root).map((m) => m.material as MeshStandardMaterial);
    expect(new Set(worn.map((m) => m.metalness)).size).toBe(2);
    expect(worn.filter((m) => 'MAIL' in m.defines!)).toHaveLength(3); // the trunk and both sleeves
    expect(new Set(worn.map((m) => m.onBeforeCompile)).size).toBe(1);
    expect(worn[0].onBeforeCompile.toString()).toContain('wear');
  });

  test.each([undefined, 'leather armor', 'chain mail', 'breastplate', 'plate armor'])(
    'a human in %s keeps every hinge, and both sides match',
    (armor) => {
      const { root } = buildFigure({
        species: 'Human',
        cls: 'Fighter',
        armor,
        shield: false,
        magic: [],
        rings: 0,
        accessories: [],
      });
      const all = meshes(root);
      const hinges: string[] = [];
      root.traverse((o) => o.name && hinges.push(o.name));
      expect(hinges.sort()).toEqual(['armL', 'armR', 'legA', 'legB']);
      const span = new Box3().setFromObject(root);
      expect(span.min.x).toBeCloseTo(-span.max.x, 1);
      const mailed = all.some((m) => 'MAIL' in (m.material as MeshStandardMaterial).defines!);
      expect(mailed).toBe(armor === 'chain mail');
    },
  );

  const plain = { cls: 'Fighter', shield: false, magic: [], rings: 0, accessories: [] };
  test.each([
    'Human',
    'Dwarf',
    'Elf',
    'Gnome',
    'Goliath',
    'Halfling',
    'Orc',
    'Tiefling',
    'Dragonborn',
  ])('%s stands on the base with both sides matching, in every complexion', (species) => {
    for (const complexion of [undefined, ...Object.keys(TONES)]) {
      const { root } = buildFigure({ ...plain, species, complexion });
      const span = new Box3().setFromObject(root);
      expect(span.min.y).toBeCloseTo(0, 2);
      expect(span.max.y).toBeGreaterThan(1.2);
      expect(span.min.x).toBeCloseTo(-span.max.x, 1);
    }
  });

  test.each(['Cleric', 'Druid', 'Sorcerer', 'Warlock', 'Wizard'])(
    'a %s is robed, and in plate wears no robe',
    (cls) => {
      const wear = (armor?: string) => buildFigure({ ...plain, species: 'Human', cls, armor }).root;
      const [robed, clad] = [wear(), wear('plate armor')];
      expect(robed.userData.stride).toBeLessThan(clad.userData.stride);
      for (const root of [robed, clad]) {
        const hinges: string[] = [];
        meshes(root);
        root.traverse((o) => o.name && hinges.push(o.name));
        expect(hinges.sort()).toEqual(['armL', 'armR', 'legA', 'legB']);
      }
    },
  );

  test('every weapon in the rules is drawn, and glows when it is magic', () => {
    const points = (spec: object) =>
      meshes(buildFigure({ ...plain, species: 'Human', ...spec }).root);
    const count = (all: Mesh[]) =>
      all.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
    const bare = count(points({}));
    for (const file of readdirSync('public/srd2024/weapons')) {
      const weapon = file.replace('.json', '').replace('-', ' ');
      const slot = weapon in MELEE ? 'weapon' : 'ranged';
      const all = points({ [slot]: weapon, magic: [slot] });
      expect(count(all) - bare, weapon).toBeGreaterThan(1500);
      const lit = all.some((m) => (m.material as MeshStandardMaterial).emissiveIntensity === 0.42);
      expect(lit, weapon).toBe(true);
    }
  });

  test('a complexion changes those who have one, and no one else', () => {
    const light = (species: string, complexion: string) => {
      let sum = 0;
      for (const m of meshes(buildFigure({ ...plain, species, complexion }).root)) {
        const c = m.geometry.getAttribute('color');
        for (let i = 0; c && i < c.count; i++) sum += c.getX(i);
      }
      return Math.round(sum);
    };
    expect(light('Elf', 'Ebony')).toBeLessThan(light('Elf', 'Fair'));
    expect(light('Orc', 'Ebony')).toBe(light('Orc', 'Fair'));
  });

  test('a dragon has a jaw to breathe with, legs to walk on, and matching sides', () => {
    const root = buildMonster(
      looks.find((l) => l.name === 'Adult Red Dragon')!,
      true,
    );
    const all = meshes(root);
    const hinges: string[] = [];
    root.traverse((o) => o.name && hinges.push(o.name));
    expect(hinges.sort()).toEqual(['jaw', 'legA', 'legA', 'legB', 'legB', 'wingL', 'wingR']);
    expect(all.some((m) => 'SCALES' in (m.material as MeshStandardMaterial).defines!)).toBe(true);
    const span = new Box3().setFromObject(root);
    expect(span.min.x).toBeCloseTo(-span.max.x, 1);
  });

  test('beasts and snakes open their jaws, and only beasts have legs to swing', () => {
    const hinges = (name: string) => {
      const found: string[] = [];
      buildMonster(
        looks.find((l) => l.name === name)!,
        true,
      ).traverse((o) => o.name && found.push(o.name));
      return found.sort();
    };
    expect(hinges('Wolf')).toEqual(['jaw', 'legA', 'legA', 'legB', 'legB']);
    expect(hinges('Giant Poisonous Snake')).toEqual(['jaw']);
    expect(hinges('Eagle')).toEqual(['wingL', 'wingR']);
  });

  test.each([
    'Adult Red Dragon',
    'Wolf',
    'Gorgon',
    'Eagle',
    'Giant Spider',
    'Pony',
    'Rat',
    'Bat',
    'Lion',
    'Brown Bear',
    'Crocodile',
  ])('no part of a %s is inside out', (name) => {
    const all = meshes(
      buildMonster(
        looks.find((l) => l.name === name)!,
        true,
      ),
    );
    // A mirrored part turned inside out would be lit from the wrong side.
    for (const m of all) {
      const [p, n] = ['position', 'normal'].map((k) => m.geometry.getAttribute(k));
      let agree = 0;
      for (let i = 0; i < p.count; i += 3) {
        const e = (j: number, k: number) => p.getComponent(i + j, k) - p.getComponent(i, k);
        const dot = [0, 1, 2].reduce((sum, k) => {
          const [a, b] = [(k + 1) % 3, (k + 2) % 3];
          return sum + (e(1, a) * e(2, b) - e(1, b) * e(2, a)) * n.getComponent(i, k);
        }, 0);
        if (dot >= 0) agree++;
      }
      expect(agree / (p.count / 3)).toBeGreaterThan(0.95);
    }
  });

  test('every kind of creature has a sound shape', () => {
    const kinds = new Map(looks.map((l) => [`${buildOf(l).body}/${l.type}`, l]));
    for (const [kind, look] of kinds)
      for (const m of meshes(buildMonster(look, true)))
        for (const name of ['position', 'normal'])
          expect(m.geometry.getAttribute(name).array.every(Number.isFinite), kind).toBe(true);
  });
});
