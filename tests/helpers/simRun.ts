/**
 * Shared full-run driver for the playthrough harnesses. Drives GameStateManager to a terminal
 * state with a naive "walk toward the boss, fight everything, rest only when badly hurt" policy
 * and returns an aggregate {@link RunResult}. Deliberately *not* smart — the balance targets in
 * `src/game/config/tuning.ts` assume this floor of play.
 *
 *   - tests/playthrough.manual.test.ts  — 3 named seeds, prints a floor-by-floor trace
 *   - tests/playthrough.sim.test.ts     — 72 seeds, aggregates win rate / level / income
 *
 * @module tests/helpers/simRun
 */
import { srdFsFetch } from './srdFsFetch';
import { __setSrdFetch } from '../../src/data/srdSource';
import { __setMonsterFetch } from '../../src/data/monsterSource';
import { srdFinders } from '../../src/data/srdFinders';
import { enableSeededDice } from './seededDice';
import { rollAndAssignAbilityScores } from '../../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../src/game/progression/createParty';
import { generateDungeon } from '../../src/game/dungeon/generator';
import { DEFAULT_DUNGEON } from '../../src/game/dungeon/config';
import { GameStateManager } from '../../src/game/state/GameStateManager';
import { FIRES, PLACES, placeOf, type CampAct } from '../../src/game/rooms/camp';
import { forgePlace, isDone, type ForgeAct } from '../../src/game/rooms/forge';
import { SPOTS, STALLS, isOpen, type MarketAct } from '../../src/game/rooms/market';
import { drawOdds } from '../../src/game/rooms/hoard';
import type { Party } from '../../src/game/party/Party';

/** Install the filesystem SRD/monster fetch shims (call in `beforeAll`, undo in `afterAll`). */
export function installSrdShims(): void {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
}
export function removeSrdShims(): void {
  __setSrdFetch(null);
  __setMonsterFetch(null);
}

export const CHOICES: PartyMemberChoice[] = [
  {
    name: 'Bram',
    species: 'Dwarf',
    class: 'Fighter',
    background: 'Soldier',
    skillProficiencies: ['Athletics', 'Perception'],
    abilityScoreIncrease: { str: 2, con: 1 },
    armor: 'Chain Mail',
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
    armor: 'Leather Armor',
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

export async function makeParty(seed: string): Promise<Party> {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 25 });
}

/** Sleep in a rest room as a sensible player would: a different hero up each watch, one fetching wood
 * at dusk, and the fire set by what they make out. Returns what was said; it may end in a fight. */
export async function campNight(gsm: GameStateManager): Promise<string[]> {
  const said: string[] = [];
  const camp = () => gsm.snapshot().puzzle!.camp!;
  while (gsm.snapshot().phase === 'rest') {
    const { watch } = camp();
    for (const act of watch ? (['watch'] as const) : (['watch', 'gather'] as const)) {
      const [best] = camp()
        .heroes.filter((h) => !h.down && !h.busy && h.slept === watch)
        .sort((a, b) => b.odds[act] - a.odds[act]);
      if (best)
        await gsm.execute({ type: 'puzzleTry', pcName: best.name, act, square: PLACES[act] });
    }
    const { kin, logs, heroes } = camp();
    const fire: CampAct = FIRES[Math.min(logs, kin === 'beasts' ? 2 : kin ? 0 : 1)];
    const up = heroes.find((h) => !h.down);
    if (up)
      await gsm.execute({ type: 'puzzleTry', pcName: up.name, act: fire, square: placeOf(fire) });
    said.push(...((await gsm.execute({ type: 'passWatch' })).notes ?? []));
  }
  return said;
}

/** Finish what is on the anvil and no more, as a careful player would. */
export async function smithWork(gsm: GameStateManager): Promise<string[]> {
  const forge = () => gsm.snapshot().puzzle!.forge!;
  const best = (act: 'strike' | 'bellows' | 'chase', resting = false) =>
    forge()
      .heroes.filter((h) => !h.down && (resting || !h.busy))
      .sort((a, b) => b.odds[act] - a.odds[act])[0]?.name;
  const go = (pcName: string, act: ForgeAct) =>
    gsm.execute({ type: 'puzzleTry', pcName, act, square: forgePlace(forge(), act) });
  const smith = best('strike', true);
  for (let heats = 0; !isDone(forge()); heats++) {
    if (heats > 60) throw new Error(`the forge never finishes: ${JSON.stringify(forge())}`);
    if (forge().imp === 1 && best('chase')) await go(best('chase'), 'chase');
    if (forge().heat < 2 && best('bellows') && best('strike') === smith)
      await go(forge().heroes.find((h) => !h.down && !h.busy && h.name !== smith)?.name ?? smith, 'bellows');
    const up = best('strike');
    if (up && forge().heat > 1 && (up === smith || forge().heroes.every((h) => h.name !== smith || h.down)))
      await go(up, 'strike');
    if (!isDone(forge())) await gsm.execute({ type: 'passHeat' });
  }
  return (await gsm.execute({ type: 'quench' })).notes ?? [];
}

