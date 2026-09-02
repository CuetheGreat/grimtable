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
import {
  actOf,
  eventById,
  eventView,
  pickEvent,
  resolveEventOption,
  type DungeonEventView,
} from '../rooms/events';
import {
  angeredBy,
  buildGodTrial,
  godById,
  pickGod,
  type GodId,
  type GodView,
} from '../rooms/pantheon';
import {
  blessingById,
  blessingsForGod,
  blessingView,
  defaultRunModifiers,
  offerBlessings,
  type BlessingView,
  type RunModifiers,
} from '../rooms/blessings';
import { resolveSkillChallenge, type ChallengeResult } from '../rooms/skillCheck';
import { Seed } from '../rng/seed';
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
  /** The active event room's offer (null unless `phase === 'event'`). */
  event: DungeonEventView | null;
  /** The active god trial (null unless `phase === 'god'`). */
  god: GodView | null;
  /** The active shrine's options (null unless `phase === 'shrine'`). */
  shrine: ShrineView | null;
  /** Run-scoped Favor currency. */
  favor: number;
  /** Blessings held this run. */
  blessings: BlessingView[];
  /** Curse names currently afflicting the party. */
  curses: string[];
  /** Shared party level (all PCs advance together) — `min(20, floor + bonusLevels)`. */
  partyLevel: number;
  /** Raw XP still needed for the next bonus level; 0 at level 20. */
  xpToNextLevel: number;
}

export interface ShrineView {
  hasCurse: boolean;
  /** HP each PC pays for the Offering (per-member, based on max HP). */
  offeringHpCost: number;
  offeringGoldCost: number;
  canPayGold: boolean;
}

const SHORT_RESTS_PER_FLOOR = TUNING.SHORT_RESTS_PER_FLOOR;

