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
import { Crest } from './ui/art/Crest';
import { Sigil } from './ui/art/Sigil';
import { Tip } from './ui/art/Tip';
import { Wipe } from './ui/art/Wipe';
import { SceneBackdrop } from './ui/art/SceneBackdrop';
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
        <Wipe key={screen.name} tone="var(--brass)" />
        <HubScreen onBack={() => setScreen({ name: 'start' })} />
      </>
    );
  }

  if (screen.name === 'about') {
    return (
      <>
        <Wipe key={screen.name} tone="var(--brass)" />
        <AboutScreen onBack={() => setScreen({ name: 'start' })} />
      </>
    );
  }

  if (screen.name === 'start') {
    return (
      <div className="gt-screen gt-screen--scroll" style={{ ...S.start, position: 'relative' }}>
        <SceneBackdrop name="hero" scrim="center" opacity={0.4} />
        <Wipe key={screen.name} tone="var(--oxblood)" />
        <div style={{ ...S.hero, position: 'relative', zIndex: 1 }}>
          <Crest size={168} style={S.crest} />

          <div style={S.masthead}>
            <p style={S.kicker}>
              <span className="gt-lozenge" /> A faithful 5e-SRD party roguelike{' '}
              <span className="gt-lozenge" />
            </p>
            <h1 style={S.title}>GRIMTABLE</h1>
            <div style={S.rule} />
            <p style={S.tag}>If you know 5e, you already know how to play.</p>
            <p style={S.tag}>Four souls. Fifteen floors. One way down.</p>
          </div>

          {lastReward != null && (
            <p style={S.reward}>+{lastReward} Echoes carried back from your last run.</p>
          )}

          <div style={S.stack}>
            {saveMeta && (
              <button
                className="gt-lift"
                style={{ ...S.primary, ...S.resume }}
                onClick={() => {
                  void continueRun().then((ok) => {
                    if (ok) setScreen({ name: 'run' });
                  });
                }}
              >
                Resume descent — floor {saveMeta.floor} · level {saveMeta.level} ·{' '}
                {saveMeta.party.join(', ')}
              </button>
            )}
            <div style={S.startRow}>
              <input
                placeholder="RUN SEED (OPTIONAL)"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                style={S.input}
              />
              <button
                className="gt-lift"
                style={S.primary}
                onClick={() => {
                  const seed = seedInput.trim() || Math.random().toString(36).slice(2, 10);
                  setScreen({ name: 'create', seed });
                }}
              >
                New run
              </button>
            </div>
            <button style={S.ghost} onClick={() => setScreen({ name: 'hub' })}>
              The Waystone · {meta.currency} Echoes
            </button>
            <button style={S.aboutLink} onClick={() => setScreen({ name: 'about' })}>
              About &amp; rules attribution
            </button>
          </div>
        </div>

        <div style={{ ...S.rosterBand, position: 'relative', zIndex: 1 }}>
          {ROSTER.map((c) => (
            <Tip key={c} placement="top" content={c} style={S.rosterItem}>
              <Sigil cls={c} size={26} />
            </Tip>
          ))}
        </div>
      </div>
    );
  }

  if (screen.name === 'create') {
    return (
      <>
        <Wipe key={screen.name} tone="var(--violet)" />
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
      <Wipe key={screen.name} tone="var(--oxblood)" />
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
  start: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 'var(--space-xl)',
    padding: 'clamp(1.5rem, 5vh, 4rem) var(--space-xl) 0',
  },
  hero: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 'var(--space-lg)',
    width: 'min(560px, 92vw)',
  },
  crest: { color: 'var(--bone)' },
  masthead: {
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '0.6rem',
  },
  kicker: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.7rem',
    fontFamily: 'var(--font-display)',
    fontSize: '0.8rem',
    letterSpacing: '0.24em',
    textTransform: 'uppercase',
    color: 'var(--ash)',
    margin: 0,
  },
  title: {
    fontFamily: 'var(--font-display)',
    fontWeight: 700,
    fontSize: 'clamp(3.5rem, 12vw, 7rem)',
    lineHeight: 0.9,
    letterSpacing: '0.14em',
    color: 'var(--bone)',
    margin: 0,
    textShadow: '5px 5px 0 var(--oxblood)',
  },
  rule: { width: 'min(420px, 80vw)', height: 3, background: 'var(--oxblood)', margin: '0.4rem 0' },
  tag: { color: 'var(--bone-dim)', margin: 0, fontStyle: 'italic', letterSpacing: '0.02em' },
  reward: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.85rem',
    color: 'var(--brass-lit)',
    margin: 0,
  },
  stack: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 'var(--space-md)',
    width: 'min(460px, 90vw)',
    marginTop: 'var(--space-sm)',
  },
  startRow: { display: 'flex', gap: 0 },
  input: {
    flex: 1,
    background: 'var(--pitch)',
    border: '1px solid var(--line-lit)',
    borderRight: 'none',
    color: 'var(--bone)',
    padding: '0.7rem 0.9rem',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.8rem',
    letterSpacing: '0.1em',
  },
  primary: {
    background: 'var(--oxblood)',
    border: '1px solid var(--oxblood)',
    color: 'var(--bone)',
    padding: '0.7rem 1.4rem',
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
  },
  resume: {
    background: 'var(--verd)',
    borderColor: 'var(--verd)',
    fontSize: '0.82rem',
    padding: '0.7rem 1rem',
  },
  ghost: {
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone-dim)',
    padding: '0.6rem 1rem',
  },
  aboutLink: {
    background: 'transparent',
    border: 'none',
    color: 'var(--ash)',
    padding: '0.2rem',
    fontSize: '0.75rem',
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    textDecoration: 'underline',
    textUnderlineOffset: '3px',
    cursor: 'pointer',
  },
  rosterBand: {
    width: '100%',
    display: 'flex',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 'clamp(0.8rem, 3vw, 2.2rem)',
    padding: 'var(--space-lg) var(--space-md)',
    borderTop: '1px solid var(--line)',
    color: 'var(--ash)',
  },
  rosterItem: { display: 'flex', color: 'var(--ash)' },
};
