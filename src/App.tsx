/**
 * Phase 2: start -> party creation -> read-only party review. The dungeon/combat loop and the
 * in-run UI arrive in later phases.
 */
import { useState } from 'react';
import { PartyWizard } from './ui/screens/creation/PartyWizard';
import { PartyReview } from './ui/screens/PartyReview';
import { initializeRNG, wireDiceToSeededRng } from './game/rng/seed';
import type { Party } from './game/party/Party';

type Screen = { name: 'start' } | { name: 'create'; seed: string } | { name: 'review'; party: Party };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'start' });
  const [seedInput, setSeedInput] = useState('');

  if (screen.name === 'start') {
    return (
      <div style={S.center}>
        <h1 style={S.title}>grimtable</h1>
        <p style={S.tag}>A faithful 5e SRD party roguelike</p>
        <div style={S.startRow}>
          <input
            placeholder="run seed (optional)"
            value={seedInput}
            onChange={(e) => setSeedInput(e.target.value)}
            style={S.input}
          />
          <button
            style={S.primary}
            onClick={() => {
              const seed = seedInput.trim() || Math.random().toString(36).slice(2, 10);
              initializeRNG(seed);
              wireDiceToSeededRng();
              setScreen({ name: 'create', seed });
            }}
          >
            New run
          </button>
        </div>
      </div>
    );
  }

  if (screen.name === 'create') {
    return (
      <PartyWizard
        runSeed={screen.seed}
        onComplete={(party) => setScreen({ name: 'review', party })}
      />
    );
  }

  return <PartyReview party={screen.party} onBack={() => setScreen({ name: 'start' })} />;
}

const S: Record<string, React.CSSProperties> = {
  center: {
    minHeight: '100vh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 'var(--space-md)',
  },
  title: {
    fontFamily: 'var(--font-display)',
    fontSize: '3rem',
    color: 'var(--accent-gold)',
    margin: 0,
  },
  tag: { color: 'var(--text-muted)', margin: 0 },
  startRow: { display: 'flex', gap: 'var(--space-sm)', marginTop: 'var(--space-lg)' },
  input: {
    background: 'var(--bg-tertiary)',
    border: '1px solid var(--border-medium)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-primary)',
    padding: '8px 12px',
    font: 'inherit',
  },
  primary: {
    background: 'var(--accent-gold)',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    color: '#1a1a26',
    padding: '8px 20px',
    cursor: 'pointer',
    fontFamily: 'var(--font-display)',
  },
};
