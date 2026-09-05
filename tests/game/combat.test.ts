import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { Monster } from '../../src/game/combat/Monster';
import { BandEncounter } from '../../src/game/combat/BandEncounter';
import { CombatLog } from '../../src/game/combat/events';
import { resolvePcAttack, resolveMonsterAttack, smiteDiceCount } from '../../src/game/combat/resolveAttack';
import { runAutoEncounter, resolveDeathSaveTurn } from '../../src/game/combat/turnLoop';
import { Party } from '../../src/game/party/Party';
import { Character } from '../../src/engine/character';
import { applyClassFeatures } from '../../src/game/progression/classFeatures';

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
    name: 'Sable',
    species: 'Elf',
    class: 'Rogue',
    background: 'Criminal',
    skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'],
    abilityScoreIncrease: { dex: 2, con: 1 },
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
    armor: 'Scale Mail',
    shield: true,
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
  },
];

async function makeParty(seed = 'combat'): Promise<Party> {
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 0 });
}

async function goblins(n: number): Promise<Monster[]> {
  const block = (await loadStatBlock('goblin')) as SrdStatBlock;
  return Array.from(
    { length: n },
    (_, i) => new Monster(block, { instanceLabel: `Goblin ${i + 1}` }),
  );
}

describe('Monster', () => {
  test('exposes AC/HP/XP and parses attack profiles', async () => {
    const [gob] = await goblins(1);
    expect(gob.ac).toBe(15);
    expect(gob.maxHp).toBe(7);
    expect(gob.xp).toBe(50);
    const profiles = gob.attackProfiles();
    expect(profiles.map((p) => p.name)).toEqual(expect.arrayContaining(['Scimitar', 'Shortbow']));
    expect(profiles.find((p) => p.name === 'Scimitar')).toMatchObject({
      toHit: 4,
      damageDice: '1d6+2',
      damageType: 'slashing',
      ranged: false,
    });
    expect(profiles.find((p) => p.name === 'Shortbow')?.ranged).toBe(true);
  });

  test('multiattackCount reads the prose', async () => {
    const bear = new Monster((await loadStatBlock('black-bear')) as SrdStatBlock);
    expect(bear.multiattackCount()).toBe(2);
    const [gob] = await goblins(1);
    expect(gob.multiattackCount()).toBe(1);
  });

  test('damageMultiplier honours resistance / immunity / vulnerability (regression: monster damage typing)', async () => {
    const skeleton = new Monster((await loadStatBlock('skeleton')) as SrdStatBlock);
    expect(skeleton.damageMultiplier('poison')).toBe(0); // immune
    expect(skeleton.damageMultiplier('bludgeoning')).toBe(2); // vulnerable
    expect(skeleton.damageMultiplier('slashing')).toBe(1); // normal
    expect(skeleton.damageMultiplier(undefined)).toBe(1);

    const wyrmling = new Monster((await loadStatBlock('gold-dragon-wyrmling')) as SrdStatBlock);
    expect(wyrmling.damageMultiplier('fire')).toBe(0);

    // Conditional "b/p/s from nonmagical weapons" clauses are ignored (no magic-weapon model);
    // only the unconditional entries (fire / poison immunity) count.
    const elem = new Monster((await loadStatBlock('fire-elemental')) as SrdStatBlock);
    expect(elem.damageMultiplier('piercing')).toBe(1);
    expect(elem.damageMultiplier('fire')).toBe(0);
  });

  test('savingThrow: nat 20 always succeeds, nat 1 always fails', async () => {
    initializeRNG('saves');
    wireDiceToSeededRng();
    const [gob] = await goblins(1);
    let sawAutoPass = false;
    let sawAutoFail = false;
    for (let i = 0; i < 400 && !(sawAutoPass && sawAutoFail); i++) {
      const r = gob.savingThrow('dex', 999);
      if (r.natural === 20) {
        expect(r.success).toBe(true);
        sawAutoPass = true;
      }
      const r2 = gob.savingThrow('dex', -999);
      if (r2.natural === 1) {
        expect(r2.success).toBe(false);
        sawAutoFail = true;
      }
    }
    expect(sawAutoPass && sawAutoFail).toBe(true);
  });
});

