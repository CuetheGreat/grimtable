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

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useGame } from '../context/GameContext';
import type { GameAction } from '../../game/state/actions';
import type {
  CombatChoice,
  MonsterIntent,
  ReachableSquare,
} from '../../game/combat/CombatSession';
import type { Coord } from '../../game/combat/grid';
import type { Character } from '../../engine/character';
import type { CombatEvent } from '../../game/combat/events';
import { roomLabel } from '../../game/dungeon/types';
import type { RoomNode, RoomKind } from '../../game/dungeon/types';
import type { Party } from '../../game/party/Party';
import { MAGIC_ITEMS, type Rarity } from '../../game/loot/magicItems';
import { TUNING } from '../../game/config/tuning';
import { Sigil } from '../art/Sigil';
import { RoomGlyph, roomAccent } from '../art/RoomGlyph';
import { RoomBand } from '../art/RoomBand';
import { Portrait } from '../art/Portrait';
import { Crest } from '../art/Crest';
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
import { KeybindProvider, useOverlayRef } from '../keybinds/KeybindProvider';
import { MapPanel, MapButton } from '../keybinds/MapPanel';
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
  const floorRef = useRef<number | null>(null);
  const [floorWipe, setFloorWipe] = useState(0);
  // Focus returns to this masthead button when the map overlay closes (AE4).
  const mapBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!snapshot) return;
    if (floorRef.current !== null && snapshot.floor !== floorRef.current) {
      setFloorWipe((k) => k + 1);
    }
    floorRef.current = snapshot.floor;
    // Only the floor number should retrigger this — not every snapshot update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.floor]);

  if (!snapshot || !map || !party) return null;

  if (snapshot.phase === 'victory' || snapshot.phase === 'game_over') {
    return (
      <EndScreen kind={snapshot.phase} xp={snapshot.stats.xpEarned} party={party} onReset={reset} />
    );
  }

  const room = map.rooms[snapshot.currentRoomId];
  const inCombat = snapshot.phase === 'combat' && combat;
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
    ? `Combat — round ${combat!.turn?.round ?? '—'}`
    : snapshot.phase === 'toll'
      ? 'Elite Toll'
      : snapshot.phase === 'gate'
        ? 'Locked Door'
        : roomLabel(room.kind);

  return (
    <KeybindProvider>
    <div className={`gt-screen${narrow ? ' gt-screen--scroll' : ''}`} style={S.screenPos}>
      <div style={{ ...S.vignette, opacity: dread * 0.4 }} aria-hidden />
      {floorWipe > 0 && <Wipe key={floorWipe} tone="var(--brass)" />}

      <header
        className="gt-topbar gt-gutter"
        style={{ ...S.z2, ...(narrow ? { flexWrap: 'wrap', rowGap: 6 } : null) }}
      >
        <span className="gt-wordmark">
          <Crest size={30} rays={false} style={{ color: 'var(--oxblood-lit)' }} />
          GRIMTABLE
        </span>
        <span style={S.mastheadMeta}>
          Floor <b style={S.metaNum}>{snapshot.floor}</b> / {map.floors.length}
          <span style={S.metaSep}>·</span>
          {snapshot.stats.roomsCleared} rooms
          <span style={S.metaSep}>·</span>
          <b style={S.metaNum}>{snapshot.stats.xpEarned}</b> XP
          <span style={S.metaSep}>·</span>
          <b style={S.metaNum}>{snapshot.gold}</b> gp
          {snapshot.favor > 0 && (
            <>
              <span style={S.metaSep}>·</span>
              <b style={S.metaNum}>{snapshot.favor}</b> Favor
            </>
          )}
          {snapshot.emberstone > 0 && (
            <>
              <span style={S.metaSep}>·</span>
              <b style={S.metaNum}>{snapshot.emberstone}</b> Emberstone
            </>
          )}
          <span style={S.metaSep}>·</span>
          <DreadMeter value={dread} />
          <span style={S.metaSep}>·</span>
          <SoundToggle />
          <span style={S.metaSep}>·</span>
          <MapButton openerRef={mapBtnRef} />
        </span>
      </header>

      <div className="gt-gutter" style={{ ...S.grid, ...S.z1, ...(narrow ? S.gridNarrow : null) }}>
        <aside
          className={narrow ? undefined : 'gt-scroll'}
          style={{ ...S.col, ...(narrow ? S.colNarrow : null) }}
        >
          <h3 className="gt-eyebrow" style={S.h3}>
            <span className="gt-lozenge" /> Party
          </h3>
          <div style={narrow ? S.partyRow : { display: 'contents' }}>
            {party.members.map((m) => (
              <PartyCard
                key={m.name}
                c={m}
                active={inCombat ? combat!.turn?.actorId === m.name : false}
              />
            ))}
          </div>
        </aside>

        <main
          className={narrow ? undefined : 'gt-scroll'}
          style={{ ...S.col, ...(narrow ? S.colNarrow : null) }}
        >
          <RoomBand kind={headerKind} title={headerTitle} />

          <NotesFeed notes={notes} classes={party.members.map((m) => m.characterClass ?? '')} />

          {roster.length > 0 && <MonsterRoster monsters={roster} />}

          {inCombat ? (
            <CombatView />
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
              {explorationActions(snapshot.phase, room, map.rooms).map(({ action, label }, i) => (
                <button
                  key={i}
                  style={S.btn}
                  onClick={() => {
                    sfxDoor();
                    execute(action);
                  }}
                >
                  {label}
                </button>
              ))}
              {snapshot.phase === 'exploration' &&
                actionsNow()
                  .filter((a) => a.type === 'useConsumable')
                  .map((a, i) => (
                    <button
                      key={`c${i}`}
                      style={{ ...S.btn, borderColor: 'var(--verd-lit)' }}
                      onClick={() => execute(a)}
                    >
                      Use {(a as Extract<GameAction, { type: 'useConsumable' }>).itemName}
                    </button>
                  ))}
            </div>
          )}
        </main>

        <aside
          className={narrow ? undefined : 'gt-scroll'}
          style={{ ...S.col, ...(narrow ? S.colNarrow : null) }}
        >
          <h3 className="gt-eyebrow" style={S.h3}>
            <span className="gt-lozenge" /> Descent
          </h3>
          <MapView />
          <MapLegend />
        </aside>
      </div>

      <MapPanel openerRef={mapBtnRef}>
        <MapView />
        <MapLegend />
      </MapPanel>
    </div>
    </KeybindProvider>
  );
}

