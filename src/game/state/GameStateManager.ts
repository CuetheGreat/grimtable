/**
 * The run state machine — a plain class (no React). Owns the party, the dungeon map, and the
 * current phase; exposes `availableActions()` and `execute(action)`. Milestone leveling: every
 * PC levels up when the party advances to a new floor. Combat is currently auto-resolved via a
 * single `resolveCombat` action; Phase 8's UI replaces that with per-turn actions.
 *
 * @module game/state/GameStateManager
 */

import type { Party } from '../party/Party';
import { resolveLevelUp } from '../../engine/characterBuilder';
import { hydrateSpellcasting } from '../progression/hydrateSpellcasting';
import { srdFinders } from '../../data/srdFinders';
import type { DungeonMap, RoomNode } from '../dungeon/types';
import { floorDifficulty } from '../dungeon/config';
import { buildEncounter, type BuiltEncounter } from '../dungeon/encounterBuilder';
import { BandEncounter } from '../combat/BandEncounter';
import { CombatLog } from '../combat/events';
import { runAutoEncounter } from '../combat/turnLoop';
import { loadSpellbook } from '../combat/spellbook';
import type { ActionResult, GameAction, GamePhase } from './actions';

export interface RunStats {
  roomsCleared: number;
  monstersDefeated: number;
  xpEarned: number;
  floorsCleared: number;
}

export interface RunSnapshot {
  seed: string;
  phase: GamePhase;
  floor: number;
  currentRoomId: string;
  shortRestsRemaining: number;
  stats: RunStats;
  pendingEncounter: BuiltEncounter | null;
}

const SHORT_RESTS_PER_FLOOR = 2;

export class GameStateManager {
  readonly party: Party;
  readonly map: DungeonMap;
  readonly seed: string;

  private phase: GamePhase = 'exploration';
  private currentRoomId: string;
  private floor = 1;
  private shortRestsUsed = 0;
  private stats: RunStats = { roomsCleared: 0, monstersDefeated: 0, xpEarned: 0, floorsCleared: 0 };
  private pendingEncounter: BuiltEncounter | null = null;
  private lastLog: CombatLog | null = null;

  constructor(party: Party, map: DungeonMap, seed: string) {
    this.party = party;
    this.map = map;
    this.seed = seed;
    this.currentRoomId = map.entranceId;
    map.rooms[this.currentRoomId].state = 'active';
    this.unlockExits(map.rooms[this.currentRoomId]);
  }

  snapshot(): RunSnapshot {
    return {
      seed: this.seed,
      phase: this.phase,
      floor: this.floor,
      currentRoomId: this.currentRoomId,
      shortRestsRemaining: Math.max(0, SHORT_RESTS_PER_FLOOR - this.shortRestsUsed),
      stats: { ...this.stats },
      pendingEncounter: this.pendingEncounter,
    };
  }

  /** The most recent combat log (for the UI). */
  combatLog(): CombatLog | null {
    return this.lastLog;
  }

  currentRoom(): RoomNode {
    return this.map.rooms[this.currentRoomId];
  }

  availableActions(): GameAction[] {
    switch (this.phase) {
      case 'exploration':
        return this.currentRoom().exits.map((roomId) => ({ type: 'move', roomId }));
      case 'combat':
        return [{ type: 'resolveCombat' }];
      case 'rest':
        return [{ type: 'longRest' }, { type: 'shortRest' }, { type: 'leaveRest' }];
      default:
        return [];
    }
  }

  async execute(action: GameAction): Promise<ActionResult> {
    switch (action.type) {
      case 'move':
        return this.move(action.roomId);
      case 'resolveCombat':
        return this.resolveCombat();
      case 'longRest':
        return this.doLongRest();
      case 'shortRest':
        return this.doShortRest(action.pcNames);
      case 'leaveRest':
        this.phase = 'exploration';
        return { ok: true };
      default:
        return { ok: false, error: 'unknown action' };
    }
  }

  private unlockExits(room: RoomNode): void {
    for (const id of room.exits) {
      const r = this.map.rooms[id];
      if (r.state === 'locked') r.state = 'available';
    }
  }