/** Raw XP the bank must reach for the next bonus level at the party's current level. */
export function bonusLevelCost(level: number): number {
  return Math.round(TUNING.BONUS_LEVEL_XP_BASE * (1 + level * TUNING.BONUS_LEVEL_XP_SLOPE));
}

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
  /** id of the event offered in the current `event` room, if any. */
  private pendingEventId: string | null = null;

  /** The resolved god trial for the current `god` room, if any. */
  private pendingGod: {
    godId: GodId;
    result: ChallengeResult;
    angered: boolean;
    offer: string[];
    favorOffer: number;
  } | null = null;

  /** God Rooms & Blessings. `mods` is rebuilt from `blessingIds` on restore, never serialized. */
  private favor = 0;
  private blessingIds: string[] = [];
  private curseIds: string[] = [];
  private mods: RunModifiers = defaultRunModifiers();

  /** Hybrid leveling: extra levels earned from banked XP, on top of the per-floor milestone. */
  private bonusLevels = 0;
  /** Raw encounter/event XP accumulated toward the next bonus level. */
  private xpBanked = 0;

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
      event:
        this.phase === 'event' && this.pendingEventId
          ? eventView(eventById(this.pendingEventId)!, this.party)
          : null,
      god: this.phase === 'god' && this.pendingGod ? this.godViewOf(this.pendingGod) : null,
      shrine: this.phase === 'shrine' ? this.shrineView() : null,
      favor: this.favor,
      blessings: this.blessingIds
        .map((id) => blessingById(id))
        .filter((b): b is NonNullable<typeof b> => !!b)
        .map(blessingView),
      curses: this.curseIds.map((id) => this.curseName(id)),
      partyLevel: this.partyLevel(),
      xpToNextLevel:
        this.partyLevel() >= 20 ? 0 : Math.max(0, bonusLevelCost(this.partyLevel()) - this.xpBanked),
    };
  }

  private godViewOf(p: NonNullable<GameStateManager['pendingGod']>): GodView {
    const god = godById(p.godId);
    return {
      id: god.id,
      name: god.name,
      domain: god.domain,
      blurb: god.blurb,
      outcome: p.result.outcome,
      angered: p.angered,
      atCap: p.offer.length === 0,
      steps: p.result.steps.map((s) => ({
        who: s.who,
        skill: s.skill,
        ability: s.ability,
        dc: s.dc,
        total: s.roll.total,
        success: s.success,
      })),
      offer: p.offer
        .map((id) => blessingById(id))
        .filter((b): b is NonNullable<typeof b> => !!b)
        .map(blessingView),
      favorOffer: p.favorOffer,
      canPetition: this.favor >= TUNING.GOD_PETITION_FAVOR,
    };
  }

  private shrineView(): ShrineView {
    const hpCost = Math.max(
      1,
      Math.ceil(
        ((this.party.members[0]?.maxHP ?? 1) * TUNING.SHRINE_OFFERING_HP_PCT) / 100,
      ),
    );
    return {
      hasCurse: this.curseIds.length > 0,
      offeringHpCost: hpCost,
      offeringGoldCost: TUNING.SHRINE_OFFERING_GOLD,
      canPayGold: this.party.gold >= TUNING.SHRINE_OFFERING_GOLD,
    };
  }

  private curseName(curseId: string): string {
    const godId = curseId.replace(/^curse:/, '') as GodId;
    return `Curse: ${godById(godId).name}'s Displeasure`;
  }

  /** The shared party level — all PCs advance together. */
  partyLevel(): number {
    return this.party.members[0]?.level ?? 1;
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
      case 'event': {
        const ev = this.pendingEventId ? eventById(this.pendingEventId) : undefined;
        if (!ev) return [{ type: 'leaveEvent' as const }];
        return [
          ...ev.options.map((_, index) => ({ type: 'eventChoose' as const, index })),
          { type: 'leaveEvent' as const },
        ];
      }
      case 'god': {
        if (!this.pendingGod) return [{ type: 'leaveGod' as const }];
        const acts: GameAction[] = this.pendingGod.offer.map((_, index) => ({
          type: 'godChoose' as const,
          index,
        }));
        if (this.pendingGod.favorOffer > 0 || this.pendingGod.offer.length === 0) {
          acts.push({ type: 'godTakeFavor' as const });
        }
        if (
          this.favor >= TUNING.GOD_PETITION_FAVOR &&
          this.blessingIds.length < TUNING.BLESSING_CAP_PER_RUN &&
          blessingsForGod(this.pendingGod.godId).some(
            (b) => b.rarity === 'lesser' && !this.blessingIds.includes(b.id),
          )
        ) {
          acts.push({ type: 'godPetition' as const });
        }
        acts.push({ type: 'leaveGod' as const });
        return acts;
      }
      case 'shrine': {
        const acts: GameAction[] = [
          { type: 'shrineChoose', choice: 'mend' },
          { type: 'shrineChoose', choice: 'offering', pay: 'hp' },
        ];
        if (this.party.gold >= TUNING.SHRINE_OFFERING_GOLD) {
          acts.push({ type: 'shrineChoose', choice: 'offering', pay: 'gold' });
        }
        acts.push({ type: 'leaveShrine' });
        return acts;
      }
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
      case 'eventChoose':
        return this.eventChoose(action.index);
      case 'leaveEvent':
        this.phase = 'exploration';
        this.pendingEventId = null;
        return { ok: true, notes: ['You move on.'] };
      case 'godChoose':
        return this.godChoose(action.index);
      case 'godTakeFavor':
        return this.godTakeFavor();
      case 'godPetition':
        return this.godPetition();
      case 'leaveGod':
        this.phase = 'exploration';
        this.pendingGod = null;
        return { ok: true, notes: ['You leave the chamber.'] };
      case 'shrineChoose':
        return this.shrineChoose(action.choice, action.pay);
      case 'leaveShrine':
        this.phase = 'exploration';
        return { ok: true, notes: ['You move on.'] };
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

    // Milestone leveling on floor advance — party level is at least the floor number (a no-op
    // when banked XP has already pushed it ahead).
    if (next.floor > this.floor) {
      this.floor = next.floor;
      this.stats.floorsCleared = next.floor - 1;
      this.shortRestsUsed = 0;
      await this.levelPartyTo(Math.min(20, next.floor + this.bonusLevels));
      notes.push(
        `Descended to floor ${this.floor}; the party is level ${this.partyLevel()}.`,
      );
    }

    // Room content.
    if (next.kind === 'combat' || next.kind === 'elite' || next.kind === 'boss') {
      const target = floorDifficulty(this.partyLevel(), next.kind);
      this.pendingEncounter = await buildEncounter(
        this.party.members.map((m) => m.level ?? 1),
        target,
        { seed: `${this.seed}:${roomId}`, kind: next.kind },
      );
      next.hydrated = true;
      const enc = new BandEncounter({
        party: this.party,
        monsters: this.pendingEncounter.monsters,
        initiativeBonus: this.mods.partyInitiativeBonus,
      });
      const spellbook = await loadSpellbook(this.party);
      this.combat = new CombatSession(enc, {
        spellbook,
        startOfCombat: {
          tempHpPerLevel: this.mods.startOfCombatTempHpPerLevel,
          freeRerolls: this.mods.freeRerollPerCombat,
        },
      });
      this.phase = 'combat';
      // The session may have already ended (e.g. a one-sided open); settle immediately.
      const settled = await this.settleCombatIfOver();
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
      const haul = rollTreasure(`${this.seed}:${roomId}`, this.avgLevel(), {
        rarityStep: this.mods.treasureRarityStep,
      });
      const gold = Math.round(haul.gold * this.mods.goldMult);
      this.party.addGold(gold);
      notes.push(`Treasure! ${gold} gp.`);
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
      this.phase = 'shrine';
      notes.push('An old shrine. Mend the party, or make an Offering for Favor.');
    } else if (next.kind === 'god') {
      next.hydrated = true;
      const seed = `${this.seed}:${roomId}:god`;
      const god = pickGod(seed, actOf(next.floor, this.map.floors.length));
      const trial = buildGodTrial(god, this.partyLevel(), this.mods.checkDcDelta);
      const result = resolveSkillChallenge(this.party, trial, seed);
      const angered = angeredBy(result);
      const atCap = this.blessingIds.length >= TUNING.BLESSING_CAP_PER_RUN;
      const offer = atCap
        ? []
        : offerBlessings(god.id, result.outcome, this.blessingIds, seed).map((b) => b.id);
      // Favor payout by outcome; always at least 1 when there is no Blessing to give.
      const favorOffer =
        result.outcome === 'full' ? 2 : result.outcome === 'partial' ? 1 : offer.length === 0 ? 1 : 0;
      if (angered) this.applyCurse(god.id);
      this.pendingGod = { godId: god.id, result, angered, offer, favorOffer };
      this.phase = 'god';
      notes.push(
        `${god.name} — ${god.blurb} The trial: ${result.successes}/${result.successesNeeded} ` +
          `(${result.outcome}${angered ? ', angered' : ''}).`,
      );
    } else if (next.kind === 'event') {
      next.hydrated = true;
      const ev = pickEvent(
        `${this.seed}:${roomId}:event`,
        actOf(next.floor, this.map.floors.length),
      );
      this.pendingEventId = ev.id;
      this.phase = 'event';
      notes.push(`${ev.title} — ${ev.body}`);
    } else {
      next.hydrated = true;
      notes.push(`Entered a ${next.kind} room. Nothing of note.`); // puzzle — content later
    }

    return { ok: true, notes };
  }

  private async eventChoose(index: number): Promise<ActionResult> {
    if (this.phase !== 'event' || !this.pendingEventId)
      return { ok: false, error: 'not at an event' };
    const ev = eventById(this.pendingEventId);
    if (!ev) {
      this.phase = 'exploration';
      this.pendingEventId = null;
      return { ok: false, error: 'unknown event' };
    }
    const { notes, xp } = resolveEventOption(
      this.party,
      ev,
      index,
      `${this.seed}:${this.currentRoomId}:event`,
      this.partyLevel(),
    );
    this.phase = 'exploration';
    this.pendingEventId = null;
    const levelNotes = xp > 0 ? await this.bankXp(xp) : [];
    if (xp > 0) notes.push(`+${xp} XP.`);
    return { ok: true, notes: [...notes, ...levelNotes] };
  }

  /* -- God Rooms & Blessings -- */

  /** Apply a Blessing to the run (idempotent `apply` + one-time `onGrant`), then record it. */
  private grantBlessing(id: string): string | null {
    if (this.blessingIds.includes(id)) return null;
    if (this.blessingIds.length >= TUNING.BLESSING_CAP_PER_RUN) return null;
    const b = blessingById(id);
    if (!b) return null;
    const ctx = { party: this.party, mods: this.mods };
    b.apply(ctx);
    b.onGrant?.(ctx);
    this.blessingIds.push(id);
    return b.name;
  }

  /** Rebuild `mods` from the stored blessing ids (called on restore; `apply` is idempotent). */
  private rebuildModifiers(): void {
    this.mods = defaultRunModifiers();
    for (const id of this.blessingIds) {
      blessingById(id)?.apply({ party: this.party, mods: this.mods });
    }
  }

  private applyCurse(godId: GodId): void {
    const cid = `curse:${godId}`;
    if (this.curseIds.includes(cid)) return;
    this.curseIds.push(cid);
    const name = this.curseName(cid);
    for (const m of this.party.members) {
      if (m.isDead()) continue;
      if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
      m.addTrait({ name, source: 'feat', savingThrowBonus: -1 });
    }
  }

  private removeOneCurse(): string | null {
    const cid = this.curseIds.pop();
    if (!cid) return null;
    const name = this.curseName(cid);
    for (const m of this.party.members) {
      if (m.traits.some((t) => t.name === name)) m.removeTrait(name);
    }
    return name;
  }

  private async godChoose(index: number): Promise<ActionResult> {
    if (this.phase !== 'god' || !this.pendingGod) return { ok: false, error: 'not at a god room' };
    const id = this.pendingGod.offer[index];
    if (!id) return { ok: false, error: 'no such blessing' };
    const name = this.grantBlessing(id);
    const outcome = this.pendingGod.result.outcome;
    this.pendingGod = null;
    this.phase = 'exploration';
    const notes = [name ? `Blessing gained: ${name}.` : 'The blessing slips away.'];
    if (name && (outcome === 'full' || outcome === 'partial')) {
      notes.push(...(await this.bankXp(TUNING.EVENT_XP_ON_SUCCESS)));
    }
    return { ok: true, notes };
  }

  private godTakeFavor(): ActionResult {
    if (this.phase !== 'god' || !this.pendingGod) return { ok: false, error: 'not at a god room' };
    const gained = this.pendingGod.favorOffer;
    this.favor += gained;
    this.pendingGod = null;
    this.phase = 'exploration';
    return { ok: true, notes: [`+${gained} Favor (${this.favor} total).`] };
  }

  private godPetition(): ActionResult {
    if (this.phase !== 'god' || !this.pendingGod) return { ok: false, error: 'not at a god room' };
    if (this.favor < TUNING.GOD_PETITION_FAVOR) return { ok: false, error: 'not enough Favor' };
    const godId = this.pendingGod.godId;
    const pool = blessingsForGod(godId).filter(
      (b) => b.rarity === 'lesser' && !this.blessingIds.includes(b.id),
    );
    if (pool.length === 0) return { ok: false, error: 'nothing left to petition for' };
    const pick = new Seed(`${this.seed}:${this.currentRoomId}:petition`).choice(pool);
    const name = this.grantBlessing(pick.id);
    if (!name) return { ok: false, error: 'the blessing cap is full' }; // Favor not spent
    this.favor -= TUNING.GOD_PETITION_FAVOR;
    this.pendingGod = null;
    this.phase = 'exploration';
    return { ok: true, notes: [`Petition granted: ${name}. (−${TUNING.GOD_PETITION_FAVOR} Favor)`] };
  }

  private shrineChoose(choice: 'mend' | 'offering', pay?: 'hp' | 'gold'): ActionResult {
    if (this.phase !== 'shrine') return { ok: false, error: 'not at a shrine' };
    const notes: string[] = [];
    if (choice === 'mend') {
      for (const m of this.party.members) if (!m.isDead()) m.heal(Math.floor(m.maxHP * 0.25));
      notes.push('The shrine restores the party (+25% HP).');
      const lifted = this.removeOneCurse();
      if (lifted) notes.push(`${lifted} is lifted.`);
    } else if (pay === 'gold') {
      if (!this.party.spendGold(TUNING.SHRINE_OFFERING_GOLD))
        return { ok: false, error: 'not enough gold' };
      this.favor += 1;
      notes.push(`Offering made (−${TUNING.SHRINE_OFFERING_GOLD} gp). +1 Favor (${this.favor}).`);
    } else {
      for (const m of this.party.members) {
        if (m.isDead()) continue;
        const cost = Math.max(1, Math.ceil((m.maxHP * TUNING.SHRINE_OFFERING_HP_PCT) / 100));
        m.hp = Math.max(1, m.hp - cost);
      }
      this.favor += 1;
      notes.push(`Offering made in blood. +1 Favor (${this.favor}).`);
    }
    this.phase = 'exploration';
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

  private async combatChoice(choice: CombatChoice): Promise<ActionResult> {
    if (this.phase !== 'combat' || !this.combat) return { ok: false, error: 'not in combat' };
    this.combat.act(choice);
    return (await this.settleCombatIfOver()) ?? { ok: true };
  }

  private async resolveCombat(): Promise<ActionResult> {
    if (this.phase !== 'combat' || !this.combat) return { ok: false, error: 'not in combat' };
    this.combat.runToEnd();
    return (await this.settleCombatIfOver()) ?? { ok: true, notes: ['The fight continues…'] };
  }

  /** If the current fight has ended, bank XP (cosmetic + toward bonus levels), clear it, and set
   * the next phase. Returns the result, or null. */
  private async settleCombatIfOver(): Promise<ActionResult | null> {
    if (!this.combat || !this.combat.isOver()) return null;
    const outcome = this.combat.outcome();
    const rawXp = this.combat.xpEarned();
    const xp = Math.round(rawXp * TUNING.XP_DISPLAY_SCALE);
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

    const levelNotes = await this.bankXp(rawXp);

    this.currentRoom().state = 'cleared';
    if (this.currentRoomId === this.map.bossId) {
      this.phase = 'victory';
      return { ok: true, notes: [`The dungeon is cleared. ${xp} XP.`, ...levelNotes] };
    }
    this.phase = 'exploration';
    return { ok: true, notes: [`Victory. +${xp} XP over ${rounds} rounds.`, ...levelNotes] };
  }

  /** Add raw XP to the bank and grant bonus levels while it covers `bonusLevelCost`. */
  private async bankXp(rawXp: number): Promise<string[]> {
    this.xpBanked += rawXp;
    const notes: string[] = [];
    while (this.partyLevel() < 20 && this.xpBanked >= bonusLevelCost(this.partyLevel())) {
      this.xpBanked -= bonusLevelCost(this.partyLevel());
      this.bonusLevels += 1;
      await this.levelPartyTo(Math.min(20, this.floor + this.bonusLevels));
      notes.push(`The party's experience tells — everyone reaches level ${this.partyLevel()}.`);
    }
    return notes;
  }

  /** Bring every living PC up to `target` (clamped to 20). Only ever levels up, never down, so a
   * milestone call after banked XP already advanced the party is a no-op. */
  private async levelPartyTo(target: number): Promise<void> {
    const cap = Math.min(20, target);
    for (const member of this.party.members) {
      if (member.isDead()) continue;
      while ((member.level ?? 1) < cap) {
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
        // Deep Vigor (Blessing): +N max HP for the level just gained.
        if (this.mods.bonusMaxHpPerLevel > 0) {
          member.maxHP += this.mods.bonusMaxHpPerLevel;
          if (!wasDown) member.hp += this.mods.bonusMaxHpPerLevel;
        }
      }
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
      // Rooted Endurance (Blessing): short rests also shed a level of exhaustion.
      if (this.mods.shortRestClearsExhaustion && m.exhaustionLevel() > 0) {
        m.removeCondition('Exhaustion', { levels: 1 });
      }
    }
    this.shortRestsUsed += 1;
    return {
      ok: true,
      notes: [`Short rest (${this.shortRestsPerFloor - this.shortRestsUsed} left this floor).`],
    };
  }

  /* -- persistence -- */

  /** True when the run can be saved (not mid-combat, not mid-god-trial, not on a terminal
   * screen). `'shrine'` is re-derivable so it is safe; `'god'` resolves in one action, like
   * combat. */
  canSave(): boolean {
    return (
      this.phase === 'exploration' ||
      this.phase === 'rest' ||
      this.phase === 'shop' ||
      this.phase === 'event' ||
      this.phase === 'shrine'
    );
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
        pendingEventId: this.pendingEventId,
        bonusLevels: this.bonusLevels,
        xpBanked: this.xpBanked,
        favor: this.favor,
        blessingIds: this.blessingIds,
        curseIds: this.curseIds,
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
    gsm.pendingEventId = save.run.pendingEventId ?? null;
    gsm.bonusLevels = save.run.bonusLevels ?? 0;
    gsm.xpBanked = save.run.xpBanked ?? 0;
    gsm.favor = save.run.favor ?? 0;
    gsm.blessingIds = save.run.blessingIds ?? [];
    gsm.curseIds = save.run.curseIds ?? [];
    // Blessing/curse traits ride along on Party.fromJSON; replay `apply` to rebuild `mods`
    // (idempotent — trait writes remove-then-add, so nothing doubles).
    gsm.rebuildModifiers();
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
    pendingEventId?: string | null;
    bonusLevels?: number;
    xpBanked?: number;
    favor?: number;
    blessingIds?: string[];
    curseIds?: string[];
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
