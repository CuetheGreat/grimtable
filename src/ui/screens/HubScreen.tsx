/**
 * The between-runs hub: spend Echoes (the meta currency earned per run) on permanent boons.
 *
 * @module ui/screens/HubScreen
 */

import { useGame } from '../context/GameContext';
import { BOONS, boonRank } from '../../game/meta/metaStore';

export function HubScreen({ onBack }: { onBack: () => void }) {
  const { meta, buyBoon } = useGame();

  return (
    <div style={S.wrap}>
      <div style={S.head}>
        <h1 style={S.h1}>The Waystone</h1>
        <button style={S.btn} onClick={onBack}>
          Back
        </button>
      </div>
      <p style={S.dim}>
        <strong style={{ color: 'var(--accent-gold-bright)' }}>{meta.currency}</strong> Echoes ·{' '}
        {meta.runsWon}/{meta.runsCompleted} runs won · deepest floor {meta.bestFloor}
      </p>

      <div style={S.grid}>
        {BOONS.map((b) => {
          const rank = boonRank(meta, b.id);
          const maxed = rank >= b.max;
          const affordable = meta.currency >= b.cost;
          return (
            <div key={b.id} style={S.card}>
              <div style={S.cardTop}>
                <strong>{b.name}</strong>
                <span style={S.dim}>
                  {rank}/{b.max}
                </span>
              </div>
              <p style={S.desc}>{b.desc}</p>
              <button
                style={{ ...S.buy, opacity: maxed || !affordable ? 0.4 : 1 }}
                disabled={maxed || !affordable}
                onClick={() => buyBoon(b.id)}
              >
                {maxed ? 'Maxed' : `Buy — ${b.cost} Echoes`}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  wrap: { maxWidth: 820, margin: '0 auto', padding: 'var(--space-xl)' },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  h1: { fontFamily: 'var(--font-display)', color: 'var(--accent-gold)', margin: 0 },
  dim: { color: 'var(--text-muted)', fontSize: '0.9rem' },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
    gap: 'var(--space-md)',
    marginTop: 'var(--space-lg)',
  },
  card: {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-md)',
    padding: 'var(--space-md)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
  },
  cardTop: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' },
  desc: { color: 'var(--text-secondary)', fontSize: '0.85rem', margin: 0, flex: 1 },
  btn: {
    background: 'var(--bg-hover)',
    border: '1px solid var(--border-medium)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-primary)',
    padding: '6px 14px',
    cursor: 'pointer',
    font: 'inherit',
  },
  buy: {
    background: 'var(--accent-gold)',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    color: '#1a1a26',
    padding: '6px 10px',
    cursor: 'pointer',
    font: 'inherit',
    fontSize: '0.8rem',
  },
};
