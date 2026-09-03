/**
 * A full 15-floor playthrough harness (run explicitly, not part of the default suite check).
 * Drives GameStateManager to a terminal state with a simple "walk toward the boss, fight, rest
 * when offered, short-rest when hurt" policy and prints a floor-by-floor trace.
 *
 *   npx vitest run tests/playthrough.manual.test.ts
 */
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { srdFsFetch } from './helpers/srdFsFetch';
import { __setSrdFetch } from '../src/data/srdSource';
import { __setMonsterFetch } from '../src/data/monsterSource';
import { srdFinders } from '../src/data/srdFinders';
import { initializeRNG, wireDiceToSeededRng, resetRNG } from '../src/game/rng/seed';
import { resetDiceRng } from '../src/engine/dice';
import { rollAndAssignAbilityScores } from '../src/game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../src/game/progression/createParty';
import { generateDungeon } from '../src/game/dungeon/generator';
import { DEFAULT_DUNGEON } from '../src/game/dungeon/config';
import { GameStateManager } from '../src/game/state/GameStateManager';
import type { Party } from '../src/game/party/Party';

beforeAll(() => {
  __setSrdFetch(srdFsFetch);
  __setMonsterFetch(srdFsFetch);
});
afterAll(() => {
  __setSrdFetch(null);
  __setMonsterFetch(null);
});

