/**
 * start -> party creation -> the run. Combat auto-resolves for now; per-turn play is the rest of
 * Phase 8.
 */
import { useEffect, useState } from 'react';
import { PartyWizard } from './ui/screens/creation/PartyWizard';
import { RunScreen } from './ui/screens/RunScreen';
import { HubScreen } from './ui/screens/HubScreen';
import { AboutScreen } from './ui/screens/AboutScreen';
import { GameProvider, useGame } from './ui/context/GameContext';
import { boonRank } from './game/meta/metaStore';
import { Sigil } from './ui/art/Sigil';
import { Tip } from './ui/art/Tip';
import { Wipe } from './ui/art/Wipe';
import { Shaft } from './ui/art/Shaft';
import { unlockAudio } from './ui/audio/sfx';

type Screen =
  | { name: 'start' }
  | { name: 'create'; seed: string }
  | { name: 'run' }
  | { name: 'hub' }
  | { name: 'about' };

const ROSTER = [
  'Barbarian',
  'Bard',
  'Cleric',
  'Druid',
  'Fighter',
  'Monk',
  'Paladin',
  'Ranger',
  'Rogue',
  'Sorcerer',
  'Warlock',
  'Wizard',
];

function Shell() {
  const [screen, setScreen] = useState<Screen>({ name: 'start' });
  const [seedInput, setSeedInput] = useState('');
  const { startRun, continueRun, snapshot, saveMeta, meta, lastReward } = useGame();

  // When the run context is cleared (RunScreen's end-screen buttons null out `snapshot`), leave
  // the run screen. This genuinely syncs to state cleared elsewhere, so the effect is the right
  // tool despite the lint rule.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    if (screen.name === 'run' && !snapshot) setScreen({ name: 'start' });
  }, [screen.name, snapshot]);

  // Browsers gate WebAudio behind a user gesture — unlock it on the very first click/tap
  // anywhere, so the first combat sound isn't the one that has to ask permission.
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  if (screen.name === 'hub') {
    return (
      <>
        <Wipe key={screen.name} tone="var(--pitch)" />
        <HubScreen onBack={() => setScreen({ name: 'start' })} />
      </>
    );
  }

  if (screen.name === 'about') {
    return (
      <>
        <Wipe key={screen.name} tone="var(--pitch)" />
        <AboutScreen onBack={() => setScreen({ name: 'start' })} />
      </>
    );
  }

  if (screen.name === 'start') {
    return (
      <>
        <Wipe key={screen.name} tone="var(--pitch)" />
        <Shaft
          floor={saveMeta?.floor ?? 1}
          surface={
            <div style={S.roster}>
              {ROSTER.map((c) => (
                <Tip key={c} content={c}>
                  <span className="gt-counter" style={S.pawn}>
                    <Sigil cls={c} size={28} />
                  </span>
                </Tip>
              ))}
            </div>
          }
        >
          <h1 className="gt-title">Grimtable</h1>
          <div style={S.lede}>
            <p style={S.hook}>Four souls. Fifteen floors. One way down.</p>
            <p style={S.sub}>If you know 5e, you already know how to play.</p>
          </div>

          {lastReward != null && (
            <p style={S.reward}>+{lastReward} Echoes carried back from your last run.</p>
          )}

          <div style={S.stack}>
            {saveMeta && (
              <button
                className="gt-btn gt-btn--primary"
                style={S.resume}
                onClick={() => {
                  void continueRun().then((ok) => {
                    if (ok) setScreen({ name: 'run' });
                  });
                }}
              >
                Resume descent
                <span style={S.resumeDetail}>
                  Floor {saveMeta.floor}, level {saveMeta.level}: {saveMeta.party.join(', ')}
                </span>
              </button>
            )}
            <div style={S.startRow}>
              <input
                aria-label="Run seed (optional)"
                placeholder="Run seed (optional)"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                style={S.input}
              />
              <button
                className={`gt-btn${saveMeta ? '' : ' gt-btn--primary'}`}
                onClick={() => {
                  const seed = seedInput.trim() || Math.random().toString(36).slice(2, 10);
                  setScreen({ name: 'create', seed });
                }}
              >
                New run
              </button>
            </div>
            <div style={S.links}>
              <button className="gt-link" onClick={() => setScreen({ name: 'hub' })}>
                The Waystone ({meta.currency} Echoes)
              </button>
              <button className="gt-link" onClick={() => setScreen({ name: 'about' })}>
                About and rules attribution
              </button>
            </div>
          </div>
        </Shaft>
      </>
    );
  }

  if (screen.name === 'create') {
    return (
      <>
        <Wipe key={screen.name} tone="var(--pitch)" />
        <PartyWizard
          runSeed={screen.seed}
          bonusRerolls={boonRank(meta, 'lucky-start')}
          onCancel={() => setScreen({ name: 'start' })}
          onComplete={(party) => {
            startRun(party, screen.seed);
            setScreen({ name: 'run' });
          }}
        />
      </>
    );
  }

  return snapshot ? (
    <>
      <Wipe key={screen.name} tone="var(--pitch)" />
      <RunScreen />
    </>
  ) : null;
}

export function App() {
  return (
    <GameProvider>
      <Shell />
    </GameProvider>
  );
}

const S: Record<string, React.CSSProperties> = {
  // The queue at the shaft's mouth. The counters stand on the ground line, so no bottom gap.
  roster: { display: 'flex', flexWrap: 'wrap', gap: 'clamp(4px, 1vw, 14px)' },
  pawn: { width: 'clamp(24px, 5.6vw, 46px)', height: 'clamp(28px, 6.4vw, 54px)' },
  lede: { display: 'flex', flexDirection: 'column', gap: 4 },
  hook: { margin: 0, fontSize: 'clamp(1.3rem, 2.6vw, 1.9rem)', fontWeight: 600, lineHeight: 1.15 },
  sub: { margin: 0, fontSize: '1.1rem', color: 'var(--bone-dim)' },
  reward: { margin: 0, fontWeight: 600, color: 'var(--brass-lit)' },
  stack: {
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-md)',
    width: 'min(440px, 100%)',
  },
  resume: { textAlign: 'left' },
  resumeDetail: { display: 'block', fontSize: '0.95rem', fontWeight: 500 },
  startRow: { display: 'flex', flexWrap: 'wrap', gap: 10 },
  input: { flex: '1 1 170px' },
  links: { display: 'flex', flexWrap: 'wrap', gap: '0 1.4rem' },
};
