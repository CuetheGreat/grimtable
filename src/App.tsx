/**
 * start -> party creation -> the run. Combat auto-resolves for now; per-turn play is the rest of
 * Phase 8.
 */
import { useEffect, useState } from 'react';
import { PartyWizard } from './ui/screens/creation/PartyWizard';
import { RunScreen } from './ui/screens/RunScreen';
import { GameProvider, useGame } from './ui/context/GameContext';

type Screen = { name: 'start' } | { name: 'create'; seed: string } | { name: 'run' };

function Shell() {
  const [screen, setScreen] = useState<Screen>({ name: 'start' });
  const [seedInput, setSeedInput] = useState('');
  const { startRun, continueRun, snapshot, saveMeta } = useGame();

  // When the run context is cleared (RunScreen's end-screen "New run"), return to the start.
  useEffect(() => {
    if (screen.name === 'run' && !snapshot) setScreen({ name: 'start' });
  }, [screen.name, snapshot]);

  if (screen.name === 'start') {
    return (
      <div style={S.center}>
        <h1 style={S.title}>grimtable</h1>
        <p style={S.tag}>A faithful 5e SRD party roguelike</p>
        {saveMeta && (
          <button
            style={{ ...S.primary, background: 'var(--accent-green)' }}
            onClick={() => {
              if (continueRun()) setScreen({ name: 'run' });
            }}
          >
            Continue — floor {saveMeta.floor}, level {saveMeta.level} ({saveMeta.party.join(', ')})
          </button>
        )}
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
        onComplete={(party) => {
          startRun(party, screen.seed);
          setScreen({ name: 'run' });
        }}
      />
    );
  }

  return snapshot ? <RunScreen /> : null;
}

export function App() {
  return (
    <GameProvider>
      <Shell />
    </GameProvider>
  );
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
  title: { fontFamily: 'var(--font-display)', fontSize: '3rem', color: 'var(--accent-gold)', margin: 0 },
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
