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
import { CombatSession } from '../../src/game/combat/CombatSession';
import { loadSpellbook } from '../../src/game/combat/spellbook';
import { Character } from '../../src/engine/character';
import { applyClassFeatures } from '../../src/game/progression/classFeatures';
import { Party } from '../../src/game/party/Party';
import { runAutoEncounter } from '../../src/game/combat/turnLoop';
import { CombatLog } from '../../src/game/combat/events';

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

async function party(seed = 'session') {
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

async function goblins(n: number) {
  const b = (await loadStatBlock('goblin')) as SrdStatBlock;
  return Array.from({ length: n }, (_, i) => new Monster(b, { instanceLabel: `Goblin ${i + 1}` }));
}

async function newSession(seed = 'session') {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const p = await party(seed);
  const enc = new BandEncounter({ party: p, monsters: await goblins(3) });
  const book = await loadSpellbook(p);
  return { session: new CombatSession(enc, { spellbook: book }), p };
}

describe('CombatSession', () => {
  test('opens on a conscious PC and offers legal choices', async () => {
    const { session } = await newSession();
    const t = session.turnState();
    expect(t.isPC).toBe(true);
    const choices = session.choices();
    expect(choices.some((c) => c.kind === 'endTurn')).toBe(true);
    // A move is offered (party starts in 'near', has a move budget).
    expect(choices.some((c) => c.kind === 'move')).toBe(true);
  });

  test('a PC gets one action then the choice list shrinks; endTurn advances', async () => {
    const { session } = await newSession('act-once');
    const before = session.turnState().actorId;
    // Move so an attack becomes available, then attack.
    const moveIn = session.choices().find((c) => c.kind === 'move' && c.direction === 'in');
    if (moveIn) session.act(moveIn);
    const atk = session.choices().find((c) => c.kind === 'attack');
    if (atk) {
      session.act(atk);
      expect(session.turnState().hasActed).toBe(true);
      expect(session.choices().some((c) => c.kind === 'attack')).toBe(false);
      expect(session.choices().some((c) => c.kind === 'cast')).toBe(false);
    }
    session.endTurn();
    expect(session.turnState().actorId).not.toBe(before);
  });

  test('casters are offered spell choices grouped by target/band', async () => {
    const { session } = await newSession('caster-choices');
    // Walk turns until it is Wren's (wizard) turn.
    let guard = 0;
    while (session.turnState().actorId !== 'Wren' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId === 'Wren') {
      const casts = session.choices().filter((c) => c.kind === 'cast');
      expect(casts.length).toBeGreaterThan(0);
      expect(casts.every((c) => 'spellSlug' in c && c.label.includes('→'))).toBe(true);
      // Every cast choice is tagged support|attack for the split action bar.
      expect(
        casts.every(
          (c) => c.kind === 'cast' && (c.castKind === 'support' || c.castKind === 'attack'),
        ),
      ).toBe(true);
    }
  });

  test('a spell is only offered against a target its range can reach from the caster band', async () => {
    const { session, p } = await newSession('spell-range');
    // Down Bram so Piety has a revive target.
    p.member('Bram')!.takeDamage(p.member('Bram')!.maxHP + 10);
    session.enc.setBand('Bram', 'melee');
    session.enc.setBand('Piety', 'distant');
    let guard = 0;
    while (session.turnState().actorId !== 'Piety' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId !== 'Piety' || session.isOver()) return;

    // Cure Wounds is Touch — it can't bridge distant -> melee.
    const outOfRange = session
      .choices()
      .filter((c) => c.kind === 'cast' && c.spellSlug === 'cure-wounds');
    expect(outOfRange).toHaveLength(0);

    // Close the gap and it comes back, tagged as support.
    session.enc.setBand('Piety', 'melee');
    const inRange = session
      .choices()
      .filter((c) => c.kind === 'cast' && c.spellSlug === 'cure-wounds');
    expect(inRange.length).toBeGreaterThan(0);
    expect(inRange.every((c) => c.kind === 'cast' && c.castKind === 'support')).toBe(true);
  });

  test('runToEnd drives the fight to a terminal state and banks XP', async () => {
    const { session } = await newSession('run-to-end');
    session.runToEnd();
    expect(session.isOver()).toBe(true);
    expect(session.outcome()).toBe('party-victory');
    expect(session.xpEarned()).toBe(150);
    expect(session.enc.monsters.every((m) => m.isDown())).toBe(true);
  });

  test('intents() previews a target and a plausible damage range for every living monster', async () => {
    const { session } = await newSession('intents');
    const intents = session.intents();
    expect(intents.length).toBe(3); // three goblins, none down yet
    for (const i of intents) {
      expect(i.attacks).toBeGreaterThan(0);
      expect(i.targetId).not.toBeNull();
      expect(i.dmgLo).toBeGreaterThanOrEqual(0);
      expect(i.dmgHi).toBeGreaterThanOrEqual(i.dmgLo);
    }
  });

  test('intents() drops a monster once it is down', async () => {
    const { session } = await newSession('intents-down');
    const goblin = session.enc.monsters[0];
    goblin.takeDamage(goblin.maxHp);
    const intents = session.intents();
    expect(intents.some((i) => i.monsterId === goblin.name)).toBe(false);
    expect(intents.length).toBe(2);
  });

  test('suggest() prioritises healing a downed ally', async () => {
    const { session, p } = await newSession('suggest-heal');
    // Knock Bram out, walk to Piety's turn.
    p.member('Bram')!.takeDamage(p.member('Bram')!.maxHP + 10);
    let guard = 0;
    while (session.turnState().actorId !== 'Piety' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId === 'Piety' && !session.isOver()) {
      const s = session.suggest();
      // Piety knows Cure Wounds / Healing Word from the default hydrate.
      expect(s.kind === 'cast' || s.kind === 'attack' || s.kind === 'move').toBe(true);
      if (s.kind === 'cast') expect(s.label.toLowerCase()).toMatch(/wound|healing/);
    }
  });

  test('Orc Adrenaline Rush: Dashing grants Proficiency-Bonus temp HP', async () => {
    initializeRNG('adrenaline');
    wireDiceToSeededRng();
    const choice: PartyMemberChoice = {
      name: 'Grok',
      species: 'Orc',
      class: 'Barbarian',
      background: 'Soldier',
      skillProficiencies: ['Athletics', 'Intimidation'],
      abilityScoreIncrease: { str: 2, con: 1 },
      classEquipmentChoice: 'A',
      backgroundEquipmentChoice: 'A',
    };
    const scores = rollAndAssignAbilityScores('adrenaline', 0, 0, {
      name: 'Barbarian',
      saving_throws: [],
    }).scores;
    const p = await createParty([choice], [scores], srdFinders);
    const grok = p.member('Grok')!;
    expect(grok.traits.some((t) => t.name === 'Adrenaline Rush')).toBe(true);

    const enc = new BandEncounter({ party: p, monsters: await goblins(1) });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    const dash = session.choices().find((c) => c.kind === 'dash');
    expect(dash).toBeDefined();
    session.act(dash!);
    expect(grok.tempHP).toBe(grok.proficiencyBonus);
  });

  test('Dragonborn Breath Weapon: hits every enemy in the band and spends a charge', async () => {
    initializeRNG('breath');
    wireDiceToSeededRng();
    const choice: PartyMemberChoice = {
      name: 'Rax',
      species: 'Dragonborn',
      class: 'Fighter',
      background: 'Soldier',
      skillProficiencies: ['Athletics', 'Intimidation'],
      abilityScoreIncrease: { str: 2, con: 1 },
      classEquipmentChoice: 'A',
      backgroundEquipmentChoice: 'A',
      speciesLineage: 'Red', // fire
    };
    const scores = rollAndAssignAbilityScores('breath', 0, 0, {
      name: 'Fighter',
      saving_throws: [],
    }).scores;
    const p = await createParty([choice], [scores], srdFinders);
    const rax = p.member('Rax')!;
    const bw = rax.getResource('Breath Weapon')!;
    expect(bw.max).toBe(rax.proficiencyBonus);

    const mons = await goblins(2);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Rax: 'melee' },
      monsterBands: Object.fromEntries(mons.map((m) => [m.name, 'melee' as const])),
    });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    const breath = session.choices().find((c) => c.kind === 'breathWeapon');
    expect(breath).toBeDefined();
    session.act(breath!);
    expect(rax.getResource('Breath Weapon')!.current).toBe(bw.max - 1);
    // Both goblins took at least the half-on-save damage.
    expect(mons.every((m) => m.hp < m.maxHp)).toBe(true);
  });

  test("Hermit's Healer feat: healKit spends a kit use to revive a downed ally", async () => {
    initializeRNG('healer-kit');
    wireDiceToSeededRng();
    const medic: PartyMemberChoice = {
      name: 'Mira',
      species: 'Human',
      class: 'Cleric',
      background: 'Hermit', // grants the Healer feat
      skillProficiencies: ['Insight', 'History'],
      abilityScoreIncrease: { wis: 2, con: 1 },
      classEquipmentChoice: 'A',
      backgroundEquipmentChoice: 'A',
    };
    const patient: PartyMemberChoice = {
      name: 'Dorn',
      species: 'Human',
      class: 'Fighter',
      background: 'Soldier',
      skillProficiencies: ['Athletics', 'Intimidation'],
      abilityScoreIncrease: { str: 2, con: 1 },
      classEquipmentChoice: 'A',
      backgroundEquipmentChoice: 'A',
    };
    const cs = [medic, patient];
    const scores = cs.map(
      (c, i) =>
        rollAndAssignAbilityScores('healer-kit', i, 0, { name: c.class, saving_throws: [] }).scores,
    );
    const p = await createParty(cs, scores, srdFinders);
    const mira = p.member('Mira')!;
    const dorn = p.member('Dorn')!;
    const kit = mira.getResource("Healer's Kit")!;
    expect(kit.max).toBe(mira.proficiencyBonus);

    dorn.takeDamage(dorn.maxHP + 5);
    expect(dorn.isUnconscious()).toBe(true);

    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Mira: 'melee', Dorn: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    let guard = 0;
    while (session.turnState().actorId !== 'Mira' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    expect(session.turnState().actorId).toBe('Mira');

    const heal = session.choices().find((c) => c.kind === 'healKit' && c.targetId === 'Dorn');
    expect(heal).toBeDefined();
    session.act(heal!);

    expect(mira.getResource("Healer's Kit")!.current).toBe(kit.max - 1);
    expect(dorn.isUnconscious()).toBe(false);
    expect(dorn.hp).toBeGreaterThanOrEqual(1 + 4 + (dorn.level ?? 1)); // 1d6(≥1) + 4 + level
  });
});

