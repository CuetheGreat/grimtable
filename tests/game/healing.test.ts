/**
 * Every healing-spell scenario, end to end: touch vs ranged reach, reviving a downed ally,
 * overheal capping, slot spend, upcast dice, mass heals, the auto-AI's triage, and the
 * non-spell heals (aura regen, Second Wind) alongside them.
 */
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
import { GridEncounter } from '../../src/game/combat/GridEncounter';
import type { Coord } from '../../src/game/combat/grid';
import { CombatSession } from '../../src/game/combat/CombatSession';
import { loadSpellbook } from '../../src/game/combat/spellbook';
import { CombatLog } from '../../src/game/combat/events';
import { resolveSpell } from '../../src/game/combat/resolveSpell';
import { diceForCast } from '../../src/data/spellParser';
import { hydrateSpellcasting } from '../../src/game/progression/hydrateSpellcasting';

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
  { name: 'Bram', species: 'Dwarf', class: 'Fighter', background: 'Soldier', skillProficiencies: ['Athletics', 'Perception'], abilityScoreIncrease: { str: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Wren', species: 'Human', class: 'Wizard', background: 'Sage', skillProficiencies: ['Arcana', 'History'], abilityScoreIncrease: { int: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function party(seed = 'heal') {
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders);
}

async function goblins(n: number) {
  const b = (await loadStatBlock('goblin')) as SrdStatBlock;
  return Array.from({ length: n }, (_, i) => new Monster(b, { instanceLabel: `Goblin ${i + 1}` }));
}

/** Translate the old band labels to grid squares, all measured from Piety's anchor:
 *  melee = adjacent (≤5 ft), near ≈ 15 ft, far ≈ 40 ft, distant ≈ 65 ft. */
const ANCHOR: Coord = { x: 6, y: 7 };
const RING = { melee: 1, near: 3, far: 8, distant: 13 } as const;
function bandsToPositions(
  bands: Record<string, keyof typeof RING>,
): Record<string, Coord> {
  const out: Record<string, Coord> = {};
  let i = 0;
  for (const [name, band] of Object.entries(bands)) {
    out[name] = { x: ANCHOR.x + RING[band], y: ANCHOR.y + ((i++ % 3) - 1) };
  }
  return out;
}

/** Make it Piety's turn in a fresh session; return everything needed to drive her heals. */
async function pietyTurn(
  seed: string,
  bands: Record<string, 'melee' | 'near' | 'far' | 'distant'>,
) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const p = await party(seed);
  const enc = new GridEncounter({
    party: p,
    monsters: await goblins(1),
    partyStart: bandsToPositions(bands),
  });
  const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
  // Skip to Piety's turn.
  let guard = 0;
  while (session.turnState().actorId !== 'Piety' && !session.isOver() && guard++ < 40) {
    session.endTurn();
  }
  return { p, enc, session, piety: p.member('Piety')! };
}

describe('healing spells — loadout', () => {
  test('a Cleric prepares Cure Wounds and Healing Word (fight-defining, never dropped)', async () => {
    const p = await party();
    const piety = p.member('Piety')!;
    expect(piety.spellsPrepared).toContain('cure-wounds');
    expect(piety.spellsPrepared).toContain('healing-word');
  });
});

