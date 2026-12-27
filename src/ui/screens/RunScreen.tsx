/**
 * The in-run screen: party panel, current room + actions, per-turn combat view, dungeon map.
 * Full-bleed three-column layout — the page itself never scrolls; each column does.
 *
 * Combat "juice" (P0): {@link useCombatFx} drips the engine's event stream out over time and
 * spawns transient floating numbers + target shakes off it. No engine changes — it's derived
 * entirely from `combat.events`. All motion is gated by the prefers-reduced-motion rule in
 * styles.css.
 *
 * @module ui/screens/RunScreen
 */

import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useGame } from '../context/GameContext';
import type { GameAction } from '../../game/state/actions';
import type { CreatureLook } from '../../game/state/GameStateManager';
import type { CombatChoice, MonsterIntent, ReachableSquare } from '../../game/combat/CombatSession';
import type { Coord } from '../../game/combat/grid';
import type { Character } from '../../engine/character';
import type { CombatEvent } from '../../game/combat/events';
import { roomLabel } from '../../game/dungeon/types';
import type { RoomNode, RoomKind } from '../../game/dungeon/types';
import type { Party } from '../../game/party/Party';
import { MAGIC_ITEMS, type Rarity } from '../../game/loot/magicItems';
import { TUNING } from '../../game/config/tuning';
import { Sigil } from '../art/Sigil';
import { RoomGlyph, roomAccent, roomTint } from '../art/RoomGlyph';
import { RoomBand } from '../art/RoomBand';
import { Portrait } from '../art/Portrait';
import { Crest } from '../art/Crest';
import { DepthGauge, Shaft } from '../art/Shaft';
import { depthHue, useDepthHue } from '../art/depth';
import { Wipe } from '../art/Wipe';
import { Tip } from '../art/Tip';
import {
  TerrainGlyph,
  terrainLabel,
  type HazardGlyphKind,
  type TerrainGlyphKind,
} from '../art/TerrainGlyph';
import { SceneBackdrop } from '../art/SceneBackdrop';
import { useIsNarrow } from '../hooks/useMediaQuery';
import { KeybindProvider, useKeybind } from '../keybinds/KeybindProvider';
import { MapPanel, MapButton, OverlayButton } from '../keybinds/MapPanel';
import { Board3D } from '../board3d/Board3D';
import { PuzzleBoard } from './PuzzleBoard';
import {
  DARK_KIND,
  FACES_KIND,
  FLOOR_KIND,
  HALL_KIND,
  HOARD_KIND,
  LOCK_KIND,
  SPAN_KIND,
  TOME_KIND,
  VAULT_KIND,
  boardIn,
} from './puzzleKinds';
import { asShown, hpLoss } from '../board3d/playback';
import { remember, savedBoard, savedLively } from '../board3d/prefs';
import type { BoardHandle } from '../board3d/scene';
import { GEAR_OVERLAY_ID, figureSpec, InventoryPanel } from '../inventory/InventoryPanel';
import {
  isMuted,
  setMuted,
  sfxCoin,
  sfxCrit,
  sfxDefeat,
  sfxDoor,
  sfxDown,
  sfxHeal,
  sfxHit,
  sfxMiss,
  sfxVictory,
} from '../audio/sfx';

export function RunScreen() {
  const { snapshot, map, party, notes, combat, execute, actionsNow, reset } = useGame();
  const narrow = useIsNarrow();
  /** Under the party, where a fight keeps its log when there is a column for it. */
  const [logSlot, setLogSlot] = useState<HTMLElement | null>(null);
  const floorRef = useRef<number | null>(null);
  const [floorWipe, setFloorWipe] = useState(0);
  // Focus returns to this masthead button when the map overlay closes (AE4).
  const mapBtnRef = useRef<HTMLButtonElement>(null);
  const [gearOf, setGearOf] = useState<string | null>(null);

  useEffect(() => {
    if (!snapshot) return;
    if (floorRef.current !== null && snapshot.floor !== floorRef.current) {
      setFloorWipe((k) => k + 1);
    }
    floorRef.current = snapshot.floor;
    // Only the floor number should retrigger this — not every snapshot update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.floor]);

  useDepthHue(snapshot?.floor ?? 1, map?.floors.length ?? 15);

  if (!snapshot || !map || !party) return null;

  if (snapshot.phase === 'victory' || snapshot.phase === 'game_over') {
    return (
      <EndScreen
        kind={snapshot.phase}
        xp={snapshot.stats.xpEarned}
        floor={snapshot.floor}
        totalFloors={map.floors.length}
        party={party}
        onReset={reset}
      />
    );
  }

  const room = map.rooms[snapshot.currentRoomId];
  const inCombat = snapshot.phase === 'combat' && combat;
  /** A board takes whatever height is left, so that nothing scrolls. A phone has none to spare. */
  const fit = !narrow && (!!inCombat || !!boardIn(snapshot.puzzle));
  const notesFeed = (
    <NotesFeed notes={notes} classes={party.members.map((m) => m.characterClass ?? '')} />
  );
  const roster = !inCombat ? (snapshot.pendingEncounter?.monsters ?? []) : [];
  const dread = computeDread(party, snapshot.floor, map.floors.length);

  // During a toll / gate prompt the party hasn't advanced into the room yet — the header must
  // name the room being decided on, not the just-cleared room they're standing in.
  const headerKind: RoomKind =
    snapshot.phase === 'toll' && snapshot.toll
      ? snapshot.toll.kind
      : snapshot.phase === 'gate' && snapshot.gate
        ? snapshot.gate.kind
        : room.kind;
  const headerTitle = inCombat
    ? `Combat, round ${combat!.turn?.round ?? 1}`
    : snapshot.phase === 'toll'
      ? 'Elite toll'
      : snapshot.phase === 'gate'
        ? 'Locked door'
        : snapshot.phase === 'spoils'
          ? 'Spoils'
          : roomLabel(room.kind);

  return (
    <KeybindProvider>
      <div className={`gt-screen${narrow ? ' gt-screen--scroll' : ''}`} style={S.screenPos}>
        <div style={{ ...S.vignette, opacity: dread * 0.4 }} aria-hidden />
        {floorWipe > 0 && <Wipe key={floorWipe} tone="var(--pitch)" />}

        <header className="gt-topbar gt-gutter" style={S.z2}>
          <span className="gt-wordmark">
            <Crest size={32} rays={false} />
            Grimtable
          </span>
          <div className="gt-hud">
            <Readout value={snapshot.stats.roomsCleared} label="rooms" />
            <Readout value={snapshot.stats.xpEarned} label="XP" />
            <Readout value={snapshot.gold} label="gp" />
            {snapshot.burden > 0 && <Readout value={snapshot.burden} label="Burden" />}
            {snapshot.favor > 0 && <Readout value={snapshot.favor} label="Favor" />}
            {snapshot.emberstone > 0 && <Readout value={snapshot.emberstone} label="Emberstone" />}
            <DreadMeter value={dread} />
            <SoundToggle />
            <OverlayButton bindKey="i" overlayId={GEAR_OVERLAY_ID} />
            <MapButton openerRef={mapBtnRef} />
          </div>
        </header>

        <div className="gt-run">
          <DepthGauge floor={snapshot.floor} total={map.floors.length} />
          <div
            className="gt-gutter"
            style={{ ...S.grid, ...S.z1, ...(narrow ? S.gridNarrow : null) }}
          >
            <aside
              className={narrow ? undefined : 'gt-party gt-scroll'}
              style={{ ...S.col, ...(narrow ? S.colNarrow : null) }}
            >
              <h3 className="gt-eyebrow">Party</h3>
              <div style={narrow ? S.partyRow : { display: 'contents' }}>
                {party.members.map((m) => (
                  <PartyCard
                    key={m.name}
                    c={m}
                    active={inCombat ? combat!.turn?.actorId === m.name : false}
                    onGear={() => setGearOf(m.name)}
                  />
                ))}
              </div>
              {inCombat && !narrow && <div ref={setLogSlot} className="gt-fightlog" />}
            </aside>

            <main
              className={narrow ? 'gt-main' : 'gt-main gt-scroll'}
              data-fit={fit || undefined}
              style={{ ...S.col, ...(narrow ? S.colNarrow : null) }}
            >
              <RoomBand kind={headerKind} title={headerTitle} slim={fit} />

              {/* A puzzle on a board shows its own, once the die has landed; a fight has them below. */}
              {!boardIn(snapshot.puzzle) && !inCombat && notesFeed}

              {roster.length > 0 && <MonsterRoster monsters={roster} />}

              {inCombat ? (
                <CombatView fit={fit} logSlot={logSlot}>
                  {notesFeed}
                </CombatView>
              ) : snapshot.phase === 'spoils' ? (
                <SpoilsView />
              ) : snapshot.phase === 'shop' ? (
                <ShopView />
              ) : snapshot.phase === 'rest' ? (
                <RestView />
              ) : snapshot.phase === 'event' ? (
                <EventView />
              ) : snapshot.phase === 'god' ? (
                <GodTrialView />
              ) : snapshot.phase === 'shrine' ? (
                <ShrineView />
              ) : snapshot.phase === 'forge' ? (
                <ForgeView />
              ) : snapshot.phase === 'puzzle' ? (
                <PuzzleRoomView />
              ) : snapshot.phase === 'gate' ? (
                <GateRoomView />
              ) : snapshot.phase === 'toll' ? (
                <TollRoomView />
              ) : snapshot.phase === 'bloodAltar' ? (
                <BloodAltarView />
              ) : snapshot.phase === 'quietRoom' ? (
                <QuietRoomView />
              ) : snapshot.phase === 'stash' ? (
                <StashRoomView />
              ) : snapshot.phase === 'reliquary' ? (
                <ReliquaryView />
              ) : snapshot.phase === 'boundAlly' ? (
                <BoundAllyRoomView />
              ) : snapshot.phase === 'mercCamp' ? (
                <MercCampRoomView />
              ) : snapshot.phase === 'gauntlet' ? (
                <GauntletView />
              ) : snapshot.phase === 'trapped' ? (
                <TrappedView />
              ) : snapshot.phase === 'arena' ? (
                <ArenaView />
              ) : snapshot.phase === 'collapsing' ? (
                <CollapseView />
              ) : snapshot.phase === 'cartographer' ? (
                <CartographerView />
              ) : (
                <div style={S.actions}>
                  {explorationActions(snapshot.phase, room, map.rooms).map(
                    ({ action, label }, i) => (
                      <button
                        key={i}
                        className="gt-btn"
                        onClick={() => {
                          sfxDoor();
                          execute(action);
                        }}
                      >
                        {label}
                      </button>
                    ),
                  )}
                  {snapshot.phase === 'exploration' &&
                    actionsNow()
                      .filter((a) => a.type === 'useConsumable')
                      .map((a, i) => (
                        <button
                          key={`c${i}`}
                          className="gt-btn gt-btn--item"
                          onClick={() => execute(a)}
                        >
                          Use {(a as Extract<GameAction, { type: 'useConsumable' }>).itemName}
                        </button>
                      ))}
                </div>
              )}
            </main>
          </div>
        </div>

        <MapPanel openerRef={mapBtnRef}>
          <MapView />
          <MapLegend />
        </MapPanel>
        <InventoryPanel who={gearOf} onWho={setGearOf} />
      </div>
    </KeybindProvider>
  );
}

/** A figure and what it counts. */
function Readout({ value, label }: { value: number; label: string }) {
  return (
    <span className="gt-readout">
      <b>{value}</b> {label}
    </span>
  );
}

function SoundToggle() {
  const [muted, setLocalMuted] = useState(isMuted());
  return (
    <button
      className="gt-tool"
      onClick={() => {
        const next = !muted;
        setMuted(next);
        setLocalMuted(next);
      }}
    >
      {muted ? 'Sound off' : 'Sound on'}
    </button>
  );
}

/* --------------------------------------------------------------------------- *
 * dread — a purely presentational "peril" reading. No engine/save state: it's
 * derived live from the party's current HP and how deep the run has gone, so it
 * tracks reality exactly and settles back down the moment the party heals.
 * --------------------------------------------------------------------------- */

function computeDread(party: Party, floor: number, totalFloors: number): number {
  const living = party.members.filter((m) => !m.isDead());
  if (living.length === 0) return 1;
  const pcts = party.members.map((m) => Math.max(0, m.hp) / Math.max(1, m.maxHP));
  const avg = pcts.reduce((a, b) => a + b, 0) / pcts.length;
  const lowest = Math.min(...pcts);
  const depth = totalFloors > 0 ? floor / totalFloors : 0;
  const { WOUND_AVG, WOUND_LOW, DEPTH, DEPTH_GAMMA } = TUNING.PERIL;
  const raw = WOUND_AVG * (1 - avg) + WOUND_LOW * (1 - lowest) + DEPTH * depth ** DEPTH_GAMMA;
  return Math.max(0, Math.min(1, raw));
}

function DreadMeter({ value }: { value: number }) {
  const hue =
    value < 0.5 ? 'var(--verd-lit)' : value < 0.8 ? 'var(--brass-lit)' : 'var(--oxblood-lit)';
  return (
    <Tip
      align="end"
      content={`Peril ${Math.round(value * 100)}% — party wounds + how deep the run has gone`}
    >
      <span className="gt-readout" style={S.dreadWrap}>
        Peril
        <span style={S.dreadTrack}>
          <span style={{ ...S.dreadFill, width: `${value * 100}%`, background: hue }} />
        </span>
      </span>
    </Tip>
  );
}

/* --------------------------------------------------------------------------- *
 * combat FX: drip the event stream, spawn floating numbers + shakes off it.
 * --------------------------------------------------------------------------- */

type FxVariant = 'dmg' | 'crit' | 'heal' | 'xp' | 'miss' | 'down';
interface Fx {
  key: number;
  targetId: string;
  variant: FxVariant;
  text: string;
  /** shake magnitude applied to the target token: 0 none, 1 light, 2 heavy. */
  shake: 0 | 1 | 2;
}

let fxSeq = 0;
const mkFx = (targetId: string, variant: FxVariant, text: string, shake: 0 | 1 | 2): Fx => ({
  key: ++fxSeq,
  targetId,
  variant,
  text,
  shake,
});

function fxForEvent(e: CombatEvent): Fx[] {
  switch (e.kind) {
    case 'attack':
      if (e.outcome === 'miss' || e.outcome === 'critical-miss')
        return [mkFx(e.target, 'miss', 'miss', 0)];
      if (e.outcome === 'crit') return [mkFx(e.target, 'crit', `${e.damage}!`, 2)];
      return [mkFx(e.target, 'dmg', `${e.damage}`, 1)];
    case 'save':
      if (e.ability === 'heal' && e.total > 0) return [mkFx(e.who, 'heal', `+${e.total}`, 0)];
      {
        const loss = hpLoss(e);
        return loss ? [mkFx(e.who, 'dmg', `${loss.by}`, 1)] : [];
      }
    case 'defeated':
      return [mkFx(e.who, 'xp', `+${e.xp} xp`, 0)];
    case 'downed':
      return [mkFx(e.who, 'down', 'down', 1)];
    case 'dead':
      return [mkFx(e.who, 'down', 'slain', 1)];
    default:
      return [];
  }
}

function sfxForEvent(e: CombatEvent): void {
  switch (e.kind) {
    case 'attack':
      if (e.outcome === 'crit') sfxCrit();
      else if (e.outcome === 'miss' || e.outcome === 'critical-miss') sfxMiss();
      else if (e.damage > 0) sfxHit();
      return;
    case 'save':
      if (e.ability === 'heal' && e.total > 0) sfxHeal();
      return;
    case 'downed':
    case 'dead':
      sfxDown();
      return;
    case 'end':
      if (e.outcome === 'party-victory') sfxVictory();
      else sfxDefeat();
      return;
    default:
      return;
  }
}

function delayFor(e: CombatEvent, backlog: number): number {
  // Big batch (auto-resolve, or catching up): a quick cascade, not an instant dump.
  if (backlog > 40) return 12;
  if (backlog > 16) return 34;
  switch (e.kind) {
    case 'attack':
      return e.outcome === 'crit' ? 150 : e.damage > 0 ? 95 : 55;
    case 'save':
      return 105;
    case 'defeated':
    case 'round':
      return 130;
    case 'turn':
      return 70;
    default:
      return 45;
  }
}

type Act = BoardHandle['play'];

/**
 * How many events to show, and the live floating-FX list. With `act` (the 3D board), each event is
 * acted out and lands on impact; `waiting` holds everything until that board is up. `skip` shows
 * the rest at once.
 */
function useCombatFx(
  events: CombatEvent[],
  act: Act | null,
  waiting: boolean,
): { revealed: number; fx: Fx[]; acting: boolean; skip: () => void } {
  const [revealed, setRevealed] = useState(0);
  const [fx, setFx] = useState<Fx[]>([]);
  // Still finishing a movement after its event has landed.
  const [acting, setActing] = useState(false);
  const revealedRef = useRef(0);
  const stop = useRef<() => void>(() => {});
  useEffect(() => {
    revealedRef.current = revealed;
  }, [revealed]);

  useEffect(() => {
    // A new/shorter event array means a fresh combat — snap to it, clear FX.
    if (events.length < revealedRef.current) {
      setRevealed(events.length);
      setFx([]);
      return;
    }
    let cur = revealedRef.current;
    if (waiting || cur >= events.length) return;

    let cancelled = false;
    const spawn = (items: Fx[]) => {
      if (!items.length) return;
      setFx((prev) => [...prev, ...items]);
      window.setTimeout(() => {
        setFx((prev) => prev.filter((f) => !items.some((i) => i.key === f.key)));
      }, 950);
    };
    const step = () => {
      if (cancelled) return;
      if (cur >= events.length) return setActing(false);
      const e = events[cur];
      const left = events.length - cur;
      // A long queue (a big monster phase) plays quicker, so waiting never drags.
      const timing = act?.(e, left > 30 ? 0.5 : left > 14 ? 0.75 : 1);
      const land = () => {
        if (cancelled) return;
        spawn(fxForEvent(e));
        sfxForEvent(e);
        cur += 1;
        setRevealed(cur);
        window.setTimeout(step, timing ? timing.total - timing.impact : delayFor(e, left - 1));
      };
      if (!timing) return land();
      setActing(true);
      window.setTimeout(land, timing.impact);
    };
    const t = window.setTimeout(step, 24);
    stop.current = () => {
      cancelled = true;
      window.clearTimeout(t);
      setActing(false);
    };
    return () => stop.current();
  }, [events, act, waiting]);

  const skip = () => {
    stop.current();
    revealedRef.current = events.length;
    setRevealed(events.length);
  };
  return { revealed, fx, acting, skip };
}

/* --------------------------------------------------------------------------- *
 * notes feed — the centre column's running log of what just happened. Known
 * shapes (level-up, loot, fight result, rest) render as toned callouts; anything
 * else stays a plain line. Pure string classification, no engine hooks.
 * --------------------------------------------------------------------------- */

const RARITY_TONE: Record<Rarity, string> = {
  common: 'var(--bone-dim)',
  uncommon: 'var(--verd-lit)',
  rare: 'var(--accent-blue)',
  'very-rare': 'var(--violet)',
  legendary: 'var(--brass-lit)',
};

type NoteView =
  | { kind: 'levelup'; level: number }
  | {
      kind: 'loot';
      item: string;
      rarity?: Rarity;
      who?: string;
      equipped: boolean;
      effect?: string;
    }
  | { kind: 'gold'; amount: number }
  | { kind: 'good'; text: string }
  | { kind: 'bad'; text: string }
  | { kind: 'rest'; text: string }
  | { kind: 'plain'; text: string };

const RARITIES = new Set<string>(['common', 'uncommon', 'rare', 'very-rare', 'legendary']);
const itemEffect = (name: string) => MAGIC_ITEMS.find((m) => m.name === name)?.note;

function classifyNote(text: string): NoteView {
  const lvl = /reaches level (\d+)/i.exec(text);
  if (lvl) return { kind: 'levelup', level: Number(lvl[1]) };

  const bought = /^Bought (.+?) for \d+ gp → (.+?)( \[equipped\])?\.?$/.exec(text);
  if (bought)
    return {
      kind: 'loot',
      item: bought[1],
      who: bought[2],
      equipped: !!bought[3],
      effect: itemEffect(bought[1]),
    };

  const drop =
    /^(.+?) \((common|uncommon|rare|very-rare|legendary)\) → (.+?)( \[equipped\])?\.?$/.exec(text);
  if (drop && RARITIES.has(drop[2]))
    return {
      kind: 'loot',
      item: drop[1],
      rarity: drop[2] as Rarity,
      who: drop[3],
      equipped: !!drop[4],
      effect: itemEffect(drop[1]),
    };

  const gold = /^Treasure! (\d+) gp\.?$/.exec(text);
  if (gold) return { kind: 'gold', amount: Number(gold[1]) };

  if (/\bvictory\b|dungeon is cleared/i.test(text)) return { kind: 'good', text };
  if (/party has fallen|the table is cleared/i.test(text)) return { kind: 'bad', text };
  if (/long rest|short rest|safe room|shrine|takes a (long|short) rest/i.test(text))
    return { kind: 'rest', text };

  return { kind: 'plain', text };
}

function NotesFeed({ notes, classes }: { notes: string[]; classes: string[] }) {
  return (
    <div className="gt-frame" style={S.notes}>
      {notes.map((n, i) => (
        <NoteLine key={i} note={classifyNote(n)} classes={classes} />
      ))}
    </div>
  );
}

function NoteLine({ note, classes }: { note: NoteView; classes: string[] }) {
  switch (note.kind) {
    case 'levelup':
      return (
        <div style={S.noteLevel}>
          <span className="gt-lozenge" style={{ color: 'var(--brass-lit)' }} />
          <span style={S.noteLevelText}>The party reaches level {note.level}</span>
          <span style={S.noteLevelSigils}>
            {classes.map((c, i) => (
              <Sigil key={i} cls={c} size={16} />
            ))}
          </span>
        </div>
      );
    case 'loot': {
      const tone = note.rarity ? RARITY_TONE[note.rarity] : 'var(--brass-lit)';
      return (
        <div style={S.noteLoot}>
          <div style={S.noteLootHead}>
            <strong style={{ color: tone }}>{note.item}</strong>
            {note.rarity && <span style={S.dim}>{note.rarity}</span>}
            {note.who && <span style={S.dim}>→ {note.who}</span>}
            <span style={{ ...S.dim, color: note.equipped ? 'var(--verd-lit)' : undefined }}>
              {note.equipped ? 'equipped' : 'in the pack'}
            </span>
          </div>
          {note.effect && <p style={S.noteLootEffect}>{note.effect}</p>}
        </div>
      );
    }
    case 'gold':
      return (
        <div style={S.noteCallout}>
          <span style={{ color: 'var(--brass-lit)', fontWeight: 700 }}>+{note.amount} gp</span>
          <span style={S.dim}>found in the hoard.</span>
        </div>
      );
    case 'good':
      return <p style={{ ...S.note, color: 'var(--brass-lit)' }}>{note.text}</p>;
    case 'bad':
      return <p style={{ ...S.note, color: 'var(--oxblood-lit)' }}>{note.text}</p>;
    case 'rest':
      return <p style={{ ...S.note, color: 'var(--verd-lit)' }}>{note.text}</p>;
    default:
      return <p style={S.note}>{note.text}</p>;
  }
}

function RestView() {
  const { snapshot, execute } = useGame();
  if (!snapshot) return null;
  const shorts = snapshot.shortRestsRemaining;
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent('rest')),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name="rest" scrim="center" opacity={0.28} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent('rest') }}>
          <RoomGlyph kind="rest" size={34} />
          <span className="gt-eyebrow">A safe room</span>
        </div>
        <button className="gt-choice" onClick={() => execute({ type: 'longRest' })}>
          <span className="gt-choice__name">Long rest</span>
          <span className="gt-choice__desc">Restore all HP, spell slots, and class resources.</span>
        </button>
        <button
          className="gt-choice"
          disabled={shorts <= 0}
          onClick={() => execute({ type: 'shortRest' })}
        >
          <span className="gt-choice__name">Short rest</span>
          <span className="gt-choice__desc">
            Spend hit dice, refresh short-rest resources — {shorts} left this floor.
          </span>
        </button>
        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'leaveRest' })}
        >
          Move on
        </button>
      </div>
    </div>
  );
}

