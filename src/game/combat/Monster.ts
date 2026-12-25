/**
 * A combat-ready wrapper around a 2014 SRD monster stat block. Keeps the full block intact and
 * exposes the pieces the combat engine needs: AC/HP/XP, ability modifiers, parsed attack
 * profiles, a multiattack plan, saving throws, and its own condition list.
 *
 * @module game/combat/Monster
 */

import {
  addConditionToList,
  removeConditionFromList,
  tickConditionsList,
  type Condition,
  type ConditionSave,
} from '../../engine/character';
import { rollDie } from '../../engine/dice';
import type { SrdStatBlock } from '../../data/monsterSource';
import type { EliteAffix } from './eliteAffixes';
import {
  parseExtraDamage,
  parseRider,
  parseSpecials,
  parseTraits,
  type MonsterSpecial,
  type MonsterTraits,
  type SaveEffect,
} from './monsterActions';

export type MonsterAbility = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

const ABILITY_FIELD: Record<MonsterAbility, keyof SrdStatBlock> = {
  str: 'strength',
  dex: 'dexterity',
  con: 'constitution',
  int: 'intelligence',
  wis: 'wisdom',
  cha: 'charisma',
};

const SAVE_NAME: Record<MonsterAbility, string> = {
  str: 'STR',
  dex: 'DEX',
  con: 'CON',
  int: 'INT',
  wis: 'WIS',
  cha: 'CHA',
};

/** One rollable attack option parsed from a stat block action. */
export interface AttackProfile {
  name: string;
  toHit: number;
  damageDice: string;
  damageType: string;
  /** Extra dice of other types on a hit ("plus 7 (2d6) fire damage"). */
  extraDamage: Array<{ dice: string; type: string }>;
  /** A save the target makes when hit ("DC 11 Strength saving throw or be knocked prone"). */
  rider?: SaveEffect;
  /** A ranged attack, rolled at disadvantage with an enemy adjacent. Reach weapons are melee. */
  ranged: boolean;
  /** `[normal, long]` reach in feet, read from the action prose ("reach 5 ft.", "range 80/320 ft."). */
  rangeFeet: [number, number];
}

/** The melee reach and/or `[normal, long]` range in an action's prose; a thrown weapon has both. */
function parseActionModes(
  desc: string,
): Array<{ ranged: boolean; rangeFeet: [number, number] }> {
  const out: Array<{ ranged: boolean; rangeFeet: [number, number] }> = [];
  const reach = /reach (\d+)\s*ft/i.exec(desc);
  if (reach) out.push({ ranged: false, rangeFeet: [Number(reach[1]), Number(reach[1])] });
  const range = /range (\d+)(?:\s*\/\s*(\d+))?\s*ft/i.exec(desc);
  if (range) out.push({ ranged: true, rangeFeet: [Number(range[1]), Number(range[2] ?? range[1])] });
  return out.length ? out : [{ ranged: false, rangeFeet: [5, 5] }];
}

const COUNT_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export interface MonsterOptions {
  instanceLabel?: string;
  /** Elite modifier; its name is prefixed to the label. */
  affix?: EliteAffix;
  /** The encounter's apex creature: acts between turns and enrages at half HP. */
  boss?: boolean;
  /** Difficulty multipliers from the run's Burden and relics. */
  hpMult?: number;
  damageMult?: number;
}

let monsterInstanceCounter = 0;

export class Monster {
  readonly id: string;
  readonly block: SrdStatBlock;
  readonly name: string;
  readonly maxHp: number;
  hp: number;
  readonly ac: number;
  readonly xp: number;
  readonly cr: number;
  readonly proficiencyBonus: number;
  readonly affix?: EliteAffix;
  readonly boss: boolean;
  readonly damageMult: number;
  readonly traits: MonsterTraits;
  readonly specials: MonsterSpecial[];
  /** Legendary Resistances left this fight. */
  legendaryResistLeft: number;
  conditions: Condition[] = [];
  private readonly profiles: AttackProfile[];
  private readonly attackPlan: AttackProfile[];
  private specialUses = new Map<string, number>();
  private regenBlocked = false;

