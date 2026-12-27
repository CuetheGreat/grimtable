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
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import { SPOTS, STALLS, watched, type Market, type MarketAct } from '../../src/game/rooms/market';
import { equipGear } from '../../src/game/loot/equipment';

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
  { name: 'Piety', species: 'Halfling', class: 'Cleric', background: 'Acolyte', skillProficiencies: ['Insight', 'Religion'], abilityScoreIncrease: { wis: 2, cha: 1 }, armor: 'Scale Mail', shield: true, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
  { name: 'Sable', species: 'Elf', class: 'Rogue', background: 'Criminal', skillProficiencies: ['Stealth', 'Acrobatics', 'Perception', 'Deception'], abilityScoreIncrease: { dex: 2, con: 1 }, classEquipmentChoice: 'A', backgroundEquipmentChoice: 'A' },
];

async function makeParty(seed: string) {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 2000 });
}

/** A well-off party in a market. Bram wears a +1 Armor and has a spare +1 Weapon in the pack. */
async function atMarket(seed: string) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const party = await makeParty(seed);
  const bram = party.member('Bram')!;
  bram.addItem({ name: '+1 Armor', slot: 'armor', equipped: false, acBonus: 1 });
  equipGear(bram, '+1 Armor');
  bram.addItem({ name: '+1 Weapon', slot: 'weapon', equipped: false, attackBonus: 1, damageBonus: 1 });
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = 'shop';
  const gsm = new GameStateManager(party, map, seed);
  await gsm.execute({ type: 'move', roomId: targetId });
  return { gsm, party, bram };
}
const view = (gsm: GameStateManager) => gsm.snapshot().puzzle!.market!;
/** The market as it really is. */
// @ts-expect-error — private.
const stateOf = (gsm: GameStateManager): Market => gsm.pendingPuzzle!.market!.state;
const go = (gsm: GameStateManager, pcName: string, act: MarketAct, square: number) =>
  gsm.execute({ type: 'puzzleTry', pcName, act, square });
const find = (gsm: GameStateManager, name: string) =>
  view(gsm).goods.findIndex((g) => g.name === name);
const copy = (gsm: GameStateManager) => JSON.parse(JSON.stringify(gsm.serialize()));

describe('GameStateManager — the Goblin Market', () => {
  test('the counter buys and sells, and what is worn comes off properly', async () => {
    const { gsm, party, bram } = await atMarket('market-counter');
    const [first] = view(gsm).stock;
    const had = party.gold;
    await go(gsm, 'Wren', 'buy:0', SPOTS.shelf);
    expect(party.gold).toBe(had - first.price);
    expect(view(gsm).stock).not.toContainEqual(first);
    expect(party.members.some((m) => m.inventory.some((i) => i.name === first.item.name))).toBe(true);

    const [gold, ac, { purse }] = [party.gold, bram.effectiveAC(), view(gsm)];
    await go(gsm, 'Bram', `sell:${find(gsm, '+1 Armor')}`, SPOTS.scales);
    expect(party.gold).toBe(gold + purse); // it is rare, and half of that is more than they have
    expect(bram.effectiveAC()).toBe(ac - 1);
    expect(bram.inventory.some((i) => i.name === '+1 Armor')).toBe(false);
    expect(view(gsm).goods.some((g) => g.name === '+1 Armor')).toBe(false);
  });

  test('a trade takes the old thing, hands over the new, and pays the rest', async () => {
    const { gsm, party, bram } = await atMarket('market-trade');
    Object.assign(stateOf(gsm).wares[0], { wants: 'weapon', price: 340 });
    const { name } = view(gsm).wares[0].item;
    const had = party.gold;
    const res = await go(gsm, 'Bram', `trade:${find(gsm, '+1 Weapon')}`, STALLS[0]);
    expect(res.ok).toBe(true);
    expect(party.gold).toBe(had - 40);
    expect(bram.inventory.some((i) => i.name === '+1 Weapon')).toBe(false);
    expect(party.members.some((m) => m.inventory.some((i) => i.name === name))).toBe(true);
    expect(view(gsm).wares[0].gone).toBe('party');
  });

  test('getting caught puts a price on them, and costs no gold', async () => {
    for (let k = 0; k < 40; k++) {
      const { gsm, party } = await atMarket(`market-thief-${k}`);
      const had = party.gold;
      const stall = [0, 1, 2].find((s) => s !== watched(view(gsm)))!;
      const res = await go(gsm, 'Piety', 'steal', STALLS[stall]);
      expect(res.ok).toBe(true);
      expect(party.gold).toBe(had);
      if (view(gsm).last!.roll!.success) continue;
      expect(gsm.snapshot().marks).toMatchObject([{ kind: 'wanted' }]);
      expect(res.notes!.join(' ')).toMatch(/price on your heads/);
      expect((await gsm.execute({ type: 'passBell' })).ok).toBe(false);
      expect((await gsm.execute({ type: 'leaveShop' })).ok).toBe(true);
      expect(gsm.snapshot().phase).toBe('exploration');
      return;
    }
    throw new Error('nobody was ever caught');
  });

  test('it is saved as it stood, and a save from before there were stalls gets them', async () => {
    const { gsm } = await atMarket('market-save');
    await go(gsm, 'Wren', 'haggle', STALLS[0]);
    await gsm.execute({ type: 'passBell' });
    const back = GameStateManager.restore(copy(gsm));
    expect(view(back)).toEqual(view(gsm));
    const old = copy(gsm);
    delete old.run.market;
    const opened = view(GameStateManager.restore(old));
    expect(opened.stock).toEqual(view(gsm).stock);
    expect([opened.bells, opened.wares.length]).toEqual([4, 3]);
  });
});