type OrderEntry = {
  id: string;
  side: 'party' | 'monsters';
  down: boolean;
  art?: string;
  img?: string;
};

/** Initiative order for the fight — active pulses, combatants who've gone this round dim, downed fade. */
function InitiativeStrip({ order, activeId }: { order: OrderEntry[]; activeId?: string }) {
  if (order.length === 0) return null;
  const activeIdx = order.findIndex((o) => o.id === activeId);
  return (
    <div className="gt-initiative" style={S.initStrip}>
      <span style={S.initRound}>Turn order</span>
      {order.map((o, i) => {
        const isActive = o.id === activeId;
        const acted = activeIdx >= 0 && i < activeIdx; // fixed order → earlier entries have already acted
        return (
          <Tip key={o.id} content={o.id} placement="bottom">
            <span
              className={`gt-counter${o.side === 'party' ? '' : ' gt-counter--foe'}`}
              data-active={isActive}
              style={{ ...S.initChip, opacity: o.down ? 0.3 : acted ? 0.55 : 1 }}
            >
              {o.side === 'party' ? <Sigil cls={o.art ?? ''} size={22} /> : o.id[0]?.toUpperCase()}
            </span>
          </Tip>
        );
      })}
    </div>
  );
}

/** The log goes in `logSlot`, or under the board when there is none; `children` go with it. */
function CombatView({
  fit,
  logSlot,
  children,
}: {
  fit: boolean;
  logSlot: HTMLElement | null;
  children: ReactNode;
}) {
  const { combat, party, execute, leaveFight, aoePreview, breathPreview } = useGame();
  const [board, setBoard] = useState(savedBoard);
  const [no3D, setNo3D] = useState(false);
  const flat = board === 'flat' || no3D;
  const [lively, setLively] = useState(savedLively);
  // Wrapped, because a bare function in state would be called as an updater.
  const [stage, setStage] = useState<{ play: Act } | null>(null);
  const animated = lively && !flat;
  const { revealed, fx, acting, skip } = useCombatFx(
    combat?.events ?? EMPTY_EVENTS,
    animated ? (stage?.play ?? null) : null,
    animated && !stage,
  );
  const playing = animated && !!combat && (acting || revealed < combat.events.length);
  // Once every blow has landed the player may act: the last swing finishes behind their back.
  const busy = playing && revealed < combat.events.length;
  // Hit points at the last moment nothing was playing, for the bars to count down from.
  const [before, setBefore] = useState<ReadonlyMap<string, number>>(new Map());
  const [settled, setSettled] = useState<unknown>(null);
  if (combat && !playing && settled !== combat) {
    setSettled(combat);
    setBefore(new Map(combat.tokens.map((t) => [t.id, t.hp])));
  }
  // The fight is over once its last blow has been seen: at once, or after a beat if it was acted.
  const over = !!combat && !combat.turn;
  useEffect(() => {
    if (!over || playing) return;
    const t = window.setTimeout(leaveFight, animated ? 650 : 0);
    return () => window.clearTimeout(t);
  }, [over, playing, animated, leaveFight]);
  /** The area attack being placed. Everything else is chosen from a creature's own menu. */
  const [pending, setPending] = useState<TrayAction | null>(null);
  /** Whose menu is open, and what had the focus before it. */
  const [menu, setMenu] = useState<string | null>(null);
  const opener = useRef<Element | null>(null);
  // Free-aim reticle: cursor position over the battlemap in content px (border- and scroll-
  // adjusted), or null when the pointer is away / no action is being aimed.
  const [aimPx, setAimPx] = useState<{ x: number; y: number } | null>(null);
  // The *latched* last reachable square the pointer was over. It survives the
  // pointer moving onto a token or dead space so the route stays drawn while the player reads
  // an enemy's threat wash.
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  // The enemy token the pointer is over — its next-turn strike envelope washes the grid.
  const [hoveredEnemyId, setHoveredEnemyId] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  /** The flat board's scale: its squares are a fixed size, and the screen may not have room. */
  const [shrink, setShrink] = useState(1);

  const actorId = combat?.turn?.actorId;
  // Drop any half-picked action the moment the turn advances (render-phase guard, not an effect).
  const [seenActor, setSeenActor] = useState(actorId);
  if (actorId !== seenActor) {
    setSeenActor(actorId);
    setPending(null);
    setMenu(null);
    setAimPx(null);
    setHoverIdx(null);
    // `hoveredEnemyId` is deliberately NOT reset here — the wash render is gated on the PC turn
    // (see `hoveredEnemyThreat`), so keeping the id lets a stationary pointer's wash re-appear
    // against the new turn's threat data without needing a fresh pointer-enter.
  }

  // Drop a hovered enemy that has left the fight (died mid-turn with no pointer-leave event).
  useEffect(() => {
    if (hoveredEnemyId && combat && !combat.threats.some((t) => t.id === hoveredEnemyId)) {
      setHoveredEnemyId(null);
    }
  }, [combat, hoveredEnemyId]);

  const closeMenu = () => {
    setMenu(null);
    if (opener.current instanceof HTMLElement) opener.current.focus();
  };

  // Escape closes the open menu or gives up an aim. Registered through the keybind registry
  // (KTD3) — the provider owns the only run-screen keydown listener and only dispatches here
  // when no overlay is open, so a panel-closing Escape never also cancels an aim. A no-op when
  // there is nothing to cancel.
  useKeybind({
    key: 'Escape',
    label: 'Cancel',
    action: () => {
      if (menu) closeMenu();
      else if (pending) {
        setPending(null);
        setAimPx(null);
      }
    },
  });

  /** Shrink the flat board to the room it has. */
  const { width: cols = 1, height: rows = 1 } = combat?.battlefield ?? {};
  const roomRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !fit || typeof ResizeObserver === 'undefined') return setShrink(1);
      const watch = new ResizeObserver(() =>
        setShrink(
          Math.min(
            1,
            el.clientWidth / (cols * STRIDE + 6),
            el.clientHeight / (rows * STRIDE + 6),
          ),
        ),
      );
      watch.observe(el);
      return () => watch.disconnect();
    },
    [fit, cols, rows],
  );
  if (!combat) return null;
  const intentByMonster = new Map(combat.intents.map((i) => [i.monsterId, i]));
  const isPCTurn = !!combat.turn?.isPC;
  const moveChoice = combat.choices.find(
    (c): c is Extract<CombatChoice, { kind: 'move' }> => c.kind === 'move',
  );
  const bf = combat.battlefield;
  const wallSet = new Set(bf.walls);
  const diffSet = new Set(bf.difficult);
  const coverSet = new Set(bf.halfCover);
  const hazardMap = new Map<number, HazardGlyphKind>(bf.hazards.map((h) => [h.index, h.kind]));
  // Where the hero can go is always lit on their turn, unless an area is being placed.
  const moving = isPCTurn && !pending && !busy;
  // Reachable squares, keyed by flat index; the highlight boundary and the per-square
  // provoke tint both read from this one map.
  const reachByIndex = new Map<number, ReachableSquare>(
    moving && moveChoice ? moveChoice.reachable.map((s) => [s.pos.y * bf.width + s.pos.x, s]) : [],
  );

  // The latched hover route: `hoveredPath` looks the entry up by `hoverIdx` and each entry's
  // path ends on its own square, so the head cell's flat index is exactly `hoverIdx`.
  const hp = hoveredPath(reachByIndex, menu ? null : hoverIdx);
  // Path cells (excluding the actor's own start square) and the subset that provoke.
  const pathCells = new Set(hp ? hp.path.slice(1).map((c) => c.y * bf.width + c.x) : []);
  const provokeCells = new Set(
    hp ? hp.provokeSteps.map((si) => hp.path[si].y * bf.width + hp.path[si].x) : [],
  );
  const headIdx = hp ? hoverIdx : null;
  const headCostFt = headIdx != null ? (reachByIndex.get(headIdx)?.costFt ?? null) : null;

  // Enemy threat wash — only the hovered enemy's squares are ever consulted, read straight from
  // the per-snapshot DTO field.
  const hoveredEnemyThreat =
    hoveredEnemyId && isPCTurn ? combat.threats.find((t) => t.id === hoveredEnemyId) : undefined;
  const threatSet: ReadonlySet<number> = hoveredEnemyThreat
    ? new Set(hoveredEnemyThreat.squares)
    : EMPTY_THREAT;

  // --- free-aim reticle state (derived; recomputed as the cursor moves) ---
  const pendingFirst = pending?.subChoices[0];
  const aiming = !!pending;
  const aimCell = aiming && aimPx ? pxToCell(aimPx.x, aimPx.y, STRIDE, bf.width, bf.height) : null;
  const aoe =
    aimCell && pendingFirst
      ? pendingFirst.kind === 'breathWeapon'
        ? breathPreview(aimCell)
        : pendingFirst.kind === 'cast'
          ? aoePreview(pendingFirst.spellSlug, aimCell)
          : null
      : null;
  const tokenAt = new Map(combat.tokens.map((c) => [c.y * bf.width + c.x, c]));
  // Squares a foe's announced area attack would cover as the board stands now.
  const dangerSet = new Set(
    combat.intents.flatMap((i) => (i.special?.zone ?? []).map((p) => p.y * bf.width + p.x)),
  );

  const readLocal = (e: { clientX: number; clientY: number }): { x: number; y: number } | null => {
    const el = gridRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / shrink - el.clientLeft + el.scrollLeft,
      y: (e.clientY - r.top) / shrink - el.clientTop + el.scrollTop,
    };
  };

  const dispatchAoe = (cell: { x: number; y: number }) => {
    const first = pending?.subChoices[0];
    if (first?.kind === 'breathWeapon') {
      execute({
        type: 'combatChoice',
        choice: { kind: 'breathWeapon', aim: cell, label: 'Breath Weapon' },
      } as GameAction);
    } else if (first?.kind === 'cast') {
      execute({
        type: 'combatChoice',
        choice: {
          kind: 'cast',
          spellSlug: first.spellSlug,
          slotLevel: first.slotLevel,
          // Advisory only — resolveSpell recomputes the caught set from `origin`.
          targetIds: aoe?.caughtIds ?? [],
          origin: cell,
          label: first.label,
          castKind: first.castKind,
        },
      } as GameAction);
    }
    setPending(null);
    setAimPx(null);
  };

  const byId = new Map(combat.tokens.map((t) => [t.id, t]));
  /** Someone the hero can do something to, or at least ask about. */
  const mayAsk = (t: CombatToken | undefined) =>
    isPCTurn && !pending && !!t && !(t.down && t.side === 'monsters');
  const openMenu = (id: string) => {
    if (!mayAsk(byId.get(id))) return;
    if (menu === id) return closeMenu();
    if (!menu) opener.current = document.activeElement;
    setHoverIdx(null);
    setMenu(id);
  };
  const menuTok = menu && !busy && mayAsk(byId.get(menu)) ? byId.get(menu)! : null;
  const choose = (o: MenuOption) => {
    closeMenu();
    if (!o.aim) return execute({ type: 'combatChoice', choice: o.choice } as GameAction);
    // An area starts over whoever was asked about, so confirming is often all that is left.
    setPending(o.aim);
    setAimPx(menuTok && { x: (menuTok.x + 0.5) * STRIDE, y: (menuTok.y + 0.5) * STRIDE });
  };
  const moveTo = (x: number, y: number) => {
    execute({
      type: 'combatChoice',
      choice: { kind: 'moveTo', dest: { x, y }, path: [], label: 'Move' },
    } as GameAction);
    setMenu(null);
    setHoverIdx(null);
  };

  /* -- the 3D board speaks in squares; the flat one's pixel handlers below do the same jobs -- */
  const pointAt = (sq: Coord | null) => {
    if (aiming) {
      // Leaving the board keeps the aim, so the button under it can still place it.
      if (sq) setAimPx({ x: (sq.x + 0.5) * STRIDE, y: (sq.y + 0.5) * STRIDE });
      return;
    }
    const idx = sq ? sq.y * bf.width + sq.x : null;
    if (idx == null || reachByIndex.has(idx)) setHoverIdx(idx);
  };
  const actAt = (sq: Coord, id: string | null) => {
    if (aiming) {
      if (aimCell?.x === sq.x && aimCell.y === sq.y && aoe?.legal) dispatchAoe(aimCell);
    } else if (id && mayAsk(byId.get(id))) openMenu(id);
    else if (menu) closeMenu();
    else if (reachByIndex.has(sq.y * bf.width + sq.x)) moveTo(sq.x, sq.y);
  };
  const targeted = new Set(aiming ? aoe?.caughtIds : menuTok ? [menuTok.id] : []);
  // Part-way through a playback the board shows the past, and none of the choices to come.
  const shown = busy ? asShown(combat.tokens, combat.events.slice(revealed), before) : combat.tokens;
  const shownById = new Map(shown.map((t) => [t.id, t]));
  const turnsSeen = combat.events.slice(0, revealed).flatMap((e) => (e.kind === 'turn' ? [e.actor] : []));
  const actingId = (busy && turnsSeen.at(-1)) || actorId;
  const describe = (sq: Coord | null, id: string | null) => {
    const t = id ? byId.get(id) : undefined;
    const i = sq ? sq.y * bf.width + sq.x : -1;
    if (t) return [`${t.id}, ${t.hp}/${t.maxHp} HP`, heightLabel(bf.elevation?.[i])].filter(Boolean).join(', ');
    const kind = wallSet.has(i)
      ? 'wall'
      : (hazardMap.get(i) ?? (diffSet.has(i) ? 'difficult' : coverSet.has(i) ? 'cover' : null));
    return [kind && terrainLabel(kind), heightLabel(bf.elevation?.[i])].filter(Boolean).join('. ');
  };

  const menuBox = menuTok && (
    <CreatureMenu
      key={menuTok.id}
      tok={menuTok}
      options={menuFor(menuTok, actorId!, groupByAction(combat.choices)).sort(
        (a, b) => +!!a.aim - +!!b.aim, // what is aimed at them comes before what has to be placed
      )}
      nothing={
        menuTok.side === 'party'
          ? menuTok.id === actorId
            ? 'Nothing left but to move or end the turn.'
            : 'Nothing to do for them from here.'
          : combat.turn?.actionLeft
            ? 'Nothing reaches from here. Move closer, or find a clear line.'
            : 'Your action is spent.'
      }
      onChoose={choose}
    />
  );
  const log = (
    <>
      <CombatLogView events={combat.events.slice(0, revealed).slice(-80)} />
      {children}
    </>
  );
  /** Beside the token if there is room, else under it. The 3D board places its own. */
  const placeFlat = (el: HTMLDivElement | null) => {
    const grid = gridRef.current;
    if (!el || !grid || !menuTok) return;
    const at = tokenCenterPx(menuTok, STRIDE, CELL);
    const half = ((menuTok.size * STRIDE) / 2) * shrink + 6;
    const [x, y] = [(at.x - grid.scrollLeft) * shrink, (at.y - grid.scrollTop) * shrink];
    const [w, h, room] = [el.offsetWidth, el.offsetHeight, el.parentElement!.offsetWidth];
    const low = Math.max(0, el.parentElement!.offsetHeight - h);
    const beside = x + half + w <= room ? x + half : x - half - w >= 0 ? x - half - w : null;
    el.style.left = `${beside ?? Math.max(0, Math.min(room - w, x - w / 2))}px`;
    el.style.top = `${beside == null ? y + half : Math.max(0, fit ? Math.min(low, y - h / 2) : y - h / 2)}px`;
  };

  return (
    <div className="gt-combat" data-board={flat ? 'flat' : '3d'}>
      <div className="gt-combathead">
        <InitiativeStrip order={combat.order} activeId={actorId} />
        <FoeBrief tokens={combat.tokens} intents={intentByMonster} />
        <button
          className="gt-tool gt-boardswitch"
          disabled={no3D}
          onClick={() => {
            const next = flat ? '3d' : 'flat';
            setBoard(next);
            remember('gt-board', next);
          }}
        >
          {no3D ? '3D board needs WebGL' : flat ? 'Switch to 3D board' : 'Switch to flat board'}
        </button>
      </div>
      {!flat && (
        <Board3D
          field={bf}
          pieces={shown.map((t) => {
            const hero = party?.members.find((m) => m.name === t.id);
            return {
              id: t.id,
              side: t.side,
              x: t.x,
              y: t.y,
              size: t.size,
              down: t.down,
              model: t.look ? { creature: t.look } : { hero: figureSpec(hero!) },
            };
          })}
          marks={{
            reach: new Set(reachByIndex.keys()),
            provoke: new Set([
              ...[...reachByIndex].filter(([i, s]) => s.provokes && !pathCells.has(i)).map(([i]) => i),
              ...provokeCells,
            ]),
            route: hp?.path ?? [],
            threat: busy ? EMPTY_THREAT : threatSet,
            danger: busy ? EMPTY_THREAT : dangerSet,
            zone: EMPTY_THREAT,
            aim: aoe ? { squares: aoe.zone, legal: aoe.legal } : null,
            cursor: aimCell,
            active: actingId,
            targets: targeted,
            locked: menuTok?.id ?? null,
          }}
          chip={
            hp && headCostFt != null
              ? { square: hp.path[hp.path.length - 1], text: `${headCostFt} ft` }
              : null
          }
          aiming={aiming ? 'square' : isPCTurn ? 'walk' : null}
          pinned={menuBox && { square: menuTok, content: menuBox }}
          plate={(id) => {
            const t = shownById.get(id);
            return (
              t && (
                <Plate
                  c={t}
                  active={id === actingId}
                  targeted={targeted.has(id)}
                  selectable={mayAsk(byId.get(id))}
                  fx={fx.filter((f) => f.targetId === id)}
                  onSelect={openMenu}
                  intent={!busy && t.side === 'monsters' ? intentByMonster.get(id) : undefined}
                />
              )
            );
          }}
          describe={describe}
          onPoint={pointAt}
          onAct={actAt}
          onHoverFoe={setHoveredEnemyId}
          onFail={() => setNo3D(true)}
          playing={playing}
          onSkip={() => {
            skip();
            return !busy;
          }}
          onReady={(b) => setStage(b && { play: b.play })}
          lively={lively}
          onLively={(on) => {
            setLively(on);
            remember('gt-lively', on ? '1' : '0');
          }}
        />
      )}
      {flat && (
      <div className="gt-flatroom" ref={roomRef}>
      <div className="gt-flatstage">
      <div
        ref={gridRef}
        className="gt-board"
        onPointerMove={(e) => {
          const p = readLocal(e);
          if (!p) return;
          if (aiming) return setAimPx(p);
          if (e.pointerType === 'touch') return; // a finger picks its route by tapping
          const cell = pxToCell(p.x, p.y, STRIDE, bf.width, bf.height);
          const idx = cell && cell.y * bf.width + cell.x;
          // Latch: only follow the pointer onto another *reachable* square. Moving onto a
          // token or dead space keeps the last route drawn (F2).
          if (idx != null && reachByIndex.has(idx)) setHoverIdx(idx);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'touch' || aiming) return;
          setHoverIdx(null);
          setHoveredEnemyId(null);
        }}
        onClick={() => {
          if (aimCell && aoe?.legal) dispatchAoe(aimCell);
          else if (menu) closeMenu();
        }}
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${bf.width}, ${CELL}px)`,
          gridTemplateRows: `repeat(${bf.height}, ${CELL}px)`,
          gap: 1,
          margin: '0 auto',
          width: 'max-content',
          maxWidth: '100%',
          maxHeight: fit ? undefined : '62vh',
          zoom: shrink,
          overflow: 'auto',
          overscrollBehavior: 'contain',
          position: 'relative',
          cursor: aiming ? 'crosshair' : undefined,
        }}
      >
        {Array.from({ length: bf.width * bf.height }, (_, i) => {
          const x = i % bf.width;
          const y = Math.floor(i / bf.width);
          const tok = tokenAt.get(i);
          const isReach = reachByIndex.has(i);
          const isWall = wallSet.has(i);
          // Precedence: wall > hazard > difficult > cover > open. Briar is the exception — it
          // keeps the `difficult` glyph (double-move-cost cue) and layers on a hazard tint.
          const hazKind = hazardMap.get(i);
          const terrain: TerrainGlyphKind | null = isWall
            ? 'wall'
            : hazKind && hazKind !== 'briar'
              ? hazKind
              : diffSet.has(i)
                ? 'difficult'
                : coverSet.has(i)
                  ? 'cover'
                  : null;
          const hazTint =
            !isWall && hazKind
              ? hazKind === 'emberVent'
                ? 'color-mix(in srgb, var(--brass) 40%, var(--slab))'
                : hazKind === 'noxiousGas'
                  ? 'color-mix(in srgb, var(--verd) 42%, var(--slab))'
                  : hazKind === 'spikePit'
                    ? 'color-mix(in srgb, var(--ash) 34%, var(--slab))'
                    : 'color-mix(in srgb, var(--brass) 22%, var(--verd) 12%)' // briar
              : null;
          const relief = reliefAt(bf.elevation, bf.width, i);
          const bg = isWall
            ? 'var(--line-lit)'
            : (hazTint ??
              (terrain === 'difficult'
                ? 'color-mix(in srgb, var(--verd) 30%, var(--slab))'
                : terrain === 'cover'
                  ? 'color-mix(in srgb, var(--brass) 24%, var(--slab))'
                  : 'var(--slab)'));
          // Tactical overlay: the per-square safe/provoke tint, the hovered route's per-step
          // tint, and the hovered enemy's threat wash — resolveCellOverlay composes them so a
          // cell that is both a provoke step and inside the wash reads as both.
          const ov = resolveCellOverlay({
            isWall,
            reachable: isReach,
            squareProvokes: reachByIndex.get(i)?.provokes ?? false,
            onHoveredPath: pathCells.has(i),
            hoveredStepProvokes: provokeCells.has(i),
            inThreat: threatSet.has(i),
            inDanger: dangerSet.has(i),
          });
          const ovStyle = overlayStyle(ov);
          const chipAnchor =
            i === headIdx && headCostFt != null ? costChipAnchor(x, y, bf.width) : null;
          return (
            <div
              key={i}
              onClick={
                isReach && !menu
                  ? (e) => {
                      // A finger has no hover: the first tap shows the route, the second walks it.
                      const { pointerType } = e.nativeEvent as globalThis.PointerEvent;
                      if (pointerType === 'touch' && hoverIdx !== i) setHoverIdx(i);
                      else moveTo(x, y);
                    }
                  : undefined
              }
              title={describe({ x, y }, null) || undefined}
              style={{
                width: CELL,
                height: CELL,
                // Fold the overlay hatch into the shorthand so it can't be dropped by a later
                // key reorder (a bare `backgroundImage` after `background` only survives by
                // React's insertion order).
                background: [ovStyle.backgroundImage, relief?.background, bg].filter(Boolean).join(', '),
                outline:
                  ovStyle.outline ??
                  (isReach
                    ? '1px solid var(--brass-lit)'
                    : isWall
                      ? '1px solid color-mix(in srgb, var(--line-lit) 60%, transparent)'
                      : '1px solid color-mix(in srgb, var(--line) 40%, transparent)'),
                outlineOffset: -1,
                boxShadow:
                  ovStyle.boxShadow ??
                  (isWall ? 'inset 0 -7px 0 var(--line)' : undefined),
                cursor: isReach ? 'pointer' : undefined,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                position: 'relative',
              }}
            >
              {relief?.label && !tok && (
                <span aria-hidden="true" style={S.heightMark}>
                  {relief.label}
                </span>
              )}
              {chipAnchor && headCostFt != null && (
                <span
                  style={{
                    position: 'absolute',
                    ...(chipAnchor.vertical === 'below' ? { top: CELL - 2 } : { bottom: CELL - 2 }),
                    ...(chipAnchor.horizontal === 'right' ? { right: 0 } : { left: 0 }),
                    zIndex: 5,
                    padding: '0 3px',
                    borderRadius: 3,
                    background: 'color-mix(in srgb, var(--pitch) 82%, transparent)',
                    color: 'var(--brass-lit)',
                    font: '700 13px/1.4 var(--font-body)',
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                  }}
                >
                  {headCostFt} ft
                </span>
              )}
              {terrain && !tok && (
                <TerrainGlyph
                  kind={terrain}
                  size={Math.round(CELL * 0.52)}
                  style={{
                    color:
                      terrain === 'wall'
                        ? 'var(--slab)'
                        : terrain === 'noxiousGas'
                          ? 'var(--verd-lit)'
                          : terrain === 'spikePit'
                            ? 'var(--ash)'
                            : terrain === 'difficult'
                              ? 'var(--verd-lit)'
                              : 'var(--brass-lit)',
                    opacity: terrain === 'wall' ? 0.5 : terrain === 'spikePit' ? 0.8 : 0.7,
                  }}
                />
              )}
              {tok && (
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    // A Large+ token spans its whole footprint (n cells + the 1px gaps between).
                    width: tok.size * CELL + (tok.size - 1),
                    height: tok.size * CELL + (tok.size - 1),
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 3,
                    pointerEvents: 'none',
                  }}
                >
                  <span
                    style={{ pointerEvents: 'auto' }}
                    // Track the hovered enemy on every turn; the wash render itself is gated on
                    // the PC turn, so a pointer parked through a monster turn still has its wash
                    // restored when initiative comes back.
                    onPointerEnter={
                      tok.side === 'monsters' ? () => setHoveredEnemyId(tok.id) : undefined
                    }
                    onPointerLeave={
                      tok.side === 'monsters'
                        ? () => setHoveredEnemyId((cur) => (cur === tok.id ? null : cur))
                        : undefined
                    }
                  >
                    <Token
                      c={tok}
                      active={tok.id === actorId}
                      fx={fx.filter((f) => f.targetId === tok.id)}
                      previewed={targeted.has(tok.id)}
                      selectable={mayAsk(tok)}
                      onSelect={openMenu}
                      intent={tok.side === 'monsters' ? intentByMonster.get(tok.id) : undefined}
                    />
                  </span>
                </div>
              )}
            </div>
          );
        })}
        {aiming && (
          <PointerAim
            px={aimPx}
            aoeZone={aimCell ? (aoe?.zone ?? EMPTY_ZONE) : null}
            aoeLegal={aoe?.legal ?? false}
          />
        )}
      </div>
      {menuBox && (
        <div ref={placeFlat} className="gt-pinned" style={{ opacity: 1 }}>
          {menuBox}
        </div>
      )}
      </div>
      </div>
      )}

      {/* Giving an order while the last turn is still playing out skips to now, then acts. */}
      <div className="gt-frame gt-orders" onClickCapture={busy ? skip : undefined}>
        {pending ? (
          <div style={S.targetBanner}>
            <span>
              <b style={{ color: 'var(--brass-lit)' }}>{pending.label}</b>: aim, then click to place
              it.{aoe && !aoe.legal && aoe.reason ? ` ${aoe.reason}` : ''}
            </span>
            <button
              className="gt-chip"
              disabled={!aoe?.legal}
              onClick={() => aimCell && dispatchAoe(aimCell)}
            >
              Place it here
            </button>
            <button
              className="gt-chip"
              onClick={() => {
                setPending(null);
                setAimPx(null);
              }}
            >
              Cancel
            </button>
          </div>
        ) : combat.turn?.isPC ? (
          <>
            <div className="gt-economy">
              <b>{actorId}</b>
              <span data-spent={!combat.turn.actionLeft}>Action</span>
              <span data-spent={!combat.turn.bonusLeft}>Bonus action</span>
              <span data-spent={combat.turn.feetLeft <= 0}>{combat.turn.feetLeft} ft</span>
            </div>
            <p className="gt-orders__hint">Pick a foe to attack, or a lit square to move.</p>
            <button className="gt-chip" aria-haspopup="dialog" onClick={() => openMenu(actorId!)}>
              Other actions
            </button>
            <button
              className="gt-chip"
              onClick={() =>
                execute({ type: 'combatChoice', choice: { kind: 'endTurn', label: 'End turn' } })
              }
            >
              End turn
            </button>
          </>
        ) : (
          <span style={S.dim}>Resolving…</span>
        )}
        <button
          className="gt-btn gt-btn--arcane gt-auto"
          disabled={over}
          onClick={() => {
            setPending(null);
            setMenu(null);
            execute({ type: 'resolveCombat' });
          }}
        >
          Auto-resolve
        </button>
      </div>

      {logSlot ? createPortal(log, logSlot) : log}
    </div>
  );
}

interface TrayAction {
  key: string;
  label: string;
  marker?: string;
  preview?: string;
  subChoices: CombatChoice[];
  targetIds: string[];
  noTarget: boolean;
  /** Union of every area this action could cover (templated spells / Breath Weapon), for a grid preview. */
  zone?: Array<{ x: number; y: number }>;
}

/** Pull the AoE squares off a set of choices (templated `cast` / `breathWeapon`), de-duplicated. */
function zoneOf(choices: CombatChoice[]): Array<{ x: number; y: number }> | undefined {
  const seen = new Set<string>();
  const out: Array<{ x: number; y: number }> = [];
  for (const c of choices) {
    const cells = (c.kind === 'cast' || c.kind === 'breathWeapon') && c.zone ? c.zone : [];
    for (const p of cells) {
      const k = `${p.x},${p.y}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(p);
      }
    }
  }
  return out.length ? out : undefined;
}