/** Shop as a sensible player would: swap or sell every spare, haggle for whatever is within reach at
 * the stalls, then spend what is left at the counter. Never steals. */
export async function goShopping(gsm: GameStateManager): Promise<void> {
  const v = () => gsm.snapshot().puzzle!.market!;
  const go = async (pcName: string, act: MarketAct, square: number) =>
    (await gsm.execute({ type: 'puzzleTry', pcName, act, square })).ok;
  const idle = () => v().heroes.filter((h) => !h.down && !h.busy);
  const anyone = v().heroes.find((h) => !h.down)!.name;
  const spare = () => v().goods.findIndex((g) => !g.worn && g.kind && g.kind !== 'potion');
  while (isOpen(v())) {
    for (const [k, stall] of STALLS.entries())
      for (const [j, g] of v().goods.entries())
        if (!g.worn && idle()[0] && v().wares[k]?.wants === g.kind)
          if (await go(idle()[0].name, `trade:${j}`, stall)) break;
    for (let k = spare(); k >= 0 && v().purse > 0; k = spare())
      await go(anyone, `sell:${k}`, SPOTS.scales);
    for (const [k, stall] of STALLS.entries()) {
      const ware = v().wares[k];
      if (!ware || ware.gone || ware.price * 0.75 > v().gold) continue;
      const [talker] = idle().sort((a, b) => b.odds.haggle - a.odds.haggle);
      if (talker && !ware.haggled) await go(talker.name, 'haggle', stall);
      if (idle()[0]) await go(idle()[0].name, 'take', stall);
    }
    await gsm.execute({ type: 'passBell' });
  }
  for (let k = 0; k < v().stock.length; ) if (!(await go(anyone, `buy:${k}`, SPOTS.shelf))) k++;
}

export function partyLine(p: Party): string {
  return p.members
    .map((m) => {
      const hp = m.isDead() ? 'DEAD' : `${Math.max(0, m.hp)}/${m.maxHP}`;
      return `${m.name} L${m.level} ${hp}`;
    })
    .join('  ');
}

export interface RunResult {
  seed: string;
  outcome: 'victory' | 'game_over';
  /**
   * True when a fight never reached a terminal state — the auto-player oscillated and the driver
   * abandoned it after the retry cap. Not a real death: the balance guard asserts this stays
   * `false` for every seed, and stalled runs are kept out of the TPK-floor tally.
   */
  stalled: boolean;
  /** Floor reached at the terminal state. */
  floor: number;
  fights: number;
  roomsCleared: number;
  /** Scaled lifetime XP (`stats.xpEarned`) — cosmetic. */
  xpEarned: number;
  /** `partyLevel()` at the terminal state. */
  maxLevel: number;
  /** Members not `isDead()` (includes stabilized-at-0). */
  survivors: number;
  /** Members alive AND `hp > 0` — a combat-swinginess signal. */
  fullHpSurvivors: number;
  /** Final `snapshot().blessings.length`. */
  blessings: number;
  /** Final `snapshot().favor` (remaining, after Blessing spends). */
  favor: number;
  /** Final `snapshot().emberstone`. */
  emberstone: number;
}

/* eslint-disable no-console */

/**
 * Play one full run. With `opts.trace` the floor-by-floor trace is printed (the `.manual`
 * harness); otherwise it runs silently and only the returned {@link RunResult} matters.
 */
