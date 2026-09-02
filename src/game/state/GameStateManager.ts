/**
 * The run state machine — a plain class (no React). Owns the party, the dungeon map, and the
 * current phase; exposes `availableActions()` and `execute(action)`. Milestone leveling: every
 * PC levels up when the party advances to a new floor. Combat is currently auto-resolved via a
 * single `resolveCombat` action; Phase 8's UI replaces that with per-turn actions.
 *
 * @module game/state/GameStateManager
 */

import { Party } from '../party/Party';
import { resolveLevelUp } from '../../engine/characterBuilder';
import { hydrateSpellcasting } from '../progression/hydrateSpellcasting';
import { applyClassFeatures } from '../progression/classFeatures';
import { TUNING } from '../config/tuning';
import {
  rollShop,
  rollTreasure,
  awardItem,
  crafterDiscount,
  type ShopEntry,
} from '../loot/generate';
import { srdFinders } from '../../data/srdFinders';
import type { DungeonMap, RoomNode } from '../dungeon/types';
import { floorDifficulty } from '../dungeon/config';
import { buildEncounter, type BuiltEncounter } from '../dungeon/encounterBuilder';
import { BandEncounter } from '../combat/BandEncounter';
import type { CombatEvent } from '../combat/events';
import { CombatSession, type CombatChoice, type MonsterIntent } from '../combat/CombatSession';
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
  gold: number;
  shop: ShopEntry[];
}

