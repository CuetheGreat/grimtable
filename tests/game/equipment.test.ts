import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { installSrdShims, removeSrdShims, makeParty } from '../helpers/simRun';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { SLICE_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import { MAGIC_ITEMS } from '../../src/game/loot/magicItems';
import { awardItem, magicItemToInventoryFields } from '../../src/game/loot/generate';
import {
  equipChanges,
  equipGear,
  gearSlot,
  giveGear,
  partyAttunedCount,
  settleGear,
  unequipGear,
} from '../../src/game/loot/equipment';
import { resolveWeapons } from '../../src/game/combat/weapons';
import { SLOT_CAPS, type Character } from '../../src/engine/character';

beforeAll(installSrdShims);
afterAll(removeSrdShims);

const item = (name: string) => MAGIC_ITEMS.find((m) => m.name === name)!;
const carry = (pc: Character, name: string) =>
  pc.addItem({ name, ...magicItemToInventoryFields(item(name)) });
const worn = (pc: Character) => pc.inventory.filter((i) => i.equipped).map((i) => i.name);

async function run() {
  const party = await makeParty('gear');
  const map = generateDungeon('gear', SLICE_DUNGEON);
  const gsm = new GameStateManager(party, map, 'gear');
  const [bram, sable, wren, piety] = party.members; // Fighter, Rogue, Wizard, Cleric
  return { gsm, party, bram, sable, wren, piety };
}

describe('starting kit', () => {
  test('one weapon in hand, one ranged ready, nothing else marked as worn', async () => {
    const { bram, sable } = await run();
    expect(worn(bram)).toEqual(['Chain Mail', 'Greatsword', 'Shortbow']);
    expect(worn(sable)).toEqual(['Leather Armor', 'Shortsword', 'Shortbow']);
  });

  test('armor chosen outside the kit is carried, and is the armor worn', async () => {
    const { piety } = await run(); // Scale Mail picked; the kit holds a Chain Shirt and a Shield
    expect(worn(piety)).toEqual(expect.arrayContaining(['Scale Mail', 'Shield']));
    expect(worn(piety)).not.toContain('Chain Shirt');
  });

  test('every wearable magic item has a capped slot', () => {
    for (const m of MAGIC_ITEMS) if (m.slot) expect(SLOT_CAPS[m.slot]).toBeGreaterThan(0);
    expect(item('Winged Boots').slot).toBe('boots');
    expect(item('Ring of Protection').slot).toBe('ring');
  });
});

describe('armor and AC', () => {
  test('armor and shield change AC when they come off and go back on', async () => {
    const { bram, piety } = await run();
    const dex = bram.abilityModifier('dex');
    const [armored, warded] = [bram.effectiveAC(), piety.effectiveAC()];
    unequipGear(bram, 'Chain Mail');
    expect(bram.effectiveAC()).toBe(armored - 16 + 10 + dex);
    equipGear(bram, 'Chain Mail');
    expect(bram.effectiveAC()).toBe(armored);
    unequipGear(piety, 'Shield');
    expect(piety.effectiveAC()).toBe(warded - 2);
  });

  test('+N armor adds to the armor under it', async () => {
    const { bram } = await run();
    const before = bram.effectiveAC();
    carry(bram, '+1 Armor');
    expect(equipGear(bram, '+1 Armor')).toEqual([]);
    expect(bram.effectiveAC()).toBe(before + 1);
    expect(worn(bram)).toContain('Chain Mail');
  });

  test('Bracers of Defense do nothing over armor', async () => {
    const { bram, wren } = await run();
    for (const [pc, gain] of [
      [bram, 0],
      [wren, 2],
    ] as const) {
      const before = pc.effectiveAC();
      carry(pc, 'Bracers of Defense');
      equipGear(pc, 'Bracers of Defense');
      expect(pc.effectiveAC()).toBe(before + gain);
      pc.inventory.find((i) => i.name === 'Bracers of Defense')!.equipped = false;
    }
  });
});

describe('weapons', () => {
  test('combat uses the weapon in hand, and fists when there is none', async () => {
    const { bram } = await run();
    expect(equipGear(bram, 'Flail')).toEqual(['Greatsword']);
    expect(resolveWeapons(bram).melee.stats.name).toBe('Flail');
    unequipGear(bram, 'Flail');
    unequipGear(bram, 'Shortbow');
    expect(resolveWeapons(bram).melee.stats.name).toBe('Unarmed Strike');
  });

  test('a two-handed weapon and a shield displace each other', async () => {
    const { bram } = await run();
    unequipGear(bram, 'Shortbow');
    bram.addItem({ name: 'Shield', slot: 'shield' });
    const before = bram.effectiveAC();
    expect(equipChanges(bram, 'Shield')).toEqual({
      changes: ['Unarmed Strike 1d2', 'AC +2'],
      off: ['Greatsword'],
    });
    expect(bram.effectiveAC()).toBe(before); // previewing changes nothing
    equipGear(bram, 'Shield');
    expect(equipGear(bram, 'Greatsword')).toEqual(['Shield']);
    expect(bram.effectiveAC()).toBe(before);
  });
});

describe('attunement', () => {
  test('the party holds three; a fourth is refused, a swap in the same slot is not', async () => {
    const { gsm, party, bram, wren } = await run();
    for (const n of [
      'Cloak of Protection',
      'Ring of Protection',
      'Amulet of Health',
      'Winged Boots',
      'Cloak of Displacement',
    ])
      carry(wren, n);
    for (const n of ['Cloak of Protection', 'Ring of Protection', 'Amulet of Health'])
      expect((await gsm.execute({ type: 'equipItem', pcName: 'Wren', itemName: n })).ok).toBe(true);
    const fourth = { type: 'equipItem', pcName: 'Wren', itemName: 'Winged Boots' } as const;
    expect((await gsm.execute(fourth)).error).toMatch(/attuned to 3/);
    expect(gsm.availableActions()).not.toContainEqual(fourth);
    const swap = { ...fourth, itemName: 'Cloak of Displacement' };
    expect((await gsm.execute(swap)).notes![0]).toMatch(/Cloak of Protection went back/);
    expect(partyAttunedCount(party)).toBe(3);
    // The cap is the party's, not the wearer's.
    giveGear(wren, bram, 'Winged Boots');
    expect((await gsm.execute({ ...fourth, pcName: 'Bram' })).ok).toBe(false);
  });
});

describe('actions', () => {
  test('gear is locked in combat and other rooms, open between rooms', async () => {
    const { gsm } = await run();
    const off = { type: 'unequipItem', pcName: 'Bram', itemName: 'Greatsword' } as const;
    expect(gsm.availableActions()).toContainEqual(off);
    (gsm as unknown as { phase: string }).phase = 'shop';
    expect(gsm.availableActions()).not.toContainEqual(off);
    expect((await gsm.execute(off)).ok).toBe(false);
  });

  test('giving a worn item takes it off first; the dead can only be given from', async () => {
    const { gsm, bram, piety } = await run();
    const ac = piety.effectiveAC();
    const give = { type: 'giveItem', pcName: 'Piety', itemName: 'Shield', toName: 'Bram' } as const;
    expect((await gsm.execute(give)).ok).toBe(true);
    expect(piety.effectiveAC()).toBe(ac - 2);
    expect(bram.inventory.find((i) => i.name === 'Shield')?.equipped).toBe(false);
    bram.hp = 0;
    bram.deathSaveFailures = 3;
    expect(bram.isDead()).toBe(true);
    expect((await gsm.execute({ ...give, itemName: 'Mace' })).ok).toBe(false);
    expect((await gsm.execute({ ...give, pcName: 'Bram', toName: 'Piety' })).ok).toBe(true);
  });
});

describe('loot', () => {
  test('goes on whoever has room; waits in a pack once nobody does', async () => {
    const { party } = await run();
    const cloaks = party.members.map(() => awardItem(party, item('Cloak of the Diplomat')));
    expect(new Set(cloaks.map((c) => c.recipient)).size).toBe(4);
    expect(cloaks.every((c) => c.equipped)).toBe(true);
    expect(awardItem(party, item('Cloak of Protection')).equipped).toBe(false);
  });
});

describe('older saves', () => {
  test('trinkets move to their slots still worn, and AC does not change', async () => {
    const { bram, party } = await run();
    // As an old save has it: +1 Armor pushed Chain Mail off, everything worn is an 'accessory'.
    const mail = bram.inventory.find((i) => i.name === 'Chain Mail')!;
    mail.equipped = false;
    bram.addItem({ name: '+1 Armor', slot: 'armor', acBonus: 1, equipped: true });
    bram.inventory.push({
      name: 'Ring of Protection',
      slot: 'accessory',
      acBonus: 1,
      equipped: true,
    });
    const ac = bram.effectiveAC();
    settleGear(bram);
    expect(bram.effectiveAC()).toBe(ac);
    expect(mail.equipped).toBe(true);
    const ring = bram.inventory.find((i) => i.name === 'Ring of Protection')!;
    expect([gearSlot(ring), ring.equipped, partyAttunedCount(party)]).toEqual(['ring', true, 1]);
    // Settled gear stays put, including armor taken off on purpose.
    unequipGear(bram, 'Chain Mail');
    const settled = JSON.stringify(bram);
    settleGear(bram);
    expect(JSON.stringify(bram)).toBe(settled);
  });
});