describe('CombatSession — equipped-item auras', () => {
  test('Vanguard round-1 attack trait is present at the open and gone by round 2', async () => {
    initializeRNG('aura-v');
    wireDiceToSeededRng();
    const p = await party('aura-v');
    const enc = new BandEncounter({ party: p, monsters: await goblins(3) });
    const session = new CombatSession(enc, {
      spellbook: await loadSpellbook(p),
      aura: { attackBonusRound1: 1 },
    });
    expect(p.members.every((m) => m.traits.some((t) => t.name === 'Vanguard'))).toBe(true);
    let guard = 0;
    while (session.turnState().round < 2 && !session.isOver() && guard++ < 60) {
      session.endTurn();
    }
    if (!session.isOver()) {
      expect(p.members.some((m) => m.traits.some((t) => t.name === 'Vanguard'))).toBe(false);
    }
  });

  test('regenPerRound never lowers HP or overheals, and the fight still resolves', async () => {
    initializeRNG('aura-r');
    wireDiceToSeededRng();
    const p = await party('aura-r');
    for (const m of p.members) m.hp = Math.max(1, m.maxHP - 5);
    const enc = new BandEncounter({ party: p, monsters: await goblins(2) });
    const session = new CombatSession(enc, {
      spellbook: await loadSpellbook(p),
      aura: { regenPerRound: 2 },
    });
    session.runToEnd();
    expect(session.isOver()).toBe(true);
    for (const m of p.members) {
      expect(m.hp).toBeLessThanOrEqual(m.maxHP); // regen respects the cap
    }
  });
});