const SHORT_RESTS_PER_FLOOR = TUNING.SHORT_RESTS_PER_FLOOR;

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
  private combat: CombatSession | null = null;
  private shopStock: ShopEntry[] = [];

  private shortRestsPerFloor: number;

  constructor(party: Party, map: DungeonMap, seed: string, opts?: { shortRestsPerFloor?: number }) {
    this.party = party;
    this.map = map;
    this.seed = seed;
    this.shortRestsPerFloor = opts?.shortRestsPerFloor ?? SHORT_RESTS_PER_FLOOR;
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
      shortRestsRemaining: Math.max(0, this.shortRestsPerFloor - this.shortRestsUsed),
      stats: { ...this.stats },
      pendingEncounter: this.pendingEncounter,
      gold: this.party.gold,
      shop: this.phase === 'shop' ? this.shopStock : [],
    };
  }

  /** Combat-view data for the UI: whose turn, the running log, and the party/monster bands. */
  combatView(): {
    events: CombatEvent[];
    turn: { actorId: string; isPC: boolean; round: number } | null;
    choices: CombatChoice[];
    intents: MonsterIntent[];
    /** Every combatant in initiative order (highest first), for the turn-order strip. */
    order: Array<{
      id: string;
      side: 'party' | 'monsters';
      down: boolean;
      art?: string;
      img?: string;
    }>;
    bands: Array<{
      id: string;
      side: 'party' | 'monsters';
      band: string;
      hp: number;
      maxHp: number;
      down: boolean;
      /** Class (party) or monster stat-block slug — used to resolve art. */
      art?: string;
      /** Raw stat-block `image` path, monsters only. */
      img?: string;
      /** Active condition names (5e conditions + engine riders like "Raging", "Blessed"). */
      conditions: string[];
    }>;
  } | null {
    if (!this.combat) return null;
    const t = this.combat.turnState();
    const bands = [
      ...this.party.members.map((m) => ({
        id: m.name,
        side: 'party' as const,
        band: this.combatBandOf(m.name),
        hp: Math.max(0, m.hp),
        maxHp: m.maxHP,
        down: m.hp <= 0,
        art: m.characterClass,
        img: undefined as string | undefined,
        conditions: m.conditions.map((c) => c.name),
      })),
      ...(this.pendingEncounter?.monsters ?? []).map((mon) => ({
        id: mon.name,
        side: 'monsters' as const,
        band: this.combatBandOf(mon.name),
        hp: Math.max(0, mon.hp),
        maxHp: mon.maxHp,
        down: mon.isDown(),
        art: mon.block.index,
        img: mon.block.image,
        conditions: mon.conditions.map((c) => c.name),
      })),
    ];
    const byId = new Map(bands.map((b) => [b.id, b]));
    const order = this.combat.enc
      .initiativeOrder()
      .map((name) => byId.get(name))
      .filter((b): b is (typeof bands)[number] => !!b)
      .map((b) => ({ id: b.id, side: b.side, down: b.down, art: b.art, img: b.img }));
    return {
      events: [...this.combat.log.events],
      turn: this.combat.isOver() ? null : { actorId: t.actorId, isPC: t.isPC, round: t.round },
      choices: this.combat.choices(),
      intents: this.combat.intents(),
      order,
      bands,
    };
  }

  private combatBandOf(id: string): string {
    try {
      return this.combat?.enc.bandOf(id) ?? '—';
    } catch {
      return '—';
    }
  }

  currentRoom(): RoomNode {
    return this.map.rooms[this.currentRoomId];
  }

  availableActions(): GameAction[] {
    switch (this.phase) {
      case 'exploration':
        return this.currentRoom().exits.map((roomId) => ({ type: 'move', roomId }));
      case 'combat': {
        const choices = this.combat?.choices() ?? [];
        return [
          ...choices.map((choice) => ({ type: 'combatChoice' as const, choice })),
          { type: 'resolveCombat' as const },
        ];
      }
      case 'rest':
        return [{ type: 'longRest' }, { type: 'shortRest' }, { type: 'leaveRest' }];
      case 'shop':
        return [
          ...this.shopStock
            .map((e, index) => ({ e, index }))
            .filter(({ e }) => e.price <= this.party.gold)
            .map(({ index }) => ({ type: 'buy' as const, index })),
          { type: 'leaveShop' as const },
        ];
      default:
        return [];
    }
  }

  async execute(action: GameAction): Promise<ActionResult> {
    switch (action.type) {
      case 'move':
        return this.move(action.roomId);
      case 'combatChoice':
        return this.combatChoice(action.choice);
      case 'resolveCombat':
        return this.resolveCombat();
      case 'longRest':
        return this.doLongRest();
      case 'shortRest':
        return this.doShortRest(action.pcNames);
      case 'leaveRest':
        this.phase = 'exploration';
        return { ok: true };
      case 'buy':
        return this.buy(action.index);
      case 'leaveShop':
        this.phase = 'exploration';
        this.shopStock = [];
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
    if (this.phase !== 'exploration')
      return { ok: false, error: `cannot move during ${this.phase}` };
    const room = this.currentRoom();
    if (!room.exits.includes(roomId))
      return { ok: false, error: 'not an exit of the current room' };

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
      notes.push(
        `Descended to floor ${this.floor}; the party reaches level ${this.party.members[0].level}.`,
      );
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
      const enc = new BandEncounter({
        party: this.party,
        monsters: this.pendingEncounter.monsters,
      });
      const spellbook = await loadSpellbook(this.party);
      this.combat = new CombatSession(enc, { spellbook });
      this.phase = 'combat';
      // The session may have already ended (e.g. a one-sided open); settle immediately.
      const settled = this.settleCombatIfOver();
      if (settled) return { ok: true, notes: [...notes, ...(settled.notes ?? [])] };
      notes.push(
        `${next.kind === 'boss' ? 'The boss chamber' : 'A hostile room'}: ${this.pendingEncounter.monsters
          .map((m) => m.name)
          .join(', ')} (${this.pendingEncounter.achievedDifficulty}).`,
      );
    } else if (next.kind === 'rest') {
      this.phase = 'rest';
      notes.push('A safe room. You can rest here.');
    } else if (next.kind === 'treasure') {
      next.hydrated = true;
      const haul = rollTreasure(`${this.seed}:${roomId}`, this.avgLevel());
      this.party.addGold(haul.gold);
      notes.push(`Treasure! ${haul.gold} gp.`);
      for (const item of haul.items) {
        const { recipient, equipped } = awardItem(this.party, item);
        notes.push(`${item.name} (${item.rarity}) → ${recipient}${equipped ? ' [equipped]' : ''}.`);
      }
    } else if (next.kind === 'shop') {
      next.hydrated = true;
      this.shopStock = crafterDiscount(
        rollShop(`${this.seed}:${roomId}`, this.avgLevel()),
        this.party,
      );
      this.phase = 'shop';
      const haggled = this.party.members.some((m) => (m.feats ?? []).includes('Crafter'));
      notes.push(
        `A wandering merchant. Party gold: ${this.party.gold} gp.` +
          (haggled ? ' Your Crafter talks the merchant down (−20%).' : ''),
      );
    } else if (next.kind === 'shrine') {
      next.hydrated = true;
      for (const m of this.party.members) if (!m.isDead()) m.heal(Math.floor(m.maxHP * 0.25));
      notes.push('A shrine restores a little of the party’s vigour (+25% HP).');
    } else {
      next.hydrated = true;
      notes.push(`Entered a ${next.kind} room. Nothing of note.`); // event / puzzle — content later
    }

    return { ok: true, notes };
  }

  private avgLevel(): number {
    return Math.round(
      this.party.members.reduce((a, m) => a + (m.level ?? 1), 0) / this.party.members.length,
    );
  }

  private buy(index: number): ActionResult {
    if (this.phase !== 'shop') return { ok: false, error: 'not at a shop' };
    const entry = this.shopStock[index];
    if (!entry) return { ok: false, error: 'no such item' };
    if (!this.party.spendGold(entry.price)) return { ok: false, error: 'not enough gold' };
    this.shopStock = this.shopStock.filter((_, i) => i !== index);
    const { recipient, equipped } = awardItem(this.party, entry.item);
    return {
      ok: true,
      notes: [
        `Bought ${entry.item.name} for ${entry.price} gp → ${recipient}${equipped ? ' [equipped]' : ''}.`,
      ],
    };
  }

  /** The current shop's stock (empty when not at a shop). */
  shop(): ShopEntry[] {
    return this.phase === 'shop' ? this.shopStock : [];
  }

  private combatChoice(choice: CombatChoice): ActionResult {
    if (this.phase !== 'combat' || !this.combat) return { ok: false, error: 'not in combat' };
    this.combat.act(choice);
    return this.settleCombatIfOver() ?? { ok: true };
  }

  private resolveCombat(): ActionResult {
    if (this.phase !== 'combat' || !this.combat) return { ok: false, error: 'not in combat' };
    this.combat.runToEnd();
    return this.settleCombatIfOver() ?? { ok: true, notes: ['The fight continues…'] };
  }

  /** If the current fight has ended, bank XP, clear it, and set the next phase. Returns the result, or null. */
  private settleCombatIfOver(): ActionResult | null {
    if (!this.combat || !this.combat.isOver()) return null;
    const outcome = this.combat.outcome();
    const xp = Math.round(this.combat.xpEarned() * TUNING.XP_DISPLAY_SCALE);
    this.stats.xpEarned += xp;
    this.stats.monstersDefeated += (this.pendingEncounter?.monsters ?? []).filter((m) =>
      m.isDown(),
    ).length;
    const rounds = this.combat.turnState().round;
    this.combat = null;
    this.pendingEncounter = null;

    if (outcome === 'party-defeat') {
      this.phase = 'game_over';
      return { ok: true, notes: ['The party has fallen.'] };
    }
    this.currentRoom().state = 'cleared';
    if (this.currentRoomId === this.map.bossId) {
      this.phase = 'victory';
      return { ok: true, notes: [`The dungeon is cleared. ${xp} XP.`] };
    }
    this.phase = 'exploration';
    return { ok: true, notes: [`Victory. +${xp} XP over ${rounds} rounds.`] };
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
      applyClassFeatures(member);
    }
  }

  private doLongRest(): ActionResult {
    if (this.phase !== 'rest') return { ok: false, error: 'no safe place to long rest' };
    this.party.longRestAll();
    this.phase = 'exploration';
    return { ok: true, notes: ['The party takes a long rest. HP, slots, and resources restored.'] };
  }

  private doShortRest(pcNames?: string[]): ActionResult {
    if (this.shortRestsUsed >= this.shortRestsPerFloor) {
      return { ok: false, error: 'no short rests left on this floor' };
    }
    const members = pcNames
      ? this.party.members.filter((m) => pcNames.includes(m.name))
      : this.party.members;
    for (const m of members) {
      m.shortRest();
      if (m.hitDiceRemaining > 0 && m.hp < m.maxHP)
        m.spendHitDice(1, hitDieFor(m), { roll: false });
    }
    this.shortRestsUsed += 1;
    return {
      ok: true,
      notes: [`Short rest (${this.shortRestsPerFloor - this.shortRestsUsed} left this floor).`],
    };
  }

  /* -- persistence -- */

  /** True when the run can be saved (not mid-combat, not on a terminal screen). */
  canSave(): boolean {
    return this.phase === 'exploration' || this.phase === 'rest' || this.phase === 'shop';
  }

  serialize(): RunSave {
    return {
      version: 1,
      seed: this.seed,
      party: this.party.toJSON(),
      map: this.map,
      run: {
        phase: this.phase,
        floor: this.floor,
        currentRoomId: this.currentRoomId,
        shortRestsUsed: this.shortRestsUsed,
        stats: this.stats,
        shopStock: this.shopStock,
      },
    };
  }

  static restore(save: RunSave): GameStateManager {
    const party = Party.fromJSON(save.party);
    const gsm = new GameStateManager(party, save.map, save.seed);
    gsm.phase = save.run.phase;
    gsm.floor = save.run.floor;
    gsm.currentRoomId = save.run.currentRoomId;
    gsm.shortRestsUsed = save.run.shortRestsUsed;
    gsm.stats = { ...save.run.stats };
    gsm.shopStock = save.run.shopStock ?? [];
    return gsm;
  }
}

/** The serialized shape of a run. */
export interface RunSave {
  version: 1;
  seed: string;
  party: ReturnType<Party['toJSON']>;
  map: DungeonMap;
  run: {
    phase: GamePhase;
    floor: number;
    currentRoomId: string;
    shortRestsUsed: number;
    stats: RunStats;
    shopStock: ShopEntry[];
  };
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
