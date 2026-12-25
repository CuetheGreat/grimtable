import { describe, test, expect } from 'vitest';
import { groupByAction } from '../../src/ui/screens/RunScreen';
import type { CombatChoice } from '../../src/game/combat/CombatSession';

/**
 * Tray-grouping regression coverage for the two new attack-adjacent choice kinds this session
 * added (Divine Smite, Bardic Inspiration). A prior version silently made both unreachable in
 * the real game UI even though CombatSession.choices()/act() worked correctly in isolation --
 * groupByAction folded the Smite variant into the same tray button as the plain attack (so
 * clicking a target always resolved the non-smite choice), and Bardic Inspiration wasn't
 * whitelisted in any group at all.
 */
describe('groupByAction — Divine Smite reachability', () => {
  const plain: CombatChoice = {
    kind: 'attack',
    targetId: 'Goblin 1',
    weaponName: 'Longsword',
    ranged: false,
    label: 'Attack Goblin 1 (Longsword)',
  };
  const smite: CombatChoice = {
    kind: 'attack',
    targetId: 'Goblin 1',
    weaponName: 'Longsword',
    ranged: false,
    label: 'Attack Goblin 1 (Longsword, Smite)',
    smiteSlotLevel: 1,
  };

  test('the plain attack and the Smite attack land in two distinct tray actions', () => {
    const groups = groupByAction([plain, smite]);
    const attackActions = groups.find((g) => g.title === 'Attack')!.actions;
    expect(attackActions).toHaveLength(2);
    expect(attackActions.some((a) => a.label.includes('Smite'))).toBe(true);
    expect(attackActions.some((a) => !a.label.includes('Smite'))).toBe(true);
  });

  test('each tray action carries only its own variant as a sub-choice, not both', () => {
    const groups = groupByAction([plain, smite]);
    const attackActions = groups.find((g) => g.title === 'Attack')!.actions;
    const smiteAction = attackActions.find((a) => a.label.includes('Smite'))!;
    const plainAction = attackActions.find((a) => !a.label.includes('Smite'))!;
    expect(smiteAction.subChoices).toEqual([smite]);
    expect(plainAction.subChoices).toEqual([plain]);
  });

  test('no Smite choices offered: only the plain attack tray action exists', () => {
    const groups = groupByAction([plain]);
    const attackActions = groups.find((g) => g.title === 'Attack')!.actions;
    expect(attackActions).toHaveLength(1);
  });
});

describe('groupByAction — Bardic Inspiration reachability', () => {
  const grant: CombatChoice = {
    kind: 'bardicInspiration',
    targetId: 'Bram',
    label: 'Bardic Inspiration → Bram',
  };

  test('a bardicInspiration choice is surfaced in the Support tray group', () => {
    const groups = groupByAction([grant]);
    const support = groups.find((g) => g.title === 'Support');
    expect(support).toBeDefined();
    const action = support!.actions.find((a) => a.key === 'bardicInspiration');
    expect(action).toBeDefined();
    expect(action!.subChoices).toEqual([grant]);
    expect(action!.targetIds).toEqual(['Bram']);
  });

  test('no bardicInspiration choices offered: no Support group is produced from it', () => {
    const groups = groupByAction([]);
    const support = groups.find((g) => g.title === 'Support');
    expect(support).toBeUndefined();
  });
});

describe('groupByAction — class-feature actions that only fired via Auto-resolve before', () => {
  test('Breath Weapon lands in the Attack group as a one-click (no-target) action', () => {
    const breath: CombatChoice = { kind: 'breathWeapon', aim: { x: 4, y: 4 }, label: 'Breath Weapon' };
    const attack = groupByAction([breath]).find((g) => g.title === 'Attack');
    expect(attack).toBeDefined();
    const action = attack!.actions.find((a) => a.subChoices[0]?.kind === 'breathWeapon');
    expect(action).toBeDefined();
    expect(action!.noTarget).toBe(true);
  });

  test("Healer's Kit collapses to one Support action with a sub-choice per target", () => {
    const a: CombatChoice = { kind: 'healKit', targetId: 'Bram', label: "Healer's Kit → Bram" };
    const b: CombatChoice = { kind: 'healKit', targetId: 'Wren', label: "Healer's Kit → Wren" };
    const support = groupByAction([a, b]).find((g) => g.title === 'Support')!;
    const action = support.actions.find((x) => x.key === 'healKit')!;
    expect(action.subChoices).toEqual([a, b]);
    expect(action.targetIds).toEqual(['Bram', 'Wren']);
    expect(action.noTarget).toBe(false);
  });

  test('Divine Spark surfaces both its heal and damage variants under one Support action', () => {
    const heal: CombatChoice = { kind: 'divineSpark', targetId: 'Bram', heal: true, label: 'Divine Spark → Bram' };
    const zap: CombatChoice = { kind: 'divineSpark', targetId: 'Goblin 1', heal: false, label: 'Divine Spark → Goblin 1' };
    const support = groupByAction([heal, zap]).find((g) => g.title === 'Support')!;
    const action = support.actions.find((x) => x.key === 'divineSpark')!;
    expect(action.subChoices).toEqual([heal, zap]);
    expect(action.targetIds).toEqual(['Bram', 'Goblin 1']);
  });

  test('Flurry of Blows surfaces in the Spells group with a sub-choice per enemy', () => {
    const f1: CombatChoice = { kind: 'flurryOfBlows', targetId: 'Goblin 1', label: 'Flurry of Blows → Goblin 1' };
    const f2: CombatChoice = { kind: 'flurryOfBlows', targetId: 'Goblin 2', label: 'Flurry of Blows → Goblin 2' };
    const spells = groupByAction([f1, f2]).find((g) => g.title === 'Spells')!;
    const action = spells.actions.find((x) => x.key === 'flurryOfBlows')!;
    expect(action.subChoices).toEqual([f1, f2]);
    expect(action.targetIds).toEqual(['Goblin 1', 'Goblin 2']);
  });

  test('none of the four offered: no phantom groups', () => {
    expect(groupByAction([])).toEqual([]);
  });
});