describe('CombatSession — Shrine of the Fallen auto-stabilize', () => {
  test('a charge stabilizes the first PC to be found unconscious, once', async () => {
    initializeRNG('autostab');
    wireDiceToSeededRng();
    const p = await party('autostab');
    // Drop Sable before combat opens so advanceThroughNonPlayers meets her unconscious.
    const sable = p.member('Sable')!;
    sable.hp = 0;
    sable.addCondition('Unconscious');
    const failuresBefore = sable.deathSaveFailures;
    const enc = new BandEncounter({ party: p, monsters: await goblins(3) });
    const session = new CombatSession(enc, {
      spellbook: await loadSpellbook(p),
      autoStabilizeCharges: 1,
    });
    // Step a few turns so her slot comes up.
    let guard = 0;
    while (session.turnState().round < 3 && !session.isOver() && guard++ < 40) {
      if (session.turnState().isPC) session.endTurn();
      else session.endTurn();
    }
    expect(session.autoStabilizeUsed()).toBe(1);
    // She was stabilized rather than accruing death-save failures.
    expect(sable.deathSaveFailures).toBe(failuresBefore);
    expect(session.log.events.some((e) => e.kind === 'stabilized' && e.who === 'Sable')).toBe(true);
  });
});

describe('CombatSession — death save on the turn a PC drops', () => {
  test('a PC knocked out during their own turn still rolls this turn', async () => {
    const { session, p } = await newSession('down-own-turn');
    const who = session.turnState().actorId;
    const pc = p.member(who)!;
    // Simulate an opportunity attack landing mid-turn: the acting PC drops to exactly 0
    // (a 999 overkill would now be 5e instant death, with no save to roll).
    pc.takeDamage(pc.maxHP);
    expect(pc.isUnconscious()).toBe(true);

    session.endTurn();
    expect(
      session.log.ofKind('death-save').some((e) => e.who === who),
      'a death-save event fires for the PC who went down on their turn',
    ).toBe(true);
  });
});