function SoundToggle() {
  const [muted, setLocalMuted] = useState(isMuted());
  return (
    <button
      style={S.soundBtn}
      onClick={() => {
        const next = !muted;
        setMuted(next);
        setLocalMuted(next);
      }}
    >
      {muted ? 'sound off' : 'sound on'}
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
      <span style={S.dreadWrap}>
        PERIL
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
      return [];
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

/** Returns how many events to show and the live floating-FX list. */
function useCombatFx(events: CombatEvent[]): { revealed: number; fx: Fx[] } {
  const [revealed, setRevealed] = useState(0);
  const [fx, setFx] = useState<Fx[]>([]);
  const revealedRef = useRef(0);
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
    if (cur >= events.length) return;

    let cancelled = false;
    const spawn = (items: Fx[]) => {
      if (!items.length) return;
      setFx((prev) => [...prev, ...items]);
      window.setTimeout(() => {
        setFx((prev) => prev.filter((f) => !items.some((i) => i.key === f.key)));
      }, 950);
    };
    const step = () => {
      if (cancelled || cur >= events.length) return;
      const e = events[cur];
      spawn(fxForEvent(e));
      sfxForEvent(e);
      cur += 1;
      setRevealed(cur);
      window.setTimeout(step, delayFor(e, events.length - cur));
    };
    const t = window.setTimeout(step, 24);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [events]);

  return { revealed, fx };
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
    <div className="gt-frame gt-ticked" style={S.notes}>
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
        <div style={{ ...S.noteLoot, borderLeftColor: tone }}>
          <div style={S.noteLootHead}>
            <strong style={{ color: tone }}>{note.item}</strong>
            {note.rarity && <span className="gt-eyebrow">{note.rarity}</span>}
            {note.who && <span style={S.dim}>→ {note.who}</span>}
            {note.equipped && <span style={{ ...S.dim, color: 'var(--verd-lit)' }}>equipped</span>}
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
        borderBottom: `3px solid ${roomAccent('rest')}`,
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
          <RoomGlyph kind="rest" size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            A safe room
          </span>
        </div>
        <button style={S.restChoice} onClick={() => execute({ type: 'longRest' })}>
          <span style={S.restChoiceName}>Long rest</span>
          <span style={S.restChoiceDesc}>Restore all HP, spell slots, and class resources.</span>
        </button>
        <button
          style={{ ...S.restChoice, opacity: shorts > 0 ? 1 : 0.45 }}
          disabled={shorts <= 0}
          onClick={() => execute({ type: 'shortRest' })}
        >
          <span style={S.restChoiceName}>Short rest</span>
          <span style={S.restChoiceDesc}>
            Spend hit dice, refresh short-rest resources — {shorts} left this floor.
          </span>
        </button>
        <button style={S.restLeave} onClick={() => execute({ type: 'leaveRest' })}>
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
function InitiativeStrip({
  order,
  activeId,
  round,
}: {
  order: OrderEntry[];
  activeId?: string;
  round: number;
}) {
  if (order.length === 0) return null;
  const activeIdx = order.findIndex((o) => o.id === activeId);
  return (
    <div style={S.initStrip}>
      <span style={S.initRound}>R{round}</span>
      {order.map((o, i) => {
        const isActive = o.id === activeId;
        const acted = activeIdx >= 0 && i < activeIdx; // fixed order → earlier entries have already acted
        return (
          <Tip key={o.id} content={o.id} placement="bottom">
            <span
              className={isActive ? 'gt-turnmark' : undefined}
              style={{
                ...S.initChip,
                borderColor: isActive
                  ? 'var(--brass-lit)'
                  : o.side === 'party'
                    ? 'var(--verd)'
                    : 'var(--oxblood)',
                opacity: o.down ? 0.3 : acted ? 0.5 : 1,
              }}
            >
              {o.side === 'party' ? (
                <Sigil cls={o.art ?? ''} size={18} style={{ color: 'var(--bone-dim)' }} />
              ) : (
                <span style={S.initInitial}>{o.id[0]?.toUpperCase()}</span>
              )}
            </span>
          </Tip>
        );
      })}
    </div>
  );
}

function CombatView() {
  const { combat, execute, aoePreview, breathPreview } = useGame();
  // A panel open in the keybind registry owns `Escape`; this ref is read live in `onKey` so the
  // same keypress never also cancels a pending move/aim (KTD3). Stable — not an effect dep.
  const overlayRef = useOverlayRef();
  const { revealed, fx } = useCombatFx(combat?.events ?? EMPTY_EVENTS);
  const [previewed, setPreviewed] = useState<string[]>(EMPTY_PREVIEW);
  const [pending, setPending] = useState<TrayAction | null>(null);
  const [moving, setMoving] = useState(false);
  const [zoneHint, setZoneHint] = useState<Array<{ x: number; y: number }>>(EMPTY_ZONE);
  // Free-aim reticle: cursor position over the battlemap in content px (border- and scroll-
  // adjusted), or null when the pointer is away / no action is being aimed.
  const [aimPx, setAimPx] = useState<{ x: number; y: number } | null>(null);
  // The *latched* last reachable square the pointer was over in move-mode. It survives the
  // pointer moving onto a token or dead space so the route stays drawn while the player reads
  // an enemy's threat wash.
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  // The enemy token the pointer is over — its next-turn strike envelope washes the grid.
  const [hoveredEnemyId, setHoveredEnemyId] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const actorId = combat?.turn?.actorId;
  // Drop any half-picked action the moment the turn advances (render-phase guard, not an effect).
  const [seenActor, setSeenActor] = useState(actorId);
  if (actorId !== seenActor) {
    setSeenActor(actorId);
    setPending(null);
    setMoving(false);
    setZoneHint(EMPTY_ZONE);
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

  useEffect(() => {
    if (!pending && !moving) return;
    const onKey = (e: KeyboardEvent) => {
      if (overlayRef.current) return; // a keybind-registry panel owns Escape (KTD3)
      if (e.key === 'Escape') {
        setPending(null);
        setMoving(false);
        setAimPx(null);
        setHoverIdx(null);
        setHoveredEnemyId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // `overlayRef` is a stable ref read live inside `onKey` — deliberately not a dep (KTD3).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, moving]);

  if (!combat) return null;
  const intentByMonster = new Map(combat.intents.map((i) => [i.monsterId, i]));
  const groups = groupByAction(combat.choices);
  const moveChoice = combat.choices.find(
    (c): c is Extract<CombatChoice, { kind: 'move' }> => c.kind === 'move',
  );
  const bf = combat.battlefield;
  const wallSet = new Set(bf.walls);
  const diffSet = new Set(bf.difficult);
  const coverSet = new Set(bf.halfCover);
  const hazardMap = new Map<number, HazardGlyphKind>(bf.hazards.map((h) => [h.index, h.kind]));
  // Move-mode reachable squares, keyed by flat index; the highlight boundary and the per-square
  // provoke tint both read from this one map.
  const reachByIndex = new Map<number, ReachableSquare>(
    moving && moveChoice
      ? moveChoice.reachable.map((s) => [s.pos.y * bf.width + s.pos.x, s])
      : [],
  );

  // The latched hover route: `hoveredPath` looks the entry up by `hoverIdx` and each entry's
  // path ends on its own square, so the head cell's flat index is exactly `hoverIdx`.
  const hp = hoveredPath(reachByIndex, moving ? hoverIdx : null);
  // Path cells (excluding the actor's own start square) and the subset that provoke.
  const pathCells = new Set(hp ? hp.path.slice(1).map((c) => c.y * bf.width + c.x) : []);
  const provokeCells = new Set(
    hp ? hp.provokeSteps.map((si) => hp.path[si].y * bf.width + hp.path[si].x) : [],
  );
  const headIdx = hp ? hoverIdx : null;
  const headCostFt = headIdx != null ? (reachByIndex.get(headIdx)?.costFt ?? null) : null;

  // Enemy threat wash — only the hovered enemy's squares are ever consulted, read straight from
  // the per-snapshot DTO field.
  const isPCTurn = !!combat.turn?.isPC;
  const hoveredEnemyThreat =
    hoveredEnemyId && isPCTurn
      ? combat.threats.find((t) => t.id === hoveredEnemyId)
      : undefined;
  const threatSet: ReadonlySet<number> = hoveredEnemyThreat
    ? new Set(hoveredEnemyThreat.squares)
    : EMPTY_THREAT;

  // --- free-aim reticle state (derived; recomputed as the cursor moves) ---
  const pendingFirst = pending?.subChoices[0];
  // 'aoe' = a templated spell or Breath Weapon being placed; 'token' = single-target pick.
  const aimKind: 'token' | 'aoe' | null =
    !pending || moving
      ? null
      : pendingFirst?.kind === 'breathWeapon' ||
          (pendingFirst?.kind === 'cast' && !!pendingFirst.zone)
        ? 'aoe'
        : 'token';
  const aimCell = aimKind && aimPx ? pxToCell(aimPx.x, aimPx.y, STRIDE, bf.width, bf.height) : null;
  const snappedId =
    aimKind === 'token' && aimCell && pending
      ? snapToToken(aimCell, combat.tokens, pending.targetIds)
      : null;
  const snapTok = snappedId ? combat.tokens.find((t) => t.id === snappedId) : undefined;
  const aoe =
    aimKind === 'aoe' && aimCell && pendingFirst
      ? pendingFirst.kind === 'breathWeapon'
        ? breathPreview(aimCell)
        : pendingFirst.kind === 'cast'
          ? aoePreview(pendingFirst.spellSlug, aimCell)
          : null
      : null;

  // While free-aiming an AoE the live reticle draws coverage, so suppress the static blob.
  const zoneCells = aimKind === 'aoe' ? EMPTY_ZONE : (pending?.zone ?? zoneHint);
  const zoneSet = new Set(zoneCells.map((p) => p.y * bf.width + p.x));
  const tokenAt = new Map(combat.tokens.map((c) => [c.y * bf.width + c.x, c]));

  const readLocal = (e: { clientX: number; clientY: number }): { x: number; y: number } | null => {
    const el = gridRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: e.clientX - r.left - el.clientLeft + el.scrollLeft,
      y: e.clientY - r.top - el.clientTop + el.scrollTop,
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

  const pickAction = (a: TrayAction) => {
    const first = a.subChoices[0];
    if (first?.kind === 'move') {
      setMoving(true);
      setPending(null);
      setHoverIdx(null);
      return;
    }
    // Templated spell / Breath Weapon: enter free-aim mode so the reticle places it, rather
    // than firing at a pre-baked enemy-anchored placement.
    if (first?.kind === 'breathWeapon' || (first?.kind === 'cast' && first.zone)) {
      setPending(a);
      setAimPx(null);
      return;
    }
    if (a.noTarget || a.subChoices.length === 1) {
      execute({ type: 'combatChoice', choice: a.subChoices[0] } as GameAction);
      setPending(null);
    } else {
      setPending(a);
    }
  };
  const selectTarget = (id: string) => {
    if (!pending) return;
    const sub = pending.subChoices.find((s) => targetsOf(s).includes(id));
    if (sub) execute({ type: 'combatChoice', choice: sub } as GameAction);
    setPending(null);
  };
  const moveTo = (x: number, y: number) => {
    execute({
      type: 'combatChoice',
      choice: { kind: 'moveTo', dest: { x, y }, path: [], label: 'Move' },
    } as GameAction);
    setMoving(false);
    setHoverIdx(null);
  };

  return (
    <div style={S.combat}>
      <InitiativeStrip order={combat.order} activeId={actorId} round={combat.turn?.round ?? 1} />
      <div
        ref={gridRef}
        onPointerMove={
          aimKind
            ? (e) => {
                const p = readLocal(e);
                if (p) setAimPx(p);
              }
            : moving
              ? (e) => {
                  const p = readLocal(e);
                  const cell = p && pxToCell(p.x, p.y, STRIDE, bf.width, bf.height);
                  if (!cell) return;
                  const idx = cell.y * bf.width + cell.x;
                  // Latch: only follow the pointer onto another *reachable* square. Moving onto a
                  // token or dead space keeps the last route drawn (F2).
                  if (reachByIndex.has(idx)) setHoverIdx(idx);
                }
              : undefined
        }
        onPointerLeave={
          aimKind
            ? () => setAimPx(null)
            : moving
              ? () => {
                  setHoverIdx(null);
                  setHoveredEnemyId(null);
                }
              : undefined
        }
        onClick={
          aimKind
            ? () => {
                if (aimKind === 'token' && snappedId) selectTarget(snappedId);
                else if (aimKind === 'aoe' && aimCell && aoe?.legal) dispatchAoe(aimCell);
              }
            : undefined
        }
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${bf.width}, ${CELL}px)`,
          gridTemplateRows: `repeat(${bf.height}, ${CELL}px)`,
          gap: 1,
          margin: '0 auto',
          width: 'max-content',
          maxWidth: '100%',
          maxHeight: '62vh',
          overflow: 'auto',
          border: '1px solid var(--line)',
          position: 'relative',
          cursor: aimKind ? 'crosshair' : undefined,
        }}
      >
        {Array.from({ length: bf.width * bf.height }, (_, i) => {
          const x = i % bf.width;
          const y = Math.floor(i / bf.width);
          const tok = tokenAt.get(i);
          const isReach = reachByIndex.has(i);
          const isWall = wallSet.has(i);
          const inZone = zoneSet.has(i) && !isWall;
          const isTarget =
            !!tok && aimKind === 'token' && !!pending && pending.targetIds.includes(tok.id);
          // AoE free-aim: ring whoever the live template currently catches.
          const isCaught = !!tok && aimKind === 'aoe' && !!aoe?.caughtIds.includes(tok.id);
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
          const bg = isWall
            ? 'color-mix(in srgb, var(--pitch) 88%, var(--line))'
            : inZone
              ? 'color-mix(in srgb, var(--violet) 55%, var(--slab))'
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
          });
          const ovStyle = overlayStyle(ov);
          const chipAnchor =
            i === headIdx && headCostFt != null ? costChipAnchor(x, y, bf.width) : null;
          return (
            <div
              key={i}
              onClick={isReach ? () => moveTo(x, y) : undefined}
              title={hazKind ? terrainLabel(hazKind) : terrain ? terrainLabel(terrain) : undefined}
              style={{
                width: CELL,
                height: CELL,
                // Fold the overlay hatch into the shorthand so it can't be dropped by a later
                // key reorder (a bare `backgroundImage` after `background` only survives by
                // React's insertion order).
                background: ovStyle.backgroundImage ? `${ovStyle.backgroundImage}, ${bg}` : bg,
                outline:
                  ovStyle.outline ??
                  (isReach
                    ? '1px solid var(--brass-lit)'
                    : inZone
                      ? '1px solid color-mix(in srgb, var(--violet) 90%, white)'
                      : isWall
                        ? '1px solid color-mix(in srgb, var(--line-lit) 60%, transparent)'
                        : '1px solid color-mix(in srgb, var(--line) 40%, transparent)'),
                outlineOffset: -1,
                boxShadow:
                  ovStyle.boxShadow ??
                  (inZone
                    ? 'inset 0 0 6px color-mix(in srgb, var(--violet) 60%, transparent)'
                    : isWall
                      ? 'inset 0 0 0 2px color-mix(in srgb, var(--pitch) 70%, transparent)'
                      : undefined),
                cursor: isReach ? 'pointer' : undefined,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                position: 'relative',
              }}
            >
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
                    font: '600 10px/1.4 var(--ui, system-ui)',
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
                        ? 'var(--ash)'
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
                      previewed={isTarget || isCaught || (!pending && previewed.includes(tok.id))}
                      selectable={isTarget}
                      // Hand pointer clicks to the grid container only once the reticle is
                      // actually tracking a cursor; a plain tap with no pointer-move still
                      // resolves through the token's own onClick.
                      aimActive={aimKind === 'token' && aimPx != null}
                      onSelect={selectTarget}
                      intent={tok.side === 'monsters' ? intentByMonster.get(tok.id) : undefined}
                    />
                  </span>
                </div>
              )}
            </div>
          );
        })}
        {aimKind && (
          <PointerAim
            px={aimPx}
            snap={
              aimKind === 'token' && snapTok
                ? {
                    ...tokenCenterPx(snapTok, STRIDE, CELL),
                    foot: snapTok.size * CELL + (snapTok.size - 1),
                  }
                : null
            }
            aoeZone={aimKind === 'aoe' && aimCell ? (aoe?.zone ?? EMPTY_ZONE) : null}
            aoeLegal={aoe?.legal ?? false}
          />
        )}
      </div>

      <div className="gt-frame" style={S.actionBar}>
        {pending ? (
          <div style={S.targetBanner}>
            <span>
              <b style={{ color: 'var(--brass-lit)' }}>{pending.label}</b> —{' '}
              {aimKind === 'aoe' ? 'aim, then click to place' : 'point at a target'}
            </span>
            <button
              style={S.chip}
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
            {groups.map((g) => (
              <div key={g.title} style={S.actionGroup}>
                {g.title && <span className="gt-eyebrow">{g.title}</span>}
                {g.actions.map((a) => {
                  const chip = (
                    <button
                      style={S.chip}
                      onMouseEnter={() => {
                        if (a.targetIds.length) setPreviewed(a.targetIds);
                        if (a.zone) setZoneHint(a.zone);
                      }}
                      onMouseLeave={() => {
                        setPreviewed(EMPTY_PREVIEW);
                        setZoneHint(EMPTY_ZONE);
                      }}
                      onFocus={() => {
                        if (a.targetIds.length) setPreviewed(a.targetIds);
                        if (a.zone) setZoneHint(a.zone);
                      }}
                      onBlur={() => {
                        setPreviewed(EMPTY_PREVIEW);
                        setZoneHint(EMPTY_ZONE);
                      }}
                      onClick={() => pickAction(a)}
                    >
                      {a.label}
                      {a.marker && <span style={S.chipMarker}>{a.marker}</span>}
                    </button>
                  );
                  return a.preview ? (
                    <Tip key={a.key} content={a.preview} placement="top">
                      {chip}
                    </Tip>
                  ) : (
                    <span key={a.key} style={{ display: 'inline-flex' }}>
                      {chip}
                    </span>
                  );
                })}
              </div>
            ))}
          </>
        ) : (
          <span style={S.dim}>Resolving…</span>
        )}
        <button
          style={S.btnAuto}
          onClick={() => {
            setPending(null);
            execute({ type: 'resolveCombat' });
          }}
        >
          Auto-resolve
        </button>
      </div>

      <CombatLogView events={combat.events.slice(0, revealed).slice(-80)} />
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
  choices: CombatChoice[],
): Array<{ title: string; actions: TrayAction[] }> {
  const attacks = choices.filter(
    (c): c is Extract<CombatChoice, { kind: 'attack' }> => c.kind === 'attack',
  );
  const casts = choices.filter(
    (c): c is Extract<CombatChoice, { kind: 'cast' }> => c.kind === 'cast',
  );
  const flat = choices.filter((c) =>
    ['move', 'dash', 'disengage', 'dodge', 'rage', 'secondWind'].includes(c.kind),
  );
  const endTurn = choices.filter((c) => c.kind === 'endTurn');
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
  const targetGroup = (kind: CombatChoice['kind'], key: string, label: string): TrayAction[] => {
    const subs = choices.filter((c) => c.kind === kind);
    if (subs.length === 0) return [];
    return [
      {
        key,
        label,
        subChoices: subs,
        targetIds: uniq(subs.flatMap(targetsOf)),
        noTarget: false,
      },
    ];
  };

  // Dragonborn Breath Weapon: `choices()` emits a single entry with the aim square already
  // picked, so it fires on one click like Dash / Second Wind.
  const breathWeapon = choices.filter((c) => c.kind === 'breathWeapon');

  return [
    { title: 'Attack', actions: [...attackActions, ...asFlat(breathWeapon)] },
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
    { title: 'Move', actions: asFlat(flat) },
    { title: '', actions: asFlat(endTurn) },
  ].filter((g) => g.actions.length > 0);
}

const EMPTY_PREVIEW: string[] = [];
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

/**
 * Which valid target the reticle should lock onto for a hovered cell: the token (from
 * `validIds`) whose footprint contains `cell`, ties broken by nearest Chebyshev centre. Null
 * when the cell is over no valid target. Pure; exported for tests.
 */
export function snapToToken(
  cell: { x: number; y: number },
  tokens: ReadonlyArray<{ id: string; x: number; y: number; size: number }>,
  validIds: readonly string[],
): string | null {
  const valid = new Set(validIds);
  let best: string | null = null;
  let bestD = Infinity;
  for (const t of tokens) {
    if (!valid.has(t.id)) continue;
    if (cell.x < t.x || cell.x > t.x + t.size - 1 || cell.y < t.y || cell.y > t.y + t.size - 1) {
      continue;
    }
    const cx = t.x + (t.size - 1) / 2;
    const cy = t.y + (t.size - 1) / 2;
    const d = Math.max(Math.abs(cell.x - cx), Math.abs(cell.y - cy));
    if (d < bestD) {
      bestD = d;
      best = t.id;
    }
  }
  return best;
}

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
}): CellOverlay {
  if (input.isWall) return { move: 'none', threat: false };
  let move: MoveTint = 'none';
  if (input.onHoveredPath) move = input.hoveredStepProvokes ? 'provoke' : 'safe';
  else if (input.reachable) move = input.squareProvokes ? 'provoke' : 'safe';
  return { move, threat: input.inThreat };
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
function targetsOf(choice: CombatChoice): string[] {
  if (choice.kind === 'attack') return [choice.targetId];
  if (choice.kind === 'cast') return choice.targetIds;
  if (
    choice.kind === 'bardicInspiration' ||
    choice.kind === 'healKit' ||
    choice.kind === 'divineSpark' ||
    choice.kind === 'flurryOfBlows'
  ) {
    return [choice.targetId];
  }
  return [];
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
            <Portrait src={m.block.image} size={64} wound className="gt-portrait--torn">
              <span style={S.portraitInitial}>{m.name[0]?.toUpperCase()}</span>
            </Portrait>
            <span style={S.rosterName}>{m.name}</span>
            <span style={S.rosterMeta}>
              CR {m.cr} · {m.maxHp} HP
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
  img?: string;
  conditions?: string[];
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
  snap,
  aoeZone,
  aoeLegal,
}: {
  px: { x: number; y: number } | null;
  snap: { x: number; y: number; foot: number } | null;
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

  if (snap) {
    const size = snap.foot + 8;
    return (
      <div
        className="gt-reticle gt-reticle--lock"
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          transform: `translate(${snap.x - size / 2}px, ${snap.y - size / 2}px)`,
        }}
      />
    );
  }

  return crosshair;
}

function Token({
  c,
  active,
  fx,
  previewed,
  selectable = false,
  aimActive = false,
  onSelect,
  intent,
}: {
  c: CombatToken;
  active: boolean;
  fx: Fx[];
  previewed: boolean;
  selectable?: boolean;
  /** True while the free-aim reticle is driving single-target selection — pointer clicks are
   *  handled by the grid container instead, so the token's own onClick is suppressed. Keyboard
   *  selection (Tab + Enter/Space) is unaffected. */
  aimActive?: boolean;
  onSelect?: (id: string) => void;
  intent?: MonsterIntent;
}) {
  const isParty = c.side === 'party';
  const hpPct = Math.max(0, Math.min(100, (c.hp / Math.max(1, c.maxHp)) * 100));
  const lastShake = [...fx].reverse().find((f) => f.shake > 0);
  const classes = [active && 'gt-turnmark', previewed && 'gt-targetmark'].filter(Boolean).join(' ');

  // Circle scales with the creature's grid footprint: Medium ~18, Large ~36, Huge ~54, Gargantuan ~72.
  const DIAM = 18 + Math.max(0, (c.size ?? 1) - 1) * 18;
  const ring = active
    ? 'var(--brass-lit)'
    : previewed || selectable
      ? 'var(--oxblood-lit)'
      : 'var(--line-lit)';

  return (
    <span
      className={classes || undefined}
      role={selectable ? 'button' : undefined}
      tabIndex={selectable ? 0 : undefined}
      onClick={selectable && !aimActive ? () => onSelect?.(c.id) : undefined}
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
        opacity: c.down ? 0.32 : active ? 1 : 0.85,
        cursor: selectable ? 'pointer' : undefined,
      }}
    >
      {intent && intent.attacks > 0 && !c.down && (
        <Tip
          placement="top"
          style={S.intentPill}
          content={`${intent.willMove ? 'Closes in, then ' : ''}attacks for ${intent.dmgLo}–${intent.dmgHi}${
            intent.attacks > 1 ? ` over ${intent.attacks} hits` : ''
          }`}
        >
          {intent.willMove ? '→ ' : ''}
          {intent.attacks > 1 ? `${intent.attacks}×` : ''}⚔ {intent.dmgLo}–{intent.dmgHi}
        </Tip>
      )}

      <span className="gt-fxlayer" style={{ position: 'absolute', inset: 0 }}>
        {fx.map((f) => (
          <span key={f.key} className={`gt-fx gt-fx--${f.variant}`}>
            {f.text}
          </span>
        ))}
      </span>

      <span
        className="gt-shakebox"
        key={lastShake?.key ?? 0}
        data-mag={lastShake ? String(lastShake.shake) : undefined}
        style={{
          width: DIAM,
          height: DIAM,
          borderRadius: '50%',
          overflow: 'hidden',
          display: 'grid',
          placeItems: 'center',
          border: `2px solid ${ring}`,
          background: isParty ? 'var(--slab)' : 'var(--pitch)',
          boxShadow: active ? '0 0 0 2px var(--brass-lit)' : undefined,
        }}
      >
        {isParty ? (
          <Sigil cls={c.art ?? ''} size={Math.round(DIAM * 0.62)} />
        ) : (
          <Portrait src={c.img} size={DIAM} wound className="gt-portrait--torn">
            <span style={S.portraitInitial}>{c.id[0]?.toUpperCase()}</span>
          </Portrait>
        )}
      </span>

      {/* HP pip under the circle */}
      <span
        style={{
          position: 'absolute',
          bottom: -3,
          width: DIAM,
          height: 2,
          background: 'var(--pitch)',
          border: '1px solid var(--line)',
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

function PartyCard({ c, active }: { c: Character; active: boolean }) {
  const hpPct = Math.max(0, Math.min(100, (c.hp / c.maxHP) * 100));
  return (
    <div
      className={active ? 'gt-turnmark' : undefined}
      style={{
        ...S.card,
        opacity: c.hp <= 0 ? 0.5 : 1,
        borderLeftColor: active ? 'var(--brass-lit)' : 'var(--line-lit)',
      }}
    >
      <div style={S.cardTop}>
        <span style={S.cardSigil}>
          <Sigil cls={c.characterClass ?? ''} size={26} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong style={S.cardName}>{c.name}</strong>
          <span style={S.dim}>
            {c.characterClass} {c.level}
          </span>
        </div>
      </div>
      <div style={S.bar}>
        <div style={{ ...S.barGhost, width: `${hpPct}%` }} />
        <div style={{ ...S.barFill, width: `${hpPct}%`, background: 'var(--health-fill)' }} />
        <span style={S.barText}>
          {Math.max(0, c.hp)} / {c.maxHP} HP
        </span>
      </div>
      <div style={S.cardStats}>
        <span>AC {c.effectiveAC()}</span>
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
        {c.isDead() && <span style={{ color: 'var(--oxblood-lit)' }}>dead</span>}
      </div>
      <ConditionBadges names={c.conditions.map((x) => x.name)} />
    </div>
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
            <b style={{ color: 'var(--brass-lit)' }}>{snapshot.gold}</b> gp
          </span>
        </div>

        <div style={S.shopGrid}>
          {snapshot.shop.map((entry, i) => {
            const affordable = entry.price <= snapshot.gold;
            const tone = RARITY_TONE[entry.item.rarity as Rarity] ?? 'var(--bone-dim)';
            return (
              <div
                key={i}
                className="gt-frame"
                style={{
                  ...S.shopCard,
                  borderLeft: `3px solid ${tone}`,
                  opacity: affordable ? 1 : 0.5,
                }}
              >
                <div style={S.shopCardHead}>
                  <strong style={{ color: tone }}>{entry.item.name}</strong>
                  <span className="gt-eyebrow">{entry.item.rarity}</span>
                </div>
                {entry.item.slot && <span style={S.shopSlot}>{entry.item.slot}</span>}
                <p style={S.shopNote}>{entry.item.note}</p>
                <button
                  style={{
                    ...S.shopBuy,
                    borderColor: tone,
                    color: affordable ? 'var(--bone)' : 'var(--ash)',
                  }}
                  disabled={!affordable}
                  onClick={() => {
                    sfxCoin();
                    execute({ type: 'buy', index: i });
                  }}
                >
                  {affordable ? `Buy — ${entry.price} gp` : `${entry.price} gp — can't afford`}
                </button>
              </div>
            );
          })}
          {snapshot.shop.length === 0 && <span style={S.dim}>Sold out.</span>}
        </div>

        <button style={S.ghostWide} onClick={() => execute({ type: 'leaveShop' })}>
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
        borderBottom: `3px solid ${roomAccent('event')}`,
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
          <RoomGlyph kind="event" size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            {ev.title}
          </span>
        </div>
        <p style={S.shopNote}>{ev.body}</p>
        {ev.options.map((opt, i) => {
          const isLeave = /^leave$/i.test(opt.label);
          if (isLeave) {
            return (
              <button key={i} style={S.restLeave} onClick={() => execute({ type: 'leaveEvent' })}>
                {opt.label}
              </button>
            );
          }
          return (
            <button
              key={i}
              style={{ ...S.restChoice, opacity: opt.disabled ? 0.45 : 1 }}
              disabled={opt.disabled}
              onClick={() => execute({ type: 'eventChoose', index: i })}
            >
              <span style={S.restChoiceName}>{opt.label}</span>
              {opt.hint && <span style={S.restChoiceDesc}>{opt.hint}</span>}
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
        borderBottom: `3px solid ${roomAccent('god')}`,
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
          <RoomGlyph kind="god" size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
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
          style={{ ...S.restChoiceDesc, opacity: i === 0 ? 1 : 0.65 }}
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
              style={{ ...S.restChoice, opacity: c.downed ? 0.4 : 1 }}
              disabled={c.downed}
              onClick={() => execute({ type: 'godAssign', pcName: c.name })}
            >
              <span style={S.restChoiceName}>
                {c.name} — {g.current?.skill ?? g.current?.ability}{' '}
                {c.modifier >= 0 ? `+${c.modifier}` : c.modifier}
                {c.proficient ? ' ·prof' : ''}
                {c.downed ? ' ·down' : ''}
              </span>
            </button>
          ))
        )}

        <button style={S.restChoice} onClick={() => execute({ type: 'godResolveTrial' })}>
          <span style={S.restChoiceName}>Resolve automatically</span>
          <span style={S.restChoiceDesc}>Let the best-suited PC take each remaining obstacle.</span>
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
          style={S.restChoice}
          onClick={() => execute({ type: 'godChoose', index: i })}
        >
          <span style={S.restChoiceName}>
            {b.name} <span style={{ color: 'var(--bone-dim)' }}>({b.rarity})</span>
          </span>
          <span style={S.restChoiceDesc}>{b.desc}</span>
        </button>
      ))}

      {(g.favorOffer > 0 || g.offer.length === 0) && (
        <button style={S.restChoice} onClick={() => execute({ type: 'godTakeFavor' })}>
          <span style={S.restChoiceName}>Take {g.favorOffer} Favor</span>
        </button>
      )}
      {g.canPetition && (
        <button style={S.restChoice} onClick={() => execute({ type: 'godPetition' })}>
          <span style={S.restChoiceName}>Petition (2 Favor)</span>
          <span style={S.restChoiceDesc}>Beg a random lesser blessing of this god.</span>
        </button>
      )}
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveGod' })}>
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
        borderBottom: `3px solid ${roomAccent('shrine')}`,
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
          <RoomGlyph kind="shrine" size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            An old shrine
          </span>
        </div>
        <button
          style={S.restChoice}
          onClick={() => execute({ type: 'shrineChoose', choice: 'mend' })}
        >
          <span style={S.restChoiceName}>Mend</span>
          <span style={S.restChoiceDesc}>
            Restore 25% HP{s.hasCurse ? ' and lift one curse.' : '.'}
          </span>
        </button>
        <button
          style={S.restChoice}
          onClick={() => execute({ type: 'shrineChoose', choice: 'offering', pay: 'hp' })}
        >
          <span style={S.restChoiceName}>Offering — {s.offeringHpCost} HP each</span>
          <span style={S.restChoiceDesc}>Bleed for the shrine → +1 Favor.</span>
        </button>
        <button
          style={{ ...S.restChoice, opacity: s.canPayGold ? 1 : 0.45 }}
          disabled={!s.canPayGold}
          onClick={() => execute({ type: 'shrineChoose', choice: 'offering', pay: 'gold' })}
        >
          <span style={S.restChoiceName}>Offering — {s.offeringGoldCost} gp</span>
          <span style={S.restChoiceDesc}>+1 Favor.</span>
        </button>
        <button style={S.restLeave} onClick={() => execute({ type: 'leaveShrine' })}>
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
        borderBottom: `3px solid ${roomAccent('forge')}`,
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
          <RoomGlyph kind="forge" size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            A working forge — {f.emberstone} Emberstone
          </span>
        </div>

        {f.enhance.map((c, i) => (
          <button
            key={`e${i}`}
            style={{ ...S.restChoice, opacity: c.canAfford ? 1 : 0.45 }}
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
            <span style={S.restChoiceName}>
              Enhance {c.itemName} → +{c.nextPlus} ({c.pcName})
            </span>
            <span style={S.restChoiceDesc}>
              {c.emberCost} Emberstone + {c.goldCost} gp
            </span>
          </button>
        ))}

        {f.reforge.map((c, i) => (
          <button
            key={`r${i}`}
            style={{ ...S.restChoice, opacity: c.canAfford ? 1 : 0.45 }}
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
            <span style={S.restChoiceName}>
              Reforge {c.itemName} ({c.pcName})
            </span>
            <span style={S.restChoiceDesc}>
              Reroll within {c.rarity} · {c.emberCost} Emberstone
              {c.poolSize === 0 ? ' · no alternatives' : ''}
            </span>
          </button>
        ))}

        {f.temper.available && (
          <button
            style={{ ...S.restChoice, opacity: f.temper.alreadyTempered ? 0.45 : 1 }}
            disabled={f.temper.alreadyTempered}
            onClick={() => execute({ type: 'forgeChoose', op: 'temper' })}
          >
            <span style={S.restChoiceName}>
              {f.temper.alreadyTempered
                ? 'Weapons tempered'
                : `Temper weapons (+${f.temper.damage} damage)`}
            </span>
            <span style={S.restChoiceDesc}>
              {f.temper.emberCost} Emberstone · until the next long rest
            </span>
          </button>
        )}

        {empty && (
          <span style={S.restChoiceDesc}>Not enough Emberstone to work anything here yet.</span>
        )}

        <button style={S.restLeave} onClick={() => execute({ type: 'leaveForge' })}>
          Move on
        </button>
      </div>
    </div>
  );
}

