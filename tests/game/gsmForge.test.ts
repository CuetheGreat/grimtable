import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { srdFsFetch } from '../helpers/srdFsFetch';
import { campNight, smithWork } from '../helpers/simRun';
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
import { PLACES, type Forge } from '../../src/game/rooms/forge';
import { TUNING } from '../../src/game/config/tuning';
import { MAGIC_ITEMS } from '../../src/game/loot/magicItems';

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

/** GSM whose entrance leads straight into a forced room of `kind`; Bram carries a +1 Weapon
 * (equipped) and a bagged Cloak of Protection. `ember` seeds the Emberstone balance. */
async function forgeFixture(seed: string, kind: string, ember = 20) {
  initializeRNG(seed);
  wireDiceToSeededRng();
  const party = await makeParty(seed);
  const bram = party.member('Bram')!;
  bram.addItem({ name: '+1 Weapon', slot: 'weapon', equipped: true, attackBonus: 1, damageBonus: 1 });
  bram.addItem({ name: 'Cloak of Protection', slot: 'accessory', equipped: false, acBonus: 1, savingThrowBonus: 1 });
  const map = generateDungeon(seed, SLICE_DUNGEON);
  const targetId = map.rooms[map.entranceId].exits[0];
  map.rooms[targetId].kind = kind as never;
  const gsm = new GameStateManager(party, map, seed);
  // @ts-expect-error — reach into the private balance for the test.
  gsm.emberstone = ember;
  return { gsm, party, map, targetId };
}

/** Put this on the anvil. */
function lay(gsm: GameStateManager, op: 'enhance' | 'reforge' | 'temper', itemName?: string) {
  const { works, heroes } = gsm.snapshot().puzzle!.forge!;
  const k = works.findIndex((w) => w.op === op && w.itemName === itemName);
  return gsm.execute({
    type: 'puzzleTry',
    pcName: heroes[0].name,
    act: `lay:${k}`,
    square: PLACES.anvil,
  });
}
/** The forge as it really is. */
// @ts-expect-error — private.
const stateOf = (gsm: GameStateManager): Forge => gsm.pendingPuzzle!.forge!.state;

