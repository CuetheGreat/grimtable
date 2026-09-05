/**
 * Turn helpers + a simple auto-resolver for headless testing. The auto-resolver drives a fight
 * to a conclusion with basic tactics (attack the reachable enemy with the lowest HP, else close
 * distance); real per-turn decisions belong to the Phase 8 UI. Downed PCs roll death saves
 * automatically on their turn.
 *
 * @module game/combat/turnLoop
 */

import { Character } from '../../engine/character';
import type { BandEncounter } from './BandEncounter';
import { BANDS, type Band } from './bands';
import { Monster } from './Monster';
import type { CombatLog } from './events';
import { resolveMonsterAttack, resolvePcAttack } from './resolveAttack';
import { resolveSpell } from './resolveSpell';
import type { Spellbook } from './spellbook';
import type { SpellEffect } from '../../data/spellParser';

/** Rolls a death save for a downed PC and logs the outcome (revive / stabilize / dead). */
export function resolveDeathSaveTurn(
  enc: BandEncounter,
  pcId: string,
  log: CombatLog,
  stabilized: Set<string>,
): void {
  const pc = enc.slot(pcId)!.ref as Character;
  if (pc.isDead() || !pc.isUnconscious() || stabilized.has(pc.name)) return;
  const { roll } = pc.rollDeathSave();
  if (pc.hp > 0) {
    log.push({
      kind: 'death-save',
      who: pc.name,
      natural: roll.chosen,
      result: 'revive',
      successes: pc.deathSaveSuccesses,
      failures: pc.deathSaveFailures,
    });
    return;
  }
  const success = roll.chosen >= 10 && !roll.isCriticalMiss;
  log.push({
    kind: 'death-save',
    who: pc.name,
    natural: roll.chosen,
    result: success ? 'success' : 'failure',
    successes: pc.deathSaveSuccesses,
    failures: pc.deathSaveFailures,
  });
  if (pc.deathSaveFailures >= 3) {
    log.push({ kind: 'dead', who: pc.name });
  } else if (pc.deathSaveSuccesses >= 3) {
    stabilized.add(pc.name);
    log.push({ kind: 'stabilized', who: pc.name });
  }
}

interface Slotish {
  id: string;
  band: Band;
  ref: Character | Monster;
}

function hpOf(ref: Character | Monster): number {
  return ref.hp;
}

/** Distance index of a band from the fight centre. Covers all four zones (`distant` was
 *  previously missing here, which produced `NaN` in the movement-distance sort). */
const bandIndex = (b: Band): number => BANDS.indexOf(b);

/** Pick the lowest-HP enemy of `actorId` that is currently reachable (same band for melee). */
function pickTarget(enc: BandEncounter, actorId: string, ranged: boolean): Slotish | undefined {
  const actorBand = enc.bandOf(actorId);
  let enemies = enc.enemiesOf(actorId) as Slotish[];
  if (!ranged) enemies = enemies.filter((e) => e.band === actorBand && actorBand === 'melee');
  enemies.sort((a, b) => hpOf(a.ref) - hpOf(b.ref));
  return enemies[0];
}

export interface AutoEncounterResult {
  outcome: 'party-victory' | 'party-defeat';
  xpEarned: number;
  rounds: number;
}

/** Bands with 2+ live enemies, most-crowded first — for picking an AoE target band. */
function crowdedEnemyBands(enc: BandEncounter, actorId: string): Array<{ band: string; ids: string[] }> {
  const by = new Map<string, string[]>();
  for (const e of enc.enemiesOf(actorId)) {
    by.set(e.band, [...(by.get(e.band) ?? []), e.id]);
  }
  return [...by.entries()]
    .map(([band, ids]) => ({ band, ids }))
    .filter((g) => g.ids.length >= 2)
    .sort((a, b) => b.ids.length - a.ids.length);
}

/**
 * A caster PC's turn: heal/revive a badly-hurt ally, else cast the best available offensive
 * spell (AoE on a cluster, then Magic Missile, then a damage cantrip), else fall through to a
 * weapon attack. Returns true if it took an action.
 */
