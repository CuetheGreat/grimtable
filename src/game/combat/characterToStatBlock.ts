/**
 * Turn a live `Character` into an approximate `SrdStatBlock` so it can be instanced as a
 * `Monster` — the "shade" fought in the Arena of Echoes (§12.5). Deliberately lossy: it mirrors
 * HP / AC / a single melee attack scaled off the PC's own numbers, not their full kit.
 *
 * @module game/combat/characterToStatBlock
 */

import type { Character } from '../../engine/character';
import type { SrdStatBlock } from '../../data/monsterSource';

const mod = (score: number): number => Math.floor((score - 10) / 2);

export function characterToStatBlock(c: Character): SrdStatBlock {
  const level = c.level ?? 1;
  const strMod = c.abilityModifier('str');
  const dexMod = c.abilityModifier('dex');
  const toHit = Math.max(strMod, dexMod) + c.proficiencyBonus + c.equipmentAttackBonus();
  const dmgMod = Math.max(strMod, dexMod) + c.equipmentDamageBonus();
  return {
    index: `shade-${c.name.toLowerCase()}`,
    name: `Shade of ${c.name}`,
    type: 'undead',
    hit_points: c.maxHP,
    armor_class: [{ type: 'natural', value: c.effectiveAC() }],
    challenge_rating: Math.max(0.5, Math.round((level / 2) * 2) / 2),
    xp: 50 * level,
    proficiency_bonus: c.proficiencyBonus,
    strength: 10 + 2 * strMod,
    dexterity: 10 + 2 * dexMod,
    constitution: 10 + 2 * c.abilityModifier('con'),
    intelligence: 10 + 2 * c.abilityModifier('int'),
    wisdom: 10 + 2 * c.abilityModifier('wis'),
    charisma: 10 + 2 * c.abilityModifier('cha'),
    speed: { walk: '30 ft.' },
    actions: [
      {
        name: 'Spectral Strike',
        attack_bonus: toHit,
        damage: [
          {
            damage_dice: `1d8${dmgMod >= 0 ? `+${dmgMod}` : dmgMod}`,
            damage_type: { name: 'necrotic' },
          },
        ],
      },
      ...(level >= 5
        ? [{ name: 'Multiattack', desc: 'The shade makes two Spectral Strike attacks.' }]
        : []),
    ],
  } as SrdStatBlock;
}

export { mod as abilityModForScore };