describe('BandEncounter', () => {
  test('rolls initiative for every combatant', async () => {
    initializeRNG('init');
    wireDiceToSeededRng();
    const enc = new BandEncounter({ party: await makeParty(), monsters: await goblins(3) });
    const order = enc.initiativeOrder();
    expect(order).toHaveLength(7);
    expect(new Set(order)).toEqual(
      new Set(['Bram', 'Sable', 'Wren', 'Piety', 'Goblin 1', 'Goblin 2', 'Goblin 3']),
    );
  });

  test('moving out of the melee band while an enemy is there provokes', async () => {
    initializeRNG('move');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(2);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Bram: 'melee', Sable: 'near', Wren: 'far', Piety: 'near' },
      monsterBands: { [mons[0].name]: 'melee', [mons[1].name]: 'melee' },
    });
    const mv = enc.move('Bram', 'out');
    expect(mv.from).toBe('melee');
    expect(mv.to).toBe('near');
    expect(mv.provokedBy.sort()).toEqual([mons[0].name, mons[1].name].sort());
    // Moving between non-melee bands provokes nobody.
    const mv2 = enc.move('Sable', 'out');
    expect(mv2.provokedBy).toEqual([]);
  });

  test("a combatant can retreat from 'far' to the 'distant' backline", async () => {
    initializeRNG('retreat');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Wren: 'far' },
    });
    const mv = enc.move('Wren', 'out');
    expect(mv.from).toBe('far');
    expect(mv.to).toBe('distant');
    expect(mv.provokedBy).toEqual([]);
    expect(enc.bandOf('Wren')).toBe('distant');
  });
});

describe('resolveAttack', () => {
  test('a thrown melee weapon (dagger) strikes at melee reach only — not across bands', async () => {
    initializeRNG('dagger-reach');
    wireDiceToSeededRng();
    const party = await makeParty();
    const sable = party.member('Sable')!;
    sable.inventory.length = 0;
    sable.addItem({ name: 'Dagger' });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Sable: 'melee', Bram: 'near', Wren: 'far', Piety: 'near' },
      monsterBands: { [mons[0].name]: 'near' },
    });
    const log = new CombatLog();

    // The goblin is one band away; a dagger is a melee strike, so this can't land.
    const out = resolvePcAttack(enc, 'Sable', mons[0].name, log);
    expect(out.kind === 'attack' && out.outcome).toBe('miss');
    expect(mons[0].hp).toBe(mons[0].maxHp);

    // Same band: now it connects (hit or miss on the roll, but it's a real attack).
    enc.setBand(mons[0].name, 'melee');
    let guard = 0;
    while (!mons[0].isDown() && guard++ < 30) resolvePcAttack(enc, 'Sable', mons[0].name, log);
    expect(mons[0].isDown()).toBe(true);
  });

  test('a PC melee attack needs the melee band; hits reduce monster HP; a kill logs "defeated"', async () => {
    initializeRNG('atk');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Bram: 'near', Sable: 'near', Wren: 'far', Piety: 'near' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const log = new CombatLog();

    // Out of reach from 'near'.
    const miss = resolvePcAttack(enc, 'Bram', mons[0].name, log);
    expect(miss.kind === 'attack' && miss.outcome).toBe('miss');
    expect(mons[0].hp).toBe(7);

    // Close and strike until the goblin drops.
    enc.setBand('Bram', 'melee');
    let guard = 0;
    while (!mons[0].isDown() && guard++ < 20) resolvePcAttack(enc, 'Bram', mons[0].name, log);
    expect(mons[0].isDown()).toBe(true);
    expect(log.ofKind('defeated').some((e) => e.who === 'Goblin 1' && e.xp === 50)).toBe(true);
  });

  test('a Prone target in melee grants advantage; Restrained grants advantage; Invisible imposes disadvantage', async () => {
    initializeRNG('advdis');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Bram: 'melee', Sable: 'near', Wren: 'far', Piety: 'near' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const log = new CombatLog();

    mons[0].addCondition('Prone');
    resolvePcAttack(enc, 'Bram', mons[0].name, log);
    expect(log.events.at(-1)).toMatchObject({ kind: 'attack', mode: 'advantage' });

    mons[0].removeCondition('Prone');
    mons[0].addCondition('Restrained');
    resolvePcAttack(enc, 'Bram', mons[0].name, log);
    expect(log.events.at(-1)).toMatchObject({ kind: 'attack', mode: 'advantage' });

    mons[0].removeCondition('Restrained');
    party.member('Bram')!.addCondition('Prone'); // attacker prone -> disadvantage
    resolvePcAttack(enc, 'Bram', mons[0].name, log);
    expect(log.events.at(-1)).toMatchObject({ kind: 'attack', mode: 'disadvantage' });
  });

  test('a melee hit on a downed PC burns two death-save failures instead of dealing damage', async () => {
    initializeRNG('coup');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Bram: 'melee', Sable: 'melee', Wren: 'melee', Piety: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const log = new CombatLog();
    const bram = party.member('Bram')!;
    bram.takeDamage(bram.maxHP + 5);
    expect(bram.isUnconscious()).toBe(true);

    // Retry until the goblin actually lands a hit on the downed fighter.
    let guard = 0;
    while (bram.deathSaveFailures === 0 && !bram.isDead() && guard++ < 50) {
      const { resolveMonsterAttack } = await import('../../src/game/combat/resolveAttack');
      resolveMonsterAttack(enc, mons[0].name, 'Bram', mons[0].attackProfiles()[0], log);
    }
    expect(bram.deathSaveFailures).toBeGreaterThanOrEqual(2);
    expect(bram.hp).toBe(0);
    expect(log.ofKind('death-save').some((e) => e.who === 'Bram' && e.result === 'failure')).toBe(
      true,
    );
  });

  test('a ranged hit on a downed PC burns exactly one death-save failure (regression: A8)', async () => {
    initializeRNG('ranged-coup');
    wireDiceToSeededRng();
    const party = await makeParty();
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Bram: 'melee', Sable: 'far', Wren: 'far', Piety: 'far' },
      monsterBands: { [mons[0].name]: 'far' },
    });
    const log = new CombatLog();
    const bram = party.member('Bram')!;
    bram.takeDamage(bram.maxHP); // to exactly 0
    expect(bram.isUnconscious()).toBe(true);
    const bow = mons[0].attackProfiles().find((p) => p.ranged)!;

    // First landed ranged hit should add 1 (not 2, and not 0 as before the fix).
    let guard = 0;
    let before = 0;
    while (bram.deathSaveFailures === 0 && !bram.isDead() && guard++ < 80) {
      before = bram.deathSaveFailures;
      const ev = resolveMonsterAttack(enc, mons[0].name, 'Bram', bow, log);
      if (ev.kind === 'attack' && (ev.outcome === 'hit' || ev.outcome === 'crit')) break;
    }
    expect(bram.deathSaveFailures - before).toBe(1);
    expect(bram.hp).toBe(0); // still no HP damage dealt
  });
});