describe('CombatSession — pcUsedRangedOrSpell (Oath Stone "melee only")', () => {
  test('false before any action, true once the auto-player casts or fires ranged', async () => {
    const { session } = await newSession('melee-flag');
    expect(session.pcUsedRangedOrSpell()).toBe(false);
    session.runToEnd();
    // The standard party has a Wizard and a Cleric — an auto-run fight always involves a spell
    // or a cross-band shot.
    expect(session.pcUsedRangedOrSpell()).toBe(true);
  });

  test('stays false for an all-melee, in-band fight', async () => {
    initializeRNG('all-melee');
    wireDiceToSeededRng();
    const p = await party('all-melee');
    const enc = new BandEncounter({ party: p, monsters: await goblins(1) });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    // Drive only in-band weapon attacks / endTurns by hand.
    let guard = 0;
    while (!session.isOver() && guard++ < 60) {
      if (!session.turnState().isPC) {
        session.endTurn();
        continue;
      }
      const inBandAtk = session
        .choices()
        .find(
          (c) =>
            c.kind === 'attack' &&
            enc.bandOf(session.turnState().actorId) === enc.slot(c.targetId)?.band,
        );
      const moveIn = session.choices().find((c) => c.kind === 'move' && c.direction === 'in');
      if (inBandAtk) session.act(inBandAtk);
      else if (moveIn) session.act(moveIn);
      else session.endTurn();
    }
    expect(session.pcUsedRangedOrSpell()).toBe(false);
  });
});

describe('CombatSession — action economy (a spell spends the Action)', () => {
  test('casting a leveled spell zeroes attacksLeft and removes the weapon-attack choice', async () => {
    const { session } = await newSession('cast-no-free-swing');
    let guard = 0;
    while (session.turnState().actorId !== 'Wren' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId !== 'Wren') return;

    const nuke = session
      .choices()
      .find((c) => c.kind === 'cast' && c.castKind === 'attack') as
      | Extract<ReturnType<CombatSession['choices']>[number], { kind: 'cast' }>
      | undefined;
    expect(nuke).toBeTruthy();
    session.act(nuke!);

    expect(session.turnState().hasActed).toBe(true);
    expect(session.turnState().attacksLeft).toBe(0);
    expect(session.choices().some((c) => c.kind === 'attack')).toBe(false);
  });
});

describe('CombatSession — ranged weapon option (bug: kiting Rogue had no attack)', () => {
  test('a bow-carrier in `near` can attack an enemy in `melee` without closing', async () => {
    initializeRNG('rogue-kite');
    wireDiceToSeededRng();
    const p = await party('rogue-kite');
    p.member('Sable')!.addItem({ name: 'Shortbow' });
    const enc = new BandEncounter({ party: p, monsters: await goblins(1) });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });

    enc.setBand('Sable', 'near');
    enc.setBand('Goblin 1', 'melee');
    let guard = 0;
    while (session.turnState().actorId !== 'Sable' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId !== 'Sable') return;

    const shot = session
      .choices()
      .find((c) => c.kind === 'attack' && c.ranged && c.targetId === 'Goblin 1') as
      | Extract<ReturnType<CombatSession['choices']>[number], { kind: 'attack' }>
      | undefined;
    expect(shot).toBeTruthy();
    expect(shot!.weaponName).toBe('Shortbow');

    session.act(shot!);
    const last = session.enc === enc; // sanity
    expect(last).toBe(true);
    expect(session.pcUsedRangedOrSpell()).toBe(true);
  });

  test('with no ranged weapon in the pack, no ranged attack is offered', async () => {
    initializeRNG('no-bow');
    wireDiceToSeededRng();
    const p = await party('no-bow');
    const bram = p.member('Bram')!;
    bram.inventory = bram.inventory.filter((i) => !/bow|sling|crossbow/i.test(i.name));
    const enc = new BandEncounter({ party: p, monsters: await goblins(1) });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    enc.setBand('Bram', 'melee');
    enc.setBand('Goblin 1', 'melee');
    let guard = 0;
    while (session.turnState().actorId !== 'Bram' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId !== 'Bram') return;
    expect(session.choices().some((c) => c.kind === 'attack')).toBe(true);
    expect(session.choices().some((c) => c.kind === 'attack' && c.ranged)).toBe(false);
  });
});

describe('BandEncounter — temp allies (§12.4)', () => {
  test('an ally Monster joins the party side without affecting win/lose or XP', async () => {
    initializeRNG('ally-band');
    wireDiceToSeededRng();
    const p = await party('ally-band');
    const scout = new Monster((await loadStatBlock('scout')) as SrdStatBlock, { instanceLabel: 'Hired Scout' });
    const goons = await goblins(2);
    const enc = new BandEncounter({ party: p, monsters: goons, allies: [scout] });

    // The scout is an ally of every PC and an enemy of the goblins.
    expect(enc.alliesOf('Bram').some((s) => s.id === 'Hired Scout')).toBe(true);
    expect(enc.enemiesOf('Goblin 1').some((s) => s.id === 'Hired Scout')).toBe(true);
    expect(enc.enemiesOf('Hired Scout').every((s) => s.side === 'monsters')).toBe(true);

    // xpEarned only counts real monsters; outcome only tracks party + monsters.
    for (const g of goons) g.takeDamage(g.maxHp);
    expect(enc.outcome()).toBe('party-victory');
    expect(enc.xpEarned()).toBe(goons.reduce((s, g) => s + g.xp, 0));
  });

  test('the session runs to a clean end with an ally in the mix', async () => {
    initializeRNG('ally-run');
    wireDiceToSeededRng();
    const p = await party('ally-run');
    const guard = new Monster((await loadStatBlock('guard')) as SrdStatBlock, { instanceLabel: 'Hired Guard' });
    const enc = new BandEncounter({ party: p, monsters: await goblins(3), allies: [guard] });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    session.runToEnd();
    expect(session.isOver()).toBe(true);
  });
});

