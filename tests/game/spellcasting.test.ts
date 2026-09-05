import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch, findSpell2024 } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import type { Srd2024Spell } from '../../src/data/srdTypes';
import { parseSpell, diceForCast, targetCountForCast } from '../../src/data/spellParser';
import {
  slotsForClassLevel,
  casterTier,
  spellcastingAbility,
} from '../../src/game/progression/spellSlots';
import { Character } from '../../src/engine/character';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { hydrateSpellcasting } from '../../src/game/progression/hydrateSpellcasting';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { Monster } from '../../src/game/combat/Monster';
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import { blankBattlefield } from '../../src/game/combat/battlefield';
import type { Coord } from '../../src/game/combat/grid';
import { CombatLog } from '../../src/game/combat/events';
import { resolveSpell } from '../../src/game/combat/resolveSpell';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});
beforeEach(() => {
  resetRNG();
  resetDiceRng();
});

const spell = (slug: string) => findSpell2024<Srd2024Spell>(slug).then(parseSpell);

describe('parseSpell', () => {
  test('Fireball: save-for-half AoE, 8d6 base, upcast per slot', async () => {
    const fb = await spell('fireball');
    expect(fb.kind).toBe('save-damage');
    expect(fb.saveAbility).toBe('dex');
    expect(fb.onSave).toBe('half');
    expect(fb.aoe).toBe('band');
    expect(fb.isCantrip).toBe(false);
    expect(diceForCast(fb, 3, 5)).toBe('8d6');
    expect(diceForCast(fb, 5, 5)).toBe('10d6');
    expect(diceForCast(fb, 9, 20)).toBe('14d6');
  });

  test('range in feet is carried through (Touch = 0)', async () => {
    expect((await spell('fireball')).range).toBe(150);
    expect((await spell('cure-wounds')).range).toBe(0);
    expect((await spell('cure-wounds')).rangeText.toLowerCase()).toBe('touch');
  });

  test('Fire Bolt: attack-roll cantrip that scales by character level', async () => {
    const fb = await spell('fire-bolt');
    expect(fb.kind).toBe('attack-damage');
    expect(fb.isCantrip).toBe(true);
    expect(fb.onSave).toBe('none');
    expect(diceForCast(fb, 0, 1)).toBe('1d10');
    expect(diceForCast(fb, 0, 5)).toBe('2d10');
    expect(diceForCast(fb, 0, 11)).toBe('3d10');
    expect(diceForCast(fb, 0, 17)).toBe('4d10');
  });

  test('Cure Wounds: heal, upcast +2d8 per slot', async () => {
    const cw = await spell('cure-wounds');
    expect(cw.kind).toBe('heal');
    expect(diceForCast(cw, 1, 1)).toBe('2d8');
    expect(diceForCast(cw, 2, 3)).toBe('4d8');
    expect(diceForCast(cw, 5, 9)).toBe('10d8');
  });

  test('Hold Person: save-negates Paralyzed, +1 target per slot above 2', async () => {
    const hp = await spell('hold-person');
    expect(hp.kind).toBe('save-condition');
    expect(hp.saveAbility).toBe('wis');
    expect(hp.onSave).toBe('negate');
    expect(hp.condition).toBe('Paralyzed');
    expect(hp.concentration).toBe(true);
    expect(targetCountForCast(hp, 2)).toBe(1);
    expect(targetCountForCast(hp, 3)).toBe(2);
    expect(targetCountForCast(hp, 5)).toBe(4);
  });

  test('Magic Missile: auto-damage with a bespoke hook', async () => {
    const mm = await spell('magic-missile');
    expect(mm.kind).toBe('auto-damage');
    expect(mm.special).toBe('magic-missile');
  });

  test('Guiding Bolt: spell attack, 4d6 radiant', async () => {
    const gb = await spell('guiding-bolt');
    expect(gb.kind).toBe('attack-damage');
    expect(gb.damageTypes).toContain('radiant');
    expect(diceForCast(gb, 1, 1)).toBe('4d6');
    expect(diceForCast(gb, 3, 5)).toBe('6d6');
  });

  test('Prestidigitation: no mechanics -> narrative', async () => {
    const p = await spell('prestidigitation');
    expect(p.kind).toBe('narrative');
  });
});