  private async move(roomId: string): Promise<ActionResult> {
    if (this.phase !== 'exploration') return { ok: false, error: `cannot move during ${this.phase}` };
    const room = this.currentRoom();
    if (!room.exits.includes(roomId)) return { ok: false, error: 'not an exit of the current room' };

    room.state = 'cleared';
    this.stats.roomsCleared += 1;
    const next = this.map.rooms[roomId];
    this.currentRoomId = roomId;
    next.state = 'active';
    this.unlockExits(next);

    const notes: string[] = [];

    // Milestone leveling on floor advance.
    if (next.floor > this.floor) {
      this.floor = next.floor;
      this.stats.floorsCleared = next.floor - 1;
      this.shortRestsUsed = 0;
      await this.levelParty();
      notes.push(`Descended to floor ${this.floor}; the party reaches level ${this.party.members[0].level}.`);
    }

    // Room content.
    if (next.kind === 'combat' || next.kind === 'elite' || next.kind === 'boss') {
      const target = floorDifficulty(next.floor, this.map.floors.length, next.kind);
      this.pendingEncounter = await buildEncounter(
        this.party.members.map((m) => m.level ?? 1),
        target,
        { seed: `${this.seed}:${roomId}`, kind: next.kind },
      );
      next.hydrated = true;
      this.phase = 'combat';
      notes.push(
        `${next.kind === 'boss' ? 'The boss chamber' : 'A hostile room'}: ${this.pendingEncounter.monsters
          .map((m) => m.name)
          .join(', ')} (${this.pendingEncounter.achievedDifficulty}).`,
      );
    } else if (next.kind === 'rest') {
      this.phase = 'rest';
      notes.push('A safe room. You can rest here.');
    } else {
      next.hydrated = true;
      notes.push(`Entered a ${next.kind} room.`); // treasure/shop/event/puzzle/shrine — content in Phase 7
    }

    return { ok: true, notes };
  }

  private async resolveCombat(): Promise<ActionResult> {
    if (this.phase !== 'combat' || !this.pendingEncounter) {
      return { ok: false, error: 'not in combat' };
    }
    const enc = new BandEncounter({
      party: this.party,
      monsters: this.pendingEncounter.monsters,
    });
    const log = new CombatLog();
    const spellbook = await loadSpellbook(this.party);
    const result = runAutoEncounter(enc, log, { spellbook });
    this.lastLog = log;

    this.stats.xpEarned += result.xpEarned;
    this.stats.monstersDefeated += this.pendingEncounter.monsters.filter((m) => m.isDown()).length;
    this.pendingEncounter = null;

    if (result.outcome === 'party-defeat') {
      this.phase = 'game_over';
      return { ok: true, notes: ['The party has fallen.'] };
    }

    this.currentRoom().state = 'cleared';
    if (this.currentRoomId === this.map.bossId) {
      this.phase = 'victory';
      return { ok: true, notes: [`The dungeon is cleared. ${result.xpEarned} XP.`] };
    }
    this.phase = 'exploration';
    return { ok: true, notes: [`Victory. +${result.xpEarned} XP over ${result.rounds} rounds.`] };
  }

  private async levelParty(): Promise<void> {
    for (const member of this.party.members) {
      if (member.isDead() || (member.level ?? 1) >= 20) continue;
      // A downed (unconscious) member still gains max HP on level-up, but leveling must not
      // revive them — restore their 0 HP + Unconscious after the vendored levelUp bumps `hp`.
      const wasDown = member.hp <= 0;
      const failures = member.deathSaveFailures;
      const successes = member.deathSaveSuccesses;
      await resolveLevelUp(member, { roll: false }, srdFinders);
      if (wasDown) {
        member.hp = 0;
        member.deathSaveFailures = failures;
        member.deathSaveSuccesses = successes;
        member.addCondition('Unconscious');
      }
      await hydrateSpellcasting(member); // refresh slots for the new level
    }
  }

  private doLongRest(): ActionResult {
    if (this.phase !== 'rest') return { ok: false, error: 'no safe place to long rest' };
    this.party.longRestAll();
    this.phase = 'exploration';
    return { ok: true, notes: ['The party takes a long rest. HP, slots, and resources restored.'] };
  }

  private doShortRest(pcNames?: string[]): ActionResult {
    if (this.shortRestsUsed >= SHORT_RESTS_PER_FLOOR) {
      return { ok: false, error: 'no short rests left on this floor' };
    }
    const members = pcNames
      ? this.party.members.filter((m) => pcNames.includes(m.name))
      : this.party.members;
    for (const m of members) {
      m.shortRest();
      if (m.hitDiceRemaining > 0 && m.hp < m.maxHP) m.spendHitDice(1, hitDieFor(m), { roll: false });
    }
    this.shortRestsUsed += 1;
    return {
      ok: true,
      notes: [`Short rest (${SHORT_RESTS_PER_FLOOR - this.shortRestsUsed} left this floor).`],
    };
  }
}

/** Rough hit-die size by class (matches the SRD class hit dice; used for short-rest healing). */
function hitDieFor(member: { characterClass?: string }): number {
  const d10 = new Set(['Fighter', 'Paladin', 'Ranger']);
  const d12 = new Set(['Barbarian']);
  const d6 = new Set(['Sorcerer', 'Wizard']);
  if (d12.has(member.characterClass ?? '')) return 12;
  if (d10.has(member.characterClass ?? '')) return 10;
  if (d6.has(member.characterClass ?? '')) return 6;
  return 8;
}