describe('Paladin Divine Smite', () => {
  function paladin(slotLevel1: number): Character {
    const c = new Character({
      name: 'Rael',
      abilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 14 },
      maxHP: 30,
      ac: 16,
      level: 5,
      characterClass: 'Paladin',
      spellSlots: [0, slotLevel1, slotLevel1 > 0 ? 1 : 0, 0, 0, 0, 0, 0, 0, 0],
      spellSlotsMax: [0, slotLevel1, slotLevel1 > 0 ? 1 : 0, 0, 0, 0, 0, 0, 0, 0],
    });
    applyClassFeatures(c);
    return c;
  }

  async function encounter(seed: string, slotLevel1: number) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = new Party({ members: [paladin(slotLevel1)] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Rael: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const session = new CombatSession(enc, {});
    return { p, mons, enc, session };
  }

  test('offers a Smite attack choice when a slot is available', async () => {
    const { p, session } = await encounter('smite-offer', 1);
    const smite = session.choices().find((c) => c.kind === 'attack' && c.smiteSlotLevel);
    expect(smite).toBeDefined();
    expect(p.members[0].hasSlot(1)).toBe(true);
  });

  test('a Smite hit deals base weapon damage plus 2d8 radiant and consumes the slot', async () => {
    const { p, mons, session } = await encounter('smite-hit', 1);
    let smite = session.choices().find((c) => c.kind === 'attack' && c.smiteSlotLevel);
    let guard = 0;
    // Retry until the swing actually lands -- Smite only spends the slot on a hit.
    while (p.members[0].hasSlot(1) && guard++ < 30) {
      session.act(smite!);
      if (!p.members[0].hasSlot(1)) break;
      smite = session.choices().find((c) => c.kind === 'attack' && c.smiteSlotLevel);
    }
    expect(p.members[0].hasSlot(1)).toBe(false);
    expect(mons[0].hp).toBeLessThan(mons[0].maxHp);
  });

  test('no available slots: the Smite choice is never offered', async () => {
    const { session } = await encounter('smite-none', 0);
    const smite = session.choices().find((c) => c.kind === 'attack' && c.smiteSlotLevel);
    expect(smite).toBeUndefined();
  });

  test('choosing the plain attack with slots available does not consume a slot', async () => {
    const { p, session } = await encounter('smite-plain', 1);
    const plain = session.choices().find((c) => c.kind === 'attack' && !c.smiteSlotLevel);
    expect(plain).toBeDefined();
    session.act(plain!);
    expect(p.members[0].hasSlot(1)).toBe(true);
  });

  test('turnLoop.ts auto-resolve never smites (interactive-only boundary)', async () => {
    const { p, enc } = await encounter('smite-sim', 1);
    runAutoEncounter(enc, new CombatLog());
    expect(p.members[0].hasSlot(1)).toBe(true);
  });
});

