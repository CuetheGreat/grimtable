/**
 * A read-only party sheet shown right after creation — proof the four Characters built cleanly.
 * The in-run sidebar/sheet UI comes in Phase 8; this is deliberately plain.
 *
 * @module ui/screens/PartyReview
 */

import type { Party } from '../../game/party/Party';
import type { Ability, Character } from '../../engine/character';

const ABILITIES: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

function mod(score: number): string {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : `${m}`;
}

function Sheet({ c }: { c: Character }) {
  return (
    <div style={S.card}>
      <header style={S.cardHead}>
        <span style={S.name}>{c.name}</span>
        <span style={S.sub}>
          {c.race} {c.characterClass} · L{c.level}
        </span>
      </header>

      <div style={S.abilityRow}>
        {ABILITIES.map((a) => (
          <div key={a} style={S.ability}>
            <span style={S.abilityKey}>{a.toUpperCase()}</span>
            <span style={S.abilityScore}>{c.abilityScores[a]}</span>
            <span style={S.abilityMod}>{mod(c.abilityScores[a])}</span>
          </div>
        ))}
      </div>

      <dl style={S.stats}>
        <Stat k="HP" v={`${c.hp} / ${c.maxHP}`} />
        <Stat k="AC" v={String(c.effectiveAC())} />
        <Stat k="Speed" v={`${c.speed ?? '—'} ft`} />
        <Stat k="Prof" v={`+${c.proficiencyBonus}`} />
        <Stat k="Hit dice" v={`${c.hitDiceRemaining}`} />
        <Stat
          k="Saves"
          v={(c.savingThrowProficiencies ?? []).map((s) => s.toUpperCase()).join(', ') || '—'}
        />
      </dl>

      {c.resources.length > 0 && (
        <p style={S.line}>
          <strong>Resources:</strong>{' '}
          {c.resources.map((r) => `${r.name} ${r.current}/${r.max}`).join(' · ')}
        </p>
      )}
      <p style={S.line}>
        <strong>Skills:</strong> {c.proficiencies?.join(', ') || '—'}
      </p>
      {c.backgroundFeat && (
        <p style={S.line}>
          <strong>Origin feat:</strong> {c.backgroundFeat}
        </p>
      )}
      <p style={S.line}>
        <strong>Gear:</strong>{' '}
        {c.inventory.map((i) => i.name).join(', ') || '—'}
      </p>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div style={S.stat}>
      <dt style={S.statKey}>{k}</dt>
      <dd style={S.statVal}>{v}</dd>
    </div>
  );
}

export function PartyReview({ party, onBack }: { party: Party; onBack: () => void }) {
  return (
    <div style={S.wrap}>
      <div style={S.topbar}>
        <h1 style={S.h1}>Your party</h1>
        <div>
          <span style={S.gold}>{party.gold} gp shared</span>
          <button style={S.btn} onClick={onBack}>
            Rebuild
          </button>
        </div>
      </div>
      <div style={S.grid}>
        {party.members.map((m) => (
          <Sheet key={m.name} c={m} />
        ))}
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  wrap: { maxWidth: 1100, margin: '0 auto', padding: 'var(--space-xl)' },
  topbar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 'var(--space-lg)',
  },
  h1: { fontFamily: 'var(--font-display)', color: 'var(--accent-gold)', margin: 0 },
  gold: { color: 'var(--accent-gold-bright)', marginRight: 'var(--space-md)' },
  btn: {
    background: 'var(--bg-hover)',
    border: '1px solid var(--border-medium)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-primary)',
    padding: '6px 14px',
    cursor: 'pointer',
    font: 'inherit',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
    gap: 'var(--space-lg)',
  },
  card: {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-lg)',
    padding: 'var(--space-lg)',
  },
  cardHead: { display: 'flex', flexDirection: 'column', marginBottom: 'var(--space-md)' },
  name: { fontFamily: 'var(--font-display)', fontSize: '1.2rem', color: 'var(--text-primary)' },
  sub: { color: 'var(--text-muted)', fontSize: '0.85rem' },
  abilityRow: { display: 'flex', gap: 6, marginBottom: 'var(--space-md)' },
  ability: {
    flex: 1,
    background: 'var(--bg-tertiary)',
    borderRadius: 'var(--radius-sm)',
    padding: 6,
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  abilityKey: { fontSize: '0.65rem', color: 'var(--text-muted)' },
  abilityScore: { fontFamily: 'var(--font-display)', color: 'var(--accent-gold-bright)' },
  abilityMod: { fontSize: '0.75rem', color: 'var(--text-secondary)' },
  stats: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: 'var(--space-sm)',
    margin: '0 0 var(--space-md)',
  },
  stat: { background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-sm)', padding: '6px 8px' },
  statKey: { fontSize: '0.65rem', color: 'var(--text-muted)', margin: 0 },
  statVal: { margin: 0, color: 'var(--text-primary)', fontSize: '0.9rem' },
  line: { fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '4px 0' },
};
