/**
 * Party creation. Four PCs, each: pick class / species / background, roll a 4d6-drop-lowest
 * ability array (reroll allowed), then the class-list skill picks, the background's +3 ability
 * split, starting equipment, and optional armor. On finish it builds a Party through the SRD
 * character builder.
 *
 * This is a functional MVP — sane defaults are pre-filled so the flow can be clicked straight
 * through, with the real choices exposed for anyone who wants them. Phase 8 rebuilds the look.
 *
 * @module ui/screens/creation/PartyWizard
 */

import { useEffect, useState } from 'react';
import { useSrdIndex } from '../../hooks/useSrd';
import { srdFinders } from '../../../data/srdFinders';
import {
  parseSkillChoice,
  parseEquipmentChoice,
  parseCoreTraitsTable,
  abilityKeyFromName,
} from '../../../engine/srd2024parse';
import { rollAndAssignAbilityScores } from '../../../game/progression/rollScores';
import { createParty, type PartyMemberChoice } from '../../../game/progression/createParty';
import type { Party } from '../../../game/party/Party';
import type { Ability, AbilityScores } from '../../../engine/character';
import type {
  Open5eBackground,
  Open5eClass,
} from '../../../engine/srdTypes';
import { sanitizeName } from '../../../game/textUtils';

const ABILITY_LABEL: Record<Ability, string> = {
  str: 'STR',
  dex: 'DEX',
  con: 'CON',
  int: 'INT',
  wis: 'WIS',
  cha: 'CHA',
};

interface DraftPC {
  name: string;
  className: string;
  species: string;
  background: string;
  rerollCount: number;
  scores: AbilityScores | null;
  skillProficiencies: string[];
  asi: Partial<Record<Ability, number>>;
  classEquipmentChoice: string;
  backgroundEquipmentChoice: string;
  armor: string;
  shield: boolean;
}

/** Everything derived from a PC's chosen class + background records. */
interface DraftContext {
  skillCount: number;
  skillOptions: string[];
  classLetters: string[];
  backgroundLetters: string[];
  eligibleAbilities: Ability[];
}

const DEFAULT_PARTY: Array<Pick<DraftPC, 'name' | 'className' | 'species' | 'background'>> = [
  { name: 'Bram', className: 'Fighter', species: 'Dwarf', background: 'Soldier' },
  { name: 'Sable', className: 'Rogue', species: 'Elf', background: 'Criminal' },
  { name: 'Wren', className: 'Wizard', species: 'Human', background: 'Sage' },
  { name: 'Piety', className: 'Cleric', species: 'Halfling', background: 'Acolyte' },
];

function newDraft(seed: Pick<DraftPC, 'name' | 'className' | 'species' | 'background'>): DraftPC {
  return {
    ...seed,
    rerollCount: 0,
    scores: null,
    skillProficiencies: [],
    asi: {},
    classEquipmentChoice: 'A',
    backgroundEquipmentChoice: 'A',
    armor: '',
    shield: false,
  };
}

function firstBenefitDesc(background: Open5eBackground, type: string): string | undefined {
  return background.benefits.find((b) => b.type === type)?.desc;
}

export interface PartyWizardProps {
  runSeed: string;
  onComplete: (party: Party) => void;
}