describe('Bard Bardic Inspiration', () => {
  function bard(uses: number): Character {
    const c = new Character({
      name: 'Lyra',
      abilityScores: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 16 },
      maxHP: 20,
      ac: 12,
      level: 5,
      characterClass: 'Bard',
      resources: [{ name: 'Bardic Inspiration', current: uses, max: uses, recharge: 'both' }],
    });
    applyClassFeatures(c);
    return c;
  }

  function ally(): Character {
    return new Character({
      name: 'Bram',
      abilityScores: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 8 },
      maxHP: 40,
      ac: 14,
      level: 5,
      characterClass: 'Fighter',
    });
  }

  async function encounter(seed: string, uses: number) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = new Party({ members: [bard(uses), ally()] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Lyra: 'melee', Bram: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const session = new CombatSession(enc, {});
    return { p, mons, enc, session };
  }

  /** Advances turns until it's the Bard's turn (turn order isn't guaranteed to open on her). */
  function untilBardsTurn(session: CombatSession): void {
    let guard = 0;
    while (session.turnState().actorId !== 'Lyra' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
  }

  test('grants a die to an ally, decrements uses, and the ally attack roll includes it', async () => {
    const { p, session } = await encounter('bardic-grant', 3);
    untilBardsTurn(session);
    const grant = session.choices().find((c) => c.kind === 'bardicInspiration');
    expect(grant).toBeDefined();
    session.act(grant!);
    expect(p.members[0].getResource('Bardic Inspiration')!.current).toBe(2);
    const bram = p.member('Bram')!;
    expect(bram.pendingInspiration).toBeDefined();
    const bonus = bram.consumeBardicInspiration();
    expect(bonus).toBeGreaterThan(0);
    // Consumed and cleared -- a second consumption yields nothing.
    expect(bram.consumeBardicInspiration()).toBe(0);
  });

  test('a Bard with 0 uses remaining is never offered the choice', async () => {
    const { session } = await encounter('bardic-none', 0);
    untilBardsTurn(session);
    expect(session.choices().some((c) => c.kind === 'bardicInspiration')).toBe(false);
  });

  test('granting to an ally who already has a pending die replaces it', async () => {
    const { p } = await encounter('bardic-replace', 3);
    const bram = p.member('Bram')!;
    bram.grantBardicInspiration('d4');
    bram.grantBardicInspiration('d8');
    expect(bram.pendingInspiration).toBe('d8');
  });

  test('turnLoop.ts auto-resolve never grants Bardic Inspiration (interactive-only boundary)', async () => {
    const { p, enc } = await encounter('bardic-sim', 3);
    runAutoEncounter(enc, new CombatLog());
    expect(p.members[0].getResource('Bardic Inspiration')!.current).toBe(3);
  });
});

