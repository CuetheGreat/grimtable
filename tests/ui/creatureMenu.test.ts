import { describe, expect, test } from 'vitest';
import { groupByAction, menuFor } from '../../src/ui/screens/RunScreen';
import type { CombatChoice } from '../../src/game/combat/CombatSession';

const hero = { id: 'Bram', side: 'party' as const };
const ally = { id: 'Wren', side: 'party' as const };
const foe = { id: 'Goblin 1', side: 'monsters' as const };
const other = { id: 'Goblin 2', side: 'monsters' as const };

const swing = (targetId: string, smiteSlotLevel?: number): CombatChoice => ({
  kind: 'attack',
  targetId,
  weaponName: 'Longsword',
  ranged: false,
  label: `Attack ${targetId}`,
  preview: '1d8+3 slashing',
  hitPct: 65,
  smiteSlotLevel,
});
const blast: CombatChoice = {
  kind: 'cast',
  spellSlug: 'fireball',
  slotLevel: 3,
  targetIds: ['Goblin 2'],
  label: 'Fireball → 1',
  castKind: 'attack',
  zone: [{ x: 4, y: 4 }],
};
const potion = (targetId: string): CombatChoice => ({
  kind: 'potion',
  bonus: true,
  targetId,
  itemName: 'Potion of Healing',
  label: `Potion → ${targetId}`,
});
const all: CombatChoice[] = [
  { kind: 'move', label: 'Move', reachable: [], feetLeft: 30 },
  swing('Goblin 1'),
  swing('Goblin 2'),
  swing('Goblin 1', 1),
  blast,
  potion('Bram'),
  potion('Wren'),
  { kind: 'dodge', label: 'Dodge' },
  { kind: 'secondWind', bonus: true, label: 'Second Wind (heal)' },
];
const names = (who: Parameters<typeof menuFor>[0]) =>
  menuFor(who, 'Bram', groupByAction(all)).map((o) => o.name);

describe('what each creature on the board offers', () => {
  test('a foe: the swings that reach it, and areas to place', () => {
    const menu = menuFor(foe, 'Bram', groupByAction(all));
    expect(menu.map((o) => o.name)).toEqual([
      'Attack (Longsword)',
      'Attack (Longsword, Smite)',
      'Fireball',
    ]);
    expect(menu[0]).toMatchObject({
      choice: swing('Goblin 1'),
      hitPct: 65,
      note: '1d8+3 slashing',
    });
    expect(menu[1].choice).toEqual(swing('Goblin 1', 1));
    expect(menu[2].aim?.key).toBe('fireball');
    expect(names(other)).toEqual(['Attack (Longsword)', 'Fireball']);
  });

  test('an ally: only what can be done to them', () => {
    const menu = menuFor(ally, 'Bram', groupByAction(all));
    expect(menu.map((o) => o.choice)).toEqual([potion('Wren')]);
    expect(menu[0].note).toBe('bonus action');
  });

  test('the hero: everything with no other target', () => {
    expect(names(hero).sort()).toEqual([
      'Dodge',
      'Fireball',
      'Potion of Healing',
      'Second Wind (heal)',
    ]);
  });

  test('between them the menus reach every choice but moving', () => {
    const reached = [hero, ally, foe, other].flatMap((w) =>
      menuFor(w, 'Bram', groupByAction(all)).map((o) => o.choice),
    );
    for (const c of all) if (c.kind !== 'move') expect(reached).toContainEqual(c);
  });
});