const uniq = (xs: string[]) => [...new Set(xs)];

/** Collapse `combat.choices` (one per action×target) to one entry per action for the tray.
 *  Exported for unit testing -- pure function, no React/DOM needed. */
export function groupByAction(
  all: CombatChoice[],
): Array<{ title: string; actions: TrayAction[] }> {
  // Anything that spends the bonus action sits together, so the player can see the turn has two
  // halves. A potion is here even when a Quick-Draw Belt makes it free.
  const isBonus = (c: CombatChoice) => !!c.bonus || c.kind === 'potion';
  const bonus = all.filter(isBonus);
  const choices = all.filter((c) => !isBonus(c));
  const attacks = choices.filter(
    (c): c is Extract<CombatChoice, { kind: 'attack' }> => c.kind === 'attack',
  );
  const casts = choices.filter(
    (c): c is Extract<CombatChoice, { kind: 'cast' }> => c.kind === 'cast',
  );
  const flat = ['move', 'dash', 'disengage', 'dodge', 'rage', 'secondWind'].flatMap((kind) =>
    choices.filter((c) => c.kind === kind),
  );
  const asFlat = (list: CombatChoice[]): TrayAction[] =>
    list.map((c, i) => ({
      key: `${c.kind}-${i}`,
      label: c.label,
      subChoices: [c],
      targetIds: [],
      noTarget: true,
      zone: zoneOf([c]),
    }));

  // One tray action per weapon, so a bow-carrier can pick "Shoot" instead of the melee swing.
  // Smite variants get their own group key (not just weaponName) -- they share a targetId with
  // the plain attack on the same weapon, so folding them into one group would make selectTarget's
  // first-match lookup always resolve to the plain attack and Smite would never be reachable.
  const attackActions: TrayAction[] = [];
  const attacksByWeapon = new Map<string, Extract<CombatChoice, { kind: 'attack' }>[]>();
  for (const c of attacks) {
    const key = c.smiteSlotLevel ? `${c.weaponName}::smite` : c.weaponName;
    attacksByWeapon.set(key, [...(attacksByWeapon.get(key) ?? []), c]);
  }
  for (const subs of attacksByWeapon.values()) {
    const marker = /\[\+\d+\]/.exec(subs[0].label)?.[0];
    const isSmite = !!subs[0].smiteSlotLevel;
    attackActions.push({
      key: `attack-${subs[0].weaponName}${isSmite ? '-smite' : ''}`,
      label: isSmite
        ? `${subs[0].ranged ? 'Shoot' : 'Attack'} (${subs[0].weaponName}, Smite)`
        : `${subs[0].ranged ? 'Shoot' : 'Attack'} (${subs[0].weaponName})`,
      marker,
      preview: subs[0].preview,
      subChoices: subs,
      targetIds: uniq(subs.flatMap(targetsOf)),
      noTarget: false,
    });
  }

  const castActions = (list: Extract<CombatChoice, { kind: 'cast' }>[]): TrayAction[] => {
    const bySlug = new Map<string, Extract<CombatChoice, { kind: 'cast' }>[]>();
    for (const c of list) bySlug.set(c.spellSlug, [...(bySlug.get(c.spellSlug) ?? []), c]);
    return [...bySlug.values()].map((subs) => ({
      key: subs[0].spellSlug,
      label: subs[0].label.split(' → ')[0],
      marker: subs[0].slotLevel > 0 ? `·L${subs[0].slotLevel}` : undefined,
      preview: subs[0].preview,
      subChoices: subs,
      targetIds: uniq(subs.flatMap(targetsOf)),
      noTarget: false,
      zone: zoneOf(subs),
    }));
  };

  // Collapse every choice of one kind into a single tray action, one sub-choice per target
  // (the same one-action-many-targets shape as attacks/casts). Bardic Inspiration, Healer's
  // Kit, Divine Spark and Flurry of Blows all use this.
  const targetGroup = (
    kind: CombatChoice['kind'],
    key: string,
    label: string,
    from = choices,
  ): TrayAction[] => {
    const subs = from.filter((c) => c.kind === kind);
    if (subs.length === 0) return [];
    const first = subs[0];
    return [
      {
        key,
        label,
        preview: 'preview' in first ? first.preview : undefined,
        subChoices: subs,
        targetIds: uniq(subs.flatMap(targetsOf)),
        noTarget: false,
      },
    ];
  };

  // Dragonborn Breath Weapon: `choices()` emits a single entry with the aim square already
  // picked, so it fires on one click like Dash / Second Wind.
  const breathWeapon = choices.filter((c) => c.kind === 'breathWeapon');
  const surge = choices.filter((c) => c.kind === 'actionSurge');
  const shoves = choices.filter((c) => c.kind === 'shove');
  const potions = bonus.filter((c) => c.kind === 'potion');

  return [
    {
      title: 'Attack',
      actions: [
        ...attackActions,
        ...asFlat(breathWeapon),
        ...targetGroup('shove', 'shove', 'Shove', shoves.filter((c) => c.push)),
        ...targetGroup('shove', 'trip', 'Trip', shoves.filter((c) => !c.push)),
        ...asFlat(surge),
      ],
    },
    {
      title: 'Bonus action',
      actions: [
        ...asFlat(
          bonus.filter((c) =>
            ['rage', 'secondWind', 'dash', 'disengage', 'battery'].includes(c.kind),
          ),
        ),
        ...castActions(
          bonus.filter((c): c is Extract<CombatChoice, { kind: 'cast' }> => c.kind === 'cast'),
        ),
        ...targetGroup('bardicInspiration', 'bardicInspiration', 'Bardic Inspiration', bonus),
        ...targetGroup('flurryOfBlows', 'flurryOfBlows', 'Flurry of Blows', bonus),
        ...uniq(potions.map((c) => c.itemName)).flatMap((name) =>
          targetGroup(
            'potion',
            `potion-${name}`,
            name,
            potions.filter((c) => c.itemName === name),
          ),
        ),
      ],
    },
    {
      title: 'Support',
      actions: [
        ...castActions(casts.filter((c) => c.castKind === 'support')),
        ...targetGroup('bardicInspiration', 'bardicInspiration', 'Bardic Inspiration'),
        ...targetGroup('healKit', 'healKit', "Healer's Kit"),
        ...targetGroup('divineSpark', 'divineSpark', 'Divine Spark'),
      ],
    },
    {
      title: 'Spells',
      actions: [
        ...castActions(casts.filter((c) => c.castKind === 'attack')),
        ...targetGroup('flurryOfBlows', 'flurryOfBlows', 'Flurry of Blows'),
      ],
    },
    {
      title: 'Move',
      actions: [
        ...asFlat(flat),
        ...targetGroup('reposition', 'reposition', 'Swap places with an ally'),
      ],
    },
  ].filter((g) => g.actions.length > 0);
}