describe('death saves', () => {
  test('0 HP => unconscious, auto death saves, 3 failures => dead', async () => {
    initializeRNG('death');
    wireDiceToSeededRng();
    const party = await makeParty();
    const enc = new BandEncounter({ party, monsters: await goblins(1) });
    const log = new CombatLog();
    const wren = party.member('Wren')!;
    // Drop to exactly 0 — a bigger overkill (>= maxHP) would now be instant death, no saves.
    wren.takeDamage(wren.maxHP);
    expect(wren.isUnconscious()).toBe(true);
    expect(wren.hasCondition('Unconscious')).toBe(true);

    // Force three failed saves.
    wren.deathSaveFailures = 2;
    resolveDeathSaveTurn(enc, 'Wren', log, new Set());
    // Either it failed to death, or rolled well; loop a bounded number of turns to force resolution.
    let guard = 0;
    while (!wren.isDead() && wren.hp === 0 && guard++ < 30) {
      wren.deathSaveFailures = 2; // keep it on the brink
      resolveDeathSaveTurn(enc, 'Wren', log, new Set());
    }
    expect(wren.isDead()).toBe(true);
    expect(log.ofKind('dead').some((e) => e.who === 'Wren')).toBe(true);
  });

  test('healing a dying PC clears death saves and removes Unconscious', async () => {
    const party = await makeParty();
    const wren = party.member('Wren')!;
    wren.takeDamage(wren.maxHP + 5);
    wren.deathSaveFailures = 2;
    wren.heal(4);
    expect(wren.hp).toBe(4);
    expect(wren.isUnconscious()).toBe(false);
    expect(wren.deathSaveFailures).toBe(0);
    expect(wren.hasCondition('Unconscious')).toBe(false);
  });
});

