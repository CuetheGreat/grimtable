import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { enableSeededDice } from '../helpers/seededDice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import {
  EVENT_TABLE,
  WHEEL_SEGMENTS,
  actOf,
  pickEvent,
  eventById,
  eventView,
  applyEventEffect,
  resolveEventOption,
} from '../../src/game/rooms/events';
import { TUNING } from '../../src/game/config/tuning';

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
    armor: 'Scale Mail',
    shield: true,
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

async function makeParty(seed = 'events', gold = 500) {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold });
}

function buff(party: Awaited<ReturnType<typeof makeParty>>, score = 30) {
  for (const m of party.members)
    for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const)
      m.abilityScores[k] = score;
}

describe('EVENT_TABLE shape', () => {
  test('every event has exactly one strictly-safe Leave option', () => {
    for (const ev of EVENT_TABLE) {
      const safe = ev.options.filter((o) => o.safe);
      expect(safe).toHaveLength(1);
      expect(safe[0].check).toBeUndefined();
      expect(safe[0].requires).toBeUndefined();
      expect(safe[0].outcomes.onPass).toEqual([]);
    }
  });

  test('every event has positive weight in at least one act', () => {
    for (const ev of EVENT_TABLE) {
      const total = ([1, 2, 3] as const).reduce((s, a) => s + ev.weight(a), 0);
      expect(total).toBeGreaterThan(0);
    }
  });

  test('ids are unique', () => {
    const ids = EVENT_TABLE.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('actOf', () => {
  test('splits a 15-floor run into thirds', () => {
    expect(actOf(1, 15)).toBe(1);
    expect(actOf(5, 15)).toBe(1);
    expect(actOf(6, 15)).toBe(2);
    expect(actOf(10, 15)).toBe(2);
    expect(actOf(11, 15)).toBe(3);
    expect(actOf(15, 15)).toBe(3);
  });
});

describe('pickEvent', () => {
  test('deterministic for a fixed (seed, act)', () => {
    expect(pickEvent('run:r7:event', 2).id).toBe(pickEvent('run:r7:event', 2).id);
  });
  test('act changes the distribution', () => {
    const early = new Set(
      Array.from({ length: 40 }, (_, i) => pickEvent(`s${i}:event`, 1).id),
    );
    const late = new Set(Array.from({ length: 40 }, (_, i) => pickEvent(`s${i}:event`, 3).id));
    // Act 1 should surface at least one early-flavored event that is rare in act 3, and vice versa.
    expect(early).not.toEqual(late);
  });
});

describe('eventView', () => {
  test('disables an option whose gold requirement is unmet, with a hint', async () => {
    const poor = await makeParty('poor', 0);
    poor.gold = 0;
    const ev = eventById('gambling-imp')!;
    const view = eventView(ev, poor);
    const wager = view.options[0];
    expect(wager.disabled).toBe(true);
    expect(wager.hint).toContain('50 gp');
  });
  test('enables it once affordable', async () => {
    const rich = await makeParty('rich', 500);
    const view = eventView(eventById('gambling-imp')!, rich);
    expect(view.options[0].disabled).toBe(false);
  });
});

describe('resolveEventOption', () => {
  test('the safe option mutates nothing', async () => {
    const party = await makeParty();
    const ev = eventById('cracked-sarcophagus')!;
    const safeIndex = ev.options.findIndex((o) => o.safe);
    const before = { gold: party.gold, hp: party.members.map((m) => m.hp) };
    const { notes, xp } = resolveEventOption(party, ev, safeIndex, 'seed', 5);
    expect(xp).toBe(0);
    expect(notes).toEqual(['You move on.']);
    expect(party.gold).toBe(before.gold);
    expect(party.members.map((m) => m.hp)).toEqual(before.hp);
  });

  test('an unmet requirement is a no-op', async () => {
    const party = await makeParty('poor2', 0);
    party.gold = 10; // below weeping-statue's 75 gp offering
    const ev = eventById('weeping-statue')!;
    const { notes, xp } = resolveEventOption(party, ev, 0, 'seed', 5);
    expect(xp).toBe(0);
    expect(party.gold).toBe(10);
    expect(notes[0]).toMatch(/can't/i);
  });

  test('deterministic for a fixed seed (effects seeded; dice via the opt-in)', async () => {
    // `resolveEventOption` seeds its *effects* off the seed string; its skill-check dice now
    // come from the shared engine source, so reproduce that too.
    enableSeededDice('fix');
    const a = resolveEventOption(await makeParty(), eventById('mimic-chest')!, 0, 'fix', 5);
    enableSeededDice('fix');
    const b = resolveEventOption(await makeParty(), eventById('mimic-chest')!, 0, 'fix', 5);
    expect(a).toEqual(b);
  });

  test('a passed check awards EVENT_XP_ON_SUCCESS', async () => {
    // Buffed party at low level → medium/hard DCs are trivial; a success across seeds is reliable.
    let sawSuccess = false;
    for (let i = 0; i < 8 && !sawSuccess; i++) {
      const party = await makeParty(`buffed${i}`);
      buff(party);
      const { notes, xp } = resolveEventOption(
        party,
        eventById('cracked-sarcophagus')!,
        0,
        `xp-seed-${i}`,
        1,
      );
      if (notes.some((n) => /success/.test(n))) {
        expect(xp).toBe(TUNING.EVENT_XP_ON_SUCCESS);
        sawSuccess = true;
      } else {
        expect(xp).toBe(0);
      }
    }
    expect(sawSuccess).toBe(true);
  });
});

describe('applyEventEffect', () => {
  test('gainGold / loseGold flat + pct + clamp', async () => {
    const party = await makeParty('gold', 100);
    party.gold = 100;
    applyEventEffect(party, { kind: 'gainGold', amount: 50 }, 's');
    expect(party.gold).toBe(150);
    applyEventEffect(party, { kind: 'loseGold', amount: 30 }, 's');
    expect(party.gold).toBe(120);
    applyEventEffect(party, { kind: 'loseGold', amount: 50, pct: true }, 's'); // 50% of 120 = 60
    expect(party.gold).toBe(60);
    applyEventEffect(party, { kind: 'loseGold', amount: 9999 }, 's'); // clamps to what's left
    expect(party.gold).toBe(0);
  });

  test('gainItem puts an item into someone', async () => {
    const party = await makeParty();
    const before = party.members.reduce((n, m) => n + (m.inventory?.length ?? 0), 0);
    applyEventEffect(party, { kind: 'gainItem' }, 's');
    const after = party.members.reduce((n, m) => n + (m.inventory?.length ?? 0), 0);
    expect(after).toBe(before + 1);
  });

  test('healPct / damagePct move HP by a fraction of max', async () => {
    const party = await makeParty();
    party.members.forEach((m) => (m.hp = 1));
    applyEventEffect(party, { kind: 'healPct', pct: 50, target: 'party' }, 's');
    expect(party.members.every((m) => m.hp > 1)).toBe(true);
    party.members.forEach((m) => (m.hp = m.maxHP));
    applyEventEffect(party, { kind: 'damagePct', pct: 25, target: 'party' }, 's');
    expect(party.members.every((m) => m.hp < m.maxHP)).toBe(true);
  });

  test('exhaustion stacks to level 2 on repeat', async () => {
    const party = await makeParty();
    applyEventEffect(party, { kind: 'exhaustion', levels: 1, target: 'party' }, 's');
    applyEventEffect(party, { kind: 'exhaustion', levels: 1, target: 'party' }, 's');
    expect(party.members[0].exhaustionLevel()).toBe(2);
  });

  test('condition adds a named condition', async () => {
    const party = await makeParty();
    applyEventEffect(party, { kind: 'condition', name: 'Poisoned', target: 'party' }, 's');
    expect(party.members.every((m) => m.conditions.some((c) => c.name === 'Poisoned'))).toBe(true);
  });
});

describe('the Cold Anvil (Emberstone faucet)', () => {
  const coldAnvil = () => eventById('cold-anvil')!;
  const idx = (label: RegExp) => coldAnvil().options.findIndex((o) => label.test(o.label));

  test('is in the table and only fires in acts 2-3', () => {
    expect(EVENT_TABLE.some((e) => e.id === 'cold-anvil')).toBe(true);
    const ev = coldAnvil();
    expect(ev.weight(1)).toBe(0);
    expect(ev.weight(2)).toBeGreaterThan(0);
    expect(ev.weight(3)).toBeGreaterThan(0);
  });

  test('salvage consumes the least-valuable held magic item → Emberstone by rarity', async () => {
    const party = await makeParty('anvil', 500);
    const bram = party.member('Bram')!;
    bram.addItem({ name: '+1 Shield', slot: 'shield', equipped: false, acBonus: 1 }); // uncommon → rank 1
    bram.addItem({ name: '+2 Weapon', slot: 'weapon', equipped: false, attackBonus: 2, damageBonus: 2 }); // rare → rank 2, pricier
    const res = resolveEventOption(party, coldAnvil(), idx(/salvage/i), 'anvil-seed', 5);
    expect(res.emberstone).toBe(1); // cheapest first → the +1 Shield
    expect(bram.inventory.some((i) => i.name === '+1 Shield')).toBe(false);
    expect(bram.inventory.some((i) => i.name === '+2 Weapon')).toBe(true);
    expect(res.notes.some((n) => /Salvaged/.test(n))).toBe(true);
  });

  test('the gold option costs 120 gp → +2 Emberstone', async () => {
    const party = await makeParty('anvil2', 500);
    party.gold = 200;
    const res = resolveEventOption(party, coldAnvil(), idx(/gold/i), 'anvil-seed', 5);
    expect(res.emberstone).toBe(2);
    expect(party.gold).toBe(80);
  });

  test('Leave grants nothing and mutates nothing', async () => {
    const party = await makeParty('anvil3', 500);
    const before = party.gold;
    const res = resolveEventOption(party, coldAnvil(), idx(/^leave$/i), 'anvil-seed', 5);
    expect(res.emberstone).toBe(0);
    expect(party.gold).toBe(before);
  });

  test('salvage with nothing worth salvaging is a no-op', async () => {
    const party = await makeParty('anvil4', 500);
    const res = resolveEventOption(party, coldAnvil(), idx(/salvage/i), 'anvil-seed', 5);
    expect(res.emberstone).toBe(0);
    expect(res.notes.some((n) => /nothing worth/i.test(n))).toBe(true);
  });
});

describe('Phase F cluster 1 — chance & hazard events', () => {
  const NEW_IDS = ['wheel-of-fortune', 'poison-garden', 'the-locksmith', 'arcade-beggars'];

  test('all four rows are present, unique, with one safe Leave and act-2/3 weight', () => {
    for (const id of NEW_IDS) {
      const ev = eventById(id);
      expect(ev, id).toBeDefined();
      expect(ev!.options.filter((o) => o.safe)).toHaveLength(1);
      expect(ev!.weight(2) + ev!.weight(3)).toBeGreaterThan(0);
    }
    expect(new Set(EVENT_TABLE.map((e) => e.id)).size).toBe(EVENT_TABLE.length);
  });

  test('wheelSpin: deterministic per seed, and every segment is reachable', async () => {
    const a = applyEventEffect(await makeParty('w1'), { kind: 'wheelSpin' }, 'seed-x');
    const b = applyEventEffect(await makeParty('w1'), { kind: 'wheelSpin' }, 'seed-x');
    expect(a).toEqual(b);

    const seen = new Set<string>();
    for (let i = 0; i < 80; i++) {
      const notes = applyEventEffect(await makeParty(`w${i}`), { kind: 'wheelSpin' }, `s${i}`);
      const label = WHEEL_SEGMENTS.find((s) => notes[0].includes(s.label))?.label;
      if (label) seen.add(label);
    }
    expect(seen.size).toBe(WHEEL_SEGMENTS.length);
  });

  test('wheelSpin: the empty segment mutates nothing; a gold segment adds gold', async () => {
    // find seeds that land on "dust and cobwebs" and on "200 gp"
    let emptySeed: string | null = null;
    let goldSeed: string | null = null;
    for (let i = 0; i < 200 && (!emptySeed || !goldSeed); i++) {
      const probe = applyEventEffect(await makeParty(`p${i}`), { kind: 'wheelSpin' }, `q${i}`);
      if (!emptySeed && probe[0].includes('dust and cobwebs')) emptySeed = `q${i}`;
      if (!goldSeed && probe[0].includes('200 gp')) goldSeed = `q${i}`;
    }
    const p1 = await makeParty('empty');
    const g1 = p1.gold;
    const bag1 = p1.members.reduce((n, m) => n + m.inventory.length, 0);
    applyEventEffect(p1, { kind: 'wheelSpin' }, emptySeed!);
    expect(p1.gold).toBe(g1);
    expect(p1.members.reduce((n, m) => n + m.inventory.length, 0)).toBe(bag1);

    const p2 = await makeParty('gold');
    const g2 = p2.gold;
    applyEventEffect(p2, { kind: 'wheelSpin' }, goldSeed!);
    expect(p2.gold).toBe(g2 + 200);
  });

  test('gainNamedItem awards exactly the named item (incl. a utility/quest item)', async () => {
    const p = await makeParty('named');
    applyEventEffect(p, { kind: 'gainNamedItem', name: 'Skeleton Key' }, 's');
    expect(p.members.some((m) => m.inventory.some((i) => i.name === 'Skeleton Key'))).toBe(true);
    applyEventEffect(p, { kind: 'gainNamedItem', name: 'Vault Key' }, 's');
    expect(p.members.some((m) => m.inventory.some((i) => i.name === 'Vault Key'))).toBe(true);

    const bagBefore = p.members.reduce((n, m) => n + m.inventory.length, 0);
    const notes = applyEventEffect(p, { kind: 'gainNamedItem', name: 'Nonexistent' }, 's');
    expect(p.members.reduce((n, m) => n + m.inventory.length, 0)).toBe(bagBefore);
    expect(notes.join(' ')).toMatch(/matches/i);
  });

  test('poison-garden: the Periapt path is safe; the CON path poisons + damages on a fail', async () => {
    const idx = (ev: NonNullable<ReturnType<typeof eventById>>, re: RegExp) =>
      ev.options.findIndex((o) => re.test(o.label));
    const ev = eventById('poison-garden')!;

    const warded = await makeParty('pg-ward');
    warded.members[0].addItem({ name: 'Periapt of Proof against Poison', slot: 'accessory', equipped: true });
    const okRes = resolveEventOption(warded, ev, idx(ev, /ward/i), 'pg', 5);
    expect(okRes.xp).toBe(0);
    expect(warded.members.some((m) => m.hasCondition('Poisoned'))).toBe(false);

    const weak = await makeParty('pg-fail');
    for (const m of weak.members) for (const k of ['con'] as const) m.abilityScores[k] = 1;
    const hpBefore = weak.members.map((m) => m.hp);
    const failRes = resolveEventOption(weak, ev, idx(ev, /wade/i), 'pg', 3);
    if (/failure/.test(failRes.notes.join(' '))) {
      expect(weak.members.some((m) => m.hasCondition('Poisoned'))).toBe(true);
      expect(weak.members.some((m, i) => m.hp < hpBefore[i])).toBe(true);
    }
  });

  test('the-locksmith: buying a Skeleton Key spends 120 gp and adds the item', async () => {
    const ev = eventById('the-locksmith')!;
    const buyIdx = ev.options.findIndex((o) => /Skeleton Key/.test(o.label));

    const rich = await makeParty('ls-rich', 500);
    const before = rich.gold;
    const res = resolveEventOption(rich, ev, buyIdx, 'ls', 5);
    expect(rich.gold).toBe(before - 120);
    expect(rich.members.some((m) => m.inventory.some((i) => i.name === 'Skeleton Key'))).toBe(true);
    expect(res.notes.join(' ')).not.toMatch(/can't/i);

    const poor = await makeParty('ls-poor', 500);
    poor.gold = 50;
    const denied = resolveEventOption(poor, ev, buyIdx, 'ls', 5);
    expect(denied.notes.join(' ')).toMatch(/can't/i);
    expect(poor.gold).toBe(50);
  });

  test('arcade-beggars: onFail docks a gold cut and hurts a PC', async () => {
    const ev = eventById('arcade-beggars')!;
    const feedIdx = ev.options.findIndex((o) => /Feed/.test(o.label));
    const weak = await makeParty('ab-fail', 500);
    for (const m of weak.members) for (const k of ['cha'] as const) m.abilityScores[k] = 1;
    const goldBefore = weak.gold;
    const hpBefore = weak.members.map((m) => m.hp);
    const res = resolveEventOption(weak, ev, feedIdx, 'ab', 3);
    if (/failure/.test(res.notes.join(' '))) {
      expect(weak.gold).toBeLessThan(goldBefore);
      expect(weak.members.some((m, i) => m.hp < hpBefore[i])).toBe(true);
    }
  });
});

describe('Phase F cluster 2 — risk & sacrifice events', () => {
  const NEW_IDS = ['cursed-reliquary', 'blood-sacrifice-shrine', 'the-tithe'];

  test('all three rows are present, unique, with one safe Leave and act-2/3 weight', () => {
    for (const id of NEW_IDS) {
      const ev = eventById(id);
      expect(ev, id).toBeDefined();
      expect(ev!.options.filter((o) => o.safe)).toHaveLength(1);
      expect(ev!.weight(2) + ev!.weight(3)).toBeGreaterThan(0);
    }
  });

  test('burnMaxHp lowers every member maxHP ~pct% and clamps current HP', async () => {
    const party = await makeParty('burn');
    const before = party.members.map((m) => ({ max: m.maxHP, hp: m.hp }));
    applyEventEffect(party, { kind: 'burnMaxHp', pct: 10 }, 's');
    party.members.forEach((m, i) => {
      expect(m.maxHP).toBeLessThan(before[i].max);
      expect(m.maxHP).toBeGreaterThanOrEqual(Math.floor(before[i].max * 0.88));
      expect(m.hp).toBeLessThanOrEqual(m.maxHP);
    });
  });

  test('partyDamageBuff grants a Blood Rite damage trait to living members', async () => {
    const party = await makeParty('brite');
    applyEventEffect(party, { kind: 'partyDamageBuff', amount: 2 }, 's');
    expect(
      party.members.every((m) =>
        m.traits.some((t) => t.name === 'Blood Rite' && t.damageBonus === 2),
      ),
    ).toBe(true);
  });

  test('resolveEventOption surfaces run-effects: a curse and a greater-blessing grant', async () => {
    const rel = resolveEventOption(await makeParty('r'), eventById('cursed-reliquary')!, 0, 's', 5);
    expect(rel.runEffects).toContainEqual({
      kind: 'curse',
      id: 'reliquary',
      label: "the Reliquary's Hunger",
    });
    expect(rel.notes.some((n) => /\(.*\) →/.test(n))).toBe(true); // the gainItem note

    const titheParty = await makeParty('t');
    const maxBefore = titheParty.members.map((m) => m.maxHP);
    const tithe = resolveEventOption(titheParty, eventById('the-tithe')!, 0, 's', 5);
    expect(tithe.runEffects).toContainEqual({ kind: 'grantGreaterBlessing' });
    // burnMaxHp runs in-loop; the greater-blessing grant is deferred to the GSM.
    expect(titheParty.members.every((m, i) => m.maxHP < maxBefore[i])).toBe(true);
  });
});

describe('Phase F cluster 3 — roleplay & support events', () => {
  const NEW_IDS = ['wandering-sage', 'elemental-font', 'shrine-of-the-fallen', 'trophy-hall'];

  test('all four rows are present, unique, with one safe Leave and act-2/3 weight', () => {
    for (const id of NEW_IDS) {
      const ev = eventById(id);
      expect(ev, id).toBeDefined();
      expect(ev!.options.filter((o) => o.safe)).toHaveLength(1);
      expect(ev!.weight(2) + ev!.weight(3)).toBeGreaterThan(0);
    }
  });

  test('elementalWeapons adds a permanent element trait to living members', async () => {
    const party = await makeParty('elem');
    applyEventEffect(party, { kind: 'elementalWeapons', element: 'fire', amount: 2 }, 's');
    expect(
      party.members.every((m) =>
        m.traits.some((t) => t.name === 'Elemental: Fire' && t.damageBonus === 2),
      ),
    ).toBe(true);
  });

  test('shrine-of-the-fallen and trophy-hall route to runEffects', async () => {
    const sotf = resolveEventOption(
      await makeParty('sf'),
      eventById('shrine-of-the-fallen')!,
      0,
      's',
      5,
    );
    expect(sotf.runEffects).toContainEqual({ kind: 'grantAutoStabilize' });

    const trophy = resolveEventOption(await makeParty('th'), eventById('trophy-hall')!, 0, 's', 5);
    expect(trophy.runEffects).toContainEqual({ kind: 'trophyBuff' });
  });
});

describe('Phase G — the Oath Stone (§12.2)', () => {
  test('has three swear options plus a safe Leave', () => {
    const ev = eventById('oath-stone');
    expect(ev).toBeDefined();
    expect(ev!.options.filter((o) => o.safe)).toHaveLength(1);
    expect(ev!.options.filter((o) => !o.safe)).toHaveLength(3);
    expect(ev!.weight(1) + ev!.weight(2) + ev!.weight(3)).toBeGreaterThan(0);
  });

  test('each swear option routes a distinct swearOath run-effect', async () => {
    const kinds = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const r = resolveEventOption(await makeParty(`oath-${i}`), eventById('oath-stone')!, i, 's', 5);
      const fx = r.runEffects.find((e) => e.kind === 'swearOath') as
        | { kind: 'swearOath'; oath: string }
        | undefined;
      expect(fx).toBeDefined();
      kinds.add(fx!.oath);
    }
    expect(kinds).toEqual(new Set(['no-long-rest', 'no-shop', 'melee-only']));
  });
});
