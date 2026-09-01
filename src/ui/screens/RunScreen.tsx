/**
 * The in-run screen: party panel, current room + actions + combat log, and the dungeon map.
 * Combat is auto-resolved for now (one button); per-turn play lands with the rest of Phase 8.
 *
 * @module ui/screens/RunScreen
 */

import { useGame } from '../context/GameContext';
import type { GameAction } from '../../game/state/actions';
import type { Character } from '../../engine/character';
import type { CombatEvent } from '../../game/combat/events';
import type { RoomNode } from '../../game/dungeon/types';

export function RunScreen() {
  const { snapshot, map, party, notes, lastCombat, execute, reset } = useGame();
  if (!snapshot || !map || !party) return null;

  if (snapshot.phase === 'victory') {
    return <EndScreen kind="victory" xp={snapshot.stats.xpEarned} onReset={reset} party={party} />;
  }
  if (snapshot.phase === 'game_over') {
    return <EndScreen kind="game_over" xp={snapshot.stats.xpEarned} onReset={reset} party={party} />;
  }

  const room = map.rooms[snapshot.currentRoomId];
  const actions = actionLabels(snapshot.phase, room, map.rooms);

  return (
    <div style={S.grid}>
      <aside style={S.col}>
        <h3 style={S.h3}>Party</h3>
        {party.members.map((m) => (
          <PartyCard key={m.name} c={m} />
        ))}
      </aside>

      <main style={S.col}>
        <div style={S.roomHead}>
          <span style={S.roomKind}>{room.kind.toUpperCase()}</span>
          <span style={S.dim}>
            Floor {snapshot.floor} / {map.floors.length} · {snapshot.stats.roomsCleared} rooms cleared ·{' '}
            {snapshot.stats.xpEarned} XP
          </span>
        </div>

        <div style={S.notes}>
          {notes.map((n, i) => (
            <p key={i} style={S.note}>
              {n}
            </p>
          ))}
        </div>

        <div style={S.actions}>
          {actions.map(({ action, label }, i) => (
            <button key={i} style={S.btn} onClick={() => execute(action)}>
              {label}
            </button>
          ))}
        </div>

        {lastCombat.length > 0 && <CombatLogView events={lastCombat} />}
      </main>

      <aside style={S.col}>
        <h3 style={S.h3}>Descent</h3>
        <MapView />
      </aside>
    </div>
  );
}

function PartyCard({ c }: { c: Character }) {
  const down = c.hp <= 0;
  const hpPct = Math.max(0, Math.min(100, (c.hp / c.maxHP) * 100));
  return (
    <div style={{ ...S.card, opacity: down ? 0.5 : 1 }}>
      <div style={S.cardTop}>
        <strong>{c.name}</strong>
        <span style={S.dim}>
          {c.characterClass} {c.level}
        </span>
      </div>
      <div style={S.bar}>
        <div style={{ ...S.barFill, width: `${hpPct}%`, background: 'var(--health-fill)' }} />
        <span style={S.barText}>
          {Math.max(0, c.hp)} / {c.maxHP} HP
        </span>
      </div>
      <div style={S.cardStats}>
        <span>AC {c.effectiveAC()}</span>
        {c.spellSlotsMax.some((n) => n > 0) && (
          <span>
            slots {c.spellSlots.filter((n) => n > 0).length ? c.spellSlots.slice(1).join('/') : '—'}
          </span>
        )}
        {c.resources.map((r) => (
          <span key={r.name}>
            {r.name} {r.current}/{r.max}
          </span>
        ))}
        {c.isUnconscious() && <span style={{ color: 'var(--accent-red)' }}>down ({c.deathSaveFailures}✗)</span>}
        {c.isDead() && <span style={{ color: 'var(--accent-red)' }}>dead</span>}
      </div>
    </div>
  );
}