const EMPTY_ZONE: Array<{ x: number; y: number }> = [];
const EMPTY_THREAT: ReadonlySet<number> = new Set();

/** Battlemap tile size (px) and on-screen cell-to-cell stride (tile + the 1px grid gap). */
const CELL = 35;
const STRIDE = CELL + 1;

/**
 * Border- and scroll-adjusted content px → grid cell. Returns null when the point falls outside
 * the board. Pure; exported for tests. `stride` is {@link STRIDE} (tile + grid gap).
 */
export function pxToCell(
  localX: number,
  localY: number,
  stride: number,
  width: number,
  height: number,
): { x: number; y: number } | null {
  if (localX < 0 || localY < 0) return null;
  const x = Math.floor(localX / stride);
  const y = Math.floor(localY / stride);
  if (x >= width || y >= height) return null;
  return { x, y };
}

/** Centre of a token's footprint in content px — matches the Token wrapper's `size*CELL + gap` box. */
export function tokenCenterPx(
  t: { x: number; y: number; size: number },
  stride: number,
  cell: number,
): { x: number; y: number } {
  const foot = t.size * cell + (t.size - 1);
  return { x: t.x * stride + foot / 2, y: t.y * stride + foot / 2 };
}

/** A square's height in words, or '' on the level. */
export const heightLabel = (steps = 0): string =>
  steps ? `${Math.abs(steps) * 5} ft ${steps > 0 ? 'up' : 'down'}` : '';

/**
 * How the flat board shows a square's height: lighter up, darker down, a line along every edge it
 * drops from, and the height in feet once per region (on its first square, reading order).
 */
export function reliefAt(
  heights: readonly number[] | undefined,
  width: number,
  i: number,
): { background: string; label: string | null } | null {
  if (!heights) return null;
  const up = heights[i];
  const x = i % width;
  const near = (j: number, onBoard: boolean) => (onBoard ? heights[j] : up);
  const left = near(i - 1, x > 0);
  const above = near(i - width, i >= width);
  const lines = [
    [left, '0 0 / 2px 100%'],
    [near(i + 1, x < width - 1), '100% 0 / 2px 100%'],
    [above, '0 0 / 100% 2px'],
    [near(i + width, i + width < heights.length), '0 100% / 100% 2px'],
  ] as const;
  const solid = (c: string) => `linear-gradient(${c}, ${c})`;
  const layers = lines
    .filter(([h]) => h < up)
    .map(([, place]) => `${solid('var(--bone-dim)')} ${place} no-repeat`);
  if (up)
    layers.push(
      solid(
        up > 0
          ? `color-mix(in srgb, var(--bone) ${up * 7}%, transparent)`
          : `color-mix(in srgb, var(--pitch) ${up * -24}%, transparent)`,
      ),
    );
  const first = (x === 0 || left !== up) && (i < width || above !== up);
  return {
    background: layers.join(', '),
    label: up && first ? `${up > 0 ? '+' : '−'}${Math.abs(up) * 5}` : null,
  };
}

/**
 * Which valid target the reticle should lock onto for a hovered cell: the token (from
 * `validIds`) whose footprint contains `cell`, ties broken by nearest Chebyshev centre. Null
 * when the cell is over no valid target. Pure; exported for tests.
 */

/* ---------------------------------------------------------------------------------------------- */
/*  Tactical overlay — pure helpers (exported for unit tests; no React/DOM)                        */
/* ---------------------------------------------------------------------------------------------- */

/** Move-mode per-cell / per-step classification: no tint, a safe step, or one that draws an OA. */
export type MoveTint = 'none' | 'safe' | 'provoke';

export interface CellOverlay {
  /** The move-mode tint: the square's own shortest-path classification, or the hovered route's. */
  move: MoveTint;
  /** Inside the hovered enemy's threat wash. Composes with `move` — a cell can be both. */
  threat: boolean;
  /** Inside an area attack a foe has announced for its next turn. */
  danger?: boolean;
}

/**
 * Resolve the tactical-overlay treatment for one cell. The base terrain precedence
 * (wall &gt; hazard &gt; difficult &gt; cover) is the caller's job and unchanged; this only decides
 * the overlay that composes on top. A cell on the currently-hovered route takes that step's
 * safe/provoke classification, which wins over the cell's own shortest-path classification. The
 * threat wash is independent so a square that is both a provoking step and inside an enemy's
 * reach still reads as both. Walls never take an overlay.
 */
export function resolveCellOverlay(input: {
  isWall: boolean;
  reachable: boolean;
  squareProvokes: boolean;
  onHoveredPath: boolean;
  hoveredStepProvokes: boolean;
  inThreat: boolean;
  inDanger?: boolean;
}): CellOverlay {
  if (input.isWall) return { move: 'none', threat: false };
  let move: MoveTint = 'none';
  if (input.onHoveredPath) move = input.hoveredStepProvokes ? 'provoke' : 'safe';
  else if (input.reachable) move = input.squareProvokes ? 'provoke' : 'safe';
  return { move, threat: input.inThreat, ...(input.inDanger && { danger: true }) };
}

/**
 * Style fragments for a resolved {@link CellOverlay}, layered over the cell's base `background`.
 * `provoke` is a hatch (so it stays legible over difficult terrain); `threat` is a red wash;
 * both together keep both cues visible.
 */
export function overlayStyle(o: CellOverlay): {
  backgroundImage?: string;
  boxShadow?: string;
  outline?: string;
} {
  let backgroundImage: string | undefined;
  let boxShadow: string | undefined;
  let outline: string | undefined;
  if (o.danger) {
    backgroundImage =
      'repeating-linear-gradient(-45deg, var(--oxblood) 0 3px, transparent 3px 9px)';
  }
  if (o.threat) {
    boxShadow = 'inset 0 0 0 999px color-mix(in srgb, var(--oxblood) 30%, transparent)';
  }
  if (o.move === 'safe') {
    outline = '1px solid color-mix(in srgb, var(--verd-lit) 70%, transparent)';
  } else if (o.move === 'provoke') {
    backgroundImage =
      'repeating-linear-gradient(45deg, transparent 0 3px, color-mix(in srgb, var(--brass) 78%, #000) 3px 5px)';
    outline = '1px solid color-mix(in srgb, var(--brass) 90%, white)';
  }
  return { backgroundImage, boxShadow, outline };
}

/**
 * Where the running-cost chip anchors relative to its head cell so it stays on-screen: above by
 * default, flipped below on the top row; left-aligned by default, right-aligned within two
 * columns of the right edge (keeps a two-digit "NN ft" label inside the board).
 */
export function costChipAnchor(
  x: number,
  y: number,
  width: number,
): { vertical: 'above' | 'below'; horizontal: 'left' | 'right' } {
  return {
    vertical: y === 0 ? 'below' : 'above',
    horizontal: x >= width - 2 ? 'right' : 'left',
  };
}

/**
 * The route + per-step provoke flags to draw for the cell the pointer is over in move-mode, or
 * null when the pointer isn't over a reachable square. `reachByIndex` is keyed by `y*width+x`.
 */
export function hoveredPath(
  reachByIndex: Map<number, ReachableSquare>,
  hoveredIndex: number | null,
): { path: Coord[]; provokeSteps: number[] } | null {
  if (hoveredIndex == null) return null;
  const entry = reachByIndex.get(hoveredIndex);
  if (!entry) return null;
  return { path: entry.path, provokeSteps: entry.provokeSteps };
}

/** Which token ids a choice would affect, so a hover can preview it before it's played. */
/** The foes worth reading before you act: bosses, elites, and anything about to use an area attack. */
function FoeBrief({
  tokens,
  intents,
}: {
  tokens: CombatToken[];
  intents: Map<string, MonsterIntent>;
}) {
  const lines = tokens
    .filter((t) => t.side === 'monsters' && !t.down)
    .map((t) => ({ t, i: intents.get(t.id) }))
    .filter(({ t, i }) => t.traits?.length || i?.special || i?.charged);
  if (lines.length === 0) return null;
  return (
    <ul className="gt-foes" aria-label="What the enemy can do">
      {lines.map(({ t, i }) => (
        <li key={t.id}>
          <b>{t.id}</b>
          {i?.special && (
            <span className="gt-foes__danger">
              {i.special.name} next, {i.special.ability.toUpperCase()} save {i.special.dc}
              {i.special.condition ? ` or ${i.special.condition}` : ''}. Catches{' '}
              {i.special.targetIds.join(', ')}
              {i.special.targetIds.length > 1 ? '. It follows you, so spread out.' : '.'}
            </span>
          )}
          {!i?.special && i?.charged && (
            <span className="gt-foes__danger">{i.charged} is ready. Spread out.</span>
          )}
          {t.traits?.map((x) => (
            <span key={x}>{x}</span>
          ))}
        </li>
      ))}
    </ul>
  );
}