function PuzzleRoomView() {
  const { snapshot, execute, actionsNow } = useGame();
  if (!snapshot || !snapshot.puzzle) return null;
  const p = snapshot.puzzle;
  const prog = p.progress;
  const bypasses = actionsNow().filter(
    (a): a is Extract<GameAction, { type: 'puzzleBypass' }> => a.type === 'puzzleBypass',
  );
  return (
    <div
      className="gt-frame"
      style={{
        ...S.restPanel,
        borderBottom: `3px solid ${roomAccent('puzzle')}`,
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
          <RoomGlyph kind="puzzle" size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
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
                style={S.restChoice}
                onClick={() => execute({ type: 'puzzleAnswer', index: i })}
              >
                <span style={S.restChoiceName}>{ans}</span>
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
                style={{ ...S.restChoice, opacity: c.down ? 0.4 : 1 }}
                disabled={c.down}
                onClick={() => execute({ type: 'puzzleAssign', pcName: c.pcName })}
              >
                <span style={S.restChoiceName}>
                  {c.pcName} — {c.skill ?? c.ability}{' '}
                  {c.modifier >= 0 ? `+${c.modifier}` : c.modifier}
                  {c.proficient ? ' ·prof' : ''}
                  {c.down ? ' ·down' : ''}
                </span>
              </button>
            ))}
            {bypasses.map((a, i) => (
              <button
                key={`b${i}`}
                style={{ ...S.restChoice, borderColor: 'var(--verd-lit)' }}
                onClick={() => execute(a)}
              >
                <span style={S.restChoiceName}>Use {a.itemName} — skip this obstacle</span>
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
                  style={S.restChoice}
                  onClick={() => execute({ type: 'puzzleClaim', index: i })}
                >
                  <span style={S.restChoiceName}>
                    {it.name} <span style={{ color: 'var(--bone-dim)' }}>({it.rarity})</span>
                  </span>
                  <span style={S.restChoiceDesc}>{it.note}</span>
                </button>
              ))
            ) : (
              <button style={S.restChoice} onClick={() => execute({ type: 'puzzleClaim' })}>
                <span style={S.restChoiceName}>Take it</span>
              </button>
            )}
          </>
        )}

        {p.steps.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {p.steps.map((s, i) => (
              <span key={i} style={S.restChoiceDesc}>
                {s.who}: {s.skill ?? s.ability} {s.total} vs DC {s.dc} —{' '}
                {s.success ? 'clear' : 'fail'}
              </span>
            ))}
          </div>
        )}

        <button style={S.restLeave} onClick={() => execute({ type: 'leavePuzzle' })}>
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
        borderBottom: `3px solid ${roomAccent(g.kind)}`,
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
          <RoomGlyph kind={g.kind} size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            A locked {roomLabel(g.kind)} — {g.tier} lock
          </span>
        </div>
        {g.sealed && !g.hasKey && (
          <p style={S.shopNote}>The lock is jammed for good — only a key opens it now.</p>
        )}
        {g.hasKey && (
          <button
            style={S.restChoice}
            onClick={() => execute({ type: 'gateUnlock', method: 'key' })}
          >
            <span style={S.restChoiceName}>Use a Skeleton Key</span>
            <span style={S.restChoiceDesc}>Opens it outright — the key is spent.</span>
          </button>
        )}
        {!g.forceTried && (
          <button
            style={S.restChoice}
            onClick={() => execute({ type: 'gateUnlock', method: 'force' })}
          >
            <span style={S.restChoiceName}>Force it — Athletics, DC {g.forceDc}</span>
            <span style={S.restChoiceDesc}>One try. Miss and this method is spent.</span>
          </button>
        )}
        {!g.pickTried && (
          <button
            style={S.restChoice}
            onClick={() => execute({ type: 'gateUnlock', method: 'pick' })}
          >
            <span style={S.restChoiceName}>Pick it — Sleight of Hand, DC {g.pickDc}</span>
            <span style={S.restChoiceDesc}>One try. Miss and this method is spent.</span>
          </button>
        )}
        <button style={S.restLeave} onClick={() => execute({ type: 'gateLeave' })}>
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
        borderBottom: `3px solid var(--oxblood-lit)`,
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
          <RoomGlyph kind={t.kind} size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            An elite warband guards the {roomLabel(t.kind)}
          </span>
        </div>
        <p style={S.shopNote}>
          The rich way forward is barred. Fight through, or fall back and take the safer route.
        </p>
        <button
          style={S.restChoice}
          onClick={() => execute({ type: 'guardedMove', roomId: t.roomId })}
        >
          <span style={S.restChoiceName}>Fight through the warband</span>
          <span style={S.restChoiceDesc}>An elite battle. Win and the branch is yours.</span>
        </button>
        <button style={S.restLeave} onClick={() => execute({ type: 'tollLeave' })}>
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
        borderBottom: `3px solid ${roomAccent('bloodAltar')}`,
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
          <RoomGlyph kind="bloodAltar" size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            The Blood Altar — {a.pulls} pull{a.pulls === 1 ? '' : 's'} taken
          </span>
        </div>
        <p style={S.shopNote}>
          {a.canAfford
            ? `The next pull costs ${a.hpCostPct}% of every living PC's max HP.`
            : 'The party has nothing left to give it.'}
        </p>
        <button
          style={{ ...S.restChoice, opacity: a.canAfford ? 1 : 0.4 }}
          disabled={!a.canAfford}
          onClick={() => execute({ type: 'altarPull' })}
        >
          <span style={S.restChoiceName}>Bleed for a pull ({a.hpCostPct}% HP each)</span>
          <span style={S.restChoiceDesc}>One magic item, a tier above parity. Repeatable.</span>
        </button>
        <button style={S.restLeave} onClick={() => execute({ type: 'leaveAltar' })}>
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
        borderBottom: `3px solid ${roomAccent(kind)}`,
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
          <RoomGlyph kind={kind} size={26} />
          <span className="gt-eyebrow" style={{ color: 'var(--bone-dim)' }}>
            {eyebrow}
          </span>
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
      <button style={S.restChoice} onClick={() => execute({ type: 'quietRest' })}>
        <span style={S.restChoiceName}>Meditate</span>
        <span style={S.restChoiceDesc}>
          Restore all spell slots and class resources. No HP, no hit dice.
        </span>
      </button>
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveQuiet' })}>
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
          style={S.restChoice}
          onClick={() => execute({ type: 'stashDeposit', amount })}
        >
          <span style={S.restChoiceName}>Bank {amount} gp</span>
        </button>
      ))}
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveStash' })}>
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
          style={S.restChoice}
          onClick={() => execute({ type: 'reliquaryChoose', index: i })}
        >
          <span style={S.restChoiceName}>{r.name}</span>
          <span style={S.restChoiceDesc}>{r.desc}</span>
        </button>
      ))}
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveReliquary' })}>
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
        <button style={S.restChoice} onClick={() => execute({ type: 'allyFree', method: 'force' })}>
          <span style={S.restChoiceName}>Wrench the bars — Athletics, DC {b.forceDc}</span>
          <span style={S.restChoiceDesc}>One try.</span>
        </button>
      )}
      {!b.pickTried && (
        <button style={S.restChoice} onClick={() => execute({ type: 'allyFree', method: 'pick' })}>
          <span style={S.restChoiceName}>Pick the lock — Sleight of Hand, DC {b.pickDc}</span>
          <span style={S.restChoiceDesc}>One try.</span>
        </button>
      )}
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveBoundAlly' })}>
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
      <button style={S.restChoice} onClick={() => execute({ type: 'gauntletFight' })}>
        <span style={S.restChoiceName}>{g.wave === 0 ? 'Begin' : 'Face the next wave'}</span>
      </button>
      {g.wave === 0 && (
        <button style={S.restLeave} onClick={() => execute({ type: 'leaveGauntlet' })}>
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
      <button style={S.restChoice} onClick={() => execute({ type: 'trappedProbe' })}>
        <span style={S.restChoiceName}>Probe for the trap (Perception)</span>
        <span style={S.restChoiceDesc}>
          Spot it and you get the surprise round. Miss and they do.
        </span>
      </button>
      <button style={S.restChoice} onClick={() => execute({ type: 'trappedRush' })}>
        <span style={S.restChoiceName}>Rush in</span>
        <span style={S.restChoiceDesc}>Skip the check — the ambush strikes first.</span>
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
          style={S.restChoice}
          onClick={() => execute({ type: 'arenaChoose', pcName: name })}
        >
          <span style={S.restChoiceName}>Send {name} against their shade</span>
        </button>
      ))}
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveArena' })}>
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
        style={{ ...S.restChoice, opacity: m.gold >= m.branchCost ? 1 : 0.4 }}
        disabled={m.gold < m.branchCost}
        onClick={() => execute({ type: 'mapBuy', scope: 'branch' })}
      >
        <span style={S.restChoiceName}>Scout ahead ({m.branchCost} gp)</span>
        <span style={S.restChoiceDesc}>Reveal the next two floors on the map.</span>
      </button>
      <button
        style={{ ...S.restChoice, opacity: m.gold >= m.surveyCost ? 1 : 0.4 }}
        disabled={m.gold < m.surveyCost}
        onClick={() => execute({ type: 'mapBuy', scope: 'survey' })}
      >
        <span style={S.restChoiceName}>Full survey ({m.surveyCost} gp)</span>
        <span style={S.restChoiceDesc}>Reveal the next four floors.</span>
      </button>
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveCartographer' })}>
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
        <button key={i} style={S.restChoice} onClick={() => execute(a)}>
          <span style={S.restChoiceName}>Send {a.pcName} to brace the next stretch</span>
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
          style={{ ...S.restChoice, opacity: m.gold >= m.guardCost ? 1 : 0.4 }}
          disabled={m.gold < m.guardCost}
          onClick={() => execute({ type: 'mercHire', tier: 'guard' })}
        >
          <span style={S.restChoiceName}>Hire a guard ({m.guardCost} gp)</span>
          <span style={S.restChoiceDesc}>Fights for 3 floors.</span>
        </button>
      )}
      {!m.hasAlly && (
        <button
          style={{ ...S.restChoice, opacity: m.gold >= m.veteranCost ? 1 : 0.4 }}
          disabled={m.gold < m.veteranCost}
          onClick={() => execute({ type: 'mercHire', tier: 'veteran' })}
        >
          <span style={S.restChoiceName}>Hire a veteran ({m.veteranCost} gp)</span>
          <span style={S.restChoiceDesc}>Fights for 4 floors.</span>
        </button>
      )}
      {!m.hasAlly && m.aPcIsDead && (
        <button
          style={{ ...S.restChoice, opacity: m.gold >= m.recruitCost ? 1 : 0.4 }}
          disabled={m.gold < m.recruitCost}
          onClick={() => execute({ type: 'mercRecruit' })}
        >
          <span style={S.restChoiceName}>Recruit a replacement ({m.recruitCost} gp)</span>
          <span style={S.restChoiceDesc}>Stands in for a fallen ally for the rest of the run.</span>
        </button>
      )}
      <button style={S.restLeave} onClick={() => execute({ type: 'leaveMerc' })}>
        Move on
      </button>
    </>,
  );
}

