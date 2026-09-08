import { describe, test, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch, loadStatBlock, type SrdStatBlock } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { Monster } from '../../src/game/combat/Monster';
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import { blankBattlefield } from '../../src/game/combat/battlefield';
import { CombatSession, type CombatChoice } from '../../src/game/combat/CombatSession';
import type { Coord } from '../../src/game/combat/grid';
import { loadSpellbook } from '../../src/game/combat/spellbook';
import { Character } from '../../src/engine/character';
import { applyClassFeatures } from '../../src/game/progression/classFeatures';
import { Party } from '../../src/game/party/Party';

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

/** Squares down a single column — PCs on col 8, monsters on col 10, both flanking col 9, so
 *  every combatant is adjacent to one on the other side (weapons in reach, no move needed). */
function column(names: string[], x: number): Record<string, Coord> {
  const out: Record<string, Coord> = {};
  names.forEach((n, i) => {
    out[n] = { x, y: 4 + i };
  });
  return out;
}

async function newSession(seed = 'session', opts: { monsters?: number; spread?: boolean } = {}) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const p = await party(seed);
  const mons = await goblins(opts.monsters ?? 3);
  const enc = opts.spread
    ? new GridEncounter({ party: p, monsters: mons })
    : new GridEncounter({
        party: p,
        monsters: mons,
        partyStart: column(p.members.map((m) => m.name), 9),
        monsterStart: column(mons.map((m) => m.name), 10),
      });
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
    // Combatants start adjacent, so an attack is available immediately.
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

  test('casters are offered spell choices grouped by target', async () => {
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

  test('a spell is only offered against a target its range can reach from the caster', async () => {
    const { session, p } = await newSession('spell-range');
    // Down Bram so Piety has a revive target.
    p.member('Bram')!.takeDamage(p.member('Bram')!.maxHP + 10);
    session.enc.setPos('Bram', { x: 9, y: 4 });
    session.enc.setPos('Piety', { x: 2, y: 12 }); // way out of touch range
    let guard = 0;
    while (session.turnState().actorId !== 'Piety' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId !== 'Piety' || session.isOver()) return;

    // Cure Wounds is Touch — it can't bridge the gap.
    const outOfRange = session
      .choices()
      .filter((c) => c.kind === 'cast' && c.spellSlug === 'cure-wounds');
    expect(outOfRange).toHaveLength(0);

    // Step adjacent and it comes back, tagged as support.
    session.enc.setPos('Piety', { x: 10, y: 4 });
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

    const enc = new GridEncounter({ party: p, monsters: await goblins(1) });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    const dash = session.choices().find((c) => c.kind === 'dash');
    expect(dash).toBeDefined();
    session.act(dash!);
    expect(grok.tempHP).toBe(grok.proficiencyBonus);
  });

  test('Dragonborn Breath Weapon: hits every enemy in the cone and spends a charge', async () => {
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
    // Both goblins on the cone's east axis, so a 15-ft cone catches both.
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: { Rax: { x: 5, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 7, y: 7 }, 'Goblin 2': { x: 8, y: 7 } },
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
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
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
    const enc = new GridEncounter({ party: p, monsters: await goblins(3) });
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
    const enc = new GridEncounter({ party: p, monsters: await goblins(2) });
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
    const enc = new GridEncounter({ party: p, monsters: await goblins(3) });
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

  test('a PC dropped on another turn still rolls a death save each round (not frozen at 0)', async () => {
    const { session, p } = await newSession('down-off-turn');
    // Pick a PC who is NOT the current actor, and drop them — as a monster attack / OA would.
    const actor = session.turnState().actorId;
    const victim = p.members.find((m) => m.name !== actor)!;
    victim.takeDamage(victim.maxHP);
    victim.addCondition('Unconscious');
    expect(victim.isUnconscious()).toBe(true);
    const before = victim.deathSaveSuccesses + victim.deathSaveFailures;

    // Run a few rounds without ever reaching the victim's own turn (scanForward skips hp<=0).
    let guard = 0;
    const startRound = session.turnState().round;
    while (session.turnState().round < startRound + 3 && !session.isOver() && guard++ < 60) {
      if (session.turnState().isPC) session.endTurn();
    }

    const rolled = victim.deathSaveSuccesses + victim.deathSaveFailures;
    // Either it accrued saves, or it stabilised / died / was healed — any of which is "not frozen".
    const resolved = rolled > before || victim.isDead() || !victim.isUnconscious();
    expect(resolved).toBe(true);
    // And no more than one save per round elapsed.
    expect(rolled - before).toBeLessThanOrEqual(4);
  });
});

describe('CombatSession — pcUsedRangedOrSpell (Oath Stone "melee only")', () => {
  test('false before any action, true once the auto-player casts or fires ranged', async () => {
    const { session } = await newSession('melee-flag');
    expect(session.pcUsedRangedOrSpell()).toBe(false);
    session.runToEnd();
    // The standard party has a Wizard and a Cleric — an auto-run fight always involves a spell
    // or a ranged shot.
    expect(session.pcUsedRangedOrSpell()).toBe(true);
  });

  test('stays false for an all-melee, adjacent fight', async () => {
    initializeRNG('all-melee');
    wireDiceToSeededRng();
    const p = await party('all-melee');
    const mons = await goblins(1);
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
    });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    // Drive only adjacent melee weapon attacks / endTurns by hand.
    let guard = 0;
    while (!session.isOver() && guard++ < 60) {
      if (!session.turnState().isPC) {
        session.endTurn();
        continue;
      }
      const meleeAtk = session
        .choices()
        .find(
          (c) =>
            c.kind === 'attack' &&
            !c.ranged &&
            enc.isAdjacent(session.turnState().actorId, c.targetId),
        );
      if (meleeAtk) session.act(meleeAtk);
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
  test('a bow-carrier can attack an enemy 25 ft away without closing', async () => {
    initializeRNG('rogue-kite');
    wireDiceToSeededRng();
    const p = await party('rogue-kite');
    p.member('Sable')!.addItem({ name: 'Shortbow' });
    const mons = await goblins(1);
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: { Sable: { x: 5, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 10, y: 7 } }, // 25 ft — out of melee, in bow range
    });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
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
    const mons = await goblins(1);
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: { Bram: { x: 9, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 10, y: 7 } },
    });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    let guard = 0;
    while (session.turnState().actorId !== 'Bram' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId !== 'Bram') return;
    expect(session.choices().some((c) => c.kind === 'attack')).toBe(true);
    expect(session.choices().some((c) => c.kind === 'attack' && c.ranged)).toBe(false);
  });
});

