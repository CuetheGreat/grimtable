/**
 * About / Credits. Carries the verbatim CC-BY-4.0 attribution for the SRD 5.2 material the game
 * is built on (see docs/positioning.md "Attribution").
 *
 * @module ui/screens/AboutScreen
 */

import { Crest } from '../art/Crest';

const CC_BY_4 = 'https://creativecommons.org/licenses/by/4.0/legalcode';

export function AboutScreen({ onBack }: { onBack: () => void }) {
  return (
    <div className="gt-screen">
      <header className="gt-topbar gt-gutter">
        <span className="gt-wordmark">
          <Crest size={30} rays={false} style={{ color: 'var(--brass-lit)' }} />
          About
        </span>
        <button style={S.btn} onClick={onBack}>
          Back
        </button>
      </header>

      <div className="gt-gutter gt-scroll" style={S.body}>
        <div style={S.col}>
          <section style={S.section}>
            <h1 style={S.h1}>Grimtable</h1>
            <p style={S.p}>
              A faithful 5e-SRD party roguelike. Draft four adventurers, take a seed, descend.
              Real classes, real spell slots, real death saves; fifteen floors of encounters cut
              to genuine XP budgets.
            </p>
            <p style={S.p}>If you know 5e, you already know how to play.</p>
          </section>

          <section style={S.section}>
            <h2 style={S.h2}>Rules attribution</h2>
            <p style={S.notice}>
              This work includes material from the System Reference Document 5.2 (&ldquo;SRD
              5.2&rdquo;) by Wizards of the Coast LLC, licensed under the Creative Commons
              Attribution 4.0 International License.
            </p>
            <p style={S.p}>
              License text:{' '}
              <a href={CC_BY_4} target="_blank" rel="noreferrer" style={S.link}>
                {CC_BY_4}
              </a>
            </p>
            <p style={S.dim}>
              Grimtable is unofficial and not affiliated with, endorsed, or sponsored by Wizards
              of the Coast. It uses no product-identity names, settings, or artwork.
            </p>
          </section>

          <section style={S.section}>
            <h2 style={S.h2}>Monster art</h2>
            <p style={S.dim}>
              Creature illustrations are served from the public 5e SRD API and are used under its
              terms; they are not part of this project&rsquo;s source.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  body: { paddingBlock: 'var(--space-xl)', flex: 1 },
  col: {
    maxWidth: 720,
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-xl)',
  },
  section: { display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)' },
  h1: {
    fontSize: 'clamp(1.8rem, 5vw, 3rem)',
    color: 'var(--bone)',
    letterSpacing: '0.08em',
    margin: 0,
    textShadow: '3px 3px 0 var(--oxblood)',
  },
  h2: {
    fontFamily: 'var(--font-display)',
    fontSize: '1rem',
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    color: 'var(--bone-dim)',
    margin: 0,
  },
  p: { color: 'var(--bone)', fontSize: '0.9rem', lineHeight: 1.6, margin: 0 },
  dim: { color: 'var(--bone-dim)', fontSize: '0.82rem', lineHeight: 1.6, margin: 0 },
  notice: {
    color: 'var(--bone)',
    fontSize: '0.9rem',
    lineHeight: 1.6,
    margin: 0,
    padding: 'var(--space-md)',
    background: 'var(--slab)',
    borderLeft: '3px solid var(--brass)',
  },
  link: { color: 'var(--brass-lit)', fontFamily: 'var(--font-mono)', fontSize: '0.8rem', wordBreak: 'break-all' },
  btn: {
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone)',
    padding: '0.45rem 1rem',
  },
};
