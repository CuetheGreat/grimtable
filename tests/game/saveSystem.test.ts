import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../../src/game/rng/seed';
import { resetDiceRng } from '../../src/engine/dice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON, DEFAULT_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import {
  __setSaveStore,
  saveRun,
  loadRun,
  hasSave,
  deleteSave,
  getSaveMeta,
} from '../../src/game/save/saveSystem';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
  __setSaveStore(null);
});

/** An in-memory localStorage stand-in. */
function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
    _map: m,
  };
}

let store: ReturnType<typeof memStore>;
beforeEach(() => {
  resetRNG();
  resetDiceRng();
  store = memStore();
  __setSaveStore(store);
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

async function startedRun(seed = 'save', full = false): Promise<GameStateManager> {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const scores = CHOICES.map(
    (c, i) => rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  const party = await createParty(CHOICES, scores, srdFinders, { gold: 40 });
  const map = generateDungeon(seed, full ? DEFAULT_DUNGEON : SLICE_DUNGEON);
  const gsm = new GameStateManager(party, map, seed);
  return gsm;
}

/** Walk to the first non-combat exploration state past the entrance. */
async function advancePastEntrance(gsm: GameStateManager) {
  let guard = 0;
  while (gsm.snapshot().phase === 'exploration' && guard++ < 8) {
    const moves = gsm.availableActions().filter((a) => a.type === 'move');
    const nonCombat = moves.find((m) => {
      const r = gsm.map.rooms[(m as { roomId: string }).roomId];
      return r.kind === 'rest' || r.kind === 'treasure' || r.kind === 'shrine';
    });
    await gsm.execute(nonCombat ?? moves[0]);
    if (gsm.snapshot().phase === 'combat') {
      await gsm.execute({ type: 'resolveCombat' });
    }
    if (gsm.snapshot().phase === 'puzzle') await gsm.execute({ type: 'leavePuzzle' });
    if (gsm.snapshot().phase === 'exploration' && gsm.snapshot().floor > 1) break;
  }
}

describe('saveSystem', () => {
  test('round-trips a run: party, map state, floor, gold, stats', async () => {
    const gsm = await startedRun();
    await advancePastEntrance(gsm);
    const before = gsm.snapshot();

    expect(saveRun(gsm)).toBe(true);
    expect(hasSave()).toBe(true);

    const { gsm: restored, error } = loadRun();
    expect(error).toBeUndefined();
    expect(restored).not.toBeNull();
    const after = restored!.snapshot();

    expect(after.floor).toBe(before.floor);
    expect(after.currentRoomId).toBe(before.currentRoomId);
    expect(after.phase).toBe(before.phase);
    expect(after.gold).toBe(before.gold);
    expect(after.stats.roomsCleared).toBe(before.stats.roomsCleared);
    expect(restored!.party.members.map((m) => m.name)).toEqual(
      gsm.party.members.map((m) => m.name),
    );
    expect(restored!.party.members[0].effectiveAC()).toBe(gsm.party.members[0].effectiveAC());
    // Methods are live on the restored characters.
    restored!.party.longRestAll();
    expect(restored!.party.members.every((m) => m.hp === m.maxHP)).toBe(true);
  });

  test('enrichPartyTraits retrofits species traits onto a pre-trait save', async () => {
    const { enrichPartyTraits } = await import('../../src/game/progression/createParty');
    const gsm = await startedRun('enrich');
    // Simulate an old save: strip species traits + origin feats from every member.
    for (const m of gsm.party.members) {
      m.traits = m.traits.filter((t) => t.source !== 'species');
      m.feats = [];
    }
    expect(gsm.party.members.every((m) => !m.traits.some((t) => t.source === 'species'))).toBe(
      true,
    );

    await enrichPartyTraits(gsm.party, srdFinders);

    const dwarf = gsm.party.members.find((m) => m.race === 'Dwarf')!;
    expect(dwarf.traits.some((t) => t.name === 'Dwarven Resilience')).toBe(true);
    expect(dwarf.resistsDamageType('poison')).toBe(true);
    // The Soldier background feat is back too.
    expect(dwarf.feats).toContain('Savage Attacker');

    // Idempotent — a second pass changes nothing.
    const before = dwarf.traits.length;
    await enrichPartyTraits(gsm.party, srdFinders);
    expect(dwarf.traits.length).toBe(before);
  });

  test('does not save mid-combat', async () => {
    // Full dungeon: BFS from the entrance to the nearest combat room, walk there, stop in combat.
    const gsm = await startedRun('sc-full', true);
    let guard = 0;
    while (gsm.snapshot().phase === 'exploration' && guard++ < 30) {
      const moves = gsm.availableActions().filter((a) => a.type === 'move') as Array<{
        type: 'move';
        roomId: string;
      }>;
      const combatRoom =
        moves.find((m) => ['combat', 'elite', 'boss'].includes(gsm.map.rooms[m.roomId].kind)) ??
        moves.find((m) => !gsm.map.rooms[m.roomId].lock);
      // eslint-disable-next-line no-await-in-loop
      await gsm.execute(combatRoom ?? moves[0]);
      // Skip through any non-combat room we land on (leave whatever interactive phase it is).
      const LEAVES = [
        'leaveRest',
        'leaveShop',
        'leaveEvent',
        'leaveGod',
        'leaveShrine',
        'leaveForge',
        'leavePuzzle',
        'gateLeave',
        'tollLeave',
        'leaveAltar',
        'spoilsChoose',
      ];
      // eslint-disable-next-line no-await-in-loop
      while (
        !['exploration', 'combat', 'victory', 'game_over'].includes(gsm.snapshot().phase)
      ) {
        const leave = gsm.availableActions().find((a) => LEAVES.includes(a.type));
        if (!leave) break;
        // eslint-disable-next-line no-await-in-loop
        await gsm.execute(leave);
      }
    }
    expect(gsm.snapshot().phase).toBe('combat');
    expect(gsm.canSave()).toBe(false);
    expect(saveRun(gsm)).toBe(false);
    expect(hasSave()).toBe(false);
  });

  test('rejects a prototype-pollution blob and quarantines it', () => {
    // A raw string so the __proto__ key survives as an own property.
    store._map.set(
      'grimtable_save',
      '{"version":1,"seed":"x","nested":{"__proto__":{"polluted":true}}}',
    );
    const { gsm, error } = loadRun();
    expect(gsm).toBeNull();
    expect(error).toMatch(/unsafe/);
    expect(store._map.has('grimtable_save')).toBe(false);
    expect([...store._map.keys()].some((k) => k.startsWith('grimtable_save_corrupt_'))).toBe(true);
  });

  test('quarantines an unparseable blob', () => {
    store._map.set('grimtable_save', '{not json');
    const { gsm, error } = loadRun();
    expect(gsm).toBeNull();
    expect(error).toMatch(/parsed/);
    expect([...store._map.keys()].some((k) => k.startsWith('grimtable_save_corrupt_'))).toBe(true);
  });

  test('getSaveMeta returns a lightweight summary; deleteSave clears it', async () => {
    const gsm = await startedRun('meta');
    await advancePastEntrance(gsm);
    saveRun(gsm);
    const meta = getSaveMeta();
    expect(meta?.seed).toBe('meta');
    expect(meta?.party).toEqual(['Bram', 'Wren', 'Piety', 'Sable']);
    expect(meta?.floor).toBeGreaterThanOrEqual(1);
    deleteSave();
    expect(hasSave()).toBe(false);
    expect(getSaveMeta()).toBeNull();
  });
});