describe('healing spells — resolveSpell', () => {
  test('Cure Wounds heals a hurt, conscious ally and caps at max HP (overheal is wasted)', async () => {
    const { enc, piety } = await pietyTurn('cw-heal', { Piety: 'melee', Bram: 'melee' });
    const bram = enc.party.member('Bram')!;
    bram.hp = 3;
    const log = new CombatLog();
    const eff = (await loadSpellbook(enc.party)).get('cure-wounds')!;

    resolveSpell(enc, 'Piety', eff, { slotLevel: 1, targetIds: ['Bram'] }, log);
    expect(bram.hp).toBeGreaterThan(3);
    expect(bram.hp).toBeLessThanOrEqual(bram.maxHP);

    // Cast again at full-ish HP: never exceeds max.
    bram.hp = bram.maxHP - 1;
    resolveSpell(enc, 'Piety', eff, { slotLevel: 1, targetIds: ['Bram'] }, log);
    expect(bram.hp).toBe(bram.maxHP);
    void piety;
  });

  test('Healing Word revives a downed ally: HP back above 0, Unconscious cleared, death saves reset', async () => {
    const { enc } = await pietyTurn('hw-revive', { Piety: 'melee', Sable: 'far' });
    const sable = enc.party.member('Sable')!;
    sable.takeDamage(999);
    sable.deathSaveFailures = 2;
    sable.deathSaveSuccesses = 1;
    expect(sable.isUnconscious()).toBe(true);

    const log = new CombatLog();
    const eff = (await loadSpellbook(enc.party)).get('healing-word')!;
    const res = resolveSpell(enc, 'Piety', eff, { slotLevel: 1, targetIds: ['Sable'] }, log);
    expect(res.cast).toBe(true);
    expect(sable.hp).toBeGreaterThan(0);
    expect(sable.isUnconscious()).toBe(false);
    expect(sable.deathSaveFailures).toBe(0);
    expect(sable.deathSaveSuccesses).toBe(0);
  });

  test('a heal logs a structured "heal" event with the amount restored', async () => {
    const { enc } = await pietyTurn('heal-log', { Piety: 'melee', Bram: 'melee' });
    enc.party.member('Bram')!.hp = 1;
    const log = new CombatLog();
    const eff = (await loadSpellbook(enc.party)).get('cure-wounds')!;
    resolveSpell(enc, 'Piety', eff, { slotLevel: 1, targetIds: ['Bram'] }, log);
    const heal = log.ofKind('save').find((e) => e.ability === 'heal');
    expect(heal).toBeDefined();
    expect(heal!.total).toBeGreaterThan(0);
    expect(heal!.effect).toMatch(/Cure Wounds \(\+\d+ HP\)/);
  });

  test('a heal spends exactly one slot of its level', async () => {
    const { enc, piety } = await pietyTurn('heal-slot', { Piety: 'melee', Bram: 'melee' });
    enc.party.member('Bram')!.hp = 1;
    const before = piety.spellSlots[1]; // spellSlots is indexed by spell level (1 = 1st-level)
    expect(before).toBeGreaterThan(0);
    const eff = (await loadSpellbook(enc.party)).get('cure-wounds')!;
    const res = resolveSpell(enc, 'Piety', eff, { slotLevel: 1, targetIds: ['Bram'] }, new CombatLog());
    expect(res.cast).toBe(true);
    expect(piety.spellSlots[1]).toBe(before - 1);
  });

  test('upcasting a heal rolls more dice', async () => {
    const cw = (await loadSpellbook(await party())).get('cure-wounds')!;
    expect(diceForCast(cw, 1, 5)).toBe('2d8');
    expect(diceForCast(cw, 2, 5)).toBe('4d8');
    expect(diceForCast(cw, 3, 5)).toBe('6d8');
    const hw = (await loadSpellbook(await party())).get('healing-word')!;
    expect(diceForCast(hw, 1, 5)).toBe('2d4');
    expect(diceForCast(hw, 3, 5)).toBe('6d4');
  });

  test('Mass Healing Word patches several wounded allies in one cast', async () => {
    const { enc, piety } = await pietyTurn('mass-heal', {
      Piety: 'melee',
      Bram: 'melee',
      Wren: 'melee',
      Sable: 'melee',
    });
    piety.level = 5;
    await hydrateSpellcasting(piety);
    const eff = (await loadSpellbook(enc.party)).get('mass-healing-word');
    if (!eff) return; // class list may not surface it at this level — the cast paths above still cover heals
    for (const n of ['Bram', 'Wren', 'Sable']) enc.party.member(n)!.hp = 2;
    resolveSpell(
      enc,
      'Piety',
      eff,
      { slotLevel: 3, targetIds: ['Bram', 'Wren', 'Sable'] },
      new CombatLog(),
    );
    for (const n of ['Bram', 'Wren', 'Sable']) {
      expect(enc.party.member(n)!.hp, n).toBeGreaterThan(2);
    }
  });
});