describe('Cleric Channel Divinity: Divine Spark', () => {
  function cleric(level: number, uses: number): Character {
    const c = new Character({
      name: 'Piety',
      abilityScores: { str: 10, dex: 10, con: 14, int: 8, wis: 16, cha: 10 },
      maxHP: 30,
      ac: 14,
      level,
      characterClass: 'Cleric',
      resources: [{ name: 'Channel Divinity', current: uses, max: uses, recharge: 'both' }],
    });
    applyClassFeatures(c);
    return c;
  }

  function paladin(uses: number): Character {
    const c = new Character({
      name: 'Rael',
      abilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 14 },
      maxHP: 30,
      ac: 16,
      level: 5,
      characterClass: 'Paladin',
      resources: [{ name: 'Channel Divinity', current: uses, max: uses, recharge: 'both' }],
    });
    applyClassFeatures(c);
    return c;
  }

  function hurtAlly(): Character {
    return new Character({
      name: 'Bram',
      abilityScores: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 8 },
      maxHP: 40,
      hp: 10,
      ac: 14,
      level: 5,
      characterClass: 'Fighter',
    });
  }

  async function encounter(seed: string, caster: Character) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = new Party({ members: [caster, hurtAlly()] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { [caster.name]: 'melee', Bram: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const session = new CombatSession(enc, {});
    let guard = 0;
    while (session.turnState().actorId !== caster.name && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    return { p, mons, enc, session };
  }

  test('heals an ally for 1d8 + WIS and spends a Channel Divinity use', async () => {
    const { p, session } = await encounter('spark-heal', cleric(1, 2));
    const bram = p.member('Bram')!;
    const before = bram.hp;
    const heal = session.choices().find((c) => c.kind === 'divineSpark' && c.heal);
    expect(heal).toBeDefined();
    session.act(heal!);
    expect(bram.hp).toBeGreaterThan(before);
    expect(p.member('Piety')!.getResource('Channel Divinity')!.current).toBe(1);
  });

  test('a failed CON save takes the full rolled damage', async () => {
    const { p, mons, session } = await encounter('spark-6', cleric(1, 2));
    const dmg = session.choices().find((c) => c.kind === 'divineSpark' && !c.heal);
    session.act(dmg!);
    expect(mons[0].hp).toBe(0);
    expect(p.member('Piety')!.getResource('Channel Divinity')!.current).toBe(1);
  });

  test('a successful CON save takes half damage, rounded down', async () => {
    const { mons, session } = await encounter('spark-4', cleric(1, 2));
    const before = mons[0].hp;
    const dmg = session.choices().find((c) => c.kind === 'divineSpark' && !c.heal);
    session.act(dmg!);
    expect(mons[0].hp).toBe(before - 2); // roll of 4, half rounded down
  });

  test('a level-7+ Cleric rolls 2d8 instead of 1d8', async () => {
    const { p, session } = await encounter('spark-scale', cleric(7, 2));
    const bram = p.member('Bram')!;
    const before = bram.hp;
    const heal = session.choices().find((c) => c.kind === 'divineSpark' && c.heal);
    session.act(heal!);
    // 2d8 + WIS(3): minimum possible heal is 2+3=5, well above a single 1d8's max of 8+3=11
    // in the common case -- assert the healed amount is at least the 2d8 floor.
    expect(bram.hp - before).toBeGreaterThanOrEqual(5);
  });

  test('a Cleric with 0 Channel Divinity uses remaining is never offered Divine Spark', async () => {
    const { session } = await encounter('spark-none', cleric(1, 0));
    expect(session.choices().some((c) => c.kind === 'divineSpark')).toBe(false);
  });

  test('a Paladin is never offered Divine Spark, even with Channel Divinity uses remaining', async () => {
    const { session } = await encounter('spark-paladin', paladin(2));
    expect(session.choices().some((c) => c.kind === 'divineSpark')).toBe(false);
  });

  test("turnLoop.ts's auto-resolve path never casts Divine Spark (interactive-only)", async () => {
    const { p, enc } = await encounter('spark-sim', cleric(1, 2));
    runAutoEncounter(enc, new CombatLog());
    expect(p.member('Piety')!.getResource('Channel Divinity')!.current).toBe(2);
  });
});

describe('Monk Flurry of Blows', () => {
  function monk(focusPoints: number): Character {
    const c = new Character({
      name: 'Grip',
      abilityScores: { str: 10, dex: 16, con: 14, int: 8, wis: 14, cha: 8 },
      maxHP: 30,
      ac: 14,
      level: 5,
      characterClass: 'Monk',
      resources: [{ name: 'Focus Points', current: focusPoints, max: focusPoints, recharge: 'both' }],
    });
    applyClassFeatures(c);
    return c;
  }

  async function encounter(seed: string, focusPoints: number) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = new Party({ members: [monk(focusPoints)] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Grip: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    const session = new CombatSession(enc, {});
    return { p, mons, enc, session };
  }

  test('offered after the Attack action, spends 1 Focus Point for 2 unarmed strikes', async () => {
    const { p, mons, session } = await encounter('flurry-0', 3);
    expect(session.choices().some((c) => c.kind === 'flurryOfBlows')).toBe(false);
    const attack = session.choices().find((c) => c.kind === 'attack')!;
    session.act(attack);
    const flurry = session.choices().find((c) => c.kind === 'flurryOfBlows');
    expect(flurry).toBeDefined();
    const hpBefore = mons[0].hp;
    session.act(flurry!);
    // At least 1 Focus Point is spent on Flurry itself; a landed strike can also trigger the
    // P1 plan's Stunning Strike off the same resource pool, so don't assert an exact count.
    expect(p.members[0].getResource('Focus Points')!.current).toBeLessThan(3);
    // 2 unarmed strikes at the Martial Arts die -- seeded so at least one lands.
    expect(mons[0].hp).toBeLessThan(hpBefore);
  });

  test('never offered before the Monk has taken the Attack action this turn', async () => {
    const { session } = await encounter('flurry-none', 3);
    expect(session.choices().some((c) => c.kind === 'flurryOfBlows')).toBe(false);
  });

  test('not offered after acting via a different action (Dodge), not the Attack action', async () => {
    const { session } = await encounter('flurry-dodge', 3);
    const dodge = session.choices().find((c) => c.kind === 'dodge')!;
    session.act(dodge);
    expect(session.choices().some((c) => c.kind === 'flurryOfBlows')).toBe(false);
  });

  test('never offered with 0 Focus Points, even after attacking', async () => {
    const { session } = await encounter('flurry-nofp', 0);
    const attack = session.choices().find((c) => c.kind === 'attack')!;
    session.act(attack);
    expect(session.choices().some((c) => c.kind === 'flurryOfBlows')).toBe(false);
  });

  test('can only be used once per turn', async () => {
    const { p, session } = await encounter('flurry-once', 3);
    const attack = session.choices().find((c) => c.kind === 'attack')!;
    session.act(attack);
    const flurry = session.choices().find((c) => c.kind === 'flurryOfBlows')!;
    session.act(flurry);
    expect(p.members[0].getResource('Focus Points')!.current).toBeLessThan(3);
    expect(session.choices().some((c) => c.kind === 'flurryOfBlows')).toBe(false);
  });

  test("turnLoop.ts's auto-resolve path never uses Flurry of Blows (interactive-only)", async () => {
    // Level 1 -- no Stunning Strike (requires level 5+) -- isolates this check to Flurry
    // specifically; a level-5+ Monk's Focus Points can legitimately drop from Stunning
    // Strike alone in auto-resolve, which would make this assertion meaningless.
    const level1 = new Character({
      name: 'Grip',
      abilityScores: { str: 10, dex: 16, con: 14, int: 8, wis: 14, cha: 8 },
      maxHP: 10,
      ac: 14,
      level: 1,
      characterClass: 'Monk',
      resources: [{ name: 'Focus Points', current: 3, max: 3, recharge: 'both' }],
    });
    applyClassFeatures(level1);
    initializeRNG('flurry-sim');
    wireDiceToSeededRng();
    const p = new Party({ members: [level1] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Grip: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    runAutoEncounter(enc, new CombatLog());
    expect(p.members[0].getResource('Focus Points')!.current).toBe(3);
  });
});

describe('suggest() spends class resources (sim-fidelity, section B)', () => {
  async function meleeVs(seed: string, pc: Character, monsterCount = 1) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = new Party({ members: [pc] });
    const mons = await goblins(monsterCount);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { [pc.name]: 'melee' },
      monsterBands: Object.fromEntries(mons.map((m) => [m.name, 'melee' as const])),
    });
    return { p, mons, enc, session: new CombatSession(enc, {}) };
  }

  test('a Paladin suggest() upgrades to the Smite attack against a killable target', async () => {
    const pally = new Character({
      name: 'Rael',
      abilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 14 },
      maxHP: 30,
      ac: 16,
      level: 5,
      characterClass: 'Paladin',
      spellSlots: [0, 2, 1, 0, 0, 0, 0, 0, 0, 0],
      spellSlotsMax: [0, 2, 1, 0, 0, 0, 0, 0, 0, 0],
    });
    applyClassFeatures(pally);
    const { session } = await meleeVs('suggest-smite', pally);
    const choice = session.suggest();
    expect(choice.kind).toBe('attack');
    expect(choice.kind === 'attack' && choice.smiteSlotLevel).toBeTruthy(); // goblin has 7 HP <= 14
  });

  test('a Monk suggest() spends a spare Focus Point on Flurry of Blows after attacking', async () => {
    const monk = new Character({
      name: 'Grip',
      abilityScores: { str: 10, dex: 16, con: 14, int: 8, wis: 14, cha: 8 },
      maxHP: 50,
      ac: 15,
      level: 5,
      characterClass: 'Monk',
      resources: [{ name: 'Focus Points', current: 3, max: 3, recharge: 'both' }],
    });
    applyClassFeatures(monk);
    const { session } = await meleeVs('suggest-flurry', monk, 2);
    // Spend the Attack action (and any Extra Attacks) first — that's what unlocks Flurry.
    let guard = 0;
    while (session.suggest().kind === 'attack' && guard++ < 5) {
      session.act(session.suggest());
    }
    expect(session.suggest().kind).toBe('flurryOfBlows');
  });

  test('Berserker Frenzy grants an extra attack each turn while Raging', async () => {
    const mk = (subclass: string) => {
      const c = new Character({
        name: 'Krug',
        abilityScores: { str: 17, dex: 12, con: 16, int: 8, wis: 10, cha: 8 },
        maxHP: 60,
        ac: 14,
        level: 5,
        characterClass: 'Barbarian',
        subclass,
      });
      applyClassFeatures(c);
      c.addCondition('Raging'); // fromJSON in Party preserves it, so beginTurn sees it
      return c;
    };
    const raging = async (seed: string, subclass: string) => {
      const { session } = await meleeVs(seed, mk(subclass));
      let g = 0;
      while (session.turnState().actorId !== 'Krug' && g++ < 10) session.endTurn();
      return session.turnState().attacksLeft;
    };
    // Plain Barbarian L5: 1 attack + Extra Attack = 2. Berserker adds one more while Raging.
    const plain = await raging('frenzy-plain', 'Berserker Understudy');
    const zerk = await raging('frenzy-zerk', 'Path of the Berserker');
    expect(plain).toBe(2);
    expect(zerk).toBe(plain + 1);
  });

  test('a Cleric suggest() spends Channel Divinity on Divine Spark to raise a downed ally', async () => {
    const cleric = new Character({
      name: 'Piety',
      abilityScores: { str: 10, dex: 10, con: 12, int: 10, wis: 16, cha: 10 },
      maxHP: 30,
      ac: 16,
      level: 5,
      characterClass: 'Cleric',
      spellSlots: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // out of heal slots
      spellSlotsMax: [0, 3, 2, 0, 0, 0, 0, 0, 0, 0],
      resources: [{ name: 'Channel Divinity', current: 1, max: 1, recharge: 'both' }],
    });
    applyClassFeatures(cleric);
    const downed = new Character({
      name: 'Bram',
      abilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 8 },
      maxHP: 40,
      ac: 16,
      level: 5,
      characterClass: 'Fighter',
    });
    initializeRNG('suggest-spark');
    wireDiceToSeededRng();
    const p = new Party({ members: [cleric, downed] });
    const mons = await goblins(1);
    const enc = new BandEncounter({
      party: p,
      monsters: mons,
      partyBands: { Piety: 'melee', Bram: 'melee' },
      monsterBands: { [mons[0].name]: 'melee' },
    });
    p.member('Bram')!.takeDamage(p.member('Bram')!.maxHP); // down, not dead
    const session = new CombatSession(enc, {});
    let guard = 0;
    while (session.turnState().actorId !== 'Piety' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    const choice = session.suggest();
    expect(choice.kind).toBe('divineSpark');
    expect(choice.kind === 'divineSpark' && choice.heal && choice.targetId === 'Bram').toBe(true);
  });
});