function pcCasterTurn(
  enc: BandEncounter,
  pcId: string,
  book: Spellbook,
  log: CombatLog,
): boolean {
  const pc = enc.slot(pcId)!.ref as Character;
  const known = new Set([...pc.cantripsKnown, ...pc.spellsPrepared]);
  const has = (slug: string): SpellEffect | undefined => (known.has(slug) ? book.get(slug) : undefined);

  // 1. Emergency healing.
  const healSlug = ['healing-word', 'cure-wounds', 'mass-healing-word'].find((s) => has(s));
  if (healSlug && pc.lowestAvailableSlot(1) > 0) {
    const allies = enc.alliesOf(pcId).map((a) => a.ref as Character);
    const downed = allies.find((a) => a.isUnconscious());
    const bloodied = allies
      .filter((a) => a.hp > 0 && a.hp < a.maxHP * 0.35)
      .sort((a, b) => a.hp - b.hp)[0];
    const patient = downed ?? bloodied;
    if (patient) {
      const r = resolveSpell(
        enc,
        pcId,
        book.get(healSlug)!,
        { slotLevel: pc.lowestAvailableSlot(1), targetIds: [patient.name] },
        log,
      );
      if (r.cast) return true;
    }
  }

  // 2. AoE on a cluster.
  const aoeSlug = ['fireball', 'shatter', 'burning-hands', 'lightning-bolt'].find(
    (s) => has(s) && book.get(s)!.level <= pc.highestSlotLevel(),
  );
  if (aoeSlug) {
    const eff = book.get(aoeSlug)!;
    const slot = pc.lowestAvailableSlot(eff.level);
    const clusters = crowdedEnemyBands(enc, pcId);
    if (slot > 0 && clusters.length > 0) {
      const r = resolveSpell(enc, pcId, eff, { slotLevel: slot, targetIds: clusters[0].ids }, log);
      if (r.cast) return true;
    }
  }

  // 3. Single-target leveled nuke.
  const nukeSlug = ['magic-missile', 'guiding-bolt', 'inflict-wounds', 'chromatic-orb'].find(
    (s) => has(s) && book.get(s)!.level <= pc.highestSlotLevel(),
  );
  if (nukeSlug) {
    const eff = book.get(nukeSlug)!;
    const slot = pc.lowestAvailableSlot(eff.level);
    const target = pickTarget(enc, pcId, true);
    if (slot > 0 && target) {
      const r = resolveSpell(enc, pcId, eff, { slotLevel: slot, targetIds: [target.id] }, log);
      if (r.cast) return true;
    }
  }

  // 4. Damage cantrip.
  const cantripSlug = ['fire-bolt', 'sacred-flame', 'eldritch-blast', 'toll-the-dead', 'ray-of-frost'].find(
    (s) => pc.cantripsKnown.includes(s) && book.get(s),
  );
  if (cantripSlug) {
    const target = pickTarget(enc, pcId, true);
    if (target) {
      const r = resolveSpell(enc, pcId, book.get(cantripSlug)!, { slotLevel: 0, targetIds: [target.id] }, log);
      if (r.cast) return true;
    }
  }

  return false;
}

/**
 * Runs the fight to a conclusion. Round cap guards against a stalemate; if it's hit the side
 * with more surviving HP fraction is declared the winner.
 */