describe('groupByAction — AoE zone preview', () => {
  test('a templated cast carries the union of its placements as a zone; a single-target cast has none', () => {
    const blast: CombatChoice = {
      kind: 'cast', spellSlug: 'fireball', slotLevel: 3, targetIds: ['G1', 'G2'],
      castKind: 'attack', origin: { x: 5, y: 5 },
      zone: [{ x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }],
      label: 'Fireball → 2',
    };
    const bolt: CombatChoice = {
      kind: 'cast', spellSlug: 'guiding-bolt', slotLevel: 1, targetIds: ['G1'],
      castKind: 'attack', label: 'Guiding Bolt → G1',
    };
    const spells = groupByAction([blast, bolt]).find((g) => g.title === 'Spells')!;
    const fb = spells.actions.find((a) => a.key === 'fireball')!;
    const gb = spells.actions.find((a) => a.key === 'guiding-bolt')!;
    expect(fb.zone).toEqual([{ x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }]);
    expect(gb.zone).toBeUndefined();
  });

  test('Breath Weapon carries its cone as a zone', () => {
    const breath: CombatChoice = {
      kind: 'breathWeapon', aim: { x: 8, y: 8 }, label: 'Breath Weapon',
      zone: [{ x: 5, y: 5 }, { x: 6, y: 6 }],
    };
    const attack = groupByAction([breath]).find((g) => g.title === 'Attack')!;
    const action = attack.actions.find((a) => a.subChoices[0]?.kind === 'breathWeapon')!;
    expect(action.zone).toEqual([{ x: 5, y: 5 }, { x: 6, y: 6 }]);
  });
});

describe('groupByAction — the two halves of a turn', () => {
  const names = (choices: CombatChoice[]) =>
    groupByAction(choices).map((g) => [g.title, g.actions.map((a) => a.label)]);

  test('anything that spends the bonus action is grouped together', () => {
    expect(
      names([
        { kind: 'dash', label: 'Dash (double move)' },
        { kind: 'dash', bonus: true, label: 'Dash (bonus)' },
        { kind: 'rage', bonus: true, label: 'Rage' },
        { kind: 'battery', bonus: true, label: 'Arcane Battery (Rage)' },
        // Free with a Quick-Draw Belt, but it belongs with the other quick things.
        {
          kind: 'potion',
          bonus: false,
          targetId: 'Bram',
          itemName: 'Potion of Healing',
          label: 'Potion of Healing → Bram',
        },
      ]),
    ).toEqual([
      ['Bonus action', ['Dash (bonus)', 'Rage', 'Arcane Battery (Rage)', 'Potion of Healing']],
      ['Move', ['Dash (double move)']],
    ]);
  });

  test('Shove and Trip stay apart, so picking a target cannot fire the wrong one', () => {
    const push: CombatChoice = { kind: 'shove', targetId: 'Ogre', push: true, label: 'Shove' };
    const trip: CombatChoice = { kind: 'shove', targetId: 'Ogre', push: false, label: 'Trip' };
    const actions = groupByAction([push, trip])[0].actions;
    expect(actions.map((a) => [a.label, a.subChoices, a.targetIds])).toEqual([
      ['Shove', [push], ['Ogre']],
      ['Trip', [trip], ['Ogre']],
    ]);
  });

  test('Action Surge and the ally swap are reachable', () => {
    expect(
      names([
        { kind: 'actionSurge', label: 'Action Surge (act again)' },
        { kind: 'reposition', targetId: 'Wren', label: 'Swap places with Wren' },
      ]),
    ).toEqual([
      ['Attack', ['Action Surge (act again)']],
      ['Move', ['Swap places with an ally']],
    ]);
  });
});
