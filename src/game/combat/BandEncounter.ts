/**
 * Coordinates a fight: it owns the party and the monsters, tracks which range band each
 * combatant is in, and drives turn order through the vendored `Encounter` (initiative, rounds,
 * skip-the-downed). Combatant HP/conditions in the underlying Encounter are kept in sync with
 * the live Character / Monster each time the turn advances.
 *
 * @module game/combat/BandEncounter
 */

import { Encounter, type Combatant } from '../../engine/encounter';
import { rollDie } from '../../engine/dice';
import { Character } from '../../engine/character';
import type { Party } from '../party/Party';
import { Monster } from './Monster';
import { bandMoveBudget, stepBand, type Band } from './bands';

export type Side = 'party' | 'monsters';

interface Slot {
  id: string;
  side: Side;
  ref: Character | Monster;
  band: Band;
}

export interface BandEncounterOptions {
  party: Party;
  monsters: Monster[];
  /** Temporary party-side combatants (Bound Ally / Mercenary Camp) — AI-controlled Monsters that
   * fight alongside the PCs. They don't count toward win/lose or XP. */
  allies?: Monster[];
  /** Starting band per PC name; defaults everyone in the party to 'near'. */
  partyBands?: Record<string, Band>;
  /** Starting band per monster name (its instance label); defaults everyone to 'melee'. */
  monsterBands?: Record<string, Band>;
  /** Flat bonus added to every PC's initiative roll (a Blessing effect). */
  initiativeBonus?: number;
}

export class BandEncounter {
  readonly party: Party;
  readonly monsters: Monster[];
  readonly allies: Monster[];
  private slots = new Map<string, Slot>();
  private encounter: Encounter;

  constructor(options: BandEncounterOptions) {
    this.party = options.party;
    this.monsters = options.monsters;
    this.allies = options.allies ?? [];

    const combatants: Combatant[] = [];

    for (const pc of options.party.members) {
      const band: Band = options.partyBands?.[pc.name] ?? 'near';
      this.slots.set(pc.name, { id: pc.name, side: 'party', ref: pc, band });
      combatants.push({
        name: pc.name,
        ac: pc.effectiveAC(),
        hp: pc.hp,
        maxHp: pc.maxHP,
        initiative:
          rollDie(20) +
          pc.abilityModifier('dex') +
          ((pc.feats ?? []).includes('Alert') ? pc.proficiencyBonus : 0) +
          (options.initiativeBonus ?? 0),
        isPersistedCharacter: true,
        xp: 0,
        team: 'party',
        conditions: pc.conditions,
      });
    }

    for (const ally of this.allies) {
      this.slots.set(ally.name, { id: ally.name, side: 'party', ref: ally, band: 'near' });
      combatants.push({
        name: ally.name,
        ac: ally.ac,
        hp: ally.hp,
        maxHp: ally.maxHp,
        initiative: rollDie(20) + ally.abilityMod('dex') + (options.initiativeBonus ?? 0),
        isPersistedCharacter: false,
        xp: 0,
        team: 'party',
        monsterName: ally.block.name,
        conditions: ally.conditions,
      });
    }

    for (const mon of options.monsters) {
      const band: Band = options.monsterBands?.[mon.name] ?? 'melee';
      this.slots.set(mon.name, { id: mon.name, side: 'monsters', ref: mon, band });
      combatants.push({
        name: mon.name,
        ac: mon.ac,
        hp: mon.hp,
        maxHp: mon.maxHp,
        initiative: rollDie(20) + mon.abilityMod('dex'),
        isPersistedCharacter: false,
        xp: mon.xp,
        team: 'monsters',
        monsterName: mon.block.name,
        conditions: mon.conditions,
      });
    }

    this.encounter = new Encounter(combatants);
    this.sync();
  }

  /** Push live HP/conditions from every Character/Monster onto its Combatant snapshot. */
  sync(): void {
    for (const c of this.encounter.combatants) {
      const slot = this.slotByName(c.name);
      if (!slot) continue;
      if (slot.ref instanceof Character) {
        c.hp = slot.ref.hp;
        c.conditions = slot.ref.conditions;
      } else {
        c.hp = slot.ref.hp;
        c.conditions = slot.ref.conditions;
      }
    }
  }