describe('GameStateManager — forge rooms', () => {
  test('entering a forge sets the phase with a serializable menu', async () => {
    const { gsm, targetId } = await forgeFixture('forge-a', 'forge');
    await gsm.execute({ type: 'move', roomId: targetId });
    const snap = gsm.snapshot();
    expect(snap.phase).toBe('forge');
    expect(snap.forge).not.toBeNull();
    expect(JSON.parse(JSON.stringify(snap.forge))).toEqual(snap.forge);
    expect(snap.forge!.enhance.some((c) => c.itemName === '+1 Weapon')).toBe(true);
    expect(gsm.canSave()).toBe(true);
  });

  test('Enhance deducts Emberstone + gold and bumps the item; stays in the forge', async () => {
    const { gsm, party, targetId } = await forgeFixture('forge-enh', 'forge', 10);
    await gsm.execute({ type: 'move', roomId: targetId });
    const goldBefore = gsm.snapshot().gold;
    expect((await lay(gsm, 'enhance', '+1 Weapon')).ok).toBe(true);
    expect(party.member('Bram')!.equipmentAttackBonus()).toBe(1); // paid for, not done
    stateOf(gsm).shape = 3;
    await gsm.execute({ type: 'quench' });
    expect(gsm.snapshot().phase).toBe('forge');
    expect(gsm.snapshot().emberstone).toBe(10 - TUNING.FORGE.ENHANCE_EMBER[2]);
    expect(gsm.snapshot().gold).toBe(goldBefore - TUNING.FORGE.ENHANCE_GOLD[2]);
    expect(party.member('Bram')!.equipmentAttackBonus()).toBe(2);
  });

  test('Reforge swaps within rarity + slot, preserving equip state', async () => {
    const { gsm, party, targetId } = await forgeFixture('forge-ref', 'forge', 10);
    await gsm.execute({ type: 'move', roomId: targetId });
    expect((await lay(gsm, 'reforge', 'Cloak of Protection')).ok).toBe(true);
    stateOf(gsm).shape = 3;
    await gsm.execute({ type: 'quench' });
    expect(gsm.snapshot().emberstone).toBe(10 - TUNING.FORGE.REFORGE_EMBER);
    const bram = party.member('Bram')!;
    expect(bram.inventory.some((i) => i.name === 'Cloak of Protection')).toBe(false);
    // Reforged into some *other* uncommon cloak, keeping its unequipped state.
    const swapped = bram.inventory.find((i) => i.slot === 'cloak' && !i.equipped);
    expect(swapped).toBeDefined();
    const cat = MAGIC_ITEMS.find((m) => m.name === swapped!.name);
    expect(cat?.rarity).toBe('uncommon');
    expect(cat?.slot).toBe('cloak');
  });

  test('Temper adds the trait; long rest strips it; a second temper is refused', async () => {
    const { gsm, party, map, targetId } = await forgeFixture('forge-temp', 'forge', 10);
    await gsm.execute({ type: 'move', roomId: targetId });
    expect((await lay(gsm, 'temper')).ok).toBe(true);
    await smithWork(gsm);
    expect(party.members.every((m) => m.traits.some((t) => t.name === 'Tempered'))).toBe(true);
    expect(gsm.snapshot().forge!.temper.alreadyTempered).toBe(true);
    const again = await lay(gsm, 'temper');
    expect(again.ok).toBe(false);

    // Leave, walk to a rest room, long-rest — Tempered gone.
    await gsm.execute({ type: 'leaveForge' });
    const restId = Object.values(map.rooms).find((r) => r.kind === 'rest')?.id;
    if (restId) {
      map.rooms[gsm.snapshot().currentRoomId].exits = [restId];
      await gsm.execute({ type: 'move', roomId: restId });
      await campNight(gsm);
      expect(party.members.some((m) => m.traits.some((t) => t.name === 'Tempered'))).toBe(false);
    }
  });

  test('flaws and a masterwork go on the item, are written on it, and last through a save', async () => {
    const { gsm, party, targetId } = await forgeFixture('forge-flaw', 'forge', 10);
    await gsm.execute({ type: 'move', roomId: targetId });
    await lay(gsm, 'enhance', '+1 Weapon');
    Object.assign(stateOf(gsm), {
      shape: 5,
      flaws: [{ name: 'Heavy', bonus: { damageBonus: 2, attackBonus: -1 } }],
    });
    await gsm.execute({ type: 'quench' });
    const bram = party.member('Bram')!;
    expect([bram.equipmentAttackBonus(), bram.equipmentDamageBonus()]).toEqual([1, 5]);
    const back = GameStateManager.restore(JSON.parse(JSON.stringify(gsm.serialize())));
    const item = back.party.member('Bram')!.inventory.find((i) => i.name === '+2 Weapon')!;
    expect(item.forged).toEqual(['Masterwork (+1 damage)', 'Heavy (+2 damage, −1 to hit)']);
    // It never takes the same flaw twice.
    await lay(gsm, 'enhance', '+2 Weapon');
    expect(stateOf(gsm).store.map((x) => x.name).sort()).toEqual(['Thin', 'Wicked']);
  });

  test('giving up returns the Emberstone and not the gold, and work in hand is saved', async () => {
    const { gsm, party, targetId } = await forgeFixture('forge-quit', 'forge', 10);
    await gsm.execute({ type: 'move', roomId: targetId });
    const { gold } = party;
    await lay(gsm, 'enhance', '+1 Weapon');
    expect((await gsm.execute({ type: 'leaveForge' })).ok).toBe(false);
    const back = GameStateManager.restore(JSON.parse(JSON.stringify(gsm.serialize())));
    expect(back.snapshot().puzzle!.forge).toEqual(gsm.snapshot().puzzle!.forge);
    await back.execute({ type: 'quench' });
    expect(back.snapshot().emberstone).toBe(10);
    expect(back.party.gold).toBe(gold - TUNING.FORGE.ENHANCE_GOLD[2]);
    expect(back.party.member('Bram')!.equipmentAttackBonus()).toBe(1);
    expect((await back.execute({ type: 'leaveForge' })).ok).toBe(true);
  });

  test('left alone, the imp makes off with an Emberstone', async () => {
    const { gsm, targetId } = await forgeFixture('forge-imp', 'forge', 10);
    await gsm.execute({ type: 'move', roomId: targetId });
    await lay(gsm, 'temper');
    for (let i = 0; i < TUNING.FORGE.WAGER.IMP; i++) await gsm.execute({ type: 'passHeat' });
    expect(gsm.snapshot().emberstone).toBe(10 - TUNING.FORGE.TEMPER_EMBER - 1);
  });

  test('leaveForge returns to exploration', async () => {
    const { gsm, targetId } = await forgeFixture('forge-leave', 'forge');
    await gsm.execute({ type: 'move', roomId: targetId });
    await gsm.execute({ type: 'leaveForge' });
    expect(gsm.snapshot().phase).toBe('exploration');
  });

  test('serialize → restore round-trips emberstone / tempered / forgeOps', async () => {
    const { gsm, targetId } = await forgeFixture('forge-save', 'forge', 15);
    await gsm.execute({ type: 'move', roomId: targetId });
    await lay(gsm, 'temper');
    stateOf(gsm).shape = 3;
    await gsm.execute({ type: 'quench' });
    const save = gsm.serialize();
    expect(save.run.emberstone).toBe(15 - TUNING.FORGE.TEMPER_EMBER);
    expect(save.run.tempered).toBe(true);
    expect(save.run.forgeOps).toBe(1);

    const restored = GameStateManager.restore(save);
    expect(restored.snapshot().emberstone).toBe(15 - TUNING.FORGE.TEMPER_EMBER);
    expect(restored.snapshot().phase).toBe('forge');
    expect(restored.snapshot().forge!.temper.alreadyTempered).toBe(true);
  });
});