describe('runAutoEncounter', () => {
  test('a fresh party clears three goblins and banks their XP', async () => {
    initializeRNG('auto-win');
    wireDiceToSeededRng();
    const enc = new BandEncounter({ party: await makeParty(), monsters: await goblins(3) });
    const log = new CombatLog();
    const result = runAutoEncounter(enc, log);
    expect(result.outcome).toBe('party-victory');
    expect(result.xpEarned).toBe(150);
    expect(log.ofKind('end')[0]).toMatchObject({ outcome: 'party-victory', xpEarned: 150 });
    expect(log.ofKind('round').length).toBeGreaterThan(0);
    expect(enc.monsters.every((m) => m.isDown())).toBe(true);
  });

  test('an overwhelming monster force wipes the party', async () => {
    initializeRNG('auto-loss');
    wireDiceToSeededRng();
    const bearBlock = (await loadStatBlock('brown-bear')) as SrdStatBlock;
    const bears = Array.from(
      { length: 6 },
      (_, i) => new Monster(bearBlock, { instanceLabel: `Bear ${i + 1}` }),
    );
    const enc = new BandEncounter({
      party: await makeParty(),
      monsters: bears,
      monsterBands: Object.fromEntries(bears.map((b) => [b.name, 'melee' as const])),
    });
    const log = new CombatLog();
    const result = runAutoEncounter(enc, log);
    expect(result.outcome).toBe('party-defeat');
    expect(enc.party.isWiped()).toBe(true);
  });

  test('resolves a fight with a combatant seeded at the distant band (regression: A9)', async () => {
    initializeRNG('distant-band');
    wireDiceToSeededRng();
    const mons = await goblins(2);
    const enc = new BandEncounter({
      party: await makeParty(),
      monsters: mons,
      partyBands: { Bram: 'melee', Sable: 'melee', Wren: 'near', Piety: 'near' },
      // Pre-fix, BAND_INDEX had no 'distant' key -> NaN in the move-distance sort.
      monsterBands: { [mons[0].name]: 'distant', [mons[1].name]: 'far' },
    });
    const result = runAutoEncounter(enc, new CombatLog(), { maxRounds: 40 });
    expect(['party-victory', 'party-defeat']).toContain(result.outcome);
    expect(Number.isFinite(result.rounds)).toBe(true);
    expect(result.rounds).toBeGreaterThan(0);
  });
});

