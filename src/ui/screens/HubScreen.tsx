/**
 * The between-runs hub: spend Echoes (the meta currency earned per run) on permanent boons.
 *
 * @module ui/screens/HubScreen
 */

import { useGame } from '../context/GameContext';
import { BOONS, boonRank } from '../../game/meta/metaStore';
import { Crest } from '../art/Crest';

export function HubScreen({ onBack }: { onBack: () => void }) {
  const { meta, buyBoon } = useGame();

  return (
    <div className="gt-screen">
      <header className="gt-topbar gt-gutter">
        <span className="gt-wordmark">
          <Crest size={30} rays={false} style={{ color: 'var(--brass-lit)' }} />
          The Waystone
        </span>
        <button style={S.btn} onClick={onBack}>
          Back
        </button>
      </header>

      <div className="gt-gutter gt-scroll" style={S.body}>
        <div style={S.hgroup}>
          <h1 style={S.h1}>Spend what the dark gave back</h1>
          <p style={S.dim}>
            <strong style={S.echoes}>{meta.currency}</strong> Echoes
            <span style={S.sep}>·</span>
            {meta.runsWon}/{meta.runsCompleted} runs won
            <span style={S.sep}>·</span>
            deepest floor {meta.bestFloor}
          </p>
        </div>

        <div style={S.grid}>
          {BOONS.map((b) => {
            const rank = boonRank(meta, b.id);
            const maxed = rank >= b.max;
            const affordable = meta.currency >= b.cost;
            return (
              <div key={b.id} className="gt-ticked" style={S.card}>
                <div style={S.cardTop}>
                  <strong>{b.name}</strong>
                  <span style={S.rank}>
                    {rank}/{b.max}
                  </span>
                </div>
                <div style={S.pips}>
                  {Array.from({ length: b.max }).map((_, i) => (
                    <span
                      key={i}
                      className="gt-lozenge"
                      style={{ color: i < rank ? 'var(--brass-lit)' : 'var(--line-lit)' }}
                    />
                  ))}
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
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  body: { paddingBlock: 'var(--space-xl)', flex: 1 },
  hgroup: { maxWidth: 1100, margin: '0 auto var(--space-lg)' },
  h1: {
    fontSize: 'clamp(1.8rem, 5vw, 3rem)',
    color: 'var(--bone)',
    letterSpacing: '0.08em',
    margin: '0 0 var(--space-sm)',
    textShadow: '3px 3px 0 var(--oxblood)',
  },
  dim: { color: 'var(--bone-dim)', fontFamily: 'var(--font-mono)', fontSize: '0.82rem' },
  echoes: { color: 'var(--brass-lit)', fontWeight: 700 },
  sep: { color: 'var(--line-lit)', margin: '0 0.55rem' },
  grid: {
    maxWidth: 1100,
    margin: '0 auto',
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
    gap: 'var(--space-lg)',
  },
  card: {
    background: 'var(--slab)',
    border: '1px solid var(--line)',
    borderLeft: '3px solid var(--brass)',
    padding: 'var(--space-md)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
  },
  cardTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  rank: { fontFamily: 'var(--font-mono)', fontSize: '0.72rem', color: 'var(--bone-dim)' },
  pips: { display: 'flex', gap: 6, alignItems: 'center', height: '0.7rem' },
  desc: { color: 'var(--bone-dim)', fontSize: '0.85rem', lineHeight: 1.5, margin: 0, flex: 1 },
  btn: {
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone)',
    padding: '0.45rem 1rem',
  },
  buy: {
    background: 'var(--oxblood)',
    border: '1px solid var(--oxblood)',
    color: 'var(--bone)',
    padding: '0.45rem 0.8rem',
    fontSize: '0.76rem',
  },
};