export function runAutoEncounter(
  enc: BandEncounter,
  log: CombatLog,
  opts?: { maxRounds?: number; spellbook?: Spellbook },
): AutoEncounterResult {
  const maxRounds = opts?.maxRounds ?? 40;
  const book = opts?.spellbook;
  const stabilized = new Set<string>();
  let lastRound = 0;

  while (enc.outcome() === 'ongoing' && enc.round <= maxRounds) {
    const slot = enc.nextTurn();
    if (enc.round !== lastRound) {
      lastRound = enc.round;
      log.push({ kind: 'round', round: enc.round });
    }
    log.push({ kind: 'turn', actor: slot.id, band: slot.band });

    if (slot.ref instanceof Character) {
      const pc = slot.ref;
      if (pc.isDead()) continue;
      // Tick timed conditions once at the start of the actor's turn (Rage duration, a stun
      // inflicted last round, temp-HP with a rounds expiry). Capture incapacitation *before*
      // the tick so a 1-round stun still costs exactly this turn.
      const wasIncapacitated = pc.isIncapacitated();
      pc.tickConditions();
      if (pc.isUnconscious()) {
        resolveDeathSaveTurn(enc, slot.id, log, stabilized);
        continue;
      }
      if (wasIncapacitated) continue;

      // Casters use their kit first (heal, AoE, nuke, cantrip).
      if (book && (pc.cantripsKnown.length > 0 || pc.spellsPrepared.length > 0)) {
        if (pcCasterTurn(enc, slot.id, book, log)) continue;
      }

      // Try a melee target; if none, close distance one band, then it'll strike next round.
      let target = pickTarget(enc, slot.id, false);
      if (!target) {
        const anyEnemy = pickTarget(enc, slot.id, true);
        if (anyEnemy && enc.bandOf(slot.id) !== 'melee') {
          const mv = enc.move(slot.id, 'in');
          log.push({ kind: 'move', actor: slot.id, from: mv.from, to: mv.to });
          target = pickTarget(enc, slot.id, false);
        } else if (anyEnemy) {
          // Stuck in melee band but enemies elsewhere: take a ranged poke if possible.
          target = anyEnemy;
        }
      }
      if (target) resolvePcAttack(enc, slot.id, target.id, log);
      continue;
    }

    // Monster turn.
    const mon = slot.ref;
    if (mon.isDown()) continue;
    // Capture incapacitation *before* the tick so a 1-round stun still costs this whole turn,
    // then still count it down (the pre-fix code returned before ticking -> permanent stun).
    const monIncapacitated = mon.isIncapacitated();
    mon.tickConditions();
    if (monIncapacitated) continue;
    const profiles = mon.attackProfiles();
    if (profiles.length === 0) continue;

    const monBand = enc.bandOf(slot.id);
    const enemies = enc.enemiesOf(slot.id) as Slotish[];
    if (enemies.length === 0) continue;
    const hasRanged = profiles.some((p) => p.ranged);

    // Prefer the lowest-HP enemy already in reach (same band for melee); a ranged monster can
    // reach anyone. Only if nothing is reachable does a melee monster advance toward the
    // nearest enemy band.
    const reachable = hasRanged
      ? enemies
      : enemies.filter((e) => e.band === monBand);
    if (reachable.length === 0) {
      const nearest = enemies
        .slice()
        .sort(
          (a, b) =>
            Math.abs(bandIndex(a.band) - bandIndex(monBand)) -
            Math.abs(bandIndex(b.band) - bandIndex(monBand)),
        )[0];
      const dir = bandIndex(monBand) > bandIndex(nearest.band) ? 'in' : 'out';
      const mv = enc.move(slot.id, dir);
      log.push({ kind: 'move', actor: slot.id, from: mv.from, to: mv.to });
    }

    const attacks = mon.multiattackCount();
    for (let i = 0; i < attacks; i++) {
      if (enc.outcome() !== 'ongoing') break;
      const nowBand = enc.bandOf(slot.id);
      const pool = (enc.enemiesOf(slot.id) as Slotish[]).filter(
        (e) => hasRanged || e.band === nowBand,
      );
      if (pool.length === 0) break;
      const target = pool.sort((a, b) => a.ref.hp - b.ref.hp)[0];
      const ranged = target.band !== nowBand;
      const profile = profiles.find((p) => p.ranged === ranged) ?? profiles[0];
      resolveMonsterAttack(enc, slot.id, target.id, profile, log);
    }
  }

  const outcome = enc.outcome();
  const resolved: 'party-victory' | 'party-defeat' =
    outcome === 'party-defeat' ? 'party-defeat' : 'party-victory';
  const xpEarned = enc.xpEarned();
  log.push({ kind: 'end', outcome: resolved, xpEarned });
  return { outcome: resolved, xpEarned, rounds: enc.round };
}