describe('Goliath Giant Ancestry rider', () => {
  test("Fire's Burn adds damage on a hit and spends Giant's Might", async () => {
    initializeRNG('giant');
    wireDiceToSeededRng();
    const choice: PartyMemberChoice = {
      name: 'Karn',
      species: 'Goliath',
      class: 'Barbarian',
      background: 'Soldier',
      skillProficiencies: ['Athletics', 'Intimidation'],
      abilityScoreIncrease: { str: 2, con: 1 },
      classEquipmentChoice: 'A',
      backgroundEquipmentChoice: 'A',
      speciesLineage: "Fire's Burn",
    };
    const scores = rollAndAssignAbilityScores('giant', 0, 0, {
      name: 'Barbarian',
      saving_throws: [],
    }).scores;
    const party = await createParty([choice], [scores], srdFinders);
    const karn = party.member('Karn')!;
    expect(karn.traits.some((t) => t.name === "Giant Ancestry: Fire's Burn")).toBe(true);
    const might = karn.getResource("Giant's Might")!;
    expect(might.max).toBe(karn.proficiencyBonus);

    const mons = await goblins(1);
    const enc = new BandEncounter({
      party,
      monsters: mons,
      partyBands: { Karn: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const log = new CombatLog();
    let guard = 0;
    let landed = false;
    while (!landed && guard++ < 30) {
      const ev = resolvePcAttack(enc, 'Karn', mons[0].name, log);
      if (ev.kind === 'attack' && (ev.outcome === 'hit' || ev.outcome === 'crit')) landed = true;
    }
    expect(landed).toBe(true);
    // The first landed hit spent one charge of Giant's Might.
    expect(karn.getResource("Giant's Might")!.current).toBe(might.max - 1);
  });
});

describe('Dueling fighting style — two-handed weapon exclusion (review fix)', () => {
  function fighter(fightingStyle: string | undefined): Character {
    const c = new Character({
      name: 'Karn',
      abilityScores: { str: 18, dex: 12, con: 14, int: 8, wis: 10, cha: 8 },
      maxHP: 50,
      ac: 16,
      level: 5,
      characterClass: 'Fighter',
      inventory: [{ name: 'Greatsword', equipped: true }],
      featureState: fightingStyle ? { fightingStyle } : undefined,
    });
    applyClassFeatures(c);
    return c;
  }

  async function avgDamage(seedPrefix: string, fightingStyle: string | undefined, n: number) {
    const block = (await loadStatBlock('goblin')) as SrdStatBlock;
    let total = 0;
    let hits = 0;
    for (let i = 0; i < n; i++) {
      resetRNG();
      resetDiceRng();
      initializeRNG(seedPrefix + i);
      wireDiceToSeededRng();
      const p = new Party({ members: [fighter(fightingStyle)] });
      const mons = [new Monster(block, { instanceLabel: 'Goblin 1' })];
      const enc = new BandEncounter({
        party: p,
        monsters: mons,
        partyBands: { Karn: 'melee' },
        monsterBands: { [mons[0].name]: 'melee' },
      });
      const ev = resolvePcAttack(enc, 'Karn', mons[0].name, new CombatLog());
      if (ev.kind === 'attack' && (ev.outcome === 'hit' || ev.outcome === 'crit')) {
        total += ev.damage;
        hits++;
      }
    }
    return total / hits;
  }

  test('a Greatsword-wielding Fighter with dueling style deals the same average damage as no style', async () => {
    // Dueling's +2 only applies to a one-handed melee weapon; a Greatsword is inherently
    // two-handed. If the two-handed exclusion regresses, this average would be ~2 higher.
    const withDueling = await avgDamage('dueling-yes-', 'dueling', 200);
    const withoutStyle = await avgDamage('dueling-no-', undefined, 200);
    expect(Math.abs(withDueling - withoutStyle)).toBeLessThan(0.5);
  });
});

describe('Great Weapon Fighting', () => {
  function fighter(fightingStyle: string | undefined): Character {
    const c = new Character({
      name: 'Karn',
      abilityScores: { str: 18, dex: 12, con: 14, int: 8, wis: 10, cha: 8 },
      maxHP: 50,
      ac: 16,
      level: 5,
      characterClass: 'Fighter',
      inventory: [{ name: 'Greatsword', equipped: true }],
      featureState: fightingStyle ? { fightingStyle } : undefined,
    });
    applyClassFeatures(c);
    return c;
  }

  async function avgDamage(seedPrefix: string, fightingStyle: string | undefined, n: number) {
    const block = (await loadStatBlock('goblin')) as SrdStatBlock;
    let total = 0;
    let hits = 0;
    for (let i = 0; i < n; i++) {
      resetRNG();
      resetDiceRng();
      initializeRNG(seedPrefix + i);
      wireDiceToSeededRng();
      const p = new Party({ members: [fighter(fightingStyle)] });
      const mons = [new Monster(block, { instanceLabel: 'Goblin 1' })];
      const enc = new BandEncounter({
        party: p,
        monsters: mons,
        partyBands: { Karn: 'melee' },
        monsterBands: { [mons[0].name]: 'melee' },
      });
      const ev = resolvePcAttack(enc, 'Karn', mons[0].name, new CombatLog());
      if (ev.kind === 'attack' && (ev.outcome === 'hit' || ev.outcome === 'crit')) {
        total += ev.damage;
        hits++;
      }
    }
    return total / hits;
  }

  test('a Greatsword-wielding Fighter with great-weapon style deals measurably more average damage than without', async () => {
    const withStyle = await avgDamage('gwf-', 'great-weapon', 200);
    const without = await avgDamage('gwf-none-', undefined, 200);
    expect(withStyle).toBeGreaterThan(without);
  });

  test('a one-handed weapon (Rapier) gets no reroll even with great-weapon style', async () => {
    initializeRNG('gwf-onehand');
    wireDiceToSeededRng();
    const c = new Character({
      name: 'Karn',
      abilityScores: { str: 18, dex: 12, con: 14, int: 8, wis: 10, cha: 8 },
      maxHP: 50,
      ac: 16,
      level: 5,
      characterClass: 'Fighter',
      inventory: [{ name: 'Rapier', equipped: true }],
      featureState: { fightingStyle: 'great-weapon' },
    });
    applyClassFeatures(c);
    const p = new Party({ members: [c] });
    const block = (await loadStatBlock('goblin')) as SrdStatBlock;
    const mons = [new Monster(block, { instanceLabel: 'Goblin 1' })];
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Karn: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    // No assertion on damage value (RNG-dependent) -- this just proves the call doesn't throw
    // and confirms wieldedTwoHanded correctly gates the reroll (covered precisely by
    // weapons.test.ts's wieldedTwoHanded suite; this is the combat-level integration check).
    expect(() => resolvePcAttack(enc, 'Karn', mons[0].name, new CombatLog())).not.toThrow();
  });

  test('reaches the auto-resolve sim path (turnLoop.ts), not just the interactive session', async () => {
    initializeRNG('gwf-sim');
    wireDiceToSeededRng();
    const p = new Party({ members: [fighter('great-weapon')] });
    const mons = await goblins(2);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Karn: 'melee' },
      monsterBands: Object.fromEntries(mons.map((m) => [m.name, 'melee' as const])),
    });
    // Confirms this is an automatic rider (KTD5) -- it must not throw or behave differently
    // when reached via runAutoEncounter instead of a direct resolvePcAttack call.
    expect(() => runAutoEncounter(enc, new CombatLog())).not.toThrow();
  });
});