  constructor(block: SrdStatBlock, opts: MonsterOptions = {}) {
    const { affix } = opts;
    const label = opts.instanceLabel ?? block.name;
    this.block = block;
    this.id = `mon-${++monsterInstanceCounter}`;
    this.name = affix ? `${affix.name} ${label}` : label;
    this.affix = affix;
    this.boss = opts.boss ?? false;
    this.damageMult = (affix?.damageMult ?? 1) * (opts.damageMult ?? 1);
    this.maxHp = Math.round(block.hit_points * (affix?.hpMult ?? 1) * (opts.hpMult ?? 1));
    this.hp = this.maxHp;
    this.ac = (block.armor_class[0]?.value ?? 10) + (affix?.acBonus ?? 0);
    this.traits = parseTraits(block);
    this.legendaryResistLeft = this.traits.legendaryResistances;
    this.specials = parseSpecials(block);
    this.profiles = this.parseProfiles();
    this.attackPlan = this.parseAttackPlan();
    this.xp = block.xp ?? 0;
    this.cr = block.challenge_rating ?? 0;
    this.proficiencyBonus = block.proficiency_bonus ?? Math.max(2, Math.ceil(this.cr / 4) + 1);
  }

  /**
   * How many squares per side this creature occupies on the grid (5e space):
   * Tiny/Small/Medium = 1, Large = 2, Huge = 3, Gargantuan = 4.
   */
  get footprint(): number {
    switch ((this.block.size ?? 'Medium').toLowerCase()) {
      case 'large':
        return 2;
      case 'huge':
        return 3;
      case 'gargantuan':
        return 4;
      default:
        return 1;
    }
  }

  abilityScore(a: MonsterAbility): number {
    return (this.block[ABILITY_FIELD[a]] as number | undefined) ?? 10;
  }

  abilityMod(a: MonsterAbility): number {
    return Math.floor((this.abilityScore(a) - 10) / 2);
  }

  /** Save modifier: an explicit "Saving Throw: X" proficiency if present, else the raw ability modifier. */
  saveModifier(a: MonsterAbility): number {
    const prof = this.block.proficiencies?.find((p) =>
      new RegExp(`Saving Throw:\\s*${SAVE_NAME[a]}`, 'i').test(p.proficiency.name),
    );
    return prof ? prof.value : this.abilityMod(a);
  }

  /**
   * Rolls a saving throw against `dc`. Natural 20 always succeeds, natural 1 always fails.
   * Returns the roll detail and whether it succeeded.
   */
  savingThrow(
    a: MonsterAbility,
    dc: number,
    opts?: { advantage?: boolean },
  ): { natural: number; total: number; success: boolean } {
    const natural = opts?.advantage ? Math.max(rollDie(20), rollDie(20)) : rollDie(20);
    const total = natural + this.saveModifier(a);
    const success = natural === 20 ? true : natural === 1 ? false : total >= dc;
    return { natural, total, success };
  }

  /** Attack actions parsed into rollable profiles (multiattack and non-attack actions are excluded). */
  attackProfiles(): AttackProfile[] {
    return this.profiles;
  }

  private parseProfiles(): AttackProfile[] {
    const out: AttackProfile[] = [];
    for (const action of this.block.actions ?? []) {
      if (action.attack_bonus === undefined || !action.damage?.length) continue;
      const dmg = action.damage[0];
      // Some actions (e.g. a versatile weapon) nest the dice under an option set.
      const dice =
        dmg.damage_dice ??
        (dmg as unknown as { from?: { options?: Array<{ damage_dice?: string }> } }).from?.options?.[0]
          ?.damage_dice;
      if (!dice) continue;
      const desc = action.desc ?? '';
      for (const mode of parseActionModes(desc)) {
        out.push({
          name: action.name,
          toHit: action.attack_bonus,
          damageDice: dice,
          damageType: dmg.damage_type?.name?.toLowerCase() ?? 'bludgeoning',
          extraDamage: parseExtraDamage(desc),
          rider: parseRider(desc),
          ...mode,
        });
      }
    }
    return out;
  }

  /** The melee swings its Multiattack spells out: "one with its bite and two with its claws". */
  private parseAttackPlan(): AttackProfile[] {
    const prose = this.block.actions?.find((a) => /multiattack/i.test(a.name))?.desc ?? '';
    return this.profiles
      .filter((p) => !p.ranged)
      .flatMap((p) => {
        const stem = p.name.replace(/s$/i, '').replace(/[^\w ]/g, '.');
        const m = new RegExp(`(one|two|three|four)(?: attacks?)? with its ${stem}`, 'i').exec(prose);
        return Array<AttackProfile>(m ? COUNT_WORDS[m[1].toLowerCase()] : 0).fill(p);
      });
  }

  /** The profile it uses for its `i`th swing of the turn. Undefined when it has no attacks. */
  profileFor(i: number, ranged: boolean): AttackProfile | undefined {
    if (!ranged && this.attackPlan.length > 0) return this.attackPlan[i % this.attackPlan.length];
    return this.profiles.find((p) => p.ranged === ranged) ?? this.profiles[0];
  }

  /* -- specials -- */

  specialReady(s: MonsterSpecial): boolean {
    return (this.specialUses.get(s.name) ?? 0) < s.uses;
  }

