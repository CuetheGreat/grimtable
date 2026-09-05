/**
 * AoE spell templates: `deriveTemplate` maps the SRD `shape_type`/`shape_size` pair (and the
 * coarse `aoe` fallback) to real grid geometry, no damage AoE collapses to a single target, and
 * `resolveSpell` expands a placed template to hit every creature standing in it.
 */
import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { installSrdShims, removeSrdShims, scenario } from '../helpers/combatScenario';
import { resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { findSpell2024 } from '../../src/data/srdSource';
import type { Srd2024Spell } from '../../src/data/srdTypes';
import { parseSpell, deriveTemplate } from '../../src/data/spellParser';
import { resolveSpell } from '../../src/game/combat/resolveSpell';
import { CombatLog } from '../../src/game/combat/events';

beforeAll(installSrdShims);
afterAll(removeSrdShims);
beforeEach(() => {
  resetRNG();
  resetDiceRng();
});

async function effect(slug: string) {
  return parseSpell(await findSpell2024<Srd2024Spell>(slug));
}

describe('deriveTemplate', () => {
  test('maps each SRD shape to grid geometry', async () => {
    expect((await effect('fireball')).template).toEqual({ shape: 'sphere', radiusFt: 20 });
    expect((await effect('burning-hands')).template).toEqual({ shape: 'cone', lengthFt: 15 });
    expect((await effect('cone-of-cold')).template).toEqual({ shape: 'cone', lengthFt: 60 });
    expect((await effect('thunderwave')).template).toEqual({ shape: 'cube', sizeFt: 15 });
    expect((await effect('shatter')).template).toEqual({ shape: 'sphere', radiusFt: 10 });
  });

  test('lightning bolt is a line with an explicit length (shape_size is only its width)', async () => {
    expect((await effect('lightning-bolt')).template).toEqual({
      shape: 'line',
      lengthFt: 100,
      widthFt: 5,
    });
  });

  test('a save-for-half blast whose SRD record has no shape falls back to a radius from the aoe flag', () => {
    const noShape = { shape_type: null, shape_size: null } as unknown as Srd2024Spell;
    expect(deriveTemplate(noShape, { aoe: 'band' }, 'save-damage')).toEqual({
      shape: 'sphere',
      radiusFt: 20,
    });
    expect(deriveTemplate(noShape, { aoe: 'cluster' }, 'save-damage')).toEqual({
      shape: 'sphere',
      radiusFt: 10,
    });
    // …but not for a heal, even with aoe 'cluster'.
    expect(deriveTemplate(noShape, { aoe: 'cluster' }, 'heal')).toBeUndefined();
  });

  test('heals and buffs never get a template even when their aoe is "cluster"', async () => {
    expect((await effect('mass-healing-word')).template).toBeUndefined();
    expect((await effect('bless')).template).toBeUndefined();
  });

  test('a plain single-target attack spell has no template', async () => {
    expect((await effect('fire-bolt')).template).toBeUndefined();
    expect((await effect('guiding-bolt')).template).toBeUndefined();
  });
});

describe('resolveSpell — templated area', () => {
  test('Fireball dropped on a cluster hits every goblin in the blast and spares a distant one', async () => {
    const { enc } = await scenario({
      seed: 'fireball',
      level: 9,
      monsters: [
        { slug: 'goblin', label: 'G-near-1', at: { x: 10, y: 6 } },
        { slug: 'goblin', label: 'G-near-2', at: { x: 11, y: 7 } },
        { slug: 'goblin', label: 'G-far', at: { x: 18, y: 12 } },
      ],
      partyAt: { Wren: { x: 4, y: 7 } },
    });
    const fireball = parseSpell(await findSpell2024<Srd2024Spell>('fireball'));
    const before = enc.monsters.map((m) => m.hp);

    const res = resolveSpell(
      enc,
      'Wren',
      fireball,
      { slotLevel: 3, targetIds: [], origin: { x: 10, y: 6 } },
      new CombatLog(),
    );

    expect(res.cast).toBe(true);
    const dmg = Object.fromEntries(enc.monsters.map((m, i) => [m.name, before[i] - m.hp]));
    expect(dmg['G-near-1']).toBeGreaterThan(0);
    expect(dmg['G-near-2']).toBeGreaterThan(0);
    expect(dmg['G-far']).toBe(0);
  });

  test('a blast centre beyond the spell range does not cast (and does not spend a slot)', async () => {
    const { enc, party } = await scenario({
      seed: 'oor',
      level: 9,
      monsters: [{ slug: 'goblin', label: 'G', at: { x: 19, y: 7 } }],
      partyAt: { Wren: { x: 1, y: 7 } },
    });
    const wren = party.members.find((m) => m.name === 'Wren')!;
    const slotsBefore = [...wren.spellSlots];
    // Firebolt has range 120; use it via a far origin well past that.
    const firebolt = parseSpell(await findSpell2024<Srd2024Spell>('fireball'));
    // Shrink the effective range by faking a short-range area spell.
    const short = { ...firebolt, range: 30 };
    const res = resolveSpell(
      enc,
      'Wren',
      short,
      { slotLevel: 3, targetIds: [], origin: { x: 19, y: 7 } }, // ~90 ft, range 30 → out
      new CombatLog(),
    );
    expect(res.cast).toBe(false);
    expect(wren.spellSlots).toEqual(slotsBefore);
  });
});