describe('spell slots', () => {
  test('full-caster table', () => {
    expect(slotsForClassLevel('Wizard', 1).slotsMax).toEqual([0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(slotsForClassLevel('Wizard', 5).slotsMax).toEqual([0, 4, 3, 2, 0, 0, 0, 0, 0, 0]);
    expect(slotsForClassLevel('Cleric', 20).slotsMax).toEqual([0, 4, 3, 3, 3, 3, 2, 2, 1, 1]);
  });

  test('half casters have no slots at level 1', () => {
    expect(slotsForClassLevel('Paladin', 1).slotsMax.every((n) => n === 0)).toBe(true);
    expect(slotsForClassLevel('Paladin', 2).slotsMax).toEqual([0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(slotsForClassLevel('Ranger', 5).slotsMax).toEqual([0, 4, 2, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('Warlock pact magic: few slots at one level, short-rest recharge', () => {
    const w3 = slotsForClassLevel('Warlock', 3);
    expect(w3.tier).toBe('pact');
    expect(w3.recharge).toBe('shortRest');
    expect(w3.slotsMax).toEqual([0, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('non-casters get nothing', () => {
    expect(slotsForClassLevel('Fighter', 10).tier).toBe('none');
    expect(casterTier('Rogue', 'Arcane Trickster')).toBe('third');
    expect(spellcastingAbility('Wizard')).toBe('int');
    expect(spellcastingAbility('Cleric')).toBe('wis');
    expect(spellcastingAbility('Bard')).toBe('cha');
  });
});

describe('Character spell-slot API', () => {
  function caster(): Character {
    return new Character({
      name: 'Mage',
      abilityScores: { str: 8, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      maxHP: 8,
      ac: 12,
      level: 5,
      characterClass: 'Wizard',
      spellSlotsMax: slotsForClassLevel('Wizard', 5).slotsMax,
      spellSlots: [...slotsForClassLevel('Wizard', 5).slotsMax],
    });
  }

  test('expend + restore', () => {
    const c = caster();
    expect(c.hasSlot(3)).toBe(true);
    expect(c.expendSlot(3)).toBe(true);
    expect(c.expendSlot(3)).toBe(true);
    expect(c.expendSlot(3)).toBe(false); // 5th-level wizard has only two 3rd-level slots
    expect(c.lowestAvailableSlot(1)).toBe(1);
    c.restoreAllSlots();
    expect(c.spellSlots).toEqual(c.spellSlotsMax);
  });

  test('long rest restores slots and breaks concentration; short rest does not (long-rest caster)', () => {
    const c = caster();
    c.expendSlot(1);
    c.expendSlot(2);
    c.startConcentration('Haste');
    c.shortRest();
    expect(c.spellSlots[1]).toBe(c.spellSlotsMax[1] - 1); // unchanged by short rest
    expect(c.isConcentrating()).toBe(true);
    c.longRest();
    expect(c.spellSlots).toEqual(c.spellSlotsMax);
    expect(c.isConcentrating()).toBe(false);
  });

  test('a short-rest caster (Warlock) regains slots on a short rest', () => {
    const w = new Character({
      name: 'Pact',
      abilityScores: { str: 8, dex: 12, con: 12, int: 10, wis: 10, cha: 16 },
      maxHP: 9,
      ac: 12,
      level: 3,
      characterClass: 'Warlock',
      spellSlotsMax: slotsForClassLevel('Warlock', 3).slotsMax,
      spellSlots: [...slotsForClassLevel('Warlock', 3).slotsMax],
      spellSlotRecharge: 'shortRest',
    });
    w.expendSlot(2);
    w.expendSlot(2);
    expect(w.hasSlot(2)).toBe(false);
    w.shortRest();
    expect(w.spellSlots[2]).toBe(2);
  });
});

const CHOICES: PartyMemberChoice[] = [
  {
    name: 'Bram',
    species: 'Dwarf',
    class: 'Fighter',
    background: 'Soldier',
    skillProficiencies: ['Athletics', 'Perception'],
    abilityScoreIncrease: { str: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Wren',
    species: 'Human',
    class: 'Wizard',
    background: 'Sage',
    skillProficiencies: ['Arcana', 'History'],
    abilityScoreIncrease: { int: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Piety',
    species: 'Halfling',
    class: 'Cleric',
    background: 'Acolyte',
    skillProficiencies: ['Insight', 'Religion'],
    abilityScoreIncrease: { wis: 2, cha: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
  {
    name: 'Sable',
    species: 'Elf',
    class: 'Rogue',
    background: 'Criminal',
    skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'],
    abilityScoreIncrease: { dex: 2, con: 1 },
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
];

async function makeParty(seed = 'spellcast') {
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

describe('hydrateSpellcasting (via createParty)', () => {
  test('a level-1 Wizard prepares the class-table count plus the Sage Magic Initiate grant', async () => {
    const party = await makeParty();
    const wren = party.member('Wren')!;
    // Magic Initiate adds no slot for a caster.
    expect(wren.spellSlotsMax).toEqual([0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(wren.spellSlots).toEqual([0, 2, 0, 0, 0, 0, 0, 0, 0, 0]);
    // Wizard L1 table: 3 cantrips + 4 prepared; Sage's Magic Initiate adds 2 more cantrips + 1 spell.
    expect(wren.cantripsKnown).toHaveLength(5);
    expect(wren.spellsPrepared).toHaveLength(5);
    expect(wren.spellsPrepared).toContain('magic-missile'); // priority pick survives the cap
  });

  test('the Fighter gets no slots', async () => {
    const party = await makeParty();
    expect(party.member('Bram')!.spellSlotsMax).toEqual([]);
  });

  test('prepared/cantrip counts follow the class progression table at higher levels', async () => {
    const cleric = new Character({
      name: 'Cle',
      abilityScores: { str: 10, dex: 10, con: 12, int: 10, wis: 16, cha: 10 },
      maxHP: 20,
      ac: 14,
      level: 3,
      characterClass: 'Cleric',
      spellSlotsMax: slotsForClassLevel('Cleric', 3).slotsMax,
      spellSlots: [...slotsForClassLevel('Cleric', 3).slotsMax],
    });
    await hydrateSpellcasting(cleric);
    // Cleric L3: 3 cantrips, 6 prepared — not the whole ~30-spell class list.
    expect(cleric.cantripsKnown).toHaveLength(3);
    expect(cleric.spellsPrepared).toHaveLength(6);
    expect(cleric.spellsPrepared).toContain('healing-word'); // the priority set pins the key heal
  });
});

describe('resolveSpell in combat', () => {
  async function goblins(n: number) {
    const block = (await loadStatBlock('goblin')) as SrdStatBlock;
    return Array.from(
      { length: n },
      (_, i) => new Monster(block, { instanceLabel: `Goblin ${i + 1}` }),
    );
  }

  // Grid squares standing in for the old band labels, measured toward the monster cluster.
  const NEAR: Coord = { x: 9, y: 7 }; // ~15 ft from the cluster
  const FAR: Coord = { x: 3, y: 7 }; //  ~45 ft — out of touch range, inside Fireball's 150 ft
  const MELEE: Coord = { x: 11, y: 7 }; // adjacent to a monster at (12,7)
  const CLUSTER: Coord = { x: 12, y: 7 };
  const clustered = (mons: Monster[], c: Coord = CLUSTER): Record<string, Coord> => {
    const spots: Coord[] = [
      c,
      { x: c.x, y: c.y + 1 },
      { x: c.x + 1, y: c.y },
      { x: c.x, y: c.y - 1 },
      { x: c.x + 1, y: c.y + 1 },
    ];
    return Object.fromEntries(mons.map((m, i) => [m.name, spots[i] ?? { x: c.x + 2, y: c.y + i }]));
  };

  test('a cantrip costs no slot; a leveled spell spends one', async () => {
    initializeRNG('cast-slot');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new GridEncounter({
      party,
      monsters: mons,
      partyStart: { Wren: NEAR },
      monsterStart: clustered(mons),
    });
    const log = new CombatLog();
    const wren = party.member('Wren')!;

    const before = wren.spellSlots[1];
    resolveSpell(
      enc,
      'Wren',
      await spell('fire-bolt'),
      { slotLevel: 0, targetIds: [mons[0].name] },
      log,
    );
    expect(wren.spellSlots[1]).toBe(before); // cantrip

    const r = resolveSpell(
      enc,
      'Wren',
      await spell('magic-missile'),
      { slotLevel: 1, targetIds: [mons[0].name] },
      log,
    );
    expect(r.cast).toBe(true);
    expect(wren.spellSlots[1]).toBe(before - 1);

    // Out of slots -> refused, no mutation.
    resolveSpell(
      enc,
      'Wren',
      await spell('magic-missile'),
      { slotLevel: 1, targetIds: [mons[0].name] },
      log,
    );
    const r2 = resolveSpell(
      enc,
      'Wren',
      await spell('magic-missile'),
      { slotLevel: 1, targetIds: [mons[0].name] },
      log,
    );
    expect(r2.cast).toBe(false);
  });

  test('Magic Missile auto-hits for force damage', async () => {
    initializeRNG('mm');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new GridEncounter({
      party,
      monsters: mons,
      partyStart: { Wren: NEAR },
      monsterStart: clustered(mons),
    });
    const log = new CombatLog();
    resolveSpell(
      enc,
      'Wren',
      await spell('magic-missile'),
      { slotLevel: 1, targetIds: [mons[0].name] },
      log,
    );
    const atk = log.ofKind('attack').at(-1)!;
    expect(atk.outcome).toBe('hit');
    expect(atk.damage).toBeGreaterThanOrEqual(3 * 2); // 3 darts, each >= 2
    expect(mons[0].hp).toBeLessThan(7);
  });

  test('Fireball forces a Dex save and applies (halved) damage to a monster cluster', async () => {
    initializeRNG('fireball');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(3);
    const enc = new GridEncounter({
      party,
      monsters: mons,
      monsterStart: clustered(mons),
      partyStart: { Wren: FAR },
    });
    // Give Wren a real 3rd-level slot for the test.
    party.member('Wren')!.spellSlotsMax = [0, 4, 3, 2, 0, 0, 0, 0, 0, 0];
    party.member('Wren')!.spellSlots = [0, 4, 3, 2, 0, 0, 0, 0, 0, 0];
    const log = new CombatLog();
    resolveSpell(
      enc,
      'Wren',
      await spell('fireball'),
      { slotLevel: 3, targetIds: [], origin: CLUSTER },
      log,
    );
    const saves = log.ofKind('save').filter((s) => s.ability === 'dex');
    expect(saves.length).toBe(3);
    expect(mons.some((m) => m.hp < m.maxHp)).toBe(true);
    expect(party.member('Wren')!.spellSlots[3]).toBe(1);
  });

  test('a fire-immune monster takes zero from Fireball, even on a failed save (regression: monster damage typing)', async () => {
    initializeRNG('fire-immune-spell');
    wireDiceToSeededRng();
    const party = await makeParty();
    const wyrmling = new Monster((await loadStatBlock('gold-dragon-wyrmling')) as SrdStatBlock, {
      instanceLabel: 'Wyrmling',
    });
    const enc = new GridEncounter({
      party,
      monsters: [wyrmling],
      monsterStart: { Wyrmling: CLUSTER },
      partyStart: { Wren: FAR },
    });
    party.member('Wren')!.spellSlotsMax = [0, 4, 3, 2, 0, 0, 0, 0, 0, 0];
    party.member('Wren')!.spellSlots = [0, 4, 3, 2, 0, 0, 0, 0, 0, 0];
    resolveSpell(
      enc,
      'Wren',
      await spell('fireball'),
      { slotLevel: 3, targetIds: [], origin: CLUSTER },
      new CombatLog(),
    );
    expect(wyrmling.hp).toBe(wyrmling.maxHp);
  });

  test('a spell attack rolls with advantage against a Restrained target (regression: A5)', async () => {
    initializeRNG('spell-adv');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new GridEncounter({
      party,
      monsters: mons,
      partyStart: { Wren: NEAR },
      monsterStart: clustered(mons),
    });
    mons[0].addCondition('Restrained');
    const log = new CombatLog();
    resolveSpell(enc, 'Wren', await spell('fire-bolt'), { slotLevel: 0, targetIds: [mons[0].name] }, log);
    expect(log.ofKind('attack').at(-1)!.mode).toBe('advantage');
  });

  test('a spell attack rolls with disadvantage when cast with an enemy in melee (regression: A5)', async () => {
    initializeRNG('spell-disadv');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(2);
    const enc = new GridEncounter({
      party,
      monsters: mons,
      partyStart: { Wren: MELEE },
      monsterStart: { [mons[0].name]: { x: 12, y: 7 }, [mons[1].name]: { x: 11, y: 8 } },
    });
    const log = new CombatLog();
    resolveSpell(enc, 'Wren', await spell('fire-bolt'), { slotLevel: 0, targetIds: [mons[0].name] }, log);
    expect(log.ofKind('attack').at(-1)!.mode).toBe('disadvantage');
  });

  test('Life Domain — Disciple of Life adds 2 + spell level to a healing spell (subclass hook)', async () => {
    const party = await makeParty();
    const enc = new GridEncounter({ party, monsters: await goblins(1) });
    const cw = await spell('cure-wounds');
    const piety = party.member('Piety')!;
    piety.spellSlots = [0, 6, 0, 0, 0, 0, 0, 0, 0, 0];
    const bram = party.member('Bram')!;
    bram.maxHP = 200; // headroom so neither heal hits the overheal cap

    initializeRNG('life-domain');
    wireDiceToSeededRng();
    bram.hp = 1;
    resolveSpell(enc, 'Piety', cw, { slotLevel: 1, targetIds: ['Bram'] }, new CombatLog());
    const plainHeal = bram.hp - 1;

    initializeRNG('life-domain'); // identical dice sequence
    wireDiceToSeededRng();
    bram.hp = 1;
    piety.subclass = 'Life Domain';
    resolveSpell(enc, 'Piety', cw, { slotLevel: 1, targetIds: ['Bram'] }, new CombatLog());
    expect(bram.hp - 1 - plainHeal).toBe(2 + 1); // +2 + slot level
  });

  test('Evoker — Potent Cantrip: a saved save-for-none cantrip still deals half (subclass hook)', async () => {
    initializeRNG('potent-cantrip');
    wireDiceToSeededRng();
    const party = await makeParty();
    const wren = party.member('Wren')!;
    wren.subclass = 'Evoker';
    const acid = await spell('acid-splash');
    expect(acid.kind).toBe('save-damage');
    let sawSavedHit = false;
    for (let i = 0; i < 80 && !sawSavedHit; i++) {
      const mons = await goblins(1);
      const enc = new GridEncounter({
        party,
        monsters: mons,
        partyStart: { Wren: NEAR },
        monsterStart: clustered(mons),
      });
      const log = new CombatLog();
      resolveSpell(enc, 'Wren', acid, { slotLevel: 0, targetIds: [], origin: CLUSTER }, log);
      const save = log.ofKind('save').at(-1)!;
      if (save.success) {
        sawSavedHit = true;
        expect(mons[0].maxHp - mons[0].hp).toBeGreaterThan(0); // half, not zero
      }
    }
    expect(sawSavedHit).toBe(true);
  });

  test('Cure Wounds revives a downed ally', async () => {
    initializeRNG('cure');
    wireDiceToSeededRng();
    const party = await makeParty();
    const enc = new GridEncounter({ party, monsters: await goblins(1) });
    const log = new CombatLog();
    const bram = party.member('Bram')!;
    bram.takeDamage(bram.maxHP + 5);
    expect(bram.isUnconscious()).toBe(true);
    resolveSpell(
      enc,
      'Piety',
      await spell('cure-wounds'),
      { slotLevel: 1, targetIds: ['Bram'] },
      log,
    );
    expect(bram.hp).toBeGreaterThan(0);
    expect(bram.isUnconscious()).toBe(false);
  });

  test('Hold Person paralyzes a goblin that fails its save, and starts concentration', async () => {
    initializeRNG('hold');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new GridEncounter({ party, monsters: mons, partyStart: { Piety: NEAR }, monsterStart: clustered(mons) });
    const piety = party.member('Piety')!;
    piety.spellSlotsMax = [0, 4, 3, 0, 0, 0, 0, 0, 0, 0];
    piety.spellSlots = [0, 4, 3, 0, 0, 0, 0, 0, 0, 0];
    const log = new CombatLog();

    let guard = 0;
    while (!mons[0].hasCondition('Paralyzed') && guard++ < 40) {
      mons[0].removeCondition('Paralyzed');
      resolveSpell(
        enc,
        'Piety',
        await spell('hold-person'),
        { slotLevel: 2, targetIds: [mons[0].name] },
        log,
      );
      if (piety.spellSlots[2] === 0) {
        piety.spellSlots[2] = 3;
      }
    }
    expect(mons[0].hasCondition('Paralyzed')).toBe(true);
    expect(piety.isConcentrating()).toBe(true);
    expect(piety.concentratingOn?.spell).toBe('Hold Person');
  });

  test('damage to a concentrating caster forces a CON save that can break concentration', async () => {
    initializeRNG('conc-break');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new GridEncounter({ party, monsters: mons });
    const piety = party.member('Piety')!;
    piety.spellSlotsMax = [0, 4, 3, 0, 0, 0, 0, 0, 0, 0];
    piety.spellSlots = [0, 4, 3, 0, 0, 0, 0, 0, 0, 0];
    const log = new CombatLog();
    resolveSpell(
      enc,
      'Piety',
      await spell('hold-person'),
      { slotLevel: 2, targetIds: [mons[0].name] },
      log,
    );
    expect(piety.isConcentrating()).toBe(true);

    const { dealDamage } = await import('../../src/game/combat/spellDamage');
    let guard = 0;
    while (piety.isConcentrating() && piety.hp > 0 && guard++ < 40) {
      dealDamage(enc, 'Piety', 8, log);
    }
    expect(piety.isConcentrating()).toBe(false);
    expect(log.ofKind('concentration').some((e) => e.broken && e.spell === 'Hold Person')).toBe(
      true,
    );
  });

  test('a non-templated offensive spell will not land through a wall (auto-resolver path)', async () => {
    initializeRNG('spell-wall');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const bf = blankBattlefield();
    bf.wall[7 * bf.width + 13] = true; // wall square between caster and target
    const enc = new GridEncounter({
      party,
      monsters: mons,
      battlefield: bf,
      partyStart: { Piety: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 16, y: 7 } }, // in Hold Person's 60 ft, but wall-occluded
    });
    const piety = party.member('Piety')!;
    piety.spellSlotsMax = [0, 4, 3, 0, 0, 0, 0, 0, 0, 0];
    piety.spellSlots = [0, 4, 3, 0, 0, 0, 0, 0, 0, 0];
    const slotsBefore = piety.spellSlots[2];

    const r = resolveSpell(
      enc,
      'Piety',
      await spell('hold-person'),
      { slotLevel: 2, targetIds: ['Goblin 1'] },
      new CombatLog(),
    );

    expect(r.cast).toBe(false);
    expect(mons[0].hasCondition('Paralyzed')).toBe(false);
    expect(piety.spellSlots[2]).toBe(slotsBefore); // slot not burned
  });
});