const CHOICES: PartyMemberChoice[] = [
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

async function makeParty(seed: string): Promise<Party> {
  const scores = CHOICES.map((c, i) =>
    rollAndAssignAbilityScores(seed, i, 0, { name: c.class, saving_throws: [] }).scores,
  );
  return createParty(CHOICES, scores, srdFinders, { gold: 25 });
}

function partyLine(p: Party): string {
  return p.members
    .map((m) => {
      const hp = m.isDead() ? 'DEAD' : `${Math.max(0, m.hp)}/${m.maxHP}`;
      return `${m.name} L${m.level} ${hp}`;
    })
    .join('  ');
}

async function playFullRun(seed: string): Promise<void> {
  resetRNG();
  resetDiceRng();
  initializeRNG(seed);
  wireDiceToSeededRng();

  const party = await makeParty(seed);
  const map = generateDungeon(seed, DEFAULT_DUNGEON);
  const gsm = new GameStateManager(party, map, seed);

  // eslint-disable-next-line no-console
  console.log(`\n=== FULL RUN  seed="${seed}"  (${map.floors.length} floors) ===`);
  // eslint-disable-next-line no-console
  console.log(`start: ${partyLine(party)}`);

  let lastFloor = 1;
  let fights = 0;
  let guard = 0;

  while (guard++ < 2000) {
    const snap = gsm.snapshot();
    if (snap.phase === 'victory' || snap.phase === 'game_over') break;

    if (snap.floor !== lastFloor) {
      lastFloor = snap.floor;
      // eslint-disable-next-line no-console
      console.log(`\n-- floor ${snap.floor} --  ${partyLine(party)}`);
    }

    if (snap.phase === 'combat') {
      fights++;
      const enc = snap.pendingEncounter;
      const before = party.members.map((m) => Math.max(0, m.hp));
      await gsm.execute({ type: 'resolveCombat' });
      const after = party.members.map((m) => Math.max(0, m.hp));
      const dmg = before.map((b, i) => b - after[i]);
      // eslint-disable-next-line no-console
      console.log(
        `  fight #${fights} [${enc?.achievedDifficulty}] vs ${enc?.monsters.map((m) => m.name).join(', ')}` +
          `  -> ${gsm.snapshot().phase === 'game_over' ? 'TPK' : 'win'}  dmg taken: ${dmg.join('/')}`,
      );
    } else if (snap.phase === 'rest') {
      // Long rest if anyone is below half; otherwise press on.
      const hurt = party.members.some((m) => m.hp < m.maxHP * 0.6);
      await gsm.execute({ type: hurt ? 'longRest' : 'leaveRest' });
      if (hurt) console.log('  long rest'); // eslint-disable-line no-console
    } else if (snap.phase === 'shop') {
      // Buy the cheapest affordable item, then leave.
      const buys = gsm.availableActions().filter((a) => a.type === 'buy');
      if (buys.length > 0) await gsm.execute(buys[0]);
      else await gsm.execute({ type: 'leaveShop' });
    } else if (snap.phase === 'event') {
      // Take the safe way out of every event room.
      await gsm.execute({ type: 'leaveEvent' });
    } else if (snap.phase === 'god') {
      // Take whatever the god offers (a blessing if any, else favor), then move on.
      const acts = gsm.availableActions();
      const choose = acts.find((a) => a.type === 'godChoose');
      await gsm.execute(choose ?? { type: 'leaveGod' });
    } else if (snap.phase === 'shrine') {
      await gsm.execute({ type: 'shrineChoose', choice: 'mend' });
    } else if (snap.phase === 'forge') {
      // Spend whatever the forge offers, then move on.
      const acts = gsm.availableActions();
      const op = acts.find((a) => a.type === 'forgeChoose');
      await gsm.execute(op ?? { type: 'leaveForge' });
    } else if (snap.phase === 'puzzle') {
      // Play the puzzle out: answer any riddle, assign a PC per obstacle, claim the reward.
      const pz = snap.puzzle!;
      if (pz.stage === 'riddle') {
        await gsm.execute({ type: 'puzzleAnswer', index: 0 });
      } else if (pz.stage === 'challenge') {
        const cand = pz.candidates.find((c) => !c.down);
        await gsm.execute(
          cand ? { type: 'puzzleAssign', pcName: cand.pcName } : { type: 'leavePuzzle' },
        );
      } else {
        await gsm.execute({ type: 'puzzleClaim' });
      }
    } else if (snap.phase === 'gate') {
      // Try the lock: key, then force, then pick, then give up and route around.
      const acts = gsm.availableActions();
      const key = acts.find((a) => a.type === 'gateUnlock' && a.method === 'key');
      const force = acts.find((a) => a.type === 'gateUnlock' && a.method === 'force');
      const pick = acts.find((a) => a.type === 'gateUnlock' && a.method === 'pick');
      await gsm.execute(key ?? force ?? pick ?? { type: 'gateLeave' });
    } else if (snap.phase === 'bloodAltar') {
      // One pull if the party can spare it, then step away.
      const pull = gsm.availableActions().find((a) => a.type === 'altarPull');
      await gsm.execute(pull ?? { type: 'leaveAltar' });
      if (gsm.snapshot().phase === 'bloodAltar') await gsm.execute({ type: 'leaveAltar' });
    } else if (snap.phase === 'quietRoom') {
      await gsm.execute({ type: 'quietRest' });
    } else if (snap.phase === 'stash') {
      const dep = gsm.availableActions().find((a) => a.type === 'stashDeposit');
      await gsm.execute(dep ?? { type: 'leaveStash' });
      if (gsm.snapshot().phase === 'stash') await gsm.execute({ type: 'leaveStash' });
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
      // Short rest between fights if bloodied and a short rest remains.
      if (
        snap.shortRestsRemaining > 0 &&
        party.members.some((m) => m.hp > 0 && m.hp < m.maxHP * 0.45)
      ) {
        await gsm.execute({ type: 'shortRest' });
        continue;
      }
      const moves = gsm.availableActions().filter((a) => a.type === 'move') as Array<{
        type: 'move';
        roomId: string;
      }>;
      const forward = moves.find((m) => map.rooms[m.roomId].floor > snap.floor) ?? moves[0];
      if (!forward) break;
      await gsm.execute(forward);
    } else {
      break;
    }
  }

  const final = gsm.snapshot();
  // eslint-disable-next-line no-console
  console.log(
    `\nRESULT: ${final.phase.toUpperCase()}  ` +
      `floor ${final.floor}  fights ${fights}  rooms ${final.stats.roomsCleared}  ` +
      `XP ${final.stats.xpEarned}  survivors ${party.members.filter((m) => !m.isDead()).length}/4  ` +
      `level ${Math.max(...party.members.map((m) => m.level ?? 1))}`,
  );
  // eslint-disable-next-line no-console
  console.log(`final party: ${partyLine(party)}`);

  expect(['victory', 'game_over']).toContain(final.phase);
}

describe('full 15-floor playthrough', () => {
  test('seed "alpha"', () => playFullRun('alpha'), 60_000);
  test('seed "bravo"', () => playFullRun('bravo'), 60_000);
  test('seed "charlie"', () => playFullRun('charlie'), 60_000);
});