function targetsOf(choice: CombatChoice): string[] {
  if (choice.kind === 'attack') return [choice.targetId];
  if (choice.kind === 'cast') return choice.targetIds;
  if (
    choice.kind === 'bardicInspiration' ||
    choice.kind === 'healKit' ||
    choice.kind === 'divineSpark' ||
    choice.kind === 'flurryOfBlows' ||
    choice.kind === 'potion' ||
    choice.kind === 'shove' ||
    choice.kind === 'reposition'
  ) {
    return [choice.targetId];
  }
  return [];
}

export interface MenuOption {
  key: string;
  name: string;
  /** Said under the name: what it does and what it spends. */
  note: string;
  hitPct?: number;
  choice: CombatChoice;
  /** An area, which still has to be placed on the board. */
  aim?: TrayAction;
}

/** Everything the acting hero can do to `who`, or by themselves when `who` is the hero. Moving is
 *  not here: the lit squares are for that. Exported for unit testing. */
export function menuFor(
  who: { id: string; side: 'party' | 'monsters' },
  actorId: string,
  groups: ReturnType<typeof groupByAction>,
): MenuOption[] {
  const self = who.id === actorId;
  return groups
    .flatMap((g) => g.actions)
    .flatMap((a): MenuOption[] => {
      const first = a.subChoices[0];
      if (first.kind === 'move') return [];
      const area = first.kind === 'breathWeapon' || (first.kind === 'cast' && !!first.zone);
      const mine = area
        ? self || who.side === 'monsters'
          ? [first]
          : []
        : a.subChoices.filter((c) => (a.noTarget ? self : targetsOf(c).includes(who.id)));
      return mine.map((c, i) => {
        const more = /\[\+(\d+)\]/.exec(a.marker ?? '')?.[1];
        return {
          key: `${a.key}-${i}`,
          name: mine.length > 1 ? c.label : a.label,
          note: [
            'preview' in c && c.preview,
            c.kind === 'cast' && c.slotLevel > 0 && `level ${c.slotLevel} slot`,
            c.bonus && 'bonus action',
            area && 'you place it',
            more && `${more} more after this`,
          ]
            .filter(Boolean)
            .join(', '),
          hitPct: 'hitPct' in c ? c.hitPct : undefined,
          choice: c,
          ...(area ? { aim: a } : {}),
        };
      });
    });
}

function CreatureMenu({
  tok,
  options,
  nothing,
  onChoose,
}: {
  tok: CombatToken;
  options: MenuOption[];
  /** Said when nothing can be done to them directly. */
  nothing: string;
  onChoose: (o: MenuOption) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Without scrolling, which would jump the page on a phone.
  useEffect(() => {
    (box.current?.querySelector('button') ?? box.current)?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={box} className="gt-platemenu" role="dialog" aria-label={tok.id} tabIndex={-1}>
      <p className="gt-platemenu__title">
        <b>{tok.id}</b> {tok.hp}/{tok.maxHp} HP
      </p>
      {options.map((o) => (
        <button key={o.key} className="gt-choice" onClick={() => onChoose(o)}>
          <span className="gt-choice__name">
            {o.name}
            {o.hitPct != null && <small>{o.hitPct}% to hit</small>}
          </span>
          {o.note && <span className="gt-choice__desc">{o.note}</span>}
        </button>
      ))}
      {options.every((o) => o.aim) && <p className="gt-platemenu__none">{nothing}</p>}
    </div>
  );
}

const EMPTY_EVENTS: CombatEvent[] = [];

function MonsterRoster({
  monsters,
}: {
  monsters: Array<{
    name: string;
    hp: number;
    maxHp: number;
    cr: number;
    block: { image?: string };
  }>;
}) {
  return (
    <div className="gt-frame" style={S.roster}>
      <span className="gt-eyebrow">Opposition</span>
      <div style={S.rosterRow}>
        {monsters.map((m, i) => (
          <div key={`${m.name}-${i}`} style={S.rosterCard}>
            <Portrait src={m.block.image} size={84} radius={6}>
              <span style={S.portraitInitial}>{m.name[0]?.toUpperCase()}</span>
            </Portrait>
            <span style={S.rosterName}>{m.name}</span>
            <span style={S.rosterMeta}>
              CR {m.cr}, {m.maxHp} HP
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

type CombatToken = {
  id: string;
  side: 'party' | 'monsters';
  x: number;
  y: number;
  /** Squares per side (Large = 2, Huge = 3, Gargantuan = 4; else 1). */
  size: number;
  hp: number;
  maxHp: number;
  down: boolean;
  art?: string;
  look?: CreatureLook;
  img?: string;
  conditions?: string[];
  traits?: string[];
};

/* ---- condition badges (shared by combat tokens and the party panel) ---- */

const COND_CONTROL = new Set(['Stunned', 'Paralyzed', 'Unconscious', 'Incapacitated', 'Petrified']);
const COND_BUFF = new Set([
  'Raging',
  'Blessed',
  'Heroism',
  'Shielded',
  'Dodging',
  'Disengaging',
  'Invisible',
]);
const COND_ABBR: Record<string, string> = {
  Prone: 'PRONE',
  Poisoned: 'PSN',
  Stunned: 'STUN',
  Paralyzed: 'PARA',
  Restrained: 'RSTR',
  Blinded: 'BLND',
  Frightened: 'FEAR',
  Incapacitated: 'INCAP',
  Unconscious: 'DOWN',
  Slowed: 'SLOW',
  Weakened: 'WEAK',
  Baned: 'BANE',
  'Faerie Fire': 'FAE',
  Raging: 'RAGE',
  Blessed: 'BLESS',
  Heroism: 'HERO',
  Shielded: 'SHLD',
  Dodging: 'DODGE',
  Disengaging: 'DIS',
  Invisible: 'INVIS',
  Grappled: 'GRAP',
  Charmed: 'CHARM',
  Deafened: 'DEAF',
};
const conditionTone = (n: string) =>
  COND_BUFF.has(n)
    ? 'var(--verd-lit)'
    : COND_CONTROL.has(n)
      ? 'var(--oxblood-lit)'
      : 'var(--oxblood)';
const conditionAbbr = (n: string) => COND_ABBR[n] ?? n.slice(0, 5).toUpperCase();

/** Spell slots as filled/hollow diamonds grouped by level — reads at a glance vs. "4/2/0/0/…". */
function SpellSlots({ max, cur }: { max: number[]; cur: number[] }) {
  const groups: Array<{ lvl: number; max: number; cur: number }> = [];
  for (let lvl = 1; lvl < max.length; lvl++) {
    if ((max[lvl] ?? 0) > 0) groups.push({ lvl, max: max[lvl], cur: cur[lvl] ?? 0 });
  }
  if (groups.length === 0) return null;
  return (
    <Tip content="Spell slots — filled = available">
      <span style={S.slotWrap}>
        {groups.map((g) => (
          <span key={g.lvl} style={S.slotGroup}>
            <span style={S.slotLvl}>{g.lvl}</span>
            {Array.from({ length: g.max }).map((_, i) => (
              <span
                key={i}
                className="gt-lozenge"
                style={{ color: i < g.cur ? 'var(--brass-lit)' : 'var(--line-lit)' }}
              />
            ))}
          </span>
        ))}
      </span>
    </Tip>
  );
}

function ConditionBadges({ names, hideDown = false }: { names: string[]; hideDown?: boolean }) {
  const shown = names.filter((n) => !(hideDown && (n === 'Unconscious' || n === 'Dead')));
  if (shown.length === 0) return null;
  return (
    <span style={S.condRow}>
      {shown.map((n, i) => (
        <Tip key={i} content={n}>
          <span style={{ ...S.condBadge, color: conditionTone(n), borderColor: conditionTone(n) }}>
            {conditionAbbr(n)}
          </span>
        </Tip>
      ))}
    </span>
  );
}

/**
 * The free-aim reticle overlaid on the battlemap. Positioned in content px (so it scrolls with
 * the cells) and non-interactive. Three looks: a dim crosshair trailing the cursor, a solid
 * pulsing ring locked to a snapped token, and — for AoE — a fill of the template's covered
 * squares (violet if the placement is legal, oxblood if not).
 */
function PointerAim({
  px,
  aoeZone,
  aoeLegal,
}: {
  px: { x: number; y: number } | null;
  aoeZone: Array<{ x: number; y: number }> | null;
  aoeLegal: boolean;
}) {
  const crosshair = px && (
    <div
      className="gt-reticle"
      aria-hidden="true"
      style={{
        width: CELL,
        height: CELL,
        transform: `translate(${px.x - CELL / 2}px, ${px.y - CELL / 2}px)`,
      }}
    />
  );

  if (aoeZone) {
    return (
      <>
        {aoeZone.map((c, i) => (
          <div
            key={i}
            aria-hidden="true"
            className={`gt-reticle-cell${aoeLegal ? '' : ' gt-reticle-cell--bad'}`}
            style={{
              width: CELL,
              height: CELL,
              transform: `translate(${c.x * STRIDE}px, ${c.y * STRIDE}px)`,
            }}
          />
        ))}
        {crosshair}
      </>
    );
  }

  return crosshair;
}

/** What a foe means to do next, in as few characters as it takes. */
function IntentPill({ intent, style }: { intent: MonsterIntent; style: CSSProperties }) {
  if (intent.attacks <= 0) return null;
  return (
    <Tip
      placement="top"
      style={style}
      content={`${intent.highGround ? 'Moves to high ground, then ' : intent.willMove ? 'Closes in, then ' : ''}attacks for ${intent.dmgLo}–${intent.dmgHi}${
        intent.attacks > 1 ? ` over ${intent.attacks} hits` : ''
      }`}
    >
      {intent.willMove ? '→' : ''}
      {intent.attacks > 1 ? `${intent.attacks}×` : ''}
      {intent.dmgLo}–{intent.dmgHi}
    </Tip>
  );
}

function FxLayer({ fx }: { fx: Fx[] }) {
  return (
    <span className="gt-fxlayer" style={{ position: 'absolute', inset: 0 }}>
      {fx.map((f) => (
        <span key={f.key} className={`gt-fx gt-fx--${f.variant}`}>
          {f.text}
        </span>
      ))}
    </span>
  );
}

/** The label over a figure on the 3D board: everything the flat counter prints on its face. */
function Plate({
  c,
  active,
  targeted,
  selectable,
  fx,
  onSelect,
  intent,
}: {
  c: CombatToken;
  active: boolean;
  targeted: boolean;
  selectable: boolean;
  fx: Fx[];
  onSelect: (id: string) => void;
  intent?: MonsterIntent;
}) {
  const label = `${c.id}, ${c.hp} of ${c.maxHp} hit points`;
  return (
    <div
      className="gt-plate__body"
      data-side={c.side}
      data-active={active}
      data-target={targeted}
      data-down={c.down}
      role={selectable ? 'button' : undefined}
      tabIndex={selectable ? 0 : undefined}
      aria-haspopup={selectable ? 'dialog' : undefined}
      aria-label={label}
      onKeyDown={
        selectable
          ? (e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              onSelect(c.id);
            }
          : undefined
      }
      // A pointer click is the board's to resolve; assistive tech clicks the button itself.
      onClick={
        selectable
          ? (e) => {
              if (e.detail !== 0) return;
              e.stopPropagation();
              onSelect(c.id);
            }
          : undefined
      }
    >
      <FxLayer fx={fx} />
      {!c.down && (c.conditions?.length ?? 0) > 0 && (
        <ConditionBadges names={c.conditions ?? []} hideDown />
      )}
      <span className="gt-plate__name">{c.id}</span>
      {!c.down && (
        <span className="gt-plate__hp">
          <span style={{ width: `${Math.max(0, Math.min(100, (c.hp / Math.max(1, c.maxHp)) * 100))}%` }} />
        </span>
      )}
      {intent && !c.down && <IntentPill intent={intent} style={PLATE_PILL} />}
    </div>
  );
}

const PLATE_PILL: CSSProperties = { pointerEvents: 'auto', whiteSpace: 'nowrap', fontSize: '0.8rem', lineHeight: 1, fontWeight: 700 };

function Token({
  c,
  active,
  fx,
  previewed,
  selectable = false,
  onSelect,
  intent,
}: {
  c: CombatToken;
  active: boolean;
  fx: Fx[];
  previewed: boolean;
  selectable?: boolean;
  onSelect?: (id: string) => void;
  intent?: MonsterIntent;
}) {
  const isParty = c.side === 'party';
  const hpPct = Math.max(0, Math.min(100, (c.hp / Math.max(1, c.maxHp)) * 100));
  const lastShake = [...fx].reverse().find((f) => f.shake > 0);
  const classes = [active && 'gt-turnmark', previewed && 'gt-targetmark'].filter(Boolean).join(' ');

  // The counter fills its footprint, less a margin so neighbours stay separate pieces.
  const size = Math.max(1, c.size ?? 1);
  const DIAM = size * CELL + (size - 1) - 6;
  const ring = active ? 'var(--brass-lit)' : previewed ? 'var(--oxblood-lit)' : null;

  return (
    <span
      className={classes || undefined}
      role={selectable ? 'button' : undefined}
      tabIndex={selectable ? 0 : undefined}
      aria-label={selectable ? `${c.id}, ${c.hp} of ${c.maxHp} hit points` : undefined}
      aria-haspopup={selectable ? 'dialog' : undefined}
      onClick={
        selectable
          ? (e) => {
              e.stopPropagation(); // the square under it would close the menu again
              onSelect?.(c.id);
            }
          : undefined
      }
      onKeyDown={
        selectable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect?.(c.id);
              }
            }
          : undefined
      }
      title={`${c.id} — ${c.hp}/${c.maxHp} HP`}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: c.down ? 0.35 : 1,
        cursor: selectable ? 'pointer' : undefined,
      }}
    >
      {intent && !c.down && <IntentPill intent={intent} style={S.intentPill} />}

      <FxLayer fx={fx} />

      <span
        className={`gt-shakebox gt-counter${isParty ? '' : ' gt-counter--foe'}`}
        key={lastShake?.key ?? 0}
        data-mag={lastShake ? String(lastShake.shake) : undefined}
        style={{
          width: DIAM,
          height: DIAM,
          display: 'grid',
          boxShadow: ring ? `0 0 0 2px ${ring}, 0 4px 0 var(--edge)` : undefined,
        }}
      >
        {isParty ? (
          <Sigil cls={c.art ?? ''} size={Math.round(DIAM * 0.72)} weight={2.6} />
        ) : (
          <Portrait src={c.img} size={DIAM}>
            <span style={S.portraitInitial}>{c.id[0]?.toUpperCase()}</span>
          </Portrait>
        )}
      </span>

      {/* HP pip under the circle */}
      <span
        style={{
          position: 'absolute',
          bottom: 0,
          width: DIAM,
          height: 5,
          background: 'var(--edge)',
          borderRadius: '0 0 6px 6px',
          overflow: 'hidden',
        }}
      >
        <span
          style={{
            display: 'block',
            height: '100%',
            width: `${hpPct}%`,
            background: isParty ? 'var(--health-fill)' : 'var(--enemy-hp-fill)',
          }}
        />
      </span>

      {(c.conditions?.length ?? 0) > 0 && (
        <span style={{ position: 'absolute', top: -6, right: -6 }}>
          <ConditionBadges names={c.conditions ?? []} hideDown />
        </span>
      )}
    </span>
  );
}

function PartyCard({
  c,
  active,
  onGear,
}: {
  c: Character;
  active: boolean;
  onGear: () => void;
}) {
  const hpPct = Math.max(0, Math.min(100, (c.hp / c.maxHP) * 100));
  return (
    <div className="gt-pc" data-active={active} data-down={c.hp <= 0}>
      <div style={S.cardTop}>
        <span
          className="gt-counter"
          data-active={active}
          style={{ opacity: c.isDead() ? 0.4 : 1 }}
        >
          <Sigil cls={c.characterClass ?? ''} size={28} />
        </span>
        <div className="gt-pc__who">
          <strong style={S.cardName}>{c.name}</strong>
          <span style={S.dim}>
            {c.characterClass} {c.level}
          </span>
        </div>
        <span className="gt-pc__hp">
          <b>{Math.max(0, c.hp)}</b> / {c.maxHP}
          <span className="gt-pc__unit"> HP</span>
        </span>
      </div>
      <div style={S.bar}>
        <div style={{ ...S.barGhost, width: `${hpPct}%` }} />
        <div style={{ ...S.barFill, width: `${hpPct}%`, background: 'var(--health-fill)' }} />
      </div>
      <div className="gt-pc__stats">
        <span>AC {c.effectiveAC()}</span>
        <button className="gt-link gt-pc__gear" aria-label={`${c.name}'s gear`} onClick={onGear}>
          Gear
        </button>
        {c.spellSlotsMax.some((n) => n > 0) && (
          <SpellSlots max={c.spellSlotsMax} cur={c.spellSlots} />
        )}
        {c.resources.map((r) => (
          <span key={r.name}>
            {r.name} {r.current}/{r.max}
          </span>
        ))}
        {c.isUnconscious() && !c.isDead() && (
          <span style={{ color: 'var(--oxblood-lit)' }}>{c.deathSaveFailures}✗ death saves</span>
        )}
        {c.isDead() && <span style={{ color: 'var(--oxblood-lit)' }}>Dead</span>}
      </div>
      <ConditionBadges names={c.conditions.map((x) => x.name)} />
    </div>
  );
}

/** The Fate Token's one use: shown wherever there is something to reroll. */
function FateReroll() {
  const { snapshot, execute } = useGame();
  if (!snapshot?.canReroll) return null;
  return (
    <button
      className="gt-btn gt-btn--arcane"
      style={S.leave}
      onClick={() => execute({ type: 'fateReroll' })}
    >
      Spend the Fate Token to reroll
    </button>
  );
}

function SpoilsView() {
  const { snapshot, execute } = useGame();
  if (!snapshot?.spoils) return null;
  return metaFrame(
    'elite',
    'Take one',
    <>
      {snapshot.spoils.map((s, i) => (
        <button
          key={i}
          className="gt-choice"
          onClick={() => {
            sfxCoin();
            execute({ type: 'spoilsChoose', index: i });
          }}
        >
          {s.kind === 'item' ? (
            <>
              <span className="gt-choice__name">
                <span style={{ color: RARITY_TONE[s.item.rarity as Rarity] }}>{s.item.name}</span>
              </span>
              <span className="gt-choice__desc">
                {s.item.note} <i>({[s.item.rarity, s.item.slot].filter(Boolean).join(' ')})</i>
              </span>
            </>
          ) : (
            <>
              <span className="gt-choice__name">{s.gold} gp</span>
              <span className="gt-choice__desc">And {s.emberstone} Emberstone for the forge.</span>
            </>
          )}
        </button>
      ))}
      <FateReroll />
    </>,
  );
}

function ShopView() {
  const { snapshot, execute } = useGame();
  if (!snapshot) return null;
  return (
    <div style={{ ...S.combat, position: 'relative', overflow: 'hidden' }}>
      <SceneBackdrop name="shop" scrim="center" opacity={0.25} />
      <div style={{ position: 'relative', zIndex: 1, ...S.combat }}>
        <div style={S.shopHead}>
          <span className="gt-eyebrow">Wandering merchant</span>
          <span style={S.shopGold}>
            <b style={{ color: 'var(--brass-lit)' }}>{snapshot.gold}</b> gp to spend
          </span>
        </div>

        <div style={S.shopGrid}>
          {snapshot.shop.map((entry, i) => {
            const affordable = entry.price <= snapshot.gold;
            const tone = RARITY_TONE[entry.item.rarity as Rarity] ?? 'var(--bone-dim)';
            return (
              <div key={i} className="gt-frame" style={S.shopCard}>
                <div style={S.shopCardHead}>
                  <strong style={{ color: tone }}>{entry.item.name}</strong>
                  <span style={S.dim}>{entry.item.rarity}</span>
                </div>
                {entry.item.slot && <span style={S.shopSlot}>{entry.item.slot}</span>}
                <p style={S.shopNote}>{entry.item.note}</p>
                <button
                  className="gt-btn"
                  disabled={!affordable}
                  onClick={() => {
                    sfxCoin();
                    execute({ type: 'buy', index: i });
                  }}
                >
                  {affordable ? `Buy for ${entry.price} gp` : `${entry.price} gp, can't afford`}
                </button>
              </div>
            );
          })}
          {snapshot.shop.length === 0 && <span style={S.dim}>Sold out.</span>}
        </div>
        <FateReroll />

        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'leaveShop' })}
        >
          Leave
        </button>
      </div>
    </div>
  );
}