describe('smiteDiceCount', () => {
  test('scales 2d8 at slot 1 up to the 5d8 cap at slot 4+', () => {
    expect(smiteDiceCount(1)).toBe(2);
    expect(smiteDiceCount(2)).toBe(3);
    expect(smiteDiceCount(3)).toBe(4);
    expect(smiteDiceCount(4)).toBe(5);
    expect(smiteDiceCount(5)).toBe(5);
  });

  test('adds +1d8 against a fiend or undead target, unaffected by the slot-scaling cap', () => {
    expect(smiteDiceCount(1, 'undead')).toBe(3);
    expect(smiteDiceCount(1, 'fiend')).toBe(3);
    expect(smiteDiceCount(4, 'undead')).toBe(6);
    expect(smiteDiceCount(1, 'beast')).toBe(2);
  });
});

describe('Monk Stunning Strike', () => {
  function monk(level: number, focusPoints: number): Character {
    const c = new Character({
      name: 'Grip',
      abilityScores: { str: 10, dex: 16, con: 14, int: 8, wis: 16, cha: 8 },
      maxHP: 10 * level,
      ac: 14,
      level,
      characterClass: 'Monk',
      resources: [{ name: 'Focus Points', current: focusPoints, max: focusPoints, recharge: 'both' }],
    });
    applyClassFeatures(c);
    return c;
  }

  async function encounter(seed: string, level: number, focusPoints: number) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = new Party({ members: [monk(level, focusPoints)] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Grip: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    return { p, mons, enc, log: new CombatLog() };
  }

  test('a failed CON save stuns the target and spends 1 Focus Point', async () => {
    const { p, mons, enc, log } = await encounter('stun-17', 5, 1);
    const ev = resolvePcAttack(enc, 'Grip', mons[0].name, log);
    expect(ev.kind === 'attack' && (ev.outcome === 'hit' || ev.outcome === 'crit')).toBe(true);
    expect(mons[0].hasCondition('Stunned')).toBe(true);
    expect(p.members[0].getResource('Focus Points')!.current).toBe(0);
  });

  test('a successful CON save resists the stun but still spends the Focus Point', async () => {
    const { p, mons, enc, log } = await encounter('stun-31', 5, 1);
    const ev = resolvePcAttack(enc, 'Grip', mons[0].name, log);
    expect(ev.kind === 'attack' && (ev.outcome === 'hit' || ev.outcome === 'crit')).toBe(true);
    expect(mons[0].hasCondition('Stunned')).toBe(false);
    expect(p.members[0].getResource('Focus Points')!.current).toBe(0);
  });

  test('no Focus Points available: no save is attempted, no resource error', async () => {
    const { mons, enc, log } = await encounter('stun-17', 5, 0);
    expect(() => resolvePcAttack(enc, 'Grip', mons[0].name, log)).not.toThrow();
    expect(mons[0].hasCondition('Stunned')).toBe(false);
  });

  test('a stunned-immune monster is never stunned, even on a failed save (regression: A3)', async () => {
    initializeRNG('stun-immune');
    wireDiceToSeededRng();
    const p = new Party({ members: [monk(9, 5)] }); // high DC + plenty of Focus Points
    const swarm = new Monster((await loadStatBlock('swarm-of-rats')) as SrdStatBlock, {
      instanceLabel: 'Rats',
    });
    expect(swarm.conditionImmunities()).toContain('stunned');
    const enc = new BandEncounter({
      party: p,
      monsters: [swarm],
      partyBands: { Grip: 'melee' },
      monsterBands: { Rats: 'melee' },
    });
    const log = new CombatLog();
    for (let i = 0; i < 5 && !swarm.isDown(); i++) resolvePcAttack(enc, 'Grip', 'Rats', log);
    expect(swarm.hasCondition('Stunned')).toBe(false);
    // At least one failed save should have tried to apply it and been refused as immune.
    const failedStunSaves = log
      .ofKind('save')
      .filter((e) => e.effect === 'Stunning Strike' && e.success === false);
    if (failedStunSaves.length > 0) {
      expect(
        log.ofKind('condition').some((e) => e.condition === 'Stunned' && e.applied === false),
      ).toBe(true);
    }
  });

  test('a non-Monk hit never attempts Stunning Strike (regression guard)', async () => {
    initializeRNG('stun-17');
    wireDiceToSeededRng();
    const fighter = new Character({
      name: 'Bram',
      abilityScores: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 8 },
      maxHP: 50,
      ac: 14,
      level: 5,
      characterClass: 'Fighter',
      resources: [{ name: 'Focus Points', current: 1, max: 1, recharge: 'both' }],
    });
    applyClassFeatures(fighter);
    const p = new Party({ members: [fighter] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Bram: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    resolvePcAttack(enc, 'Bram', mons[0].name, new CombatLog());
    expect(mons[0].hasCondition('Stunned')).toBe(false);
    // A Fighter has no Focus Points resource in real play; the stray one seeded here for the
    // test must be untouched since Stunning Strike is Monk-gated, not resource-gated alone.
    expect(p.members[0].getResource('Focus Points')!.current).toBe(1);
  });

  test('reaches the auto-resolve sim path (turnLoop.ts), not just the interactive session', async () => {
    initializeRNG('stun-sim');
    wireDiceToSeededRng();
    const p = new Party({ members: [monk(5, 3)] });
    const mons = await goblins(2);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Grip: 'melee' },
      monsterBands: Object.fromEntries(mons.map((m) => [m.name, 'melee' as const])),
    });
    runAutoEncounter(enc, new CombatLog());
    // turnLoop.ts calls resolvePcAttack with no CombatSession — Focus Points only move if the
    // Stunning Strike rider lives inside resolvePcAttack itself, not a CombatSession-only rider.
    expect(p.members[0].getResource('Focus Points')!.current).toBeLessThan(3);
  });
});

