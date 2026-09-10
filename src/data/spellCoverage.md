# Spell coverage

How the 339 bundled SRD spells resolve in combat (`data/spellParser.ts` +
`data/spellEffects.ts`), as of Phase 4.

| Bucket | Count | Behaviour |
|---|---|---|
| Overlay-covered | 44 | Hand-authored `SPELL_OVERLAY` row — exact save semantics (half / negate / none), inflicted condition, heal-vs-damage, AoE shape, or a bespoke hook (Magic Missile). |
| Resolved by structural guess | ~115 | No overlay row, but the Open5e fields are unambiguous: `attack_roll + damage` → spell-attack damage; `saving_throw_ability + damage` → save-for-half; `saving_throw_ability` alone → save-negates (condition unknown, so tracked only). |
| Narrative (text only) | ~180 | Utility / summoning / movement / divination spells with no combat-relevant structured fields. The SRD `desc` is surfaced; no mechanical effect is applied. |

## Adding a spell

Add a row to `SPELL_OVERLAY` in `data/spellEffects.ts`, keyed by slug. The parser
picks up `kind`, `onSave`, `condition`, `healing`, `aoe`, and `special` from it and
merges with the structured fields (level, classes, damage dice, upcast table,
cantrip scaling). Then add a case to `resolveSpell` only if the spell needs a
resolution shape that doesn't exist yet.

## Known gaps to close in later phases

- Concentration-duration ongoing effects (Bless bonus dice, Hunter's Mark rider,
  Spiritual Weapon) — currently applied once, not maintained round to round.
- Summoning spells (Conjure Animals, Spiritual Weapon) — need a combatant-spawn path.
- Movement / control terrain (Web, Grease, Spike Growth) — need band/zone hazards.
- Reaction spells — **Shield is wired** (via the reaction subsystem, `game/combat/reactions.ts`,
  policy-only). Counterspell and Absorb Elements are still deferred: Counterspell needs a
  `spell-declared` window plus a monster spellcasting path (`resolveSpell` is PC-only);
  Absorb Elements has no bundled 2024-SRD spell data.
- Healing over time (Healing Spirit, Aura of Vitality).