const MAP_ROW = 26; // cell (22) + S.map gap (4)
const MAP_INSET = { left: 30, right: 8, top: 8 }; // map pad(8) + floor gutter(18) + row gap(4)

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
  const cy = (id: string) => rowOf.get(id)! * MAP_ROW + 11; // 11 = half the 22px cell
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
    return { stroke: 'var(--line)', width: 1, op: 0.4 };
  };

  // Foresight (§9.2): the same per-cell predicate used in the room grid below — a room more than
  // one floor out that hasn't been scouted or cleared. Edges into fog are dimmed; a guarded
  // (elite-toll) edge into fog is hidden outright so it can't telegraph the fight.
  const foggedId = (id: string) => {
    const r = map.rooms[id];
    return !!r && r.floor > snapshot.floor + 1 && !r.revealed && r.state !== 'cleared';
  };

  return (
    <div className="gt-frame" style={{ ...S.map, position: 'relative' }}>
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
                strokeOpacity={intoFog ? 0.12 : e.guarded ? 1 : t.op}
                strokeDasharray={e.guarded ? '3 2' : undefined}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
      </div>

      {map.floors.map((f) => (
        <div key={f.floor} style={S.mapRow}>
          <span style={S.mapFloor}>{f.floor}</span>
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
                      ? 'var(--line)'
                      : here
                        ? 'var(--brass-lit)'
                        : cleared
                          ? 'var(--ash)'
                          : roomAccent(r.kind),
                    background: here ? 'rgba(224,180,92,0.12)' : 'var(--pitch)',
                    outline: here ? '1px solid var(--brass-lit)' : 'none',
                    opacity: cleared ? 0.5 : fogged ? 0.55 : 1,
                  }}
                >
                  {fogged ? (
                    <span style={{ fontSize: 10, lineHeight: 1 }}>·</span>
                  ) : (
                    <RoomGlyph kind={r.kind} size={16} weight={2.1} />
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
            <RoomGlyph kind={kind} size={14} weight={2.2} />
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
    default:
      return 'var(--bone-dim)';
  }
}

function EndScreen({
  kind,
  xp,
  onReset,
  party,
}: {
  kind: 'victory' | 'game_over';
  xp: number;
  onReset: () => void;
  party: { members: Character[] };
}) {
  const win = kind === 'victory';
  return (
    <div className="gt-screen gt-screen--scroll" style={S.end}>
      <Crest size={140} style={{ color: win ? 'var(--brass-lit)' : 'var(--bone)' }} />
      <p className="gt-eyebrow">{win ? 'The descent is ended' : 'The table is cleared'}</p>
      <h1
        style={{
          ...S.endTitle,
          color: 'var(--bone)',
          textShadow: `5px 5px 0 ${win ? 'var(--brass)' : 'var(--oxblood)'}`,
        }}
      >
        {win ? 'THE DUNGEON IS CLEARED' : 'THE PARTY HAS FALLEN'}
      </h1>
      <div
        style={{
          width: 'min(440px, 80vw)',
          height: 3,
          background: win ? 'var(--brass)' : 'var(--oxblood)',
        }}
      />
      <p style={S.endStat}>
        {xp} XP earned <span style={S.metaSep}>·</span>{' '}
        {party.members.filter((m) => !m.isDead()).length}/{party.members.length} survived{' '}
        <span style={S.metaSep}>·</span> reached level{' '}
        {Math.max(...party.members.map((m) => m.level ?? 1))}
      </p>
      <div style={S.endParty}>
        {party.members.map((m) => (
          <span
            key={m.name}
            style={{ ...S.endMember, color: m.isDead() ? 'var(--ash)' : 'var(--bone-dim)' }}
          >
            <Sigil cls={m.characterClass ?? ''} size={22} />
            {m.name}
            {m.isDead() && <span style={{ color: 'var(--oxblood-lit)' }}> †</span>}
          </span>
        ))}
      </div>
      <button style={S.btnPrimary} onClick={onReset}>
        New run
      </button>
    </div>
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
      return `${e.attacker} → ${e.target}: ${e.weapon} [${e.natural}] ${e.outcome}${
        e.damage ? ` ${e.damage} ${e.damageType}` : ''
      }${e.cover ? ` (${e.cover} cover)` : ''}${e.mode !== 'normal' ? ` (${e.mode})` : ''}`;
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
  dreadWrap: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontFamily: 'var(--font-mono)',
    fontSize: '0.62rem',
    letterSpacing: '0.14em',
    color: 'var(--ash)',
  },
  dreadTrack: {
    position: 'relative',
    width: 44,
    height: 5,
    background: 'var(--pitch)',
    border: '1px solid var(--line)',
    overflow: 'hidden',
  },
  dreadFill: {
    position: 'absolute',
    insetBlock: 0,
    left: 0,
    transition: 'width 500ms ease-out, background 500ms ease-out',
  },
  mastheadMeta: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.75rem',
    color: 'var(--bone-dim)',
    letterSpacing: '0.04em',
  },
  metaNum: { color: 'var(--brass-lit)', fontWeight: 700 },
  metaSep: { color: 'var(--line-lit)', margin: '0 0.5rem' },
  soundBtn: {
    background: 'transparent',
    border: 'none',
    color: 'var(--ash)',
    padding: 0,
    fontFamily: 'var(--font-mono)',
    fontSize: '0.62rem',
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    cursor: 'pointer',
  },
  grid: {
    flex: 1,
    minHeight: 0,
    display: 'grid',
    gridTemplateColumns: 'minmax(250px, 300px) minmax(0, 1fr) minmax(210px, 260px)',
    gap: 'clamp(1rem, 2.5vw, 2rem)',
    paddingBlock: 'var(--space-lg)',
    alignItems: 'stretch',
    overflow: 'hidden',
  },
  col: {
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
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
    gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
    gap: 'var(--space-sm)',
  },
  h3: { display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0 0 var(--space-xs)' },
  card: {
    background: 'var(--slab)',
    border: '1px solid var(--line)',
    borderLeft: '3px solid var(--line-lit)',
    padding: 'var(--space-sm) 0.7rem',
  },
  cardTop: { display: 'flex', alignItems: 'center', gap: '0.55rem' },
  cardSigil: {
    display: 'grid',
    placeItems: 'center',
    width: 34,
    height: 34,
    color: 'var(--brass-lit)',
    border: '1px solid var(--line-lit)',
    background: 'var(--pitch)',
    flex: 'none',
  },
  cardName: { display: 'block', lineHeight: 1.1 },
  bar: {
    position: 'relative',
    height: 18,
    background: 'var(--health-track)',
    border: '1px solid var(--line)',
    margin: '6px 0',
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
  barText: {
    position: 'absolute',
    inset: 0,
    fontFamily: 'var(--font-mono)',
    fontSize: '0.68rem',
    textAlign: 'center',
    lineHeight: '18px',
    color: 'var(--bone)',
    textShadow: '0 1px 2px rgba(0,0,0,0.7)',
  },
  cardStats: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '4px 10px',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.66rem',
    color: 'var(--bone-dim)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  },
  condRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 3,
    justifyContent: 'center',
    marginTop: 4,
  },
  portraitInitial: {
    fontFamily: 'var(--font-display)',
    fontWeight: 700,
    fontSize: '1.1rem',
    color: 'var(--bone-dim)',
  },
  condBadge: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.52rem',
    fontWeight: 700,
    letterSpacing: '0.06em',
    lineHeight: 1,
    padding: '2px 3px',
    border: '1px solid currentColor',
    background: 'var(--ink)',
  },
  dim: { color: 'var(--ash)', fontSize: '0.8rem' },
  notes: {
    padding: 'var(--space-md)',
    margin: 'var(--space-sm) 0',
    minHeight: 44,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    flexShrink: 0,
  },
  note: { margin: '2px 0', color: 'var(--bone-dim)' },
  noteLevel: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '6px 10px',
    background: 'linear-gradient(90deg, rgba(224,180,92,0.14), transparent)',
    borderLeft: '3px solid var(--brass-lit)',
  },
  noteLevelText: {
    fontFamily: 'var(--font-display)',
    fontWeight: 700,
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    fontSize: '0.82rem',
    color: 'var(--bone)',
  },
  noteLevelSigils: { display: 'flex', gap: 6, marginLeft: 'auto', color: 'var(--brass-lit)' },
  noteLoot: {
    padding: '6px 10px',
    background: 'var(--pitch)',
    borderLeft: '3px solid var(--brass-lit)',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  noteLootHead: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 8,
    flexWrap: 'wrap',
    fontFamily: 'var(--font-display)',
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    fontSize: '0.82rem',
  },
  noteLootEffect: { margin: 0, fontSize: '0.76rem', color: 'var(--bone-dim)', lineHeight: 1.4 },
  noteCallout: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: '0.85rem' },
  restPanel: {
    padding: 'var(--space-lg)',
    margin: 'var(--space-sm) 0',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
    flexShrink: 0,
  },
  restChoice: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 3,
    textAlign: 'left',
    background: 'var(--pitch)',
    border: '1px solid var(--line-lit)',
    borderLeft: '3px solid var(--verd)',
    color: 'var(--bone)',
    padding: '0.7rem 0.9rem',
    textTransform: 'none',
    letterSpacing: 'normal',
  },
  restChoiceName: {
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    fontSize: '0.9rem',
  },
  restChoiceDesc: { fontFamily: 'var(--font-mono)', fontSize: '0.68rem', color: 'var(--bone-dim)' },
  restLeave: {
    alignSelf: 'flex-start',
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone-dim)',
    padding: '0.45rem 1.1rem',
    marginTop: 'var(--space-xs)',
  },
  shopHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    padding: '0 2px',
  },
  shopGold: { fontFamily: 'var(--font-mono)', fontSize: '0.82rem', color: 'var(--bone-dim)' },
  shopGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
    gap: 'var(--space-sm)',
    margin: 'var(--space-sm) 0',
  },
  shopCard: {
    padding: 'var(--space-sm) 0.8rem',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  shopCardHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 8,
    fontFamily: 'var(--font-display)',
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    fontSize: '0.85rem',
  },
  shopSlot: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.6rem',
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    color: 'var(--ash)',
  },
  shopNote: {
    margin: '2px 0 6px',
    fontSize: '0.76rem',
    color: 'var(--bone-dim)',
    lineHeight: 1.4,
    flex: 1,
  },
  shopBuy: {
    background: 'var(--pitch)',
    borderWidth: '1px',
    borderStyle: 'solid',
    padding: '0.4rem 0.7rem',
    fontSize: '0.74rem',
  },
  ghostWide: {
    alignSelf: 'flex-start',
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone-dim)',
    padding: '0.5rem 1.4rem',
    marginTop: 'var(--space-sm)',
  },
  roster: {
    padding: 'var(--space-md)',
    margin: 'var(--space-sm) 0',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
    flexShrink: 0,
  },
  rosterRow: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-md)' },
  rosterCard: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 3,
    width: 80,
    textAlign: 'center',
  },
  rosterName: {
    fontFamily: 'var(--font-display)',
    fontSize: '0.72rem',
    fontWeight: 600,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: 'var(--bone)',
    lineHeight: 1.1,
  },
  rosterMeta: { fontFamily: 'var(--font-mono)', fontSize: '0.58rem', color: 'var(--ash)' },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 'var(--space-sm)',
    margin: 'var(--space-sm) 0',
    flexShrink: 0,
  },
  combat: { display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)', flexShrink: 0 },
  initStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    flexWrap: 'wrap',
    padding: '6px 8px',
    borderBottom: '1px solid var(--line)',
  },
  initRound: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.62rem',
    fontWeight: 700,
    letterSpacing: '0.1em',
    color: 'var(--brass-lit)',
    marginRight: 3,
  },
  initChip: {
    display: 'grid',
    placeItems: 'center',
    width: 26,
    height: 26,
    borderWidth: '1px',
    borderStyle: 'solid',
    background: 'var(--pitch)',
    flex: 'none',
    transition: 'opacity 0.2s ease',
  },
  initInitial: {
    fontFamily: 'var(--font-display)',
    fontWeight: 700,
    fontSize: '0.72rem',
    color: 'var(--oxblood-lit)',
  },
  lanes: { display: 'flex', flexDirection: 'column', gap: 6 },
  lane: { display: 'flex', alignItems: 'center', gap: 12, padding: '10px', minHeight: 78 },
  laneLabel: {
    width: 52,
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    fontSize: '0.7rem',
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
    color: 'var(--bone)',
    flex: 'none',
  },
  tokens: { display: 'flex', flexWrap: 'wrap', gap: 10 },
  token: {
    position: 'relative',
    display: 'inline-flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 3,
    border: '2px solid var(--line)',
    padding: '5px 6px 6px',
    width: 62,
  },
  fxAnchor: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
  },
  tokenSigil: {
    width: 44,
    height: 44,
    display: 'grid',
    placeItems: 'center',
    color: 'var(--accent-blue)',
    background: 'var(--pitch)',
    border: '1px solid var(--line)',
  },
  tokenPip: {
    position: 'absolute',
    top: -5,
    color: 'var(--brass-lit)',
    fontSize: '0.5rem',
  },
  intentPill: {
    position: 'absolute',
    bottom: -16,
    left: '50%',
    transform: 'translateX(-50%)',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.58rem',
    letterSpacing: '0.03em',
    color: 'var(--oxblood-lit)',
    background: 'var(--ink)',
    border: '1px solid var(--line)',
    padding: '1px 4px',
    zIndex: 2,
  },
  tokenName: {
    fontFamily: 'var(--font-display)',
    fontSize: '0.66rem',
    fontWeight: 600,
    letterSpacing: '0.03em',
    textTransform: 'uppercase',
    color: 'var(--bone)',
    maxWidth: 56,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  tokenBar: {
    position: 'relative',
    width: '100%',
    height: 5,
    background: 'var(--health-track)',
    overflow: 'hidden',
  },
  tokenBarGhost: {
    position: 'absolute',
    insetBlock: 0,
    left: 0,
    background: 'var(--bone-dim)',
    opacity: 0.25,
    transition: 'width 600ms ease-out 130ms',
  },
  tokenBarFill: {
    position: 'absolute',
    insetBlock: 0,
    left: 0,
    transition: 'width 250ms ease-out',
  },
  actionBar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 'var(--space-md)',
    alignItems: 'center',
    padding: 'var(--space-sm) var(--space-md)',
  },
  actionGroup: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  btn: {
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone)',
    padding: '0.55rem 1rem',
  },
  chip: {
    background: 'var(--pitch)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--line-lit)',
    color: 'var(--bone-dim)',
    padding: '0.35rem 0.7rem',
    fontSize: '0.74rem',
    letterSpacing: '0.05em',
  },
  chipMarker: {
    marginLeft: 5,
    fontFamily: 'var(--font-mono)',
    fontSize: '0.62rem',
    color: 'var(--ash)',
  },
  targetBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    fontSize: '0.82rem',
    color: 'var(--bone-dim)',
  },
  btnAuto: {
    marginLeft: 'auto',
    background: 'var(--violet)',
    border: '1px solid var(--violet)',
    color: 'var(--bone)',
    padding: '0.45rem 0.9rem',
    fontSize: '0.78rem',
  },
  btnPrimary: {
    background: 'var(--oxblood)',
    border: '1px solid var(--oxblood)',
    color: 'var(--bone)',
    padding: '0.7rem 1.8rem',
    fontSize: '1rem',
    marginTop: 'var(--space-lg)',
  },
  log: {
    background: 'var(--pitch)',
    borderTop: '3px solid var(--line-lit)',
    padding: 'var(--space-md)',
    maxHeight: 300,
    overflowY: 'auto',
  },
  logLine: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.72rem',
    lineHeight: 1.7,
    color: 'var(--bone-dim)',
    padding: '1px 0',
  },
  logRule: {
    fontFamily: 'var(--font-display)',
    fontSize: '0.62rem',
    letterSpacing: '0.24em',
    textTransform: 'uppercase',
    color: 'var(--ash)',
    textAlign: 'center',
    borderTop: '1px solid var(--line)',
    borderBottom: '1px solid var(--line)',
    padding: '4px 0',
    margin: '5px 0',
  },
  map: {
    padding: 'var(--space-sm)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  mapRow: { display: 'flex', alignItems: 'center', gap: 4, position: 'relative', zIndex: 1 },
  mapCells: { flex: 1, display: 'grid', gap: 4, justifyItems: 'center', minWidth: 0 },
  slotWrap: { display: 'inline-flex', flexWrap: 'wrap', gap: '2px 7px', alignItems: 'center' },
  slotGroup: { display: 'inline-flex', alignItems: 'center', gap: 2 },
  slotLvl: {
    fontSize: '0.55rem',
    color: 'var(--ash)',
    marginRight: 1,
    fontVariantNumeric: 'tabular-nums',
  },
  mapFloor: {
    width: 18,
    fontFamily: 'var(--font-mono)',
    fontSize: '0.62rem',
    color: 'var(--ash)',
    textAlign: 'right',
    flex: 'none',
  },
  mapCell: {
    display: 'grid',
    placeItems: 'center',
    width: 22,
    height: 22,
    outlineOffset: 1,
  },
  legend: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px 12px',
    padding: '0 4px',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.6rem',
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
    color: 'var(--ash)',
  },
  legendItem: { display: 'flex', alignItems: 'center', gap: 4 },
  end: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.9rem',
    textAlign: 'center',
    padding: 'var(--space-xl)',
  },
  endTitle: { fontSize: 'clamp(2rem, 7vw, 4rem)', letterSpacing: '0.1em', margin: 0 },
  endStat: { fontFamily: 'var(--font-mono)', fontSize: '0.85rem', color: 'var(--bone-dim)' },
  endParty: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 'var(--space-md)',
    marginTop: 'var(--space-xs)',
  },
  endMember: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    fontSize: '0.8rem',
  },
};