function EventView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.event) return null;
  const ev = snapshot.event;
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent('event')),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name="room-event" scrim="center" opacity={0.25} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent('event') }}>
          <RoomGlyph kind="event" size={34} />
          <span className="gt-eyebrow">{ev.title}</span>
        </div>
        <p style={S.shopNote}>{ev.body}</p>
        {ev.options.map((opt, i) => {
          const isLeave = /^leave$/i.test(opt.label);
          if (isLeave) {
            return (
              <button
                key={i}
                className="gt-btn gt-btn--quiet"
                style={S.leave}
                onClick={() => execute({ type: 'leaveEvent' })}
              >
                {opt.label}
              </button>
            );
          }
          return (
            <button
              key={i}
              className="gt-choice"
              disabled={opt.disabled}
              onClick={() => execute({ type: 'eventChoose', index: i })}
            >
              <span className="gt-choice__name">{opt.label}</span>
              {opt.hint && <span className="gt-choice__desc">{opt.hint}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function GodFrame({
  name,
  domain,
  blurb,
  children,
}: {
  name: string;
  domain: string;
  blurb: string;
  children: ReactNode;
}) {
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent('god')),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name="room-god" scrim="center" opacity={0.25} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent('god') }}>
          <RoomGlyph kind="god" size={34} />
          <span className="gt-eyebrow">
            {name} — {domain}
          </span>
        </div>
        <p style={S.shopNote}>{blurb}</p>
        {children}
      </div>
    </div>
  );
}

/** The step log, newest first so an assignment's result reads before the next obstacle. */
function GodStepLog({
  steps,
}: {
  steps: Array<{
    who: string;
    skill?: string;
    ability: string;
    dc: number;
    total: number;
    success: boolean;
  }>;
}) {
  if (steps.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {[...steps].reverse().map((s, i) => (
        <span
          key={steps.length - 1 - i}
          className="gt-choice__desc"
          style={{ opacity: i === 0 ? 1 : 0.75 }}
        >
          {s.who}: {s.skill ?? s.ability} {s.total} vs DC {s.dc} — {s.success ? 'clear' : 'fail'}
        </span>
      ))}
    </div>
  );
}

function GodTrialView() {
  const { snapshot, execute } = useGame();
  const autoResolved = useRef(false);
  const g = snapshot?.god ?? null;
  const allDown =
    !!g && g.stage === 'trial' && g.candidates.length > 0 && g.candidates.every((c) => c.downed);

  useEffect(() => {
    if (allDown && !autoResolved.current) {
      autoResolved.current = true;
      execute({ type: 'godResolveTrial' });
    }
  }, [allDown, execute]);

  if (!g) return null;

  if (g.stage === 'trial') {
    const t = g.tally;
    return (
      <GodFrame name={g.name} domain={g.domain} blurb={g.blurb}>
        <p style={S.shopNote}>
          {t.successes}/{t.successesNeeded} cleared · {t.failures}/{t.failuresAllowed} failed
        </p>
        {g.current && (
          <p style={S.shopNote}>
            Next: <b>{g.current.skill ?? g.current.ability}</b> — DC {g.current.dc}
          </p>
        )}

        <GodStepLog steps={g.steps} />

        {allDown ? (
          <p style={S.shopNote}>
            The party is in no state to face the trial — the god judges you as you are.
          </p>
        ) : (
          g.candidates.map((c, i) => (
            <button
              key={i}
              className="gt-choice"
              disabled={c.downed}
              onClick={() => execute({ type: 'godAssign', pcName: c.name })}
            >
              <span className="gt-choice__name">
                {c.name} — {g.current?.skill ?? g.current?.ability}{' '}
                {c.modifier >= 0 ? `+${c.modifier}` : c.modifier}
                {c.proficient ? ', proficient' : ''}
                {c.downed ? ', down' : ''}
              </span>
            </button>
          ))
        )}

        <button className="gt-choice" onClick={() => execute({ type: 'godResolveTrial' })}>
          <span className="gt-choice__name">Resolve automatically</span>
          <span className="gt-choice__desc">
            Let the best-suited PC take each remaining obstacle.
          </span>
        </button>
      </GodFrame>
    );
  }

  const passed = g.steps.filter((s) => s.success).length;
  return (
    <GodFrame name={g.name} domain={g.domain} blurb={g.blurb}>
      <p style={S.shopNote}>
        The trial: {passed}/{g.steps.length} passed — <b>{g.outcome}</b>
        {g.angered ? '. The god is angered — you leave cursed.' : '.'}
      </p>

      {g.offer.map((b, i) => (
        <button
          key={b.id}
          className="gt-choice"
          onClick={() => execute({ type: 'godChoose', index: i })}
        >
          <span className="gt-choice__name">
            {b.name} <span style={{ color: 'var(--bone-dim)' }}>({b.rarity})</span>
          </span>
          <span className="gt-choice__desc">{b.desc}</span>
        </button>
      ))}

      {(g.favorOffer > 0 || g.offer.length === 0) && (
        <button className="gt-choice" onClick={() => execute({ type: 'godTakeFavor' })}>
          <span className="gt-choice__name">Take {g.favorOffer} Favor</span>
        </button>
      )}
      {g.canPetition && (
        <button className="gt-choice" onClick={() => execute({ type: 'godPetition' })}>
          <span className="gt-choice__name">Petition (2 Favor)</span>
          <span className="gt-choice__desc">Beg a random lesser blessing of this god.</span>
        </button>
      )}
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveGod' })}
      >
        Leave
      </button>
    </GodFrame>
  );
}

function ShrineView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.shrine) return null;
  const s = snapshot.shrine;
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent('shrine')),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name="room-shrine" scrim="center" opacity={0.28} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent('shrine') }}
        >
          <RoomGlyph kind="shrine" size={34} />
          <span className="gt-eyebrow">An old shrine</span>
        </div>
        <button
          className="gt-choice"
          onClick={() => execute({ type: 'shrineChoose', choice: 'mend' })}
        >
          <span className="gt-choice__name">Mend</span>
          <span className="gt-choice__desc">
            Restore 25% HP{s.hasCurse ? ' and lift one curse.' : '.'}
          </span>
        </button>
        <button
          className="gt-choice"
          onClick={() => execute({ type: 'shrineChoose', choice: 'offering', pay: 'hp' })}
        >
          <span className="gt-choice__name">Offering — {s.offeringHpCost} HP each</span>
          <span className="gt-choice__desc">Bleed for the shrine → +1 Favor.</span>
        </button>
        <button
          className="gt-choice"
          disabled={!s.canPayGold}
          onClick={() => execute({ type: 'shrineChoose', choice: 'offering', pay: 'gold' })}
        >
          <span className="gt-choice__name">Offering — {s.offeringGoldCost} gp</span>
          <span className="gt-choice__desc">+1 Favor.</span>
        </button>
        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'leaveShrine' })}
        >
          Move on
        </button>
      </div>
    </div>
  );
}

function ForgeView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.forge) return null;
  const f = snapshot.forge;
  const empty = f.enhance.length === 0 && f.reforge.length === 0 && !f.temper.available;
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent('forge')),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name="room-forge" scrim="center" opacity={0.28} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent('forge') }}>
          <RoomGlyph kind="forge" size={34} />
          <span className="gt-eyebrow">A working forge — {f.emberstone} Emberstone</span>
        </div>

        {f.enhance.map((c, i) => (
          <button
            key={`e${i}`}
            className="gt-choice"
            disabled={!c.canAfford}
            onClick={() =>
              execute({
                type: 'forgeChoose',
                op: 'enhance',
                pcName: c.pcName,
                itemName: c.itemName,
              })
            }
          >
            <span className="gt-choice__name">
              Enhance {c.itemName} → +{c.nextPlus} ({c.pcName})
            </span>
            <span className="gt-choice__desc">
              {c.emberCost} Emberstone + {c.goldCost} gp
            </span>
          </button>
        ))}

        {f.reforge.map((c, i) => (
          <button
            key={`r${i}`}
            className="gt-choice"
            disabled={!c.canAfford}
            onClick={() =>
              execute({
                type: 'forgeChoose',
                op: 'reforge',
                pcName: c.pcName,
                itemName: c.itemName,
              })
            }
          >
            <span className="gt-choice__name">
              Reforge {c.itemName} ({c.pcName})
            </span>
            <span className="gt-choice__desc">
              Reroll within {c.rarity} · {c.emberCost} Emberstone
              {c.poolSize === 0 ? ' · no alternatives' : ''}
            </span>
          </button>
        ))}

        {f.temper.available && (
          <button
            className="gt-choice"
            disabled={f.temper.alreadyTempered}
            onClick={() => execute({ type: 'forgeChoose', op: 'temper' })}
          >
            <span className="gt-choice__name">
              {f.temper.alreadyTempered
                ? 'Weapons tempered'
                : `Temper weapons (+${f.temper.damage} damage)`}
            </span>
            <span className="gt-choice__desc">
              {f.temper.emberCost} Emberstone · until the next long rest
            </span>
          </button>
        )}

        {empty && (
          <span className="gt-choice__desc">Not enough Emberstone to work anything here yet.</span>
        )}

        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'leaveForge' })}
        >
          Move on
        </button>
      </div>
    </div>
  );
}

function PuzzleRoomView() {
  const { snapshot, party, notes, execute, actionsNow } = useGame();
  if (!snapshot || !snapshot.puzzle) return null;
  const p = snapshot.puzzle;
  if (boardIn(p) && party) {
    const shared = {
      party,
      execute,
      log: notes.map((n, i) => (
        <NoteLine
          key={i}
          note={classifyNote(n)}
          classes={party.members.map((m) => m.characterClass ?? '')}
        />
      )),
      children:
        p.reward &&
        (p.reward.choices ? (
          <div className="gt-platemenu gt-spoils" role="group" aria-label={p.reward.text}>
            <p>{p.reward.text}</p>
            {p.reward.choices.map((it, index) => (
              <button
                key={index}
                className="gt-choice"
                onClick={() => execute({ type: 'puzzleClaim', index })}
              >
                <span className="gt-choice__name">
                  {it.name} <small>{it.rarity}</small>
                </span>
                <span className="gt-choice__desc">{it.note}</span>
              </button>
            ))}
          </div>
        ) : (
          <button className="gt-choice" onClick={() => execute({ type: 'puzzleClaim' })}>
            <span className="gt-choice__name">
              {p.hoard ? `${p.hoard.sleeper.name} is awake: fight` : 'Move on'}
            </span>
            <span className="gt-choice__desc">{p.reward.text}</span>
          </button>
        )),
    };
    return p.hoard ? (
      <PuzzleBoard kind={HOARD_KIND} view={p.hoard} {...shared} />
    ) : p.dark ? (
      <PuzzleBoard kind={DARK_KIND} view={p.dark} {...shared} />
    ) : p.tome ? (
      <PuzzleBoard kind={TOME_KIND} view={p.tome} {...shared} />
    ) : p.faces ? (
      <PuzzleBoard kind={FACES_KIND} view={p.faces} {...shared} />
    ) : p.vault ? (
      <PuzzleBoard kind={VAULT_KIND} view={p.vault} {...shared} />
    ) : p.lock ? (
      <PuzzleBoard kind={LOCK_KIND} view={p.lock} {...shared} />
    ) : p.span ? (
      <PuzzleBoard kind={SPAN_KIND} view={p.span} {...shared} />
    ) : p.hall ? (
      <PuzzleBoard kind={HALL_KIND} view={p.hall} {...shared} />
    ) : (
      <PuzzleBoard kind={FLOOR_KIND} view={p.floor!} {...shared} />
    );
  }
  const prog = p.progress;
  const bypasses = actionsNow().filter(
    (a): a is Extract<GameAction, { type: 'puzzleBypass' }> => a.type === 'puzzleBypass',
  );
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent('puzzle')),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name="room-puzzle" scrim="center" opacity={0.25} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent('puzzle') }}
        >
          <RoomGlyph kind="puzzle" size={34} />
          <span className="gt-eyebrow">
            {p.title}
            {p.hasKey ? ' — keyed' : ''}
          </span>
        </div>
        <p style={S.shopNote}>{p.blurb}</p>

        {p.stage === 'riddle' && p.riddle && (
          <>
            <p style={S.shopNote}>
              <b>{p.riddle.prompt}</b>
            </p>
            {p.riddle.answers.map((ans, i) => (
              <button
                key={i}
                className="gt-choice"
                onClick={() => execute({ type: 'puzzleAnswer', index: i })}
              >
                <span className="gt-choice__name">{ans}</span>
              </button>
            ))}
          </>
        )}

        {p.stage === 'challenge' && (
          <>
            <p style={S.shopNote}>
              {prog.successes}/{prog.successesNeeded} cleared · {prog.failures}/
              {prog.failuresAllowed} failed
            </p>
            {p.currentObstacle && (
              <p style={S.shopNote}>
                Next: <b>{p.currentObstacle.skill ?? p.currentObstacle.ability}</b> — DC{' '}
                {p.currentObstacle.dc}
              </p>
            )}
            {p.candidates.map((c, i) => (
              <button
                key={i}
                className="gt-choice"
                disabled={c.down}
                onClick={() => execute({ type: 'puzzleAssign', pcName: c.pcName })}
              >
                <span className="gt-choice__name">
                  {c.pcName} — {c.skill ?? c.ability}{' '}
                  {c.modifier >= 0 ? `+${c.modifier}` : c.modifier}
                  {c.proficient ? ', proficient' : ''}
                  {c.down ? ', down' : ''}
                </span>
              </button>
            ))}
            {bypasses.map((a, i) => (
              <button
                key={`b${i}`}
                className="gt-choice gt-choice--item"
                onClick={() => execute(a)}
              >
                <span className="gt-choice__name">Use {a.itemName} — skip this obstacle</span>
              </button>
            ))}
          </>
        )}

        {p.stage === 'reward' && p.reward && (
          <>
            <p style={S.shopNote}>{p.reward.text}</p>
            {p.reward.choices?.length ? (
              p.reward.choices.map((it, i) => (
                <button
                  key={i}
                  className="gt-choice"
                  onClick={() => execute({ type: 'puzzleClaim', index: i })}
                >
                  <span className="gt-choice__name">
                    {it.name} <span style={{ color: 'var(--bone-dim)' }}>({it.rarity})</span>
                  </span>
                  <span className="gt-choice__desc">{it.note}</span>
                </button>
              ))
            ) : (
              <button className="gt-choice" onClick={() => execute({ type: 'puzzleClaim' })}>
                <span className="gt-choice__name">Take it</span>
              </button>
            )}
          </>
        )}

        {p.steps.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {p.steps.map((s, i) => (
              <span key={i} className="gt-choice__desc">
                {s.who}: {s.skill ?? s.ability} {s.total} vs DC {s.dc} —{' '}
                {s.success ? 'clear' : 'fail'}
              </span>
            ))}
          </div>
        )}

        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'leavePuzzle' })}
        >
          {p.stage === 'reward' ? 'Move on' : 'Give up'}
        </button>
      </div>
    </div>
  );
}