export function PartyWizard({ runSeed, onComplete }: PartyWizardProps) {
  const { data: index, loading, error } = useSrdIndex();
  const [drafts, setDrafts] = useState<DraftPC[]>(() => DEFAULT_PARTY.map(newDraft));
  const [contexts, setContexts] = useState<Record<number, DraftContext>>({});
  const [active, setActive] = useState(0);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);

  const patch = (i: number, p: Partial<DraftPC>) =>
    setDrafts((d) => d.map((pc, idx) => (idx === i ? { ...pc, ...p } : pc)));

  // Resolve the class + background records for the active PC and derive its choice context.
  const draft = drafts[active];
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [classData, background] = await Promise.all([
          srdFinders.findClass(draft.className) as Promise<Open5eClass>,
          srdFinders.findBackground(draft.background) as Promise<Open5eBackground>,
        ]);
        const traits = parseCoreTraitsTable(
          classData.features.find((f) => f.feature_type === 'CORE_TRAITS_TABLE')?.desc ?? '',
        );
        const skill = parseSkillChoice(traits['Skill Proficiencies']);
        const classLetters = Object.keys(parseEquipmentChoice(traits['Starting Equipment']));
        const eqDesc = firstBenefitDesc(background, 'equipment') ?? '';
        const backgroundLetters = Object.keys(parseEquipmentChoice(eqDesc));
        const eligible = (firstBenefitDesc(background, 'ability_score') ?? '')
          .split(',')
          .map((n) => abilityKeyFromName(n));
        if (cancelled) return;
        setContexts((c) => ({
          ...c,
          [active]: {
            skillCount: skill.count,
            skillOptions: skill.options,
            classLetters,
            backgroundLetters,
            eligibleAbilities: eligible,
          },
        }));
      } catch {
        /* leave the context unset; the step will show a spinner */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, draft.className, draft.background]);

  const ctx = contexts[active];

  // Reset choices that depend on class/background when either changes.
  useEffect(() => {
    patch(active, { skillProficiencies: [], asi: {}, scores: null, rerollCount: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.className, draft.background]);

  const roll = () => {
    const next = draft.scores ? draft.rerollCount + 1 : 0;
    const rolled = rollAndAssignAbilityScores(runSeed, active, next, {
      name: draft.className,
      saving_throws: [],
    });
    patch(active, { scores: rolled.scores, rerollCount: next });
  };

  const toggleSkill = (skill: string) => {
    const has = draft.skillProficiencies.includes(skill);
    if (has) {
      patch(active, { skillProficiencies: draft.skillProficiencies.filter((s) => s !== skill) });
    } else if (ctx && draft.skillProficiencies.length < ctx.skillCount) {
      patch(active, { skillProficiencies: [...draft.skillProficiencies, skill] });
    }
  };

  const setAsi = (mode: '2-1' | '1-1-1', picks: Ability[]) => {
    if (mode === '2-1') patch(active, { asi: { [picks[0]]: 2, [picks[1]]: 1 } });
    else patch(active, { asi: { [picks[0]]: 1, [picks[1]]: 1, [picks[2]]: 1 } });
  };

  const asiTotal = Object.values(draft.asi).reduce((a, b) => a + (b ?? 0), 0);
  const pcValid = (pc: DraftPC, c: DraftContext | undefined): boolean =>
    !!c &&
    !!pc.scores &&
    pc.skillProficiencies.length === c.skillCount &&
    asiTotalOf(pc) === 3 &&
    pc.name.trim().length > 0;

  function asiTotalOf(pc: DraftPC) {
    return Object.values(pc.asi).reduce((a, b) => a + (b ?? 0), 0);
  }

  const allValid = drafts.every((pc, i) => pcValid(pc, contexts[i]));

  const begin = async () => {
    setBuilding(true);
    setBuildError(null);
    try {
      const choices: PartyMemberChoice[] = drafts.map((pc) => ({
        name: sanitizeName(pc.name),
        species: pc.species,
        class: pc.className,
        background: pc.background,
        skillProficiencies: pc.skillProficiencies,
        abilityScoreIncrease: pc.asi,
        armor: pc.armor || undefined,
        shield: pc.shield || undefined,
        classEquipmentChoice: pc.classEquipmentChoice,
        backgroundEquipmentChoice: pc.backgroundEquipmentChoice,
      }));
      const scores = drafts.map((pc) => pc.scores as AbilityScores);
      const party = await createParty(choices, scores, srdFinders, { gold: 25 });
      onComplete(party);
    } catch (e) {
      setBuildError(String(e));
    } finally {
      setBuilding(false);
    }
  };

  if (loading) return <p style={S.pad}>Loading the SRD…</p>;
  if (error || !index) return <p style={{ ...S.pad, color: 'var(--accent-red)' }}>{error}</p>;

  const classNames = index.classes.map((c) => c.name);
  const speciesNames = index.species.map((s) => s.name);
  const backgroundNames = index.backgrounds.map((b) => b.name);
  const armorNames = index.armor.map((a) => a.name);

  return (
    <div style={S.wrap}>
      <h1 style={S.h1}>Assemble your party</h1>

      <div style={S.tabs}>
        {drafts.map((pc, i) => (
          <button
            key={i}
            onClick={() => setActive(i)}
            style={{
              ...S.tab,
              ...(i === active ? S.tabActive : null),
              borderColor: pcValid(pc, contexts[i])
                ? 'var(--accent-green)'
                : 'var(--border-medium)',
            }}
          >
            {pc.name || `PC ${i + 1}`}
            <span style={S.tabSub}>
              {pc.species} {pc.className}
            </span>
          </button>
        ))}
      </div>

      <div style={S.panel}>
        <label style={S.field}>
          <span style={S.label}>Name</span>
          <input
            value={draft.name}
            onChange={(e) => patch(active, { name: e.target.value })}
            style={S.input}
            maxLength={20}
          />
        </label>

        <div style={S.row3}>
          <Select
            label="Class"
            value={draft.className}
            options={classNames}
            onChange={(v) => patch(active, { className: v })}
          />
          <Select
            label="Species"
            value={draft.species}
            options={speciesNames}
            onChange={(v) => patch(active, { species: v })}
          />
          <Select
            label="Background"
            value={draft.background}
            options={backgroundNames}
            onChange={(v) => patch(active, { background: v })}
          />
        </div>

        <section style={S.section}>
          <div style={S.sectionHead}>
            <h3 style={S.h3}>Ability scores</h3>
            <button style={S.btn} onClick={roll}>
              {draft.scores ? 'Reroll' : 'Roll 4d6 drop lowest'}
            </button>
          </div>
          {draft.scores ? (
            <div style={S.scores}>
              {(Object.keys(ABILITY_LABEL) as Ability[]).map((a) => (
                <div key={a} style={S.scoreCell}>
                  <span style={S.scoreLabel}>{ABILITY_LABEL[a]}</span>
                  <span style={S.scoreVal}>{draft.scores![a]}</span>
                  <span style={S.scoreMod}>
                    {fmtMod(Math.floor((draft.scores![a] - 10) / 2))}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p style={S.dim}>Roll to assign your array (highest values go to your class's key stats).</p>
          )}
        </section>

        {!ctx ? (
          <p style={S.dim}>Resolving class & background…</p>
        ) : (
          <>
            <section style={S.section}>
              <h3 style={S.h3}>
                Background ability boost <span style={S.dim}>(+3 total: one +2/one +1, or three +1s)</span>
              </h3>
              <AsiPicker
                eligible={ctx.eligibleAbilities}
                value={draft.asi}
                onPick={setAsi}
              />
              <p style={{ ...S.dim, color: asiTotal === 3 ? undefined : 'var(--accent-red)' }}>
                current total: +{asiTotal}
              </p>
            </section>

            <section style={S.section}>
              <h3 style={S.h3}>
                Skills{' '}
                <span style={S.dim}>
                  ({draft.skillProficiencies.length}/{ctx.skillCount})
                </span>
              </h3>
              <div style={S.skillGrid}>
                {ctx.skillOptions.map((skill) => {
                  const on = draft.skillProficiencies.includes(skill);
                  return (
                    <button
                      key={skill}
                      onClick={() => toggleSkill(skill)}
                      style={{ ...S.chip, ...(on ? S.chipOn : null) }}
                    >
                      {skill}
                    </button>
                  );
                })}
              </div>
            </section>

            <section style={S.section}>
              <div style={S.row3}>
                <LetterPick
                  label="Class equipment"
                  letters={ctx.classLetters}
                  value={draft.classEquipmentChoice}
                  onChange={(v) => patch(active, { classEquipmentChoice: v })}
                />
                <LetterPick
                  label="Background equipment"
                  letters={ctx.backgroundLetters}
                  value={draft.backgroundEquipmentChoice}
                  onChange={(v) => patch(active, { backgroundEquipmentChoice: v })}
                />
                <Select
                  label="Armor (optional)"
                  value={draft.armor}
                  options={['', ...armorNames]}
                  onChange={(v) => patch(active, { armor: v })}
                />
              </div>
              <label style={S.checkRow}>
                <input
                  type="checkbox"
                  checked={draft.shield}
                  onChange={(e) => patch(active, { shield: e.target.checked })}
                />
                Carry a shield
              </label>
            </section>
          </>
        )}
      </div>

      {buildError && <p style={{ ...S.pad, color: 'var(--accent-red)' }}>{buildError}</p>}

      <div style={S.footer}>
        <span style={S.dim}>
          {drafts.filter((pc, i) => pcValid(pc, contexts[i])).length}/4 ready
        </span>
        <button style={{ ...S.btnPrimary, opacity: allValid && !building ? 1 : 0.5 }} disabled={!allValid || building} onClick={begin}>
          {building ? 'Building…' : 'Descend'}
        </button>
      </div>
    </div>
  );
}

function fmtMod(m: number): string {
  return m >= 0 ? `+${m}` : `${m}`;
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <label style={S.field}>
      <span style={S.label}>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} style={S.input}>
        {options.map((o) => (
          <option key={o || '(none)'} value={o}>
            {o || '— none —'}
          </option>
        ))}
      </select>
    </label>
  );
}

function LetterPick({
  label,
  letters,
  value,
  onChange,
}: {
  label: string;
  letters: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div style={S.field}>
      <span style={S.label}>{label}</span>
      <div style={{ display: 'flex', gap: 6 }}>
        {letters.map((l) => (
          <button
            key={l}
            onClick={() => onChange(l)}
            style={{ ...S.chip, ...(value === l ? S.chipOn : null) }}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function AsiPicker({
  eligible,
  value,
  onPick,
}: {
  eligible: Ability[];
  value: Partial<Record<Ability, number>>;
  onPick: (mode: '2-1' | '1-1-1', picks: Ability[]) => void;
}) {
  const [mode, setMode] = useState<'2-1' | '1-1-1'>('2-1');
  const [a, setA] = useState<Ability>(eligible[0]);
  const [b, setB] = useState<Ability>(eligible[1] ?? eligible[0]);
  const [c, setC] = useState<Ability>(eligible[2] ?? eligible[0]);

  useEffect(() => {
    setA(eligible[0]);
    setB(eligible[1] ?? eligible[0]);
    setC(eligible[2] ?? eligible[0]);
  }, [eligible]);

  useEffect(() => {
    if (mode === '2-1' && a !== b) onPick('2-1', [a, b]);
    if (mode === '1-1-1' && new Set([a, b, c]).size === 3) onPick('1-1-1', [a, b, c]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, a, b, c]);

  const opt = (v: Ability) => (
    <option key={v} value={v}>
      {ABILITY_LABEL[v]}
    </option>
  );

  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <label style={S.field}>
        <span style={S.label}>Split</span>
        <select value={mode} onChange={(e) => setMode(e.target.value as '2-1' | '1-1-1')} style={S.input}>
          <option value="2-1">+2 / +1</option>
          <option value="1-1-1">+1 / +1 / +1</option>
        </select>
      </label>
      <label style={S.field}>
        <span style={S.label}>{mode === '2-1' ? '+2' : '+1'}</span>
        <select value={a} onChange={(e) => setA(e.target.value as Ability)} style={S.input}>
          {eligible.map(opt)}
        </select>
      </label>
      <label style={S.field}>
        <span style={S.label}>+1</span>
        <select value={b} onChange={(e) => setB(e.target.value as Ability)} style={S.input}>
          {eligible.map(opt)}
        </select>
      </label>
      {mode === '1-1-1' && (
        <label style={S.field}>
          <span style={S.label}>+1</span>
          <select value={c} onChange={(e) => setC(e.target.value as Ability)} style={S.input}>
            {eligible.map(opt)}
          </select>
        </label>
      )}
      {value && Object.keys(value).length > 0 && (
        <span style={S.dim}>
          {Object.entries(value)
            .map(([k, v]) => `${ABILITY_LABEL[k as Ability]} +${v}`)
            .join(', ')}
        </span>
      )}
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  wrap: { maxWidth: 880, margin: '0 auto', padding: 'var(--space-xl)' },
  pad: { padding: 'var(--space-xl)' },
  h1: { fontFamily: 'var(--font-display)', color: 'var(--accent-gold)', marginBottom: 'var(--space-lg)' },
  h3: { fontFamily: 'var(--font-display)', fontSize: '1rem', margin: '0 0 var(--space-sm)' },
  tabs: { display: 'flex', gap: 'var(--space-sm)', marginBottom: 'var(--space-md)', flexWrap: 'wrap' },
  tab: {
    flex: '1 1 160px',
    padding: 'var(--space-sm) var(--space-md)',
    background: 'var(--bg-card)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--border-medium)',
    borderRadius: 'var(--radius-md)',
    color: 'var(--text-primary)',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    fontFamily: 'var(--font-body)',
  },
  tabActive: { background: 'var(--bg-hover)', boxShadow: 'var(--shadow-glow-gold)' },
  tabSub: { fontSize: '0.8rem', color: 'var(--text-muted)' },
  panel: {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-lg)',
    padding: 'var(--space-lg)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-lg)',
  },
  section: { borderTop: '1px solid var(--border-subtle)', paddingTop: 'var(--space-md)' },
  sectionHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  field: { display: 'flex', flexDirection: 'column', gap: 4, flex: 1 },
  label: { fontSize: '0.75rem', letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)' },
  input: {
    background: 'var(--bg-tertiary)',
    border: '1px solid var(--border-medium)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-primary)',
    padding: '6px 8px',
    font: 'inherit',
  },
  row3: { display: 'flex', gap: 'var(--space-md)', flexWrap: 'wrap' },
  scores: { display: 'flex', gap: 'var(--space-sm)', flexWrap: 'wrap' },
  scoreCell: {
    background: 'var(--bg-tertiary)',
    borderRadius: 'var(--radius-sm)',
    padding: 'var(--space-sm)',
    textAlign: 'center',
    minWidth: 64,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  scoreLabel: { fontSize: '0.7rem', color: 'var(--text-muted)' },
  scoreVal: { fontFamily: 'var(--font-display)', fontSize: '1.4rem', color: 'var(--accent-gold-bright)' },
  scoreMod: { fontSize: '0.8rem', color: 'var(--text-secondary)' },
  skillGrid: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  chip: {
    background: 'var(--bg-tertiary)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--border-medium)',
    borderRadius: '999px',
    color: 'var(--text-secondary)',
    padding: '4px 10px',
    cursor: 'pointer',
    font: 'inherit',
    fontSize: '0.85rem',
  },
  chipOn: { background: 'var(--accent-gold)', color: '#1a1a26', borderColor: 'var(--accent-gold)' },
  checkRow: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 'var(--space-sm)', color: 'var(--text-secondary)' },
  btn: {
    background: 'var(--bg-hover)',
    border: '1px solid var(--border-medium)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-primary)',
    padding: '6px 12px',
    cursor: 'pointer',
    font: 'inherit',
  },
  btnPrimary: {
    background: 'var(--accent-gold)',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    color: '#1a1a26',
    padding: '10px 24px',
    cursor: 'pointer',
    fontFamily: 'var(--font-display)',
    fontSize: '1rem',
  },
  footer: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 'var(--space-lg)',
  },
  dim: { color: 'var(--text-muted)', fontSize: '0.85rem' },
};