export async function playFullRun(seed: string, opts: { trace?: boolean } = {}): Promise<RunResult> {
  const trace = opts.trace ?? false;
  enableSeededDice(seed); // the sim opts into deterministic dice — see tests/helpers/seededDice.ts

  const party = await makeParty(seed);
  const map = generateDungeon(seed, DEFAULT_DUNGEON);
  const gsm = new GameStateManager(party, map, seed);

  if (trace) {
    console.log(`\n=== FULL RUN  seed="${seed}"  (${map.floors.length} floors) ===`);
    console.log(`start: ${partyLine(party)}`);
  }

  let lastFloor = 1;
  let fights = 0;
  let guard = 0;
  let stalled = false;

  while (guard++ < 2000) {
    const snap = gsm.snapshot();
    if (snap.phase === 'victory' || snap.phase === 'game_over') break;

    if (trace && snap.floor !== lastFloor) {
      lastFloor = snap.floor;
      console.log(`\n-- floor ${snap.floor} --  ${partyLine(party)}`);
    }

    if (snap.phase === 'combat') {
      fights++;
      const enc = snap.pendingEncounter;
      const before = party.members.map((m) => Math.max(0, m.hp));
      // A fight that runToEnd() can't resolve (auto-player stalemate) is retried a bounded number
      // of times, then abandoned rather than spinning the driver's whole guard budget. This is a
      // distinct `stalled` outcome — not a death — so the balance guard can fail loudly on it
      // instead of it quietly depressing the win rate.
      let combatTries = 0;
      while (gsm.snapshot().phase === 'combat' && combatTries++ < 30) {
        await gsm.execute({ type: 'resolveCombat' });
      }
      if (gsm.snapshot().phase === 'combat') {
        stalled = true;
        break;
      }
      const after = party.members.map((m) => Math.max(0, m.hp));
      const dmg = before.map((b, i) => b - after[i]);
      if (trace) {
        console.log(
          `  fight #${fights} [${enc?.achievedDifficulty}] vs ${enc?.monsters.map((m) => m.name).join(', ')}` +
            `  -> ${gsm.snapshot().phase === 'game_over' ? 'TPK' : 'win'}  dmg taken: ${dmg.join('/')}`,
        );
      }
    } else if (snap.phase === 'rest') {
      const hurt = party.members.some((m) => m.hp < m.maxHP * 0.6);
      if (hurt) await campNight(gsm);
      else await gsm.execute({ type: 'leaveRest' });
      if (trace && hurt) console.log('  long rest');
    } else if (snap.phase === 'shop') {
      await goShopping(gsm);
      await gsm.execute({ type: 'leaveShop' });
    } else if (snap.phase === 'event') {
      await gsm.execute({ type: 'leaveEvent' });
    } else if (snap.phase === 'god') {
      const acts = gsm.availableActions();
      // Interactive Divine Trial: the naive player lets it auto-resolve, then takes a blessing.
      const resolve = acts.find((a) => a.type === 'godResolveTrial');
      const choose = acts.find((a) => a.type === 'godChoose');
      const favor = acts.find((a) => a.type === 'godTakeFavor');
      await gsm.execute(resolve ?? choose ?? favor ?? { type: 'leaveGod' });
    } else if (snap.phase === 'shrine') {
      await gsm.execute({ type: 'shrineChoose', choice: 'mend' });
    } else if (snap.phase === 'forge') {
      const lay = gsm.availableActions().find((a) => a.type === 'puzzleTry');
      await gsm.execute(lay ?? { type: 'leaveForge' });
      if (lay) await smithWork(gsm);
    } else if (snap.phase === 'puzzle') {
      const pz = snap.puzzle!;
      if (pz.stage === 'riddle') {
        await gsm.execute({ type: 'puzzleAnswer', index: 0 });
      } else if (pz.hoard && pz.stage === 'board') {
        // Lifts the quietest thing in plain sight while the bag looks kind, and never the prize.
        const { loot, noise, stirs, free, heroes } = pz.hoard;
        const [next] = loot
          .filter((l) => l.what && l.kind !== 'prize')
          .sort((a, b) => a.noise - b.noise);
        const thief = heroes
          .filter((h) => !h.down && !h.holding)
          .sort((a, b) => b.odds.take - a.odds.take)[0];
        const risky = !free && (stirs > 0 || drawOdds(noise + (next?.noise ?? 0)) > 35);
        await gsm.execute(
          next && thief && !risky
            ? { type: 'puzzleTry', pcName: thief.name, act: 'take', square: next.square }
            : { type: 'leavePuzzle' },
        );
      } else if (pz.stage === 'board') {
        await gsm.execute({ type: 'puzzleForce' }); // the naive player does not think it through
      } else if (pz.stage === 'challenge') {
        const cand = pz.candidates.find((c) => !c.down);
        await gsm.execute(cand ? { type: 'puzzleAssign', pcName: cand.pcName } : { type: 'leavePuzzle' });
      } else {
        await gsm.execute({ type: 'puzzleClaim' });
      }
    } else if (snap.phase === 'gate') {
      const acts = gsm.availableActions();
      const key = acts.find((a) => a.type === 'gateUnlock' && a.method === 'key');
      const force = acts.find((a) => a.type === 'gateUnlock' && a.method === 'force');
      const pick = acts.find((a) => a.type === 'gateUnlock' && a.method === 'pick');
      await gsm.execute(key ?? force ?? pick ?? { type: 'gateLeave' });
    } else if (snap.phase === 'toll') {
      // Naive policy: never pay an optional elite toll — take the safe sibling route.
      await gsm.execute({ type: 'tollLeave' });
    } else if (snap.phase === 'bloodAltar') {
      const pull = gsm.availableActions().find((a) => a.type === 'altarPull');
      await gsm.execute(pull ?? { type: 'leaveAltar' });
      if (gsm.snapshot().phase === 'bloodAltar') await gsm.execute({ type: 'leaveAltar' });
    } else if (snap.phase === 'quietRoom') {
      await gsm.execute({ type: 'quietRest' });
    } else if (snap.phase === 'stash') {
      const dep = gsm.availableActions().find((a) => a.type === 'stashDeposit');
      await gsm.execute(dep ?? { type: 'leaveStash' });
      if (gsm.snapshot().phase === 'stash') await gsm.execute({ type: 'leaveStash' });
    } else if (snap.phase === 'spoils') {
      await gsm.execute({ type: 'spoilsChoose', index: 0 });
    } else if (snap.phase === 'reliquary') {
      await gsm.execute({ type: 'reliquaryChoose', index: 0 });
    } else if (snap.phase === 'boundAlly') {
      const act = gsm.availableActions().find((a) => a.type === 'allyFree');
      await gsm.execute(act ?? { type: 'leaveBoundAlly' });
      if (gsm.snapshot().phase === 'boundAlly') await gsm.execute({ type: 'leaveBoundAlly' });
    } else if (snap.phase === 'mercCamp') {
      const hire = gsm.availableActions().find((a) => a.type === 'mercHire');
      await gsm.execute(hire ?? { type: 'leaveMerc' });
      if (gsm.snapshot().phase === 'mercCamp') await gsm.execute({ type: 'leaveMerc' });
    } else if (snap.phase === 'gauntlet') {
      const leave = gsm.availableActions().find((a) => a.type === 'leaveGauntlet');
      await gsm.execute(leave ?? { type: 'gauntletFight' });
    } else if (snap.phase === 'trapped') {
      await gsm.execute({ type: 'trappedProbe' });
    } else if (snap.phase === 'arena') {
      const champ = gsm.availableActions().find((a) => a.type === 'arenaChoose');
      await gsm.execute(champ ?? { type: 'leaveArena' });
    } else if (snap.phase === 'collapsing') {
      const a = gsm.availableActions().find((x) => x.type === 'collapseAssign');
      if (!a) break;
      await gsm.execute(a);
    } else if (snap.phase === 'exploration') {
      if (snap.shortRestsRemaining > 0 && party.members.some((m) => m.hp > 0 && m.hp < m.maxHP * 0.45)) {
        await gsm.execute({ type: 'shortRest' });
        continue;
      }
      const guarded = new Set(map.rooms[snap.currentRoomId].guardedExits ?? []);
      const moves = (
        gsm.availableActions().filter((a) => a.type === 'move') as Array<{
          type: 'move';
          roomId: string;
        }>
      ).filter((m) => !guarded.has(m.roomId)); // naive player never pays a toll
      const forward = moves.find((m) => map.rooms[m.roomId].floor > snap.floor) ?? moves[0];
      if (!forward) break;
      await gsm.execute(forward);
    } else {
      break;
    }
  }

  const final = gsm.snapshot();
  if (trace) {
    console.log(
      `\nRESULT: ${final.phase.toUpperCase()}  ` +
        `floor ${final.floor}  fights ${fights}  rooms ${final.stats.roomsCleared}  ` +
        `XP ${final.stats.xpEarned}  survivors ${party.members.filter((m) => !m.isDead()).length}/4  ` +
        `level ${gsm.partyLevel()}`,
    );
    console.log(`final party: ${partyLine(party)}`);
  }

  return {
    seed,
    outcome: final.phase === 'victory' ? 'victory' : 'game_over',
    stalled,
    floor: final.floor,
    fights,
    roomsCleared: final.stats.roomsCleared,
    xpEarned: final.stats.xpEarned,
    maxLevel: gsm.partyLevel(),
    survivors: party.members.filter((m) => !m.isDead()).length,
    fullHpSurvivors: party.members.filter((m) => !m.isDead() && m.hp > 0).length,
    blessings: final.blessings.length,
    favor: final.favor,
    emberstone: final.emberstone,
  };
}