function GateRoomView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.gate) return null;
  const g = snapshot.gate;
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent(g.kind)),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name={`room-${g.kind}`} scrim="center" opacity={0.22} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent(g.kind) }}>
          <RoomGlyph kind={g.kind} size={34} />
          <span className="gt-eyebrow">
            A locked {roomLabel(g.kind)} — {g.tier} lock
          </span>
        </div>
        {g.sealed && !g.hasKey && (
          <p style={S.shopNote}>The lock is jammed for good — only a key opens it now.</p>
        )}
        {g.hasKey && (
          <button
            className="gt-choice"
            onClick={() => execute({ type: 'gateUnlock', method: 'key' })}
          >
            <span className="gt-choice__name">Use a Skeleton Key</span>
            <span className="gt-choice__desc">Opens it outright — the key is spent.</span>
          </button>
        )}
        {!g.forceTried && (
          <button
            className="gt-choice"
            onClick={() => execute({ type: 'gateUnlock', method: 'force' })}
          >
            <span className="gt-choice__name">Force it — Athletics, DC {g.forceDc}</span>
            <span className="gt-choice__desc">One try. Miss and this method is spent.</span>
          </button>
        )}
        {!g.pickTried && (
          <button
            className="gt-choice"
            onClick={() => execute({ type: 'gateUnlock', method: 'pick' })}
          >
            <span className="gt-choice__name">Pick it — Sleight of Hand, DC {g.pickDc}</span>
            <span className="gt-choice__desc">One try. Miss and this method is spent.</span>
          </button>
        )}
        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'gateLeave' })}
        >
          Leave it
        </button>
      </div>
    </div>
  );
}

function TollRoomView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.toll) return null;
  const t = snapshot.toll;
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint('var(--oxblood-lit)'),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name={`room-${t.kind}`} scrim="center" opacity={0.22} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--oxblood-lit)' }}
        >
          <RoomGlyph kind={t.kind} size={34} />
          <span className="gt-eyebrow">An elite warband guards the {roomLabel(t.kind)}</span>
        </div>
        <p style={S.shopNote}>
          The rich way forward is barred. Fight through, or fall back and take the safer route.
        </p>
        <button
          className="gt-choice"
          onClick={() => execute({ type: 'guardedMove', roomId: t.roomId })}
        >
          <span className="gt-choice__name">Fight through the warband</span>
          <span className="gt-choice__desc">An elite battle. Win and the branch is yours.</span>
        </button>
        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'tollLeave' })}
        >
          Pull back
        </button>
      </div>
    </div>
  );
}

function BloodAltarView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.bloodAltar) return null;
  const a = snapshot.bloodAltar;
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent('bloodAltar')),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name="room-bloodAltar" scrim="center" opacity={0.28} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            color: roomAccent('bloodAltar'),
          }}
        >
          <RoomGlyph kind="bloodAltar" size={34} />
          <span className="gt-eyebrow">
            The Blood Altar — {a.pulls} pull{a.pulls === 1 ? '' : 's'} taken
          </span>
        </div>
        <p style={S.shopNote}>
          {a.canAfford
            ? `The next pull costs ${a.hpCostPct}% of every living PC's max HP.`
            : 'The party has nothing left to give it.'}
        </p>
        <button
          className="gt-choice"
          disabled={!a.canAfford}
          onClick={() => execute({ type: 'altarPull' })}
        >
          <span className="gt-choice__name">Bleed for a pull ({a.hpCostPct}% HP each)</span>
          <span className="gt-choice__desc">One magic item, a tier above parity. Repeatable.</span>
        </button>
        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'leaveAltar' })}
        >
          Step away
        </button>
      </div>
    </div>
  );
}

function metaFrame(kind: RoomKind, eyebrow: string, children: ReactNode) {
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        background: roomTint(roomAccent(kind)),
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <SceneBackdrop name={`room-${kind}`} scrim="center" opacity={0.24} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: roomAccent(kind) }}>
          <RoomGlyph kind={kind} size={34} />
          <span className="gt-eyebrow">{eyebrow}</span>
        </div>
        {children}
      </div>
    </div>
  );
}

function QuietRoomView() {
  const { snapshot, execute } = useGame();
  if (!snapshot) return null;
  return metaFrame(
    'quietRoom',
    'A quiet room',
    <>
      <button className="gt-choice" onClick={() => execute({ type: 'quietRest' })}>
        <span className="gt-choice__name">Meditate</span>
        <span className="gt-choice__desc">
          Restore all spell slots and class resources. No HP, no hit dice.
        </span>
      </button>
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveQuiet' })}
      >
        Move on
      </button>
    </>,
  );
}

function StashRoomView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.stash) return null;
  const s = snapshot.stash;
  return metaFrame(
    'stash',
    `The Stash — ${s.banked} gp banked`,
    <>
      <p style={S.shopNote}>
        Deposited gold is safe from theft and pays out +5% when the boss falls. No withdrawals.
      </p>
      {s.buckets.map((amount, i) => (
        <button
          key={i}
          className="gt-choice"
          onClick={() => execute({ type: 'stashDeposit', amount })}
        >
          <span className="gt-choice__name">Bank {amount} gp</span>
        </button>
      ))}
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveStash' })}
      >
        Lock it and move on
      </button>
    </>,
  );
}

function ReliquaryView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.reliquary) return null;
  return metaFrame(
    'reliquary',
    'The Reliquary',
    <>
      {snapshot.reliquary.offer.map((r, i) => (
        <button
          key={r.id}
          className="gt-choice"
          onClick={() => execute({ type: 'reliquaryChoose', index: i })}
        >
          <span className="gt-choice__name">{r.name}</span>
          <span className="gt-choice__desc">{r.desc}</span>
        </button>
      ))}
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveReliquary' })}
      >
        Leave them
      </button>
    </>,
  );
}

function BoundAllyRoomView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.boundAlly) return null;
  const b = snapshot.boundAlly;
  return metaFrame(
    'boundAlly',
    `A caged ${b.captiveName} — ${b.tier} lock`,
    <>
      {b.sealed && <p style={S.shopNote}>The cage is fast for good — the prisoner is lost.</p>}
      {!b.forceTried && (
        <button
          className="gt-choice"
          onClick={() => execute({ type: 'allyFree', method: 'force' })}
        >
          <span className="gt-choice__name">Wrench the bars — Athletics, DC {b.forceDc}</span>
          <span className="gt-choice__desc">One try.</span>
        </button>
      )}
      {!b.pickTried && (
        <button className="gt-choice" onClick={() => execute({ type: 'allyFree', method: 'pick' })}>
          <span className="gt-choice__name">Pick the lock — Sleight of Hand, DC {b.pickDc}</span>
          <span className="gt-choice__desc">One try.</span>
        </button>
      )}
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveBoundAlly' })}
      >
        Leave them
      </button>
    </>,
  );
}

function GauntletView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.gauntlet) return null;
  const g = snapshot.gauntlet;
  return metaFrame(
    'gauntlet',
    `The Gauntlet — wave ${g.wave + 1} of ${g.totalWaves}`,
    <>
      <p style={S.shopNote}>
        Three waves, escalating, no rest between. Clear all three for an Emberstone cache and a
        rare-plus item.
      </p>
      <button className="gt-choice" onClick={() => execute({ type: 'gauntletFight' })}>
        <span className="gt-choice__name">{g.wave === 0 ? 'Begin' : 'Face the next wave'}</span>
      </button>
      {g.wave === 0 && (
        <button
          className="gt-btn gt-btn--quiet"
          style={S.leave}
          onClick={() => execute({ type: 'leaveGauntlet' })}
        >
          Back out
        </button>
      )}
    </>,
  );
}

function TrappedView() {
  const { execute } = useGame();
  return metaFrame(
    'trappedCorridor',
    'A trapped corridor',
    <>
      <button className="gt-choice" onClick={() => execute({ type: 'trappedProbe' })}>
        <span className="gt-choice__name">Probe for the trap (Perception)</span>
        <span className="gt-choice__desc">
          Spot it and you get the surprise round. Miss and they do.
        </span>
      </button>
      <button className="gt-choice" onClick={() => execute({ type: 'trappedRush' })}>
        <span className="gt-choice__name">Rush in</span>
        <span className="gt-choice__desc">Skip the check — the ambush strikes first.</span>
      </button>
    </>,
  );
}

function ArenaView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.arena) return null;
  return metaFrame(
    'arenaEchoes',
    'The Arena of Echoes',
    <>
      <p style={S.shopNote}>
        Pick a champion to fight a shade of themselves. Win and they keep a small permanent edge.
      </p>
      {snapshot.arena.pcNames.map((name) => (
        <button
          key={name}
          className="gt-choice"
          onClick={() => execute({ type: 'arenaChoose', pcName: name })}
        >
          <span className="gt-choice__name">Send {name} against their shade</span>
        </button>
      ))}
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveArena' })}
      >
        Turn away
      </button>
    </>,
  );
}

function CartographerView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.cartographer) return null;
  const m = snapshot.cartographer;
  return metaFrame(
    'cartographer',
    `The Cartographer — ${m.gold} gp`,
    <>
      <button
        className="gt-choice"
        disabled={m.gold < m.branchCost}
        onClick={() => execute({ type: 'mapBuy', scope: 'branch' })}
      >
        <span className="gt-choice__name">Scout ahead ({m.branchCost} gp)</span>
        <span className="gt-choice__desc">Reveal the next two floors on the map.</span>
      </button>
      <button
        className="gt-choice"
        disabled={m.gold < m.surveyCost}
        onClick={() => execute({ type: 'mapBuy', scope: 'survey' })}
      >
        <span className="gt-choice__name">Full survey ({m.surveyCost} gp)</span>
        <span className="gt-choice__desc">Reveal the next four floors.</span>
      </button>
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveCartographer' })}
      >
        Move on
      </button>
    </>,
  );
}

function CollapseView() {
  const { snapshot, execute, actionsNow } = useGame();
  if (!snapshot || !snapshot.collapse) return null;
  const c = snapshot.collapse;
  const assigns = actionsNow().filter(
    (a): a is Extract<GameAction, { type: 'collapseAssign' }> => a.type === 'collapseAssign',
  );
  return metaFrame(
    'collapsingCavern',
    'The Collapsing Cavern',
    <>
      <p style={S.shopNote}>
        {c.successes}/{c.needed} stretches held · {c.roundsLeft} round
        {c.roundsLeft === 1 ? '' : 's'} before it buries you.
      </p>
      {assigns.map((a, i) => (
        <button key={i} className="gt-choice" onClick={() => execute(a)}>
          <span className="gt-choice__name">Send {a.pcName} to brace the next stretch</span>
        </button>
      ))}
    </>,
  );
}

function MercCampRoomView() {
  const { snapshot, execute } = useGame();
  if (!snapshot || !snapshot.mercCamp) return null;
  const m = snapshot.mercCamp;
  return metaFrame(
    'mercCamp',
    `A mercenary camp — ${m.gold} gp`,
    <>
      {m.hasAlly && <p style={S.shopNote}>You already travel with a hireling.</p>}
      {!m.hasAlly && (
        <button
          className="gt-choice"
          disabled={m.gold < m.guardCost}
          onClick={() => execute({ type: 'mercHire', tier: 'guard' })}
        >
          <span className="gt-choice__name">Hire a guard ({m.guardCost} gp)</span>
          <span className="gt-choice__desc">Fights for 3 floors.</span>
        </button>
      )}
      {!m.hasAlly && (
        <button
          className="gt-choice"
          disabled={m.gold < m.veteranCost}
          onClick={() => execute({ type: 'mercHire', tier: 'veteran' })}
        >
          <span className="gt-choice__name">Hire a veteran ({m.veteranCost} gp)</span>
          <span className="gt-choice__desc">Fights for 4 floors.</span>
        </button>
      )}
      {!m.hasAlly && m.aPcIsDead && (
        <button
          className="gt-choice"
          disabled={m.gold < m.recruitCost}
          onClick={() => execute({ type: 'mercRecruit' })}
        >
          <span className="gt-choice__name">Recruit a replacement ({m.recruitCost} gp)</span>
          <span className="gt-choice__desc">
            Stands in for a fallen ally for the rest of the run.
          </span>
        </button>
      )}
      <button
        className="gt-btn gt-btn--quiet"
        style={S.leave}
        onClick={() => execute({ type: 'leaveMerc' })}
      >
        Move on
      </button>
    </>,
  );
}

const MAP_CELL = 32;
const MAP_ROW = MAP_CELL + 4; // cell + S.map gap
const MAP_INSET = { left: 36, right: 0, top: 0 }; // floor gutter(32) + row gap(4)