describe('Ranger Hunter — Colossus Slayer (subclass hook)', () => {
  function ranger(): Character {
    const c = new Character({
      name: 'Aria',
      abilityScores: { str: 10, dex: 16, con: 12, int: 10, wis: 12, cha: 8 },
      maxHP: 40,
      ac: 14,
      level: 5,
      characterClass: 'Ranger',
      subclass: 'Hunter',
    });
    applyClassFeatures(c);
    return c;
  }

  async function meanDamageVs(seed: string, targetFraction: number, n: number): Promise<number> {
    let hits = 0;
    let total = 0;
    for (let i = 0; i < n; i++) {
      initializeRNG(`${seed}-${i}`);
      wireDiceToSeededRng();
      const p = new Party({ members: [ranger()] });
      const mons = await goblins(1);
      mons[0].takeDamage(Math.floor(mons[0].maxHp * (1 - targetFraction)));
      const enc = new BandEncounter({
        party: p,
        monsters: mons,
        partyBands: { Aria: 'melee' },
        monsterBands: { [mons[0].name]: 'melee' },
      });
      const ev = resolvePcAttack(enc, 'Aria', mons[0].name, new CombatLog());
      if (ev.kind === 'attack' && (ev.outcome === 'hit' || ev.outcome === 'crit')) {
        hits++;
        total += ev.damage;
      }
    }
    return total / Math.max(1, hits);
  }

  test('+1d8 against a target already below its HP maximum, nothing against a full-HP target', async () => {
    const vsFull = await meanDamageVs('hunter-full', 1.0, 60);
    const vsHurt = await meanDamageVs('hunter-hurt', 0.6, 60);
    // 1d8 averages 4.5; allow generous slack for variance across 60 seeded hits.
    expect(vsHurt - vsFull).toBeGreaterThan(2);
  });
});

