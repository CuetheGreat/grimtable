import { describe, test, expect } from 'vitest';
import { rollAndAssignAbilityScores, priorityForClass } from '../../src/game/progression/rollScores';

const fighter = { name: 'Fighter', saving_throws: [{ name: 'Strength' }, { name: 'Dexterity' }] };
const wizard = { name: 'Wizard', saving_throws: [{ name: 'Intelligence' }, { name: 'Wisdom' }] };

describe('rollAndAssignAbilityScores', () => {
  test('is deterministic for the same (seed, pcIndex, rerollCount)', () => {
    const a = rollAndAssignAbilityScores('run-1', 0, 0, fighter);
    const b = rollAndAssignAbilityScores('run-1', 0, 0, fighter);
    expect(a).toEqual(b);
  });

  test('a reroll changes the result', () => {
    const a = rollAndAssignAbilityScores('run-1', 0, 0, fighter);
    const b = rollAndAssignAbilityScores('run-1', 0, 1, fighter);
    expect(a.rolls).not.toEqual(b.rolls);
  });

  test('each PC index rolls independently', () => {
    const p0 = rollAndAssignAbilityScores('run-1', 0, 0, fighter);
    const p1 = rollAndAssignAbilityScores('run-1', 1, 0, fighter);
    expect(p0.rolls).not.toEqual(p1.rolls);
  });

  test('rolls are 4d6-drop-lowest totals (3..18)', () => {
    const { rolls } = rollAndAssignAbilityScores('spread-check', 2, 0, fighter);
    expect(rolls).toHaveLength(6);
    for (const r of rolls) {
      expect(r).toBeGreaterThanOrEqual(3);
      expect(r).toBeLessThanOrEqual(18);
    }
  });

  test('assigns the highest roll to the class primary ability', () => {
    const f = rollAndAssignAbilityScores('assign', 0, 0, fighter);
    const max = Math.max(...f.rolls);
    expect(f.scores.str).toBe(max);
    expect(f.priority[0]).toBe('str');

    const w = rollAndAssignAbilityScores('assign', 0, 0, wizard);
    expect(w.scores.int).toBe(Math.max(...w.rolls));
  });

  test('every ability is assigned exactly one rolled value', () => {
    const { scores, sorted } = rollAndAssignAbilityScores('bijection', 3, 0, wizard);
    expect([...Object.values(scores)].sort((a, b) => b - a)).toEqual(sorted);
  });
});

describe('priorityForClass', () => {
  test('uses the hand-tuned table when present', () => {
    expect(priorityForClass({ name: 'Rogue', saving_throws: [] })).toEqual([
      'dex',
      'con',
      'int',
      'wis',
      'cha',
      'str',
    ]);
  });

  test('falls back to a saves-derived order for an unknown class', () => {
    const p = priorityForClass({
      name: 'Homebrew',
      saving_throws: [{ name: 'Charisma' }, { name: 'Wisdom' }],
    });
    expect(p[0]).toBe('cha');
    expect(p[1]).toBe('wis');
    expect(new Set(p).size).toBe(6);
  });

  test('throws for an unknown class with no saving throws to derive an order from', () => {
    expect(() => priorityForClass({ name: 'Homebrew', saving_throws: [] })).toThrow(
      /not in CLASS_PRIORITY/,
    );
  });
});