function MapView() {
  const { map, snapshot } = useGame();
  if (!map || !snapshot) return null;

  const rowOf = new Map<string, number>();
  const idxOf = new Map<string, number>();
  const countOf = new Map<string, number>();
  map.floors.forEach((f, fi) => {
    f.roomIds.forEach((id, i) => {
      rowOf.set(id, fi);
      idxOf.set(id, i);
      countOf.set(id, f.roomIds.length);
    });
  });
  // viewBox units: x runs 0–100 (percent of the cells strip), y in px down the rows.
  const cx = (id: string) => ((idxOf.get(id)! + 0.5) / countOf.get(id)!) * 100;
  const cy = (id: string) => rowOf.get(id)! * MAP_ROW + MAP_CELL / 2;
  const vbH = map.floors.length * MAP_ROW;

  const edges: Array<{ from: string; to: string; guarded: boolean }> = [];
  for (const f of map.floors)
    for (const id of f.roomIds)
      for (const exit of map.rooms[id].exits)
        if (map.rooms[exit])
          edges.push({ from: id, to: exit, guarded: !!map.rooms[id].guardedExits?.includes(exit) });

  const edgeTone = (from: string) => {
    if (from === snapshot.currentRoomId) return { stroke: 'var(--brass-lit)', width: 1.6, op: 1 };
    if (map.rooms[from].state === 'cleared')
      return { stroke: 'var(--line-lit)', width: 1, op: 0.9 };
    return { stroke: 'var(--line-lit)', width: 1, op: 0.7 };
  };

  // Foresight (§9.2): the same per-cell predicate used in the room grid below — a room more than
  // one floor out that hasn't been scouted or cleared. Edges into fog are dimmed; a guarded
  // (elite-toll) edge into fog is hidden outright so it can't telegraph the fight.
  const foggedId = (id: string) => {
    const r = map.rooms[id];
    return !!r && r.floor > snapshot.floor + 1 && !r.revealed && r.state !== 'cleared';
  };

  return (
    <>
    {snapshot.marks.map((m, i) => (
      <p key={i} className="gt-mark">
        <span aria-hidden="true">☠</span> Hunted. {m.name} finds you in the first fight
        {m.due > snapshot.floor ? ` from floor ${m.due} on` : ' from now on'}.
      </p>
    ))}
    <div style={{ ...S.map, position: 'relative' }}>
      <div
        aria-hidden
        style={{
          position: 'absolute',
          left: MAP_INSET.left,
          right: MAP_INSET.right,
          top: MAP_INSET.top,
          height: vbH,
          pointerEvents: 'none',
          zIndex: 0,
        }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 100 ${vbH}`}
          preserveAspectRatio="none"
          style={{ display: 'block', overflow: 'visible' }}
        >
          {edges.map((e, i) => {
            const intoFog = foggedId(e.from) || foggedId(e.to);
            // A guarded edge into unscouted territory is content, not structure — drop it.
            if (e.guarded && intoFog) return null;
            const t = edgeTone(e.from);
            const stroke = e.guarded ? 'var(--oxblood-lit)' : t.stroke;
            return (
              <line
                key={i}
                x1={cx(e.from)}
                y1={cy(e.from)}
                x2={cx(e.to)}
                y2={cy(e.to)}
                stroke={stroke}
                strokeWidth={e.guarded ? 2.4 : t.width}
                strokeOpacity={intoFog ? 0.35 : e.guarded ? 1 : t.op}
                strokeDasharray={e.guarded ? '3 2' : undefined}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
      </div>

      {map.floors.map((f) => (
        <div
          key={f.floor}
          style={{
            ...S.mapRow,
            background: `oklch(0.36 0.07 ${depthHue(f.floor, map.floors.length)} / 0.75)`,
          }}
        >
          <span
            style={{
              ...S.mapFloor,
              ...(f.floor === snapshot.floor
                ? { background: 'var(--brass-lit)', color: 'var(--on-card)' }
                : null),
            }}
          >
            {f.floor}
            {snapshot.marks.some((m) => Math.max(m.due, snapshot.floor) === f.floor) && (
              <span className="gt-markfloor" title="You are hunted from here on">
                ☠
              </span>
            )}
          </span>
          <div style={{ ...S.mapCells, gridTemplateColumns: `repeat(${f.roomIds.length}, 1fr)` }}>
            {f.roomIds.map((id) => {
              const r = map.rooms[id];
              const here = id === snapshot.currentRoomId;
              const cleared = r.state === 'cleared';
              const locked = !!r.lock && !r.lock.opened;
              const sealed = locked && !!r.lock!.forceTried && !!r.lock!.pickTried;
              // Foresight (§9.2): rooms more than one floor out stay a silhouette until a
              // Cartographer / Map Fragment reveals them.
              const fogged = r.floor > snapshot.floor + 1 && !r.revealed && !cleared;
              return (
                <Tip
                  key={id}
                  content={
                    fogged
                      ? 'unscouted'
                      : `${roomLabel(r.kind)}${here ? ' — you are here' : cleared ? ' — cleared' : locked ? (sealed ? ' — sealed' : ' — locked') : ''}`
                  }
                  style={{
                    ...S.mapCell,
                    position: 'relative',
                    color: fogged
                      ? 'var(--ash)'
                      : here
                        ? 'var(--on-card)'
                        : cleared
                          ? 'var(--ash)'
                          : roomAccent(r.kind),
                    background: here
                      ? 'var(--brass-lit)'
                      : cleared
                        ? 'var(--slab)'
                        : 'var(--pitch)',
                  }}
                >
                  {fogged ? (
                    <span style={{ lineHeight: 1 }}>?</span>
                  ) : (
                    <RoomGlyph kind={r.kind} size={22} weight={2.4} />
                  )}
                  {!fogged && locked && (
                    <span
                      aria-hidden
                      style={{
                        position: 'absolute',
                        top: -3,
                        right: -2,
                        fontSize: 8,
                        lineHeight: 1,
                        color: sealed ? 'var(--oxblood-lit)' : 'var(--bone-dim)',
                      }}
                    >
                      🔒
                    </span>
                  )}
                </Tip>
              );
            })}
          </div>
        </div>
      ))}
    </div>
    </>
  );
}

const LEGEND: Array<[RoomKind, string]> = [
  ['combat', 'fight'],
  ['elite', 'elite'],
  ['boss', 'boss'],
  ['rest', 'rest'],
  ['treasure', 'loot'],
  ['shop', 'shop'],
  ['event', 'event'],
];

function MapLegend() {
  return (
    <div style={S.legend}>
      {LEGEND.map(([kind, label]) => (
        <span key={kind} style={S.legendItem}>
          <span style={{ color: roomAccent(kind), display: 'flex' }}>
            <RoomGlyph kind={kind} size={20} weight={2.4} />
          </span>
          {label}
        </span>
      ))}
      <span style={S.legendItem}>
        <svg width={16} height={12} style={{ display: 'flex', flex: 'none' }} aria-hidden>
          <line
            x1={0}
            y1={6}
            x2={16}
            y2={6}
            stroke="var(--oxblood-lit)"
            strokeWidth={2.4}
            strokeDasharray="3 2"
          />
        </svg>
        elite toll
      </span>
    </div>
  );
}

function CombatLogView({ events }: { events: CombatEvent[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  return (
    <div ref={ref} className="gt-frame" style={S.log}>
      {events.map((e, i) => (
        <LogLine key={i} e={e} />
      ))}
    </div>
  );
}

function LogLine({ e }: { e: CombatEvent }) {
  if (e.kind === 'round')
    return (
      <div className="gt-logline" style={S.logRule}>
        Round {e.round}
      </div>
    );
  return (
    <div className="gt-logline" style={{ ...S.logLine, color: logTone(e) }}>
      {formatEvent(e)}
    </div>
  );
}

function logTone(e: CombatEvent): string {
  switch (e.kind) {
    case 'attack':
      return e.outcome === 'crit'
        ? 'var(--brass-lit)'
        : e.outcome === 'miss' || e.outcome === 'critical-miss'
          ? 'var(--ash)'
          : 'var(--bone-dim)';
    case 'save':
      return e.ability === 'heal'
        ? 'var(--verd-lit)'
        : e.success
          ? 'var(--bone-dim)'
          : 'var(--oxblood-lit)';
    case 'downed':
    case 'dead':
      return 'var(--oxblood-lit)';
    case 'defeated':
    case 'stabilized':
      return 'var(--verd-lit)';
    case 'end':
      return 'var(--brass-lit)';
    case 'turn':
      return 'var(--ash)';
    case 'reaction':
    case 'cast':
    case 'note':
      return 'var(--brass-lit)';
    default:
      return 'var(--bone-dim)';
  }
}

function EndScreen({
  kind,
  xp,
  floor,
  totalFloors,
  onReset,
  party,
}: {
  kind: 'victory' | 'game_over';
  xp: number;
  floor: number;
  totalFloors: number;
  onReset: () => void;
  party: { members: Character[] };
}) {
  const win = kind === 'victory';
  const survivors = party.members.filter((m) => !m.isDead()).length;
  return (
    <Shaft floor={floor} total={totalFloors}>
      <h1 className="gt-title" style={S.endTitle}>
        {win ? 'The dungeon is cleared' : 'The party has fallen'}
      </h1>
      <p style={S.endLede}>
        {win ? 'The descent is ended.' : `The table is cleared. You reached floor ${floor}.`}
      </p>
      <div className="gt-hud">
        <Readout value={xp} label="XP earned" />
        <Readout value={survivors} label={`of ${party.members.length} survived`} />
        <Readout
          value={Math.max(...party.members.map((m) => m.level ?? 1))}
          label="level reached"
        />
      </div>
      <div style={S.endParty}>
        {party.members.map((m) => (
          <span key={m.name} style={{ ...S.endMember, opacity: m.isDead() ? 0.6 : 1 }}>
            <span
              className={`gt-counter${m.isDead() ? ' gt-counter--foe' : ''}`}
              style={{ width: 44, height: 44 }}
            >
              <Sigil cls={m.characterClass ?? ''} size={30} />
            </span>
            <span>
              {m.name}
              {m.isDead() && <span style={{ ...S.dim, display: 'block' }}>dead</span>}
            </span>
          </span>
        ))}
      </div>
      <button className="gt-btn gt-btn--primary" onClick={onReset}>
        New run
      </button>
    </Shaft>
  );
}

function explorationActions(
  phase: string,
  room: RoomNode,
  rooms: Record<string, RoomNode>,
): Array<{ action: GameAction; label: string }> {
  if (phase === 'rest') {
    return [
      { action: { type: 'longRest' }, label: 'Long rest' },
      { action: { type: 'shortRest' }, label: 'Short rest' },
      { action: { type: 'leaveRest' }, label: 'Move on' },
    ];
  }
  const moves = room.exits.map((id) => {
    const lk = rooms[id].lock;
    const guarded = room.guardedExits?.includes(id);
    const suffix =
      lk && !lk.opened
        ? lk.forceTried && lk.pickTried
          ? ' — sealed'
          : ' — locked'
        : guarded
          ? ' — elite toll'
          : '';
    return {
      action: { type: 'move', roomId: id } as GameAction,
      label: `Go to ${roomLabel(rooms[id].kind)} (floor ${rooms[id].floor})${suffix}`,
    };
  });
  const shortcuts = (room.shortcut ?? []).map((id) => ({
    action: { type: 'shortcutDrop', roomId: id } as GameAction,
    label: `Drop to ${roomLabel(rooms[id].kind)} (floor ${rooms[id].floor}) — one-way`,
  }));
  return [...moves, ...shortcuts];
}

function formatEvent(e: CombatEvent): string {
  switch (e.kind) {
    case 'round':
      return `— Round ${e.round} —`;
    case 'turn':
      return `${e.actor}'s turn`;
    case 'attack':
      // The ground has no attack roll to show.
      if (e.attacker === e.weapon) return `${e.weapon} → ${e.target}: ${e.damage} ${e.damageType}`;
      return `${e.attacker} → ${e.target}: ${e.weapon} [${e.natural}] ${e.outcome}${
        e.damage ? ` ${e.damage} ${e.damageType}` : ''
      }${e.cover ? ` (${e.cover} cover)` : ''}${e.highGround ? ' (high ground)' : ''}${e.mode !== 'normal' ? ` (${e.mode})` : ''}`;
    case 'save':
      return `${e.who} ${e.ability} ${e.dc ? `vs ${e.dc} ` : ''}[${e.natural || ''}] ${
        e.success ? 'ok' : 'fail'
      } — ${e.effect}`;
    case 'downed':
      return `${e.who} goes down.`;
    case 'death-save':
      return `${e.who} death save: ${e.result} (${e.successes}✓/${e.failures}✗)`;
    case 'dead':
      return `${e.who} has died.`;
    case 'stabilized':
      return `${e.who} stabilizes.`;
    case 'defeated':
      return `${e.who} is defeated (+${e.xp} XP).`;
    case 'concentration':
      return `${e.who} ${e.broken ? 'loses' : 'begins'} concentration on ${e.spell}.`;
    case 'reaction':
      return `${e.who} reacts — ${e.reaction}${e.detail ? ` (${e.detail})` : ''}.`;
    case 'cast':
      return `${e.caster} ${e.spell ? 'casts' : 'uses'} ${e.name}.`;
    case 'note':
      return `${e.who} ${e.text}.`;
    case 'condition':
      return `${e.who}: ${e.condition}${e.applied ? '' : ` (${e.note ?? 'no effect'})`}`;
    case 'move':
      return `${e.actor} moves to (${e.to.x}, ${e.to.y})${
        e.provokedFrom?.length ? ` — provokes ${e.provokedFrom.join(', ')}` : ''
      }.`;
    case 'end':
      return `— ${e.outcome} (${e.xpEarned} XP) —`;
    default:
      return '';
  }
}

const S: Record<string, React.CSSProperties> = {
  endLede: { margin: 0, fontSize: '1.3rem' },
  leave: { alignSelf: 'flex-start', marginTop: 'var(--space-xs)' },
  screenPos: { position: 'relative' },
  z1: { position: 'relative', zIndex: 1 },
  z2: { position: 'relative', zIndex: 2 },
  vignette: {
    position: 'absolute',
    inset: 0,
    zIndex: 0,
    pointerEvents: 'none',
    background: 'radial-gradient(120% 85% at 50% 8%, transparent 55%, var(--oxblood) 130%)',
    transition: 'opacity 900ms ease',
  },
  dreadWrap: { alignItems: 'center' },
  dreadTrack: {
    position: 'relative',
    width: 64,
    height: 10,
    background: 'var(--slab)',
    borderRadius: 2,
    overflow: 'hidden',
  },
  dreadFill: {
    position: 'absolute',
    insetBlock: 0,
    left: 0,
    transition: 'width 500ms ease-out, background 500ms ease-out',
  },
  grid: {
    minHeight: 0,
    display: 'grid',
    // Two tracks: party rail + main content. The map lives in the m-key overlay (see MapPanel).
    gridTemplateColumns: 'minmax(215px, 250px) minmax(0, 1fr)',
    gap: 'clamp(1rem, 2vw, 1.8rem)',
    paddingBlock: '1rem',
    alignItems: 'stretch',
    overflow: 'hidden',
  },
  col: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.75rem',
    minHeight: 0,
    height: '100%',
    paddingRight: 4,
  },
  gridNarrow: {
    gridTemplateColumns: '1fr',
    overflow: 'visible',
    flex: 'none',
    paddingBlock: 'var(--space-md)',
    gap: 'var(--space-lg)',
  },
  colNarrow: { height: 'auto', minHeight: 0, paddingRight: 0 },
  partyRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 235px), 1fr))',
    gap: 'var(--space-sm)',
  },
  cardTop: { display: 'flex', alignItems: 'center', gap: '0.65rem' },
  cardName: { display: 'block', fontSize: '1.15rem', lineHeight: 1.1 },
  bar: {
    position: 'relative',
    height: 8,
    background: 'var(--health-track)',
    borderRadius: 2,
    overflow: 'hidden',
  },
  barGhost: {
    position: 'absolute',
    insetBlock: 0,
    left: 0,
    background: 'var(--bone-dim)',
    opacity: 0.22,
    transition: 'width 620ms ease-out 140ms',
  },
  barFill: {
    position: 'absolute',
    insetBlock: 0,
    left: 0,
    transition: 'width 260ms ease-out',
  },
  condRow: { display: 'flex', flexWrap: 'wrap', gap: 3 },
  portraitInitial: { font: '700 1.3rem/1 var(--font-display)', color: 'var(--bone)' },
  condBadge: {
    fontSize: '0.68rem',
    fontWeight: 700,
    lineHeight: 1,
    padding: '3px 4px',
    borderRadius: 2,
    background: 'var(--edge)',
  },
  dim: { color: 'var(--ash)', fontSize: '0.95rem' },
  notes: {
    padding: '0.7rem 1rem',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    flexShrink: 0,
    background: 'var(--pitch)',
  },
  note: { margin: 0, color: 'var(--bone-dim)' },
  noteLevel: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '0.5rem 0.8rem',
    background: 'var(--brass-lit)',
    color: 'var(--on-card)',
    borderRadius: 3,
  },
  noteLevelText: { font: '600 1.35rem/1.1 var(--font-display)' },
  noteLevelSigils: { display: 'flex', gap: 6, marginLeft: 'auto' },
  noteLoot: { display: 'flex', flexDirection: 'column', padding: '0.2rem 0' },
  noteLootHead: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 8,
    flexWrap: 'wrap',
    fontSize: '1.05rem',
  },
  noteLootEffect: { margin: 0, fontSize: '0.9rem', color: 'var(--bone-dim)', lineHeight: 1.4 },
  noteCallout: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: '0.95rem' },
  restPanel: {
    padding: 'var(--space-lg)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
    flexShrink: 0,
  },
  shopHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    padding: '0 2px',
  },
  shopGold: { fontSize: '0.95rem', color: 'var(--bone-dim)' },
  shopGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
    gap: '0.75rem',
  },
  shopCard: { padding: '0.9rem 1rem 1.1rem', display: 'flex', flexDirection: 'column', gap: 4 },
  shopCardHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 8,
    fontSize: '1.1rem',
    lineHeight: 1.15,
  },
  shopSlot: {
    fontSize: '0.85rem',
    color: 'var(--ash)',
  },
  shopNote: { margin: '0 0 6px', color: 'var(--bone-dim)', flex: 1, maxWidth: '70ch' },
  roster: {
    padding: '1rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.8rem',
    flexShrink: 0,
  },
  rosterRow: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-md)' },
  rosterCard: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 4,
    width: 110,
    textAlign: 'center',
  },
  rosterName: { fontWeight: 600, lineHeight: 1.1 },
  rosterMeta: { fontSize: '0.9rem', color: 'var(--ash)' },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '0.7rem', paddingBottom: 6, flexShrink: 0 },
  combat: { display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)', flexShrink: 0 },
  initStrip: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  initRound: { font: '600 1.35rem/1 var(--font-display)', marginRight: 8 },
  initChip: { width: 32, height: 32, transition: 'opacity 0.2s ease, background-color 0.2s ease' },
  intentPill: {
    position: 'absolute',
    bottom: 5, // a strip just above the HP bar, so it never covers the next square
    left: '50%',
    transform: 'translateX(-50%)',
    minWidth: '100%',
    justifyContent: 'center',
    whiteSpace: 'nowrap',
    fontSize: '0.62rem',
    fontWeight: 700,
    lineHeight: 0.95,
    color: 'var(--bone)',
    background: 'var(--edge)',
    zIndex: 4,
  },
  targetBanner: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, flex: 1 },
  log: {
    background: 'var(--pitch)',
    padding: '0.7rem 1rem',
    maxHeight: 340,
    overflowY: 'auto',
  },
  logLine: { fontSize: '0.98rem', lineHeight: 1.35, padding: '2px 0' },
  logRule: { font: '600 1.15rem/1 var(--font-display)', padding: '0.6rem 0 0.25rem' },
  map: { display: 'flex', flexDirection: 'column', gap: 4 },
  mapRow: { display: 'flex', alignItems: 'center', gap: 4, position: 'relative', zIndex: 1 },
  mapCells: { flex: 1, display: 'grid', gap: 4, justifyItems: 'center', minWidth: 0 },
  slotWrap: { display: 'inline-flex', flexWrap: 'wrap', gap: '2px 7px', alignItems: 'center' },
  slotGroup: { display: 'inline-flex', alignItems: 'center', gap: 2 },
  slotLvl: { fontSize: '0.85rem', marginRight: 2 },
  mapFloor: {
    position: 'relative',
    width: 32,
    height: 32,
    display: 'grid',
    placeItems: 'center',
    font: '600 1.1rem/1 var(--font-display)',
    flex: 'none',
  },
  mapCell: { display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 6 },
  legend: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px 16px',
    paddingTop: 12,
    fontSize: '0.95rem',
    color: 'var(--bone-dim)',
  },
  heightMark: {
    position: 'absolute',
    top: 3,
    left: 4,
    font: '700 11px/1 var(--font-body)',
    color: 'var(--bone)',
    pointerEvents: 'none',
  },
  legendItem: { display: 'flex', alignItems: 'center', gap: 4 },
  endTitle: { fontSize: 'clamp(3rem, 9vw, 7.5rem)', maxWidth: '9ch' },
  endParty: { display: 'flex', flexWrap: 'wrap', gap: '0.8rem 1.6rem' },
  endMember: { display: 'flex', alignItems: 'center', gap: 10, fontWeight: 600, lineHeight: 1.1 },
};
