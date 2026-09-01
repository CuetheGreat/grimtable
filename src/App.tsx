/**
 * Phase 0: the engine is vendored and tested; the game UI is built in later phases.
 */
export function App() {
  return (
    <div style={{ padding: 24, fontFamily: 'var(--font-body, system-ui)' }}>
      <h1 style={{ fontFamily: 'var(--font-display, serif)' }}>grimtable</h1>
      <p>Engine bootstrapped. Character, dice, and encounter modules vendored and green.</p>
    </div>
  );
}
