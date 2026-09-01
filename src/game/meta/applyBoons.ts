/**
 * Applies purchased meta boons to a fresh party at run start.
 *
 * @module game/meta/applyBoons
 */

import type { Party } from '../party/Party';
import { boonRank, type MetaState } from './metaStore';

export interface BoonEffects {
  /** Added to TUNING.SHORT_RESTS_PER_FLOOR for this run. */
  extraShortRests: number;
}

/** Mutates `party` per the boons in `meta`; returns the run-level modifiers the GSM needs. */
export function applyBoons(party: Party, meta: MetaState): BoonEffects {
  // Veteran's Purse: +150 gold per rank.
  const veteran = boonRank(meta, 'veteran');
  if (veteran > 0) party.addGold(150 * veteran);

  // Field Kit: a Potion of Healing per PC per rank.
  const fieldKit = boonRank(meta, 'field-kit');
  for (let r = 0; r < fieldKit; r++) {
    for (const m of party.members) m.addItem({ name: 'Potion of Healing' });
  }

  // Hardy: +2 max HP per level per PC per rank.
  const hardy = boonRank(meta, 'hardy');
  if (hardy > 0) {
    for (const m of party.members) {
      const bump = 2 * hardy * (m.level ?? 1);
      m.maxHP += bump;
      m.hp += bump;
    }
  }

  // Quartermaster: a +1 Weapon and a +1 Shield for the party.
  if (boonRank(meta, 'armored') > 0) {
    const martial =
      [...party.members]
        .filter((x) => !x.isDead())
        .sort((a, b) => b.abilityModifier('str') - a.abilityModifier('str'))[0] ?? party.members[0];
    martial.addItem({ name: '+1 Weapon', slot: 'weapon', equipped: true, attackBonus: 1, damageBonus: 1 });
    const guard =
      [...party.members].sort((a, b) => a.effectiveAC() - b.effectiveAC())[0] ?? party.members[0];
    guard.addItem({ name: '+1 Shield', slot: 'shield', equipped: true, acBonus: 1 });
  }

  return { extraShortRests: boonRank(meta, 'second-breath') };
}
