/**
 * The between-runs hub: spend Echoes (the meta currency earned per run) on permanent boons.
 *
 * @module ui/screens/HubScreen
 */

import { useGame } from '../context/GameContext';
import { BOONS, boonRank } from '../../game/meta/metaStore';
import {
  HEIRLOOMS,
  HEIRLOOM_SLOTS,
  heirloomUnlocked,
  type Heirloom,
} from '../../game/meta/heirlooms';
import { Crest } from '../art/Crest';

export function HubScreen({ onBack }: { onBack: () => void }) {
  const { meta, buyBoon, buyHeirloom, toggleCarried } = useGame();
  const packFull = meta.carried.length >= HEIRLOOM_SLOTS;

  return (
    <div className="gt-screen">
      <header className="gt-topbar gt-gutter">
        <span className="gt-wordmark">
          <Crest size={32} rays={false} />
          The Waystone
        </span>
        <button className="gt-tool" onClick={onBack}>
          Back
        </button>
      </header>

      <div className="gt-gutter gt-scroll" style={S.body}>
        <div style={S.hgroup}>
          <h1 style={S.h1}>Spend what the dark gave back</h1>
          <div className="gt-hud">
            <span className="gt-readout">
              <b style={S.echoes}>{meta.currency}</b> Echoes
            </span>
            <span className="gt-readout">
              <b>
                {meta.runsWon}/{meta.runsCompleted}
              </b>{' '}
              runs won
            </span>
            <span className="gt-readout">
              <b>{meta.bestFloor}</b> deepest floor
            </span>
          </div>
        </div>

        <div style={S.grid}>
          {BOONS.map((b) => {
            const rank = boonRank(meta, b.id);
            const maxed = rank >= b.max;
            const affordable = meta.currency >= b.cost;
            return (
              <div key={b.id} className="gt-frame" style={S.card}>
                <div style={S.cardTop}>
                  <h2 style={S.name}>{b.name}</h2>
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
                  className="gt-btn"
                  disabled={maxed || !affordable}
                  onClick={() => buyBoon(b.id)}
                >
                  {maxed ? 'Maxed' : `Buy for ${b.cost} Echoes`}
                </button>
              </div>
            );
          })}
        </div>

        <div style={S.section}>
          <h2 style={S.h2}>Heirlooms</h2>
          <p style={S.desc}>
            Carry up to {HEIRLOOM_SLOTS} into each run. {meta.carried.length} packed.
          </p>
        </div>
        {GROUPS.map((group) => (
          <section key={group} style={S.group} aria-label={group}>
            <h3 style={S.name}>{group}</h3>
            <div style={S.grid}>
              {HEIRLOOMS.filter((h) => h.group === group).map((h) => {
                const open = heirloomUnlocked(meta, h);
                const carried = meta.carried.includes(h.id);
                return (
                  <div
                    key={h.id}
                    className="gt-frame"
                    style={{ ...S.card, ...(carried ? S.carried : null) }}
                  >
                    <h4 style={{ ...S.name, color: open ? undefined : 'var(--ash)' }}>{h.name}</h4>
                    <p style={S.desc}>{h.desc}</p>
                    {open ? (
                      <button
                        className="gt-btn"
                        aria-pressed={carried}
                        disabled={!carried && packFull}
                        onClick={() => toggleCarried(h.id)}
                      >
                        {carried ? 'Unpack' : packFull ? 'Pack is full' : 'Carry'}
                      </button>
                    ) : 'cost' in h.unlock ? (
                      <button
                        className="gt-btn"
                        disabled={meta.currency < h.unlock.cost}
                        onClick={() => buyHeirloom(h.id)}
                      >
                        Buy for {h.unlock.cost} Echoes
                      </button>
                    ) : (
                      <span style={S.locked}>
                        {h.unlock.text}
                        {h.unlock.at > 1 && ` (${meta[h.unlock.tally]}/${h.unlock.at})`}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

const GROUPS: Array<Heirloom['group']> = ['Ground', 'Reserves', 'Training', 'Fortune'];

const S: Record<string, React.CSSProperties> = {
  body: { paddingBlock: 'var(--space-xl)', flex: 1 },
  hgroup: { marginBottom: 'var(--space-xl)', display: 'grid', gap: '1rem' },
  h1: { fontSize: 'clamp(2.4rem, 6vw, 4.6rem)', lineHeight: 0.9, maxWidth: '14ch' },
  echoes: { color: 'var(--brass-lit)' },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
    gap: '0.9rem',
  },
  card: {
    padding: '1.1rem 1.2rem 1.3rem',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
  },
  cardTop: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 },
  name: { fontSize: '1.6rem' },
  section: { marginBlock: 'var(--space-2xl, 3.5rem) var(--space-md)' },
  h2: { fontSize: 'clamp(2rem, 4vw, 3rem)', lineHeight: 1 },
  group: { display: 'grid', gap: '0.6rem', marginBottom: 'var(--space-xl)' },
  carried: { boxShadow: 'inset 0 0 0 2px var(--brass-lit)' },
  locked: { color: 'var(--bone-dim)', fontWeight: 600 },
  rank: { color: 'var(--bone-dim)' },
  pips: { display: 'flex', gap: 8, alignItems: 'center', height: '0.8rem' },
  desc: { color: 'var(--bone-dim)', margin: '0 0 0.4rem', flex: 1 },
};