describe('GameStateManager — Emberstone faucets', () => {
  test('an elite kill grants EMBER_PER_ELITE, a boss grants EMBER_PER_BOSS', async () => {
    for (const [kind, yield_] of [
      ['elite', TUNING.FORGE.EMBER_PER_ELITE],
      ['boss', TUNING.FORGE.EMBER_PER_BOSS],
    ] as const) {
      const { gsm, targetId } = await forgeFixture(`faucet-${kind}`, kind, 0);
      await gsm.execute({ type: 'move', roomId: targetId });
      // Auto-resolve whatever combat spun up.
      let guard = 0;
      while (gsm.snapshot().phase === 'combat' && guard++ < 20) {
        await gsm.execute({ type: 'resolveCombat' });
      }
      if (gsm.snapshot().phase !== 'game_over') {
        expect(gsm.snapshot().emberstone).toBe(yield_);
      }
    }
  });

  test('a hoard treasure room grants EMBER_PER_HOARD', async () => {
    const { gsm, map, targetId } = await forgeFixture('faucet-hoard', 'treasure', 0);
    map.rooms[targetId].hoard = true;
    const res = await gsm.execute({ type: 'move', roomId: targetId });
    expect((res.notes ?? []).some((n) => /hoard/i.test(n))).toBe(true);
    const { loot, heroes } = gsm.snapshot().puzzle!.hoard!;
    const { square } = loot.find((l) => l.kind === 'embers')!;
    await gsm.execute({ type: 'puzzleTry', pcName: heroes[0].name, act: 'take', square });
    expect(gsm.snapshot().emberstone).toBe(TUNING.FORGE.EMBER_PER_HOARD);
  });
});