function MapView() {
  const { map, snapshot } = useGame();
  if (!map || !snapshot) return null;
  return (
    <div style={S.map}>
      {map.floors.map((f) => (
        <div key={f.floor} style={S.mapRow}>
          <span style={S.mapFloor}>{f.floor}</span>
          {f.roomIds.map((id) => {
            const r = map.rooms[id];
            const isHere = id === snapshot.currentRoomId;
            return (
              <span
                key={id}
                title={`${r.kind} (${r.state})`}
                style={{
                  ...S.dot,
                  background: dotColor(r),
                  outline: isHere ? '2px solid var(--accent-gold-bright)' : 'none',
                }}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

function CombatLogView({ events }: { events: CombatEvent[] }) {
  return (
    <div style={S.log}>
      <h4 style={S.h4}>Combat</h4>
      {events.map((e, i) => (
        <div key={i} style={S.logLine}>
          {formatEvent(e)}
        </div>
      ))}
    </div>
  );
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
    <div style={S.end}>
      <h1 style={{ ...S.endTitle, color: win ? 'var(--accent-gold)' : 'var(--accent-red)' }}>
        {win ? 'The dungeon is cleared' : 'The party has fallen'}
      </h1>
      <p style={S.dim}>
        {xp} XP earned · {party.members.filter((m) => !m.isDead()).length}/{party.members.length}{' '}
        survived · reached level {Math.max(...party.members.map((m) => m.level ?? 1))}
      </p>
      <button style={S.btnPrimary} onClick={onReset}>
        New run
      </button>
    </div>
  );
}

function actionLabels(
  phase: string,
  room: RoomNode,
  rooms: Record<string, RoomNode>,
): Array<{ action: GameAction; label: string }> {
  if (phase === 'combat') return [{ action: { type: 'resolveCombat' }, label: 'Fight!' }];
  if (phase === 'rest') {
    return [
      { action: { type: 'longRest' }, label: 'Long rest' },
      { action: { type: 'shortRest' }, label: 'Short rest' },
      { action: { type: 'leaveRest' }, label: 'Move on' },
    ];
  }
  return room.exits.map((id) => ({
    action: { type: 'move', roomId: id } as GameAction,
    label: `Go to ${rooms[id].kind} (floor ${rooms[id].floor})`,
  }));
}

function dotColor(r: RoomNode): string {
  if (r.state === 'cleared') return 'var(--text-muted)';
  if (r.kind === 'boss') return 'var(--accent-red)';
  if (r.kind === 'rest') return 'var(--accent-green)';
  if (r.kind === 'treasure' || r.kind === 'shop') return 'var(--accent-gold)';
  if (r.kind === 'combat' || r.kind === 'elite') return 'var(--accent-blue)';
  return 'var(--accent-purple)';
}

function formatEvent(e: CombatEvent): string {
  switch (e.kind) {
    case 'round':
      return `— Round ${e.round} —`;
    case 'attack':
      return `${e.attacker} → ${e.target}: ${e.weapon} [${e.natural}] ${e.outcome}${
        e.damage ? ` ${e.damage} ${e.damageType}` : ''
      }${e.mode !== 'normal' ? ` (${e.mode})` : ''}`;
    case 'save':
      return `${e.who} ${e.ability} save vs ${e.dc}: ${e.natural || ''} ${
        e.success ? 'succeeds' : 'fails'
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
      return `${e.actor} moves ${e.from} → ${e.to}.`;
    case 'end':
      return `— ${e.outcome} (${e.xpEarned} XP) —`;
    default:
      return '';
  }
}

const S: Record<string, React.CSSProperties> = {
  grid: {
    display: 'grid',
    gridTemplateColumns: '260px 1fr 220px',
    gap: 'var(--space-lg)',
    padding: 'var(--space-lg)',
    maxWidth: 1200,
    margin: '0 auto',
    alignItems: 'start',
  },
  col: { display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)' },
  h3: { fontFamily: 'var(--font-display)', fontSize: '0.95rem', margin: '0 0 var(--space-xs)' },
  h4: { fontFamily: 'var(--font-display)', fontSize: '0.85rem', margin: '0 0 6px' },
  card: {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-md)',
    padding: 'var(--space-sm)',
  },
  cardTop: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' },
  bar: {
    position: 'relative',
    height: 16,
    background: 'var(--health-track)',
    borderRadius: 'var(--radius-sm)',
    margin: '4px 0',
    overflow: 'hidden',
  },
  barFill: { position: 'absolute', inset: 0, right: 'auto' },
  barText: {
    position: 'absolute',
    inset: 0,
    fontSize: '0.7rem',
    textAlign: 'center',
    lineHeight: '16px',
    color: 'var(--text-primary)',
  },
  cardStats: { display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: '0.7rem', color: 'var(--text-secondary)' },
  roomHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' },
  roomKind: { fontFamily: 'var(--font-display)', color: 'var(--accent-gold)', fontSize: '1.1rem' },
  dim: { color: 'var(--text-muted)', fontSize: '0.8rem' },
  notes: {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-md)',
    padding: 'var(--space-md)',
    margin: 'var(--space-sm) 0',
    minHeight: 48,
  },
  note: { margin: '2px 0', color: 'var(--text-secondary)' },
  actions: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-sm)', margin: 'var(--space-sm) 0' },
  btn: {
    background: 'var(--bg-hover)',
    border: '1px solid var(--border-medium)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-primary)',
    padding: '8px 14px',
    cursor: 'pointer',
    font: 'inherit',
  },
  btnPrimary: {
    background: 'var(--accent-gold)',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    color: '#1a1a26',
    padding: '10px 24px',
    cursor: 'pointer',
    fontFamily: 'var(--font-display)',
    marginTop: 'var(--space-lg)',
  },
  log: {
    background: 'var(--bg-tertiary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-md)',
    padding: 'var(--space-md)',
    maxHeight: 320,
    overflowY: 'auto',
  },
  logLine: { fontFamily: 'var(--font-mono)', fontSize: '0.72rem', color: 'var(--text-secondary)', padding: '1px 0' },
  map: {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-md)',
    padding: 'var(--space-sm)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  mapRow: { display: 'flex', alignItems: 'center', gap: 4 },
  mapFloor: { width: 16, fontSize: '0.65rem', color: 'var(--text-muted)', textAlign: 'right' },
  dot: { width: 12, height: 12, borderRadius: '50%', display: 'inline-block' },
  end: {
    minHeight: '70vh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
  },
  endTitle: { fontFamily: 'var(--font-display)' },
};
