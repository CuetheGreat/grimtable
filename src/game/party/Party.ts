/**
 * The player's adventuring party: four Characters plus shared run state (gold, marching order).
 * Combat, rests, and leveling operate on the members individually; Party owns what's genuinely
 * shared and the "is the run over" check.
 *
 * @module game/party/Party
 */

import { Character, type CharacterOptions } from '../../engine/character';

export interface PartyOptions {
  members: CharacterOptions[];
  gold?: number;
  /** Member names, front of the marching line first. Defaults to member order. */
  marchingOrder?: string[];
}

export interface PartyJSON {
  members: CharacterOptions[];
  gold: number;
  marchingOrder: string[];
}

export class Party {
  members: Character[];
  /** Shared gold pool -- individual Characters keep their own `gold` at 0 for party-based play. */
  gold: number;
  marchingOrder: string[];

  constructor(options: PartyOptions) {
    if (options.members.length === 0) {
      throw new Error('A party needs at least one member.');
    }
    this.members = options.members.map((m) => Character.fromJSON(m));
    this.gold = options.gold ?? 0;
    this.marchingOrder =
      options.marchingOrder && options.marchingOrder.length === this.members.length
        ? options.marchingOrder
        : this.members.map((m) => m.name);
  }

  /** A member by name. */
  member(name: string): Character | undefined {
    return this.members.find((m) => m.name === name);
  }

  /** Members that are not dead (may be unconscious). */
  livingMembers(): Character[] {
    return this.members.filter((m) => !m.isDead());
  }

  /** Members that can currently act. */
  consciousMembers(): Character[] {
    return this.members.filter((m) => m.hp > 0 && !m.isDead());
  }

  /** True once every member is dead or unconscious -- a total party kill ends the run. */
  isWiped(): boolean {
    return this.members.every((m) => m.isDead() || m.isUnconscious());
  }

  /** True once every member is dead outright (no revival possible from within the run). */
  isDead(): boolean {
    return this.members.every((m) => m.isDead());
  }

  addGold(amount: number): void {
    if (amount < 0) {
      throw new Error(`addGold amount must be non-negative, got ${amount}.`);
    }
    this.gold += amount;
  }

  spendGold(amount: number): boolean {
    if (amount < 1 || amount > this.gold) {
      return false;
    }
    this.gold -= amount;
    return true;
  }

  /** Long rest for the whole party (a rest room, or after a floor boss). */
  longRestAll(): void {
    for (const m of this.members) m.longRest();
    this.musicianInspiration();
  }

  /** Short rest for the whole party. */
  shortRestAll(): void {
    for (const m of this.members) m.shortRest();
    this.musicianInspiration();
  }

  /**
   * Musician (origin feat): after a rest, the bard-at-heart hands Heroic Inspiration to up to
   * their Proficiency Bonus of allies who don't already hold it.
   */
  private musicianInspiration(): void {
    const bard = this.members.find((m) => (m.feats ?? []).includes('Musician'));
    if (!bard) return;
    let given = 0;
    for (const m of this.members) {
      if (given >= bard.proficiencyBonus) break;
      if (m !== bard && !m.hasInspiration) {
        m.grantInspiration();
        given++;
      }
    }
  }

  toJSON(): PartyJSON {
    return {
      members: this.members.map((m) => m.toJSON()),
      gold: this.gold,
      marchingOrder: this.marchingOrder,
    };
  }

  static fromJSON(json: PartyJSON): Party {
    return new Party({
      members: json.members,
      gold: json.gold,
      marchingOrder: json.marchingOrder,
    });
  }
}