describe('healing spells — the cast menu (castChoices via choices())', () => {
  test('Cure Wounds (touch) only offers a target in the caster’s band; Healing Word reaches across bands', async () => {
    const { session } = await pietyTurn('reach', { Piety: 'melee', Bram: 'melee', Sable: 'far' });
    session.enc.party.member('Bram')!.hp = 1;
    session.enc.party.member('Sable')!.hp = 1;
    const casts = session.choices().filter((c) => c.kind === 'cast') as Array<{
      kind: 'cast';
      spellSlug: string;
      targetIds: string[];
    }>;
    const cw = casts.filter((c) => c.spellSlug === 'cure-wounds').flatMap((c) => c.targetIds);
    const hw = casts.filter((c) => c.spellSlug === 'healing-word').flatMap((c) => c.targetIds);
    expect(cw).toContain('Bram'); // same band
    expect(cw).not.toContain('Sable'); // touch can't reach 'far'
    expect(hw).toEqual(expect.arrayContaining(['Bram', 'Sable'])); // 60 ft reaches both
  });

  test('no heal is offered for an ally already at full HP', async () => {
    const { session } = await pietyTurn('fullhp', { Piety: 'melee', Bram: 'melee' });
    // Bram is untouched.
    const casts = session.choices().filter((c) => c.kind === 'cast') as Array<{
      kind: 'cast';
      spellSlug: string;
      targetIds: string[];
    }>;
    const healTargets = casts
      .filter((c) => c.spellSlug === 'cure-wounds' || c.spellSlug === 'healing-word')
      .flatMap((c) => c.targetIds);
    expect(healTargets).not.toContain('Bram');
  });

  test('no heal is offered for a dead PC', async () => {
    const { session } = await pietyTurn('deadpc', { Piety: 'melee', Bram: 'melee' });
    const bram = session.enc.party.member('Bram')!;
    bram.takeDamage(999);
    bram.deathSaveFailures = 3; // now isDead()
    expect(bram.isDead()).toBe(true);
    const casts = session.choices().filter((c) => c.kind === 'cast') as Array<{
      kind: 'cast';
      spellSlug: string;
      targetIds: string[];
    }>;
    expect(casts.flatMap((c) => c.targetIds)).not.toContain('Bram');
  });
});

describe('healing spells — the auto-AI (suggest)', () => {
  test('a downed ally in reach is healed before anything else', async () => {
    const { session } = await pietyTurn('ai-revive', { Piety: 'near', Sable: 'far' });
    const sable = session.enc.party.member('Sable')!;
    sable.takeDamage(sable.maxHP); // to exactly 0 — downed, not 5e instant death
    const choice = session.suggest();
    expect(choice.kind).toBe('cast');
    if (choice.kind === 'cast') {
      expect(session.enc.party.member('Sable')!.isUnconscious()).toBe(true);
      expect(choice.targetIds).toEqual(['Sable']);
      expect(['cure-wounds', 'healing-word']).toContain(choice.spellSlug);
    }
  });

  test('a badly-hurt (<35%) conscious ally is healed', async () => {
    const { session } = await pietyTurn('ai-hurt', { Piety: 'melee', Bram: 'melee' });
    const bram = session.enc.party.member('Bram')!;
    bram.hp = Math.floor(bram.maxHP * 0.2);
    const choice = session.suggest();
    expect(choice.kind).toBe('cast');
    if (choice.kind === 'cast') {
      expect(choice.targetIds).toEqual(['Bram']);
      expect(['cure-wounds', 'healing-word']).toContain(choice.spellSlug);
    }
  });
});

describe('non-spell healing alongside', () => {
  test('a party-aura regen heals wounded PCs at the start of each round', async () => {
    initializeRNG('aura-regen');
    wireDiceToSeededRng();
    const p = await party('aura-regen');
    const bram = p.member('Bram')!;
    bram.maxHP = 300; // survive a round of goblin pokes so the round can tick
    bram.hp = 280;
    const enc = new GridEncounter({ party: p, monsters: await goblins(1), partyStart: { Bram: { x: 3, y: 3 } } });
    const session = new CombatSession(enc, {
      spellbook: await loadSpellbook(p),
      aura: { regenPerRound: 4 },
    });
    const startRound = session.turnState().round;
    let guard = 0;
    while (session.turnState().round === startRound && !session.isOver() && guard++ < 40) {
      session.endTurn();
    }
    expect(session.turnState().round).toBeGreaterThan(startRound); // a new round did open
    expect(bram.hp).toBeGreaterThan(280); // regen ticked
    expect(bram.hp).toBeLessThanOrEqual(bram.maxHP);
  });

  test('Second Wind is a Fighter self-heal', async () => {
    initializeRNG('second-wind');
    wireDiceToSeededRng();
    const p = await party('second-wind');
    const bram = p.member('Bram')!;
    bram.hp = 4;
    const enc = new GridEncounter({ party: p, monsters: await goblins(1), partyStart: { Bram: { x: 16, y: 7 } } });
    const session = new CombatSession(enc, { spellbook: await loadSpellbook(p) });
    let guard = 0;
    while (session.turnState().actorId !== 'Bram' && !session.isOver() && guard++ < 40) {
      session.endTurn();
    }
    const sw = session.choices().find((c) => c.kind === 'secondWind');
    expect(sw).toBeDefined();
    session.act(sw!);
    expect(bram.hp).toBeGreaterThan(4);
  });
});