  get round(): number {
    return this.encounter.round;
  }

  initiativeOrder(): string[] {
    return this.encounter.getInitiativeOrder().map((c) => c.name);
  }

  currentActorName(): string {
    return this.encounter.getCurrentTurn().name;
  }

  currentSlot(): Slot {
    return this.slotByName(this.currentActorName())!;
  }

  /** Advance to the next living combatant's turn. Syncs snapshots first so "skip the downed" is accurate. */
  nextTurn(): Slot {
    this.sync();
    const c = this.encounter.nextTurn();
    return this.slotByName(c.name)!;
  }

  slot(id: string): Slot | undefined {
    return this.slots.get(id);
  }

  private slotByName(name: string): Slot | undefined {
    return this.slots.get(name);
  }

  bandOf(id: string): Band {
    return this.mustSlot(id).band;
  }

  setBand(id: string, band: Band): void {
    this.mustSlot(id).band = band;
  }

  /**
   * Moves a combatant `steps` band-steps toward or away from the melee, bounded by its move
   * budget. Returns the from/to bands and which enemies it left melee-adjacent to (they get an
   * opportunity attack — the caller resolves it).
   */
  move(
    id: string,
    direction: 'in' | 'out',
    opts?: { dashed?: boolean; steps?: number },
  ): { from: Band; to: Band; provokedBy: string[] } {
    const slot = this.mustSlot(id);
    const speed = slot.ref instanceof Character ? (slot.ref.effectiveSpeed() ?? 30) : this.monsterSpeed(slot.ref);
    const budget = bandMoveBudget(speed, { dashed: opts?.dashed });
    const steps = Math.min(opts?.steps ?? 1, budget);
    const from = slot.band;
    let to = from;
    for (let i = 0; i < steps; i++) to = stepBand(to, direction);

    // Leaving the melee band while enemies are there provokes.
    const provokedBy =
      from === 'melee' && to !== 'melee'
        ? this.enemiesOf(id)
            .filter((e) => e.band === 'melee' && !this.isIncapacitated(e))
            .map((e) => e.id)
        : [];

    slot.band = to;
    return { from, to, provokedBy };
  }

  combatantsInBand(band: Band): Slot[] {
    return [...this.slots.values()].filter((s) => s.band === band && !this.isDown(s));
  }

  enemiesOf(id: string): Slot[] {
    const me = this.mustSlot(id);
    return [...this.slots.values()].filter((s) => s.side !== me.side && !this.isDown(s));
  }

  alliesOf(id: string): Slot[] {
    const me = this.mustSlot(id);
    return [...this.slots.values()].filter((s) => s.side === me.side && s.id !== id && !this.isDown(s));
  }

  isDown(slot: Slot): boolean {
    return slot.ref instanceof Character ? slot.ref.hp <= 0 : slot.ref.isDown();
  }

  private isIncapacitated(slot: Slot): boolean {
    return slot.ref instanceof Character ? slot.ref.isIncapacitated() : slot.ref.hasCondition('Stunned') || slot.ref.hasCondition('Paralyzed');
  }

  private monsterSpeed(mon: Monster): number {
    const walk = mon.block.speed?.walk;
    const n = walk ? parseInt(walk, 10) : 30;
    return Number.isFinite(n) ? n : 30;
  }

  private mustSlot(id: string): Slot {
    const s = this.slots.get(id);
    if (!s) throw new Error(`No combatant "${id}" in this encounter.`);
    return s;
  }

  /** 'ongoing', or which side has been eliminated. */
  outcome(): 'ongoing' | 'party-victory' | 'party-defeat' {
    const partyUp = this.party.consciousMembers().length > 0 || this.party.livingMembers().length > 0;
    const partyDowned = this.party.isWiped();
    const monstersUp = this.monsters.some((m) => !m.isDown());
    if (partyDowned) return 'party-defeat';
    if (!monstersUp && partyUp) return 'party-victory';
    return 'ongoing';
  }

  /** Total XP for every defeated monster. */
  xpEarned(): number {
    return this.monsters.filter((m) => m.isDown()).reduce((sum, m) => sum + m.xp, 0);
  }
}