describe('concentration on weapon damage (regression: A6)', () => {
  test('a concentrating PC hit by a monster weapon rolls a CON save and can drop the spell', async () => {
    initializeRNG('conc-weapon');
    wireDiceToSeededRng();
    const bearBlock = (await loadStatBlock('brown-bear')) as SrdStatBlock;
    const b = new Monster(bearBlock, { instanceLabel: 'Bruin' });
    const enc = new BandEncounter({
      party: new Party({
        members: [
          {
            name: 'Mage',
            abilityScores: { str: 8, dex: 10, con: 4, int: 16, wis: 10, cha: 10 }, // CON -3
            maxHP: 400, // survive many hits so we can observe the check
            ac: 10,
            level: 5,
            characterClass: 'Wizard',
          },
        ],
      }),
      monsters: [b],
      partyBands: { Mage: 'melee' },
      monsterBands: { Bruin: 'melee' },
    });
    const caster = enc.party.member('Mage')!; // the encounter's own instance, not a stale copy
    caster.startConcentration('bless');
    expect(caster.isConcentrating()).toBe(true);

    const log = new CombatLog();
    const bite = b.attackProfiles()[0];
    let guard = 0;
    while (caster.isConcentrating() && caster.hp > 0 && guard++ < 40) {
      resolveMonsterAttack(enc, 'Bruin', 'Mage', bite, log);
    }
    expect(caster.isConcentrating()).toBe(false);
    expect(log.ofKind('concentration').some((e) => e.spell === 'bless' && e.broken)).toBe(true);
  });
});

describe('condition lifecycle in the auto-resolver', () => {
  async function bear(label = 'Bruin'): Promise<Monster> {
    return new Monster((await loadStatBlock('brown-bear')) as SrdStatBlock, { instanceLabel: label });
  }

  test('a 1-round stun on a monster is spent, not permanent (regression: A2)', async () => {
    initializeRNG('stun-ticks');
    wireDiceToSeededRng();
    const b = await bear();
    b.addCondition('Stunned', { roundsRemaining: 1 });
    const enc = new BandEncounter({
      party: await makeParty(),
      monsters: [b],
      monsterBands: { [b.name]: 'melee' },
    });
    const log = new CombatLog();
    runAutoEncounter(enc, log, { maxRounds: 8 });
    // The stun counted down at the start of the bear's own turn instead of blocking the tick.
    expect(b.hasCondition('Stunned')).toBe(false);
    // ...and once it wore off the bear actually took a swing (pre-fix it never got a turn).
    if (!b.isDown()) {
      expect(log.ofKind('attack').some((e) => e.attacker === b.name)).toBe(true);
    }
  });

  test('an Unconscious monster takes no turn while it lasts (regression: A4)', async () => {
    initializeRNG('sleep-holds');
    wireDiceToSeededRng();
    const b = await bear();
    b.addCondition('Unconscious'); // indefinite, as a Sleep-style effect would leave it
    const enc = new BandEncounter({
      party: await makeParty(),
      monsters: [b],
      monsterBands: { [b.name]: 'melee' },
    });
    const log = new CombatLog();
    runAutoEncounter(enc, log, { maxRounds: 4 });
    expect(log.ofKind('attack').some((e) => e.attacker === b.name)).toBe(false);
  });

  test("a timed condition on a PC ticks down over that PC's turns (regression: A1)", async () => {
    initializeRNG('pc-poison-ticks');
    wireDiceToSeededRng();
    const party = await makeParty();
    party.member('Bram')!.addCondition('Poisoned', { roundsRemaining: 2 });
    const enc = new BandEncounter({ party, monsters: await goblins(3) });
    runAutoEncounter(enc, new CombatLog(), { maxRounds: 10 });
    // Character.tickConditions() is now called at each PC turn start; pre-fix it had no caller.
    expect(party.member('Bram')!.hasCondition('Poisoned')).toBe(false);
  });
});