  /** shortcut: every recharging action shares one charge, right for a dragon's two breaths. Split
   *  them if a stat block ever needs two independent recharges. */
  useSpecial(s: MonsterSpecial): void {
    for (const o of s.rechargeOn ? this.specials.filter((x) => x.rechargeOn) : [s]) {
      this.specialUses.set(o.name, (this.specialUses.get(o.name) ?? 0) + 1);
    }
  }

  /** Roll to recharge spent specials (`force` skips the roll). Returns true if any came back. */
  rechargeSpecials(force = false): boolean {
    const spent = this.specials.filter((s) => s.rechargeOn && !this.specialReady(s));
    if (spent.length === 0) return false;
    if (!force && rollDie(6) < Math.min(...spent.map((s) => s.rechargeOn!))) return false;
    for (const s of spent) this.specialUses.delete(s.name);
    return true;
  }

  /** Start-of-turn regeneration. Returns HP regained. */
  regenerate(): number {
    const blocked = this.regenBlocked;
    this.regenBlocked = false;
    if (blocked || this.traits.regeneration === 0) return 0;
    const before = this.hp;
    return this.heal(this.traits.regeneration) - before;
  }

  /**
   * How many attacks the monster makes on its turn. Parses the "Multiattack" action's prose for a
   * leading count word ("makes two attacks"); defaults to 1 when there's no Multiattack action.
   */
  multiattackCount(): number {
    const ma = this.block.actions?.find((a) => /multiattack/i.test(a.name));
    if (!ma?.desc) return 1;
    const m = /makes\s+(one|two|three|four|five|six)\s+/i.exec(ma.desc);
    return m ? COUNT_WORDS[m[1].toLowerCase()] : 1;
  }

  /** SRD condition immunities, lowercased (e.g. "poisoned", "charmed"). */
  conditionImmunities(): string[] {
    return (this.block.condition_immunities ?? []).map((c) => c.index.toLowerCase());
  }

  /**
   * Damage multiplier for an incoming `type` (lowercase, e.g. "fire", "slashing"): 0 when
   * immune, 2 when vulnerable, 0.5 when resistant, otherwise 1. Vulnerable + resistant cancel
   * to 1 (mirrors `rollDamage`).
   *
   * Conditional physical clauses ("bludgeoning, piercing, and slashing from nonmagical
   * weapons that aren't adamantine") are deliberately IGNORED — this game has no
   * magical/adamantine-weapon concept on the attacker side, so honouring them would just
   * punish the player for a modelling gap and (measurably) wrecks the balance-sim tuning.
   * Only unconditional entries count.
   */
  damageMultiplier(type: string | undefined): number {
    if (!type) return 1;
    const t = type.toLowerCase();
    const unconditional = (xs?: string[]): string[] =>
      (xs ?? []).map((s) => s.toLowerCase()).filter((s) => !/nonmagical|magical|weapon/.test(s));
    const listed = (xs?: string[]): boolean => unconditional(xs).some((s) => s.includes(t));
    if (listed(this.block.damage_immunities)) return 0;
    const vuln = listed(this.block.damage_vulnerabilities);
    const res = listed(this.block.damage_resistances);
    if (vuln && res) return 1;
    if (vuln) return 2;
    if (res) return 0.5;
    return 1;
  }

  takeDamage(amount: number, type?: string): number {
    if (amount > 0 && (type === 'fire' || type === 'acid')) this.regenBlocked = true;
    this.hp = Math.max(0, this.hp - Math.max(0, amount));
    return this.hp;
  }

  heal(amount: number): number {
    this.hp = Math.min(this.maxHp, this.hp + Math.max(0, amount));
    return this.hp;
  }

  isDown(): boolean {
    return this.hp <= 0;
  }

  addCondition(
    name: string,
    options?: { level?: number; roundsRemaining?: number; save?: ConditionSave },
  ): void {
    this.conditions = addConditionToList(this.conditions, name, options);
  }

  removeCondition(name: string, options?: { levels?: number }): void {
    this.conditions = removeConditionFromList(this.conditions, name, options);
  }

  hasCondition(name: string): boolean {
    return this.conditions.some((c) => c.name === name);
  }

  /**
   * True while a condition that removes the creature's action economy is active. Mirrors the
   * `incapacitated` set in `character.ts` `CONDITION_EFFECTS` (Incapacitated itself plus the
   * conditions that include it): Stunned, Paralyzed, Unconscious, Petrified.
   */
  isIncapacitated(): boolean {
    return this.conditions.some((c) =>
      ['Incapacitated', 'Stunned', 'Paralyzed', 'Unconscious', 'Petrified'].includes(c.name),
    );
  }

  tickConditions(): void {
    this.conditions = tickConditionsList(this.conditions);
  }
}