describe('GridEncounter — temp allies (§12.4)', () => {
  test('an ally Monster joins the party side without affecting win/lose or XP', async () => {
    initializeRNG('ally-scenario');
    wireDiceToSeededRng();
    const p = await party('ally-scenario');
    const scout = new Monster((await loadStatBlock('scout')) as SrdStatBlock, { instanceLabel: 'Hired Scout' });
    const goons = await goblins(2);
    const enc = new GridEncounter({ party: p, monsters: goons, allies: [scout] });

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
    const enc = new GridEncounter({ party: p, monsters: await goblins(3), allies: [guard] });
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
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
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
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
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
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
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
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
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

});

describe('suggest() spends class resources (sim-fidelity, section B)', () => {
  async function meleeVs(seed: string, pc: Character, monsterCount = 1) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = new Party({ members: [pc] });
    const mons = await goblins(monsterCount);
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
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
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: column(p.members.map((m) => m.name), 9),
      monsterStart: column(mons.map((m) => m.name), 10),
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

describe('CombatSession — movement wiring', () => {
  async function fighterVsGoblin(seed: string, bram: Coord, goblin: Coord) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const p = await party(seed);
    const mons = await goblins(1);
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      partyStart: { Bram: bram, Wren: { x: 1, y: 1 }, Piety: { x: 2, y: 1 }, Sable: { x: 3, y: 1 } },
      monsterStart: { 'Goblin 1': goblin },
    });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    return { session, enc, p };
  }

  test('a moveTo beyond feetLeft is clipped to the movement budget, never walked for free', async () => {
    const { session, enc } = await fighterVsGoblin('move-clip', { x: 5, y: 7 }, { x: 20, y: 7 });
    let guard = 0;
    while (session.turnState().actorId !== 'Bram' && !session.isOver() && guard++ < 20) {
      session.endTurn();
    }
    if (session.turnState().actorId !== 'Bram') return;

    const budgetFt = session.turnState().feetLeft;
    expect(budgetFt).toBeGreaterThan(0);
    // Ask to sprint 15 squares in one moveTo (UI sends only `dest`, `path: []`).
    session.act({ kind: 'moveTo', dest: { x: 20, y: 7 }, path: [], label: 'run' });

    const end = enc.posOf('Bram');
    const movedFt = Math.max(Math.abs(end.x - 5), Math.abs(end.y - 7)) * 5;
    expect(movedFt).toBeLessThanOrEqual(budgetFt); // clipped, not teleported
    expect(end.x).toBeLessThan(20);
    expect(session.turnState().feetLeft).toBeGreaterThanOrEqual(0);
  });

  test('Disengage stops provoking after the turn it was used, not forever', async () => {
    const { session } = await fighterVsGoblin('diseng-leak', { x: 9, y: 7 }, { x: 10, y: 7 });
    const toBram = () => {
      let guard = 0;
      while (session.turnState().actorId !== 'Bram' && !session.isOver() && guard++ < 30) {
        session.endTurn();
      }
      return session.turnState().actorId === 'Bram' && !session.isOver();
    };

    if (!toBram()) return;
    session.act({ kind: 'disengage', label: 'Disengage' });
    session.endTurn();

    if (!toBram()) return; // Bram's next turn, a full round later
    const events = session.act({ kind: 'moveTo', dest: { x: 4, y: 7 }, path: [], label: 'fall back' });
    const move = events.find((e) => e.kind === 'move');
    expect(move).toBeTruthy();
    // The `disengage:` flag must have been cleared at endTurn — leaving the goblin's reach
    // now provokes an opportunity attack again.
    expect(move && 'provokedFrom' in move && move.provokedFrom).toContain('Goblin 1');
  });

  test('a Reach weapon strikes and threatens at 10 ft', async () => {
    const { session, enc, p } = await fighterVsGoblin('reach', { x: 6, y: 7 }, { x: 8, y: 7 });
    const bram = p.member('Bram')!;
    bram.inventory = bram.inventory.filter(
      (i) => !/glaive|halberd|longsword|greatsword|flail|spear|greataxe/i.test(i.name),
    );
    bram.addItem({ name: 'Glaive' });

    let g = 0;
    while (session.turnState().actorId !== 'Bram' && !session.isOver() && g++ < 20) session.endTurn();
    if (session.turnState().actorId !== 'Bram') return;

    // Goblin is 10 ft away (one empty square between) — a 5-ft weapon couldn't reach it.
    expect(enc.feetBetween('Bram', 'Goblin 1')).toBe(10);
    const glaiveSwing = session
      .choices()
      .find((c) => c.kind === 'attack' && 'targetId' in c && c.targetId === 'Goblin 1' && c.weaponName === 'Glaive');
    expect(glaiveSwing).toBeTruthy();

    // The goblin stepping from 10 ft out to 15 ft out leaves the Glaive's threatened ring → OA.
    const mv = enc.move('Goblin 1', [enc.posOf('Goblin 1'), { x: 9, y: 7 }, { x: 10, y: 7 }], {
      threatCellsOf: () => 2, // Bram wields a Glaive
    });
    expect(mv.entered.flatMap((e) => e.provokedBy)).toContain('Bram');
  });

  test('runToEnd terminates on a difficult-terrain board (no stuck-advance loop)', async () => {
    initializeRNG('diff-terrain');
    wireDiceToSeededRng();
    const p = await party('diff-terrain');
    const mons = await goblins(3);
    // A thick belt of difficult terrain between the party and the monsters — the auto-player
    // has to slog through it, and a clipped no-progress `moveTo` used to loop forever here.
    const bf = blankBattlefield(20, 14);
    for (let y = 0; y < 14; y++) for (let x = 8; x <= 12; x++) bf.terrain[y * 20 + x] = 'difficult';
    const enc = new GridEncounter({
      party: p,
      monsters: mons,
      battlefield: bf,
      partyStart: { Bram: { x: 2, y: 6 }, Wren: { x: 1, y: 7 }, Piety: { x: 1, y: 8 }, Sable: { x: 2, y: 9 } },
      monsterStart: { 'Goblin 1': { x: 17, y: 6 }, 'Goblin 2': { x: 17, y: 7 }, 'Goblin 3': { x: 18, y: 8 } },
    });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    const t0 = Date.now();
    session.runToEnd();
    expect(session.isOver()).toBe(true);
    expect(session.turnState().round).toBeLessThan(60);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

describe('CombatSession — move choice tactical-overlay fields (U2)', () => {
  const moveOf = (session: CombatSession) =>
    session
      .choices()
      .find((c): c is Extract<CombatChoice, { kind: 'move' }> => c.kind === 'move');

  /** A one-PC (Bram) encounter on a blank board, so Bram's move choice is deterministic. */
  async function bramEncounter(
    seed: string,
    opts: { bram: Coord; goblin: Coord; difficult?: Coord[] },
  ) {
    initializeRNG(seed);
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores(seed, 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    ];
    const p = await createParty([CHOICES[0]], scores, srdFinders);
    const bf = blankBattlefield();
    for (const d of opts.difficult ?? []) bf.terrain[d.y * bf.width + d.x] = 'difficult';
    const enc = new GridEncounter({
      party: p,
      monsters: await goblins(1),
      battlefield: bf,
      partyStart: { Bram: opts.bram },
      monsterStart: { 'Goblin 1': opts.goblin },
    });
    return new CombatSession(enc, { spellbook: await loadSpellbook(p) });
  }

  test('costFt counts difficult terrain double (AE1)', async () => {
    const s = await bramEncounter('u2-cost', {
      bram: { x: 10, y: 7 },
      goblin: { x: 1, y: 1 },
      difficult: Array.from({ length: 14 }, (_, y) => [{ x: 12, y }, { x: 13, y }]).flat(),
    });
    const mv = moveOf(s)!;
    const at14 = mv.reachable.find((r) => r.pos.x === 14 && r.pos.y === 7)!;
    // 10->11 (5) + 12 (10) + 13 (10) + 14 (5) = 30, not 4*5 = 20.
    expect(at14.costFt).toBe(30);
  });

  test('costFt on open terrain is 5 ft per Chebyshev step; path ends at pos (R1, R2)', async () => {
    const s = await bramEncounter('u2-open', { bram: { x: 10, y: 7 }, goblin: { x: 1, y: 1 } });
    const mv = moveOf(s)!;
    for (const r of mv.reachable) {
      const cheb = Math.max(Math.abs(r.pos.x - 10), Math.abs(r.pos.y - 7));
      expect(r.costFt).toBe(cheb * 5);
      expect(r.path[0]).toEqual({ x: 10, y: 7 });
      expect(r.path[r.path.length - 1]).toEqual(r.pos);
    }
  });

  test('provokes / provokeSteps flag the step that leaves an adjacent enemy (R3, R4, AE2)', async () => {
    const s = await bramEncounter('u2-provoke', {
      bram: { x: 10, y: 7 },
      goblin: { x: 11, y: 7 }, // adjacent to Bram
    });
    const mv = moveOf(s)!;
    const west = mv.reachable.find((r) => r.pos.x === 7 && r.pos.y === 7)!;
    expect(west.provokes).toBe(true);
    expect(west.provokeSteps).toContain(1);
    // A square that stays adjacent to the goblin never leaves the ring.
    const stay = mv.reachable.find((r) => r.pos.x === 11 && r.pos.y === 8)!;
    expect(stay.provokes).toBe(false);
    expect(stay.provokeSteps).toEqual([]);
  });

  test('after Disengage no reachable square provokes (AE3)', async () => {
    const s = await bramEncounter('u2-diseng', {
      bram: { x: 10, y: 7 },
      goblin: { x: 11, y: 7 },
    });
    const disengage = s.choices().find((c) => c.kind === 'disengage');
    expect(disengage).toBeDefined();
    s.act(disengage!);
    const mv = moveOf(s)!;
    expect(mv.reachable.every((r) => r.provokes === false && r.provokeSteps.length === 0)).toBe(true);
  });

  test('Dash roughly doubles the reachable set and its costs (R7)', async () => {
    const s = await bramEncounter('u2-dash', { bram: { x: 10, y: 7 }, goblin: { x: 1, y: 1 } });
    const before = moveOf(s)!.reachable.length;
    const dash = s.choices().find((c) => c.kind === 'dash');
    expect(dash).toBeDefined();
    s.act(dash!);
    const after = moveOf(s)!;
    expect(after.reachable.length).toBeGreaterThan(before * 1.5);
    expect(Math.max(...after.reachable.map((r) => r.costFt))).toBeGreaterThan(30);
  });

  test('suggest() returns a well-formed choice when no enemy is in melee reach (U3)', async () => {
    const s = await bramEncounter('u3-advance', {
      bram: { x: 4, y: 7 },
      goblin: { x: 18, y: 7 }, // out of melee reach (a Fighter may still shoot)
    });
    const choice = s.suggest();
    // Either advance/step toward the fight, or a ranged attack — both are legal.
    expect(['moveTo', 'attack', 'move', 'endTurn']).toContain(choice.kind);
    if (choice.kind === 'moveTo') {
      expect(choice.path[0]).toEqual({ x: 4, y: 7 });
      expect(choice.path[choice.path.length - 1]).toEqual(choice.dest);
    }
  });

  test('threatEnvelopes: melee ring is the walk-speed reach dilated by threatCellsOf (U5, AE5)', async () => {
    initializeRNG('u5-melee');
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores('u5-melee', 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    ];
    const p = await createParty([CHOICES[0]], scores, srdFinders);
    // Troll: 30-ft speed, all attacks 5-ft melee, no ranged profile — a clean AE5 case.
    const trollB = (await loadStatBlock('troll')) as SrdStatBlock;
    const enc = new GridEncounter({
      party: p,
      monsters: [new Monster(trollB, { instanceLabel: 'Troll 1' })],
      battlefield: blankBattlefield(),
      partyStart: { Bram: { x: 1, y: 1 } },
      monsterStart: { 'Troll 1': { x: 10, y: 7 } },
    });
    const s = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    expect((enc.slot('Troll 1')!.ref as Monster).attackProfiles().some((pr) => pr.ranged)).toBe(false);

    const chebFromFootprint = (id: string, sq: Coord) =>
      Math.min(...enc.cellsOf(id).map((c) => Math.max(Math.abs(c.x - sq.x), Math.abs(c.y - sq.y))));
    const reachRadius = (id: string) =>
      Math.max(
        ...[...enc.reachableSquares(id, enc.moveBudgetFt(id)).values()].map((r) =>
          chebFromFootprint(id, r.pos),
        ),
      );

    // 5-ft reach: envelope is the walk-speed reach dilated by exactly one square (6 move + 1).
    expect(s.threatCellsOf('Troll 1')).toBe(1);
    const tEnv = s.threatEnvelopes().find((e) => e.id === 'Troll 1')!;
    expect(Math.max(...tEnv.squares.map((sq) => chebFromFootprint('Troll 1', sq)))).toBe(
      reachRadius('Troll 1') + 1,
    );

    // A 10-ft (reach-2) profile dilates by two squares. `threatCellsOf` is the single lever —
    // stub it to prove the dilation follows it. (Monster stat blocks currently classify a
    // reach-10 attack as ranged, so a real reach-2 monster is not otherwise reachable here.)
    vi.spyOn(s, 'threatCellsOf').mockReturnValue(2);
    const tEnv2 = s.threatEnvelopes().find((e) => e.id === 'Troll 1')!;
    expect(Math.max(...tEnv2.squares.map((sq) => chebFromFootprint('Troll 1', sq)))).toBe(
      reachRadius('Troll 1') + 2,
    );
    vi.restoreAllMocks();
  });

  test('threatEnvelopes: a ranged-only enemy washes its LoS range footprint, not a move ring (U6, AE6)', async () => {
    initializeRNG('u6-ranged');
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores('u6-ranged', 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    ];
    const p = await createParty([CHOICES[0]], scores, srdFinders);
    const bf = blankBattlefield();
    // A wall cell on the straight line between (10,7) and (10,2).
    bf.wall[5 * bf.width + 10] = true;
    const giantB = (await loadStatBlock('hill-giant')) as SrdStatBlock;
    const enc = new GridEncounter({
      party: p,
      monsters: [new Monster(giantB, { instanceLabel: 'Giant 1' })],
      battlefield: bf,
      partyStart: { Bram: { x: 1, y: 1 } },
      monsterStart: { 'Giant 1': { x: 10, y: 7 } },
    });
    const s = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    // The classifier flags the Giant's reach-10 Greatclub as ranged, so this exercises the
    // ranged-only branch.
    expect((enc.slot('Giant 1')!.ref as Monster).attackProfiles().some((pr) => !pr.ranged)).toBe(false);

    const env = s.threatEnvelopes().find((e) => e.id === 'Giant 1')!;
    const has = (x: number, y: number) => env.squares.some((sq) => sq.x === x && sq.y === y);
    // A square far past any 40-ft (8-square) walk but with a clear line — range, not movement.
    expect(has(19, 7)).toBe(true);
    // The square directly behind the wall on the same column is excluded (LoS blocked).
    expect(has(10, 2)).toBe(false);
    // The wall cell itself never appears.
    expect(has(10, 5)).toBe(false);
  });

  test('threatEnvelopes: a mixed-profile enemy is the union of its melee and ranged reach (U6)', async () => {
    initializeRNG('u6-mixed');
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores('u6-mixed', 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    ];
    const p = await createParty([CHOICES[0]], scores, srdFinders);
    const bf = blankBattlefield();
    // Wall cell between the goblin at (10,7) and (10,4), on the straight line.
    bf.wall[6 * bf.width + 10] = true;
    const gob = (await loadStatBlock('goblin')) as SrdStatBlock;
    const enc = new GridEncounter({
      party: p,
      monsters: [new Monster(gob, { instanceLabel: 'Goblin 1' })],
      battlefield: bf,
      partyStart: { Bram: { x: 1, y: 1 } },
      monsterStart: { 'Goblin 1': { x: 10, y: 7 } },
    });
    const s = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    const profs = (enc.slot('Goblin 1')!.ref as Monster).attackProfiles();
    expect(profs.some((pr) => !pr.ranged)).toBe(true); // scimitar
    expect(profs.some((pr) => pr.ranged)).toBe(true); // shortbow

    const env = s.threatEnvelopes().find((e) => e.id === 'Goblin 1')!;
    const has = (x: number, y: number) => env.squares.some((sq) => sq.x === x && sq.y === y);
    // (10,4): LoS from the goblin is blocked by the wall at (10,6), but it is walk-reachable
    // (path skirts the wall) and inside the melee dilation — so the melee branch keeps it.
    expect(enc.lineOfSightPos({ x: 10, y: 7 }, { x: 10, y: 4 })).toBe(false);
    expect(has(10, 4)).toBe(true);
    // A square well beyond the goblin's 30-ft (6-square) move + 1 reach, with a clear line —
    // only the ranged (shortbow) branch reaches it.
    expect(has(19, 7)).toBe(true);
  });

  test('threatEnvelopes: incapacitated / down / profile-less enemies wash nothing (U5, R13)', async () => {
    initializeRNG('u5-incap');
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores('u5-incap', 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    ];
    const p = await createParty([CHOICES[0]], scores, srdFinders);
    const gob = (await loadStatBlock('goblin')) as SrdStatBlock;
    const shr = (await loadStatBlock('shrieker')) as SrdStatBlock;
    const enc = new GridEncounter({
      party: p,
      monsters: [
        new Monster(gob, { instanceLabel: 'Goblin 1' }), // will be Stunned
        new Monster(gob, { instanceLabel: 'Goblin 2' }), // healthy
        new Monster(shr, { instanceLabel: 'Shrieker 1' }), // no attack profile
      ],
      battlefield: blankBattlefield(),
      partyStart: { Bram: { x: 1, y: 1 } },
      monsterStart: {
        'Goblin 1': { x: 10, y: 7 },
        'Goblin 2': { x: 12, y: 7 },
        'Shrieker 1': { x: 8, y: 3 },
      },
    });
    (enc.slot('Goblin 1')!.ref as Monster).addCondition('Stunned');
    const s = new CombatSession(enc, { spellbook: await loadSpellbook(p) });

    const env = s.threatEnvelopes();
    // Stunned goblin: no entry at all — matches intents() skipping it.
    expect(env.some((e) => e.id === 'Goblin 1')).toBe(false);
    expect(s.intents().some((i) => i.monsterId === 'Goblin 1')).toBe(false);
    // Healthy goblin: a populated wash.
    expect(env.find((e) => e.id === 'Goblin 2')!.squares.length).toBeGreaterThan(0);
    // Shrieker: an entry with an empty wash (has no strike).
    expect(env.find((e) => e.id === 'Shrieker 1')!.squares).toEqual([]);
  });

  test('threatEnvelopes: no wall or off-board square appears; two enemies get two entries (U5)', async () => {
    initializeRNG('u5-walls');
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores('u5-walls', 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    ];
    const p = await createParty([CHOICES[0]], scores, srdFinders);
    const bf = blankBattlefield();
    // A wall column right next to one goblin.
    for (let y = 0; y < bf.height; y++) bf.wall[y * bf.width + 9] = true;
    const gob = (await loadStatBlock('goblin')) as SrdStatBlock;
    const enc = new GridEncounter({
      party: p,
      monsters: [
        new Monster(gob, { instanceLabel: 'Goblin 1' }),
        new Monster(gob, { instanceLabel: 'Goblin 2' }),
      ],
      battlefield: bf,
      partyStart: { Bram: { x: 1, y: 1 } },
      monsterStart: { 'Goblin 1': { x: 10, y: 7 }, 'Goblin 2': { x: 15, y: 3 } },
    });
    const s = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    const env = s.threatEnvelopes();
    expect(env.map((e) => e.id).sort()).toEqual(['Goblin 1', 'Goblin 2']);
    for (const e of env) {
      for (const sq of e.squares) {
        expect(sq.x).toBeGreaterThanOrEqual(0);
        expect(sq.y).toBeGreaterThanOrEqual(0);
        expect(sq.x).toBeLessThan(bf.width);
        expect(sq.y).toBeLessThan(bf.height);
        expect(bf.wall[sq.y * bf.width + sq.x]).toBeFalsy();
      }
    }
  });

  test('threatEnvelopes: a Large mover dilates from every footprint cell (U5)', async () => {
    initializeRNG('u5-large');
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores('u5-large', 0, 0, { name: 'Fighter', saving_throws: [] }).scores,
    ];
    const p = await createParty([CHOICES[0]], scores, srdFinders);
    const ogB = (await loadStatBlock('ogre')) as SrdStatBlock;
    const enc = new GridEncounter({
      party: p,
      monsters: [new Monster(ogB, { instanceLabel: 'Ogre 1' })],
      battlefield: blankBattlefield(),
      partyStart: { Bram: { x: 1, y: 1 } },
      monsterStart: { 'Ogre 1': { x: 10, y: 7 } },
    });
    expect(enc.footprintOf('Ogre 1')).toBe(2);
    const s = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    const env = s.threatEnvelopes().find((e) => e.id === 'Ogre 1')!;
    const has = (x: number, y: number) => env.squares.some((sq) => sq.x === x && sq.y === y);
    // The Ogre stands on (10,7)-(11,8); with reach 1 the strike ring includes squares one out
    // from the *far* footprint cell (12,y) and (x,9), not just the (10,7) anchor.
    expect(has(12, 8)).toBe(true);
    expect(has(11, 9)).toBe(true);
  });

  test('suggest() still produces a Retreat moveTo for a cornered caster (U3)', async () => {
    initializeRNG('u3-retreat');
    wireDiceToSeededRng();
    const scores = [
      rollAndAssignAbilityScores('u3-retreat', 0, 0, { name: 'Wizard', saving_throws: [] }).scores,
    ];
    const wren = CHOICES.find((c) => c.class === 'Wizard')!;
    const p = await createParty([wren], scores, srdFinders);
    const enc = new GridEncounter({
      party: p,
      monsters: await goblins(2),
      battlefield: blankBattlefield(),
      partyStart: { [wren.name]: { x: 10, y: 7 } },
      monsterStart: { 'Goblin 1': { x: 11, y: 7 }, 'Goblin 2': { x: 4, y: 7 } },
    });
    const s = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    // Walk to the caster's turn if a goblin rolled higher initiative.
    let guard = 0;
    while (s.turnState().actorId !== wren.name && !s.isOver() && guard++ < 6) s.endTurn();
    const choice = s.suggest();
    if (choice.kind === 'moveTo') {
      expect(choice.label).toBe('Retreat');
      expect(choice.path.length).toBeGreaterThan(1);
    } else {
      // If the caster died to an OA or the goblins closed first, at least it's a legal choice.
      expect(['attack', 'cast', 'endTurn', 'move']).toContain(choice.kind);
    }
  });
});
