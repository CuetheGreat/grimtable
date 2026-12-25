/** Cross-run heirlooms, the Burden ladder and the pick-one-of-three after an elite. */
import { describe, test, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { installSrdShims, makeParty, removeSrdShims } from '../helpers/simRun';
import { disableSeededDice, enableSeededDice } from '../helpers/seededDice';
import {
  HEIRLOOMS,
  applyHeirloomPicks,
  applyHeirlooms,
  buyHeirloom,
  heirloomOptions,
  heirloomUnlocked,
  toggleCarried,
} from '../../src/game/meta/heirlooms';
import {
  __setMetaStore,
  awardRunRewards,
  loadMeta,
  type MetaState,
} from '../../src/game/meta/metaStore';
import { resolveWeapons } from '../../src/game/combat/weapons';
import { featureState } from '../../src/game/progression/classFeatures';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager, type RunOptions } from '../../src/game/state/GameStateManager';
import { __setSaveStore, loadRun, saveRun } from '../../src/game/save/saveSystem';

beforeAll(() => {
  installSrdShims();
  __setMetaStore(null);
});
afterAll(() => {
  removeSrdShims();
  __setSaveStore(null);
});
afterEach(() => disableSeededDice());

const meta = (over: Partial<MetaState> = {}): MetaState => ({ ...loadMeta(), ...over });
const byId = (id: string) => HEIRLOOMS.find((h) => h.id === id)!;

describe('unlocking and packing', () => {
  test('fifteen heirlooms, unique, all locked for a new player', () => {
    expect(new Set(HEIRLOOMS.map((h) => h.id)).size).toBe(15);
    expect(HEIRLOOMS.filter((h) => heirloomUnlocked(meta(), h))).toEqual([]);
  });

  test('deeds unlock some, Echoes buy others, and neither route opens the wrong kind', () => {
    expect(heirloomUnlocked(meta({ bestFloor: 5 }), byId('vanguards-stride'))).toBe(true);
    const rich = meta({ currency: 200 });
    const bought = buyHeirloom(rich, 'fate-token');
    expect(bought.currency).toBe(0);
    expect(heirloomUnlocked(bought, byId('fate-token'))).toBe(true);
    expect(buyHeirloom(rich, 'vanguards-stride')).toBe(rich);
    expect(buyHeirloom(meta({ currency: 199 }), 'fate-token').heirlooms).toEqual([]);
  });

  test('only three fit, and a locked one never does', () => {
    let m = meta({ bestFloor: 10, runsCompleted: 5 });
    expect(toggleCarried(m, 'fate-token').carried).toEqual([]);
    for (const id of ['vanguards-stride', 'opening-gambit', 'heirloom-potion', 'arcane-battery']) {
      m = toggleCarried(m, id);
    }
    expect(m.carried).toEqual(['vanguards-stride', 'opening-gambit', 'heirloom-potion']);
    expect(toggleCarried(m, 'opening-gambit').carried).toHaveLength(2);
  });

  test('a win at the top of the Burden ladder opens the next rung and pays more', () => {
    const run = { floorsCleared: 14, won: true, level: 17 };
    const first = awardRunRewards(meta(), run);
    expect(first.state).toMatchObject({ maxBurden: 1, bestBurdenWon: 0 });
    const second = awardRunRewards(first.state, { ...run, burden: 1, elitesSlain: 2 });
    expect(second.state).toMatchObject({ maxBurden: 2, bestBurdenWon: 1, elitesSlain: 2 });
    expect(second.earned).toBeGreaterThan(first.earned);
    expect(awardRunRewards(meta(), { ...run, won: false }).state.maxBurden).toBe(0);
  });
});

describe('what they do to a party', () => {
  test('start-of-run effects land once', async () => {
    const party = await makeParty('heirloom');
    const before = party.members.flatMap((m) => m.inventory).length;
    applyHeirlooms(
      party,
      ['heirloom-potion', 'second-wind-reserve', 'mercenary-contract'],
      'heirloom',
    );
    expect(party.members.flatMap((m) => m.inventory)).toHaveLength(before + 2);
    expect(party.members.every((m) => m.tempHP >= 1)).toBe(true);
  });

  test('every option a picker offers actually changes the adventurer', async () => {
    for (const id of ['cross-class', 'expanded-armory', 'veterans-background'] as const) {
      const sample = (await makeParty('picks')).members[0];
      for (const { value } of heirloomOptions(id, sample)) {
        const party = await makeParty('picks');
        const pc = party.members[0];
        const was = JSON.stringify(pc.toJSON());
        applyHeirloomPicks(party, { [id]: { pc: pc.name, option: value } });
        expect(JSON.stringify(pc.toJSON()), value).not.toBe(was);
        if (value.startsWith('style:')) {
          expect(featureState(pc).fightingStyle).toBe(value.slice(6));
        }
        if (id === 'expanded-armory') {
          const { melee, ranged } = resolveWeapons(pc);
          const names = [melee.stats.name, ranged?.stats.name];
          expect(names.some((n) => n && value.startsWith(n)), value).toBe(true);
        }
      }
    }
  });
});

describe('elite spoils', () => {
  /** A run one step from an elite it cannot lose to. */
  async function atElite(opts?: RunOptions) {
    enableSeededDice('spoils');
    const party = await makeParty('spoils');
    for (const m of party.members) m.hp = m.maxHP = 500;
    const map = generateDungeon('spoils', SLICE_DUNGEON);
    const next = map.rooms[map.entranceId].exits[0];
    map.rooms[next].kind = 'elite';
    delete map.rooms[next].lock;
    const gsm = new GameStateManager(party, map, 'spoils', opts);
    await gsm.execute({ type: 'move', roomId: next });
    for (let i = 0; i < 40 && gsm.snapshot().phase === 'combat'; i++) {
      await gsm.execute({ type: 'resolveCombat' });
    }
    return gsm;
  }

  test('an elite offers two items or a purse, and one is taken', async () => {
    const gsm = await atElite();
    expect(gsm.snapshot().phase).toBe('spoils');
    expect(gsm.snapshot().spoils!.map((s) => s.kind)).toEqual(['item', 'item', 'purse']);
    // The first is always worth wearing.
    expect(gsm.snapshot().spoils![0]).not.toMatchObject({ item: { rarity: 'common' } });
    expect(gsm.snapshot().stats.elitesDefeated).toBe(1);
    expect((await gsm.execute({ type: 'fateReroll' })).ok).toBe(false);
    const gold = gsm.snapshot().gold;
    await gsm.execute({ type: 'spoilsChoose', index: 2 });
    expect(gsm.snapshot().gold).toBeGreaterThan(gold);
    expect(gsm.snapshot().phase).toBe('exploration');
  });

  test('the offer, the Burden and a spent Fate Token survive a reload', async () => {
    const m = new Map<string, string>();
    __setSaveStore({
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
      key: (i) => [...m.keys()][i] ?? null,
      length: 0,
    });
    const gsm = await atElite({ burden: 2, heirlooms: ['fate-token'] });
    const first = gsm.snapshot().spoils;
    expect((await gsm.execute({ type: 'fateReroll' })).ok).toBe(true);
    const offer = gsm.snapshot().spoils;
    expect(offer).not.toEqual(first);
    saveRun(gsm);
    const back = loadRun().gsm!.snapshot();
    expect(back).toMatchObject({ phase: 'spoils', burden: 2, canReroll: false });
    expect(back.spoils).toEqual(JSON.parse(JSON.stringify(offer)));
  });
});
