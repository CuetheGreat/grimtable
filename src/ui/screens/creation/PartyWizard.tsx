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
  parseLineageTable,
  abilityKeyFromName,
  SKILL_NAMES,
} from '../../../engine/srd2024parse';
import {
  lineageTrait,
  skillChoiceOptions,
  draconicAncestryOptions,
  gnomishLineageOptions,
  giantAncestryOptions,
} from '../../../game/progression/speciesTraits';
import {
  ORIGIN_FEATS,
  FEAT_CHOICES,
  ARTISANS_TOOLS,
  MUSICAL_INSTRUMENTS,
} from '../../../game/progression/originFeats';
import { listSpells2024 } from '../../../data/srdSource';
import { SUBCLASS_BY_CLASS } from '../../../game/progression/classFeatures';
import { rollAndAssignAbilityScores } from '../../../game/progression/rollScores';
import {
  createParty,
  hydrateMember,
  type PartyMemberChoice,
} from '../../../game/progression/createParty';
import type { Party } from '../../../game/party/Party';
import type { Ability, AbilityScores, Character } from '../../../engine/character';
import type {
  Open5eBackground,
  Open5eClass,
  Open5eFeat,
  Open5eSpecies,
} from '../../../engine/srdTypes';
import { sanitizeName } from '../../../game/textUtils';
import { Sigil } from '../../art/Sigil';
import { Crest } from '../../art/Crest';
import { useIsNarrow } from '../../hooks/useMediaQuery';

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
  /** Elven Lineage / Fiendish Legacy row name. */
  speciesLineage: string;
  /** Spellcasting ability for a lineage's granted spells. */
  lineageSpellAbility: Ability | '';
  /** Embedded species skill pick (Elf Keen Senses, Human Skillful). */
  speciesSkillChoice: string;
  /** Extra skill picks from an origin feat that grants them (Skilled: 3). */
  originSkillChoices: string[];
  /** Magic Initiate (background feat OR Versatile pick): 2 cantrip slugs + 1 level-1 slug + ability. */
  magicInitiateCantrips: string[];
  magicInitiateLevel1Spell: string;
  magicInitiateAbility: Ability | '';
  /** Crafter / Musician: 3 tool / instrument proficiencies (background feat OR Versatile pick). */
  featToolChoices: string[];
  /** Human Versatile: a second Origin feat of choice. */
  versatileFeat: string;
  /** Versatile → Magic Initiate spell list. */
  versatileMagicList: string;
  /** Versatile → Skilled: three skill picks. */
  versatileSkillChoices: string[];
  /** Fighter/Paladin/Ranger Fighting Style. '' = unset (falls back to the class's default). */
  fightingStyle: '' | 'defense' | 'dueling' | 'archery' | 'great-weapon' | 'protection';
}

/** Everything derived from a PC's chosen class + background + species records. */
interface DraftContext {
  skillCount: number;
  skillOptions: string[];
  eligibleAbilities: Ability[];
  /** The class's saving-throw proficiencies -- feeds the ability-roll priority fallback. */
  classSavingThrows: Array<{ name: string }>;
  /** Skills the background grants outright -- not choosable, shown as already-yours. */
  backgroundSkills: string[];
  /** SRD species traits, minus the structural Size/Speed rows. */
  speciesTraits: Array<{ name: string; desc: string }>;
  /** Lineage/Legacy trait name + row options, when the species has one. */
  lineageName?: string;
  lineageOptions: string[];
  lineageAbilityChoices: Ability[];
  /** Embedded species skill choice (Keen Senses / Skillful). */
  speciesSkillName?: string;
  speciesSkillOptions: string[];
  /** Class starting-equipment options: letter -> full contents. */
  classEquip: Record<string, string>;
  /** Background starting-equipment options: letter -> full contents. */
  backgroundEquip: Record<string, string>;
  /** The background's origin feat. */
  originFeatName: string;
  originFeatDesc: string;
  /** Extra skill picks the origin feat grants (Skilled -> 3). */
  originSkillCount: number;
  originSkillOptions: string[];
  /** Origin feats a Human's Versatile trait may pick, or [] if the species has no such trait. */
  versatileFeatOptions: string[];
  /** Magic Initiate: the list fixed by a background feat ("Magic Initiate (Cleric)" → "Cleric"). */
  magicInitiateFixedList?: string;
  /** Cantrip / level-1 spell options per spell list, for whichever Magic Initiate lists are in play. */
  magicInitiateSpells: Record<string, { cantrips: SpellOpt[]; level1: SpellOpt[] }>;
}

interface SpellOpt {
  slug: string;
  name: string;
}

/** Resolves the SRD-derived choice context for one PC's class/species/background. Pure. */
async function resolveContext(
  d: Pick<DraftPC, 'className' | 'species' | 'background'>,
): Promise<DraftContext> {
  const [classData, background, species] = await Promise.all([
    srdFinders.findClass(d.className) as Promise<Open5eClass>,
    srdFinders.findBackground(d.background) as Promise<Open5eBackground>,
    srdFinders.findSpecies(d.species) as Promise<Open5eSpecies>,
  ]);
  const traits = parseCoreTraitsTable(
    classData.features.find((f) => f.feature_type === 'CORE_TRAITS_TABLE')?.desc ?? '',
  );
  const skill = parseSkillChoice(traits['Skill Proficiencies']);
  const backgroundSkills = (firstBenefitDesc(background, 'skill_proficiency') ?? '')
    .split(/\s*(?:,|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const classSkillOptions =
    skill.options.filter((o) => !backgroundSkills.includes(o)).length >= skill.count
      ? skill.options.filter((o) => !backgroundSkills.includes(o))
      : skill.options;
  const classEquip = parseEquipmentChoice(traits['Starting Equipment']);
  const backgroundEquip = parseEquipmentChoice(firstBenefitDesc(background, 'equipment') ?? '');
  const eligible = (firstBenefitDesc(background, 'ability_score') ?? '')
    .split(',')
    .map((n) => abilityKeyFromName(n));

  // Species traits, minus structural Size/Speed rows. A Lineage/Legacy trait's body is the whole
  // markdown table / option list -- keep only its intro sentence; the picker below presents the
  // actual choice.
  const lin = lineageTrait(species);
  const draconic = draconicAncestryOptions(species);
  const gnomish = gnomishLineageOptions(species);
  const giant = giantAncestryOptions(species);
  const pickTraitName =
    lin?.name ??
    (draconic
      ? 'Draconic Ancestry'
      : gnomish
        ? 'Gnomish Lineage'
        : giant
          ? 'Giant Ancestry'
          : null);

  const speciesTraits = species.traits
    .filter((t) => t.type !== 'SIZE' && t.type !== 'SPEED')
    .map((t) => ({
      name: t.name,
      desc: t.name === pickTraitName ? t.desc.split(/\n\s*\n/)[0].trim() : t.desc,
    }));

  const lineageName = pickTraitName ?? undefined;
  const lineageOptions = lin
    ? parseLineageTable(lin.desc).map((r) => r.name)
    : (draconic ?? gnomish ?? giant ?? []);
  const lineageAbilityChoices: Ability[] =
    (lin && /Intelligence, Wisdom, or Charisma/i.test(lin.desc)) || gnomish
      ? ['int', 'wis', 'cha']
      : [];

  const skillTrait = species.traits.find(
    (t) => /proficiency in .*skill/i.test(t.desc) && !parseLineageTable(t.desc).length,
  );
  const speciesSkillOptions = skillTrait ? skillChoiceOptions(skillTrait.desc) : [];

  const hasVersatile = species.traits.some((t) => /gain an Origin feat/i.test(t.desc));
  const versatileFeatOptions = hasVersatile ? [...ORIGIN_FEATS] : [];

  const featBenefit = background.benefits.find((b) => b.type === 'feat');
  const featRaw = featBenefit?.desc ?? '';
  const featName = featRaw.replace(/\s*\(.*\)\s*$/, '').trim();

  // Magic Initiate spell menus: a background feat fixes the list; Versatile lets the player pick
  // one of Cleric/Druid/Wizard — fetch whichever lists could be in play here.
  const magicInitiateFixedList =
    featName === 'Magic Initiate'
      ? (/\(([^)]+)\)\s*$/.exec(featRaw)?.[1]?.trim() ?? undefined)
      : undefined;
  const miLists =
    featName === 'Magic Initiate'
      ? magicInitiateFixedList
        ? [magicInitiateFixedList]
        : []
      : hasVersatile
        ? (FEAT_CHOICES['Magic Initiate'].spellLists ?? [])
        : [];
  const magicInitiateSpells: Record<string, { cantrips: SpellOpt[]; level1: SpellOpt[] }> = {};
  await Promise.all(
    miLists.map(async (cls) => {
      const spells = await listSpells2024({ className: cls });
      magicInitiateSpells[cls] = {
        cantrips: spells
          .filter((s) => s.level === 0)
          .map((s) => ({ slug: s.slug, name: s.name })),
        level1: spells.filter((s) => s.level === 1).map((s) => ({ slug: s.slug, name: s.name })),
      };
    }),
  );
  let originFeatDesc = featRaw;
  if (featName) {
    try {
      const feat = (await srdFinders.findFeat(featName)) as Open5eFeat;
      originFeatDesc = feat.benefits.map((b) => b.desc).join(' ');
    } catch {
      /* keep the raw benefit text */
    }
  }

  return {
    skillCount: skill.count,
    skillOptions: classSkillOptions,
    classEquip,
    backgroundEquip,
    eligibleAbilities: eligible,
    classSavingThrows: classData.saving_throws,
    backgroundSkills,
    speciesTraits,
    lineageName,
    lineageOptions,
    lineageAbilityChoices,
    speciesSkillName: skillTrait?.name,
    speciesSkillOptions,
    originFeatName: featRaw || '—',
    originFeatDesc,
    originSkillCount: featName === 'Skilled' ? 3 : 0,
    originSkillOptions: [...SKILL_NAMES],
    versatileFeatOptions,
    magicInitiateFixedList,
    magicInitiateSpells,
  };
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
    speciesLineage: '',
    lineageSpellAbility: '',
    speciesSkillChoice: '',
    originSkillChoices: [],
    magicInitiateCantrips: [],
    magicInitiateLevel1Spell: '',
    magicInitiateAbility: '',
    featToolChoices: [],
    versatileFeat: '',
    versatileMagicList: '',
    versatileSkillChoices: [],
    fightingStyle: '',
  };
}

function firstBenefitDesc(background: Open5eBackground, type: string): string | undefined {
  return background.benefits.find((b) => b.type === type)?.desc;
}

/** A draft PC -> the headless choice shape `createParty` / `hydrateMember` consume. */
function draftToChoice(pc: DraftPC): PartyMemberChoice {
  return {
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
    speciesLineage: pc.speciesLineage || undefined,
    lineageSpellAbility: pc.lineageSpellAbility || undefined,
    speciesSkillChoice: pc.speciesSkillChoice || undefined,
    originSkillChoices: pc.originSkillChoices.length ? pc.originSkillChoices : undefined,
    magicInitiateCantrips: pc.magicInitiateCantrips.length ? pc.magicInitiateCantrips : undefined,
    magicInitiateLevel1Spell: pc.magicInitiateLevel1Spell || undefined,
    magicInitiateAbility: pc.magicInitiateAbility || undefined,
    featToolChoices: pc.featToolChoices.length ? pc.featToolChoices : undefined,
    versatileFeat: pc.versatileFeat || undefined,
    versatileMagicList: pc.versatileMagicList || undefined,
    versatileSkillChoices: pc.versatileSkillChoices.length ? pc.versatileSkillChoices : undefined,
    fightingStyle: (pc.fightingStyle || undefined) as PartyMemberChoice['fightingStyle'],
  };
}

/** Ability-score rerolls allowed per PC before the meta boon adds more. */
const BASE_REROLLS = 2;

export interface PartyWizardProps {
  runSeed: string;
  /** Extra rerolls per PC granted by the Auspicious Start meta boon. */
  bonusRerolls?: number;
  /** Back out of creation to the start screen. */
  onCancel: () => void;
  onComplete: (party: Party) => void;
}

export function PartyWizard({ runSeed, bonusRerolls = 0, onCancel, onComplete }: PartyWizardProps) {
  const maxRerolls = BASE_REROLLS + bonusRerolls;
  const { data: index, loading, error } = useSrdIndex();
  const narrow = useIsNarrow();
  const [drafts, setDrafts] = useState<DraftPC[]>(() => DEFAULT_PARTY.map(newDraft));
  const [contexts, setContexts] = useState<Record<number, DraftContext>>({});
  const [active, setActive] = useState(0);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [review, setReview] = useState<Party | null>(null);
  const [preview, setPreview] = useState<Character | null>(null);

  const patch = (i: number, p: Partial<DraftPC>) =>
    setDrafts((d) => d.map((pc, idx) => (idx === i ? { ...pc, ...p } : pc)));

  const draft = drafts[active];

  // Live preview: rebuild the active PC as a real Character whenever a build-relevant field
  // changes, so the sheet and inventory on the sides track configuration. Throws (and clears
  // the preview) until the PC is buildable -- scores rolled, skills picked, boost valid.
  const previewChoice = draftToChoice(draft);
  const previewKey = draft.scores
    ? JSON.stringify([{ ...previewChoice, name: '' }, draft.scores])
    : null;
  useEffect(() => {
    if (!draft.scores) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      hydrateMember(
        { ...previewChoice, name: previewChoice.name || 'Adventurer' },
        draft.scores!,
        srdFinders,
      )
        .then((c) => !cancelled && setPreview(c))
        .catch(() => !cancelled && setPreview(null));
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // previewKey folds in every field that affects the built sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  // Pre-resolve every PC's context on mount so the rail and the Descend gate can show real
  // readiness before the player has visited each tab.
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      drafts.map((d) =>
        resolveContext(d)
          .then((c) => c)
          .catch(() => null),
      ),
    ).then((resolved) => {
      if (cancelled) return;
      setContexts((prev) => {
        const next = { ...prev };
        resolved.forEach((c, i) => {
          if (c && !next[i]) next[i] = c;
        });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
    // Mount-only: later edits refresh the active PC's context through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-resolve the active PC's context when its class/species/background changes, and seed a
  // default ability boost if the current one is empty or now-ineligible.
  useEffect(() => {
    let cancelled = false;
    resolveContext(draft)
      .then((resolved) => {
        if (cancelled) return;
        const cur = drafts[active].asi;
        const curValid =
          Object.keys(cur).length > 0 &&
          (Object.keys(cur) as Ability[]).every((a) => resolved.eligibleAbilities.includes(a)) &&
          Object.values(cur).reduce((s, n) => s + (n ?? 0), 0) === 3;
        if (!curValid && resolved.eligibleAbilities.length >= 2) {
          patch(active, {
            asi: {
              [resolved.eligibleAbilities[0]]: 2,
              [resolved.eligibleAbilities[1]]: 1,
            },
          });
        }
        setContexts((c) => ({ ...c, [active]: resolved }));
      })
      .catch(() => {
        /* leave the context unset; the step shows a spinner */
      });
    return () => {
      cancelled = true;
    };
    // `drafts` is read only to seed the ability boost; re-running on every edit would be wrong.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, draft.className, draft.background, draft.species]);

  const ctx = contexts[active];

  // Downstream choices are cleared from the change handlers below (not a reactive effect), so
  // that switching the active PC never wipes a PC's own picks. Each dropdown clears only what
  // genuinely depends on it.
  const setClass = (className: string) =>
    patch(active, { className, skillProficiencies: [], scores: null, rerollCount: 0 });
  const CLEARED_FEAT_PICKS = {
    magicInitiateCantrips: [] as string[],
    magicInitiateLevel1Spell: '',
    magicInitiateAbility: '' as Ability | '',
    featToolChoices: [] as string[],
  };
  const setBackground = (background: string) =>
    patch(active, { background, asi: {}, originSkillChoices: [], ...CLEARED_FEAT_PICKS });
  const setSpecies = (species: string) =>
    patch(active, {
      species,
      speciesLineage: '',
      lineageSpellAbility: '',
      speciesSkillChoice: '',
      versatileFeat: '',
      versatileMagicList: '',
      versatileSkillChoices: [],
      ...CLEARED_FEAT_PICKS,
    });

  const rerollsLeft = maxRerolls - draft.rerollCount;
  const roll = () => {
    if (draft.scores && rerollsLeft <= 0) return;
    const next = draft.scores ? draft.rerollCount + 1 : 0;
    const rolled = rollAndAssignAbilityScores(runSeed, active, next, {
      name: draft.className,
      // Real saves feed the priority fallback for any class not in the hand-tuned table.
      saving_throws: ctx?.classSavingThrows ?? [],
    });
    patch(active, { scores: rolled.scores, rerollCount: next });
  };

  const toggleSkill = (skill: string) => {
    const has = draft.skillProficiencies.includes(skill);
    if (has) {
      patch(active, { skillProficiencies: draft.skillProficiencies.filter((s) => s !== skill) });
    } else if (ctx && draft.skillProficiencies.length < ctx.skillCount) {
      // A class pick supersedes the same skill picked via an origin feat (Skilled).
      patch(active, {
        skillProficiencies: [...draft.skillProficiencies, skill],
        originSkillChoices: draft.originSkillChoices.filter((s) => s !== skill),
      });
    }
  };

  /** Skills a PC already holds from class picks / background / species -- hidden from Skilled. */
  const skillsTaken = (): Set<string> =>
    new Set([
      ...draft.skillProficiencies,
      ...(ctx?.backgroundSkills ?? []),
      ...(draft.speciesSkillChoice ? [draft.speciesSkillChoice] : []),
    ]);

  /* -- Magic Initiate / Crafter+Musician sub-choice pickers (background feat OR Versatile) -- */

  /** Active spell list for this PC's Magic Initiate: fixed by the background feat, else the Versatile pick. */
  const magicInitiateList = (c: DraftContext | undefined): string =>
    c?.magicInitiateFixedList || draft.versatileMagicList || '';
  /** A background feat that is Crafter or Musician (its 3 tool picks are owed). */
  const backgroundToolFeat = (c: DraftContext | undefined): 'Crafter' | 'Musician' | null => {
    const bg = c?.originFeatName ?? '';
    if (bg.startsWith('Crafter')) return 'Crafter';
    if (bg.startsWith('Musician')) return 'Musician';
    return null;
  };

  const renderMagicInitiatePicker = (c: DraftContext) => {
    const list = magicInitiateList(c);
    if (!list) return <p style={S.dim}>Choose a spell list first.</p>;
    const menu = c.magicInitiateSpells[list];
    if (!menu) return null;
    return (
      <div style={{ marginTop: 6 }}>
        <span style={S.label}>Cantrips — pick 2 ({draft.magicInitiateCantrips.length}/2)</span>
        <div style={{ ...S.skillGrid, marginTop: 4 }}>
          {menu.cantrips.map((s) => {
            const on = draft.magicInitiateCantrips.includes(s.slug);
            return (
              <button
                key={s.slug}
                aria-pressed={on}
                onClick={() =>
                  patch(active, {
                    magicInitiateCantrips: on
                      ? draft.magicInitiateCantrips.filter((x) => x !== s.slug)
                      : draft.magicInitiateCantrips.length < 2
                        ? [...draft.magicInitiateCantrips, s.slug]
                        : draft.magicInitiateCantrips,
                  })
                }
                style={{ ...S.chip, ...(on ? S.chipOn : null) }}
              >
                {s.name}
              </button>
            );
          })}
        </div>
        <span style={{ ...S.label, marginTop: 6, display: 'block' }}>
          Level-1 spell{draft.magicInitiateLevel1Spell ? '' : ' — pick one'}
        </span>
        <div style={{ ...S.skillGrid, marginTop: 4 }}>
          {menu.level1.map((s) => {
            const on = draft.magicInitiateLevel1Spell === s.slug;
            return (
              <button
                key={s.slug}
                aria-pressed={on}
                onClick={() => patch(active, { magicInitiateLevel1Spell: on ? '' : s.slug })}
                style={{ ...S.chip, ...(on ? S.chipOn : null) }}
              >
                {s.name}
              </button>
            );
          })}
        </div>
        <span style={{ ...S.label, marginTop: 6, display: 'block' }}>Spellcasting ability</span>
        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
          {(['int', 'wis', 'cha'] as Ability[]).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={draft.magicInitiateAbility === a}
              onClick={() => patch(active, { magicInitiateAbility: a })}
              style={{ ...S.chip, ...(draft.magicInitiateAbility === a ? S.chipOn : null) }}
            >
              {ABILITY_LABEL[a]}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderToolPicker = (feat: 'Crafter' | 'Musician') => {
    const options = feat === 'Crafter' ? ARTISANS_TOOLS : MUSICAL_INSTRUMENTS;
    return (
      <div style={{ marginTop: 6 }}>
        <span style={S.label}>
          {feat === 'Crafter' ? "Artisan's Tools" : 'Musical Instruments'} — pick 3 (
          {draft.featToolChoices.length}/3)
        </span>
        <div style={{ ...S.skillGrid, marginTop: 4 }}>
          {options.map((tool) => {
            const on = draft.featToolChoices.includes(tool);
            return (
              <button
                key={tool}
                aria-pressed={on}
                onClick={() =>
                  patch(active, {
                    featToolChoices: on
                      ? draft.featToolChoices.filter((t) => t !== tool)
                      : draft.featToolChoices.length < 3
                        ? [...draft.featToolChoices, tool]
                        : draft.featToolChoices,
                  })
                }
                style={{ ...S.chip, ...(on ? S.chipOn : null) }}
              >
                {tool}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  // Party lookups and combat slots key on the (sanitized) PC name, so it must be non-empty and
  // unique across the four PCs.
  const cleanNames = drafts.map((pc) => sanitizeName(pc.name).toLowerCase());
  const nameIssue = (i: number): 'empty' | 'duplicate' | null => {
    const n = cleanNames[i];
    if (!n) return 'empty';
    if (cleanNames.filter((x) => x === n).length > 1) return 'duplicate';
    return null;
  };

  const asiTotal = Object.values(draft.asi).reduce((a, b) => a + (b ?? 0), 0);

  /** Every "choose" a sub-choice feat (background OR Versatile) still owes this PC is filled in. */
  const featPicksComplete = (pc: DraftPC, c: DraftContext): boolean => {
    const miActive =
      c.originFeatName.startsWith('Magic Initiate') || pc.versatileFeat === 'Magic Initiate';
    const miList = c.magicInitiateFixedList || pc.versatileMagicList;
    const miOk =
      !miActive ||
      (!!miList &&
        pc.magicInitiateCantrips.length === 2 &&
        new Set(pc.magicInitiateCantrips).size === 2 &&
        !!pc.magicInitiateLevel1Spell &&
        !!pc.magicInitiateAbility);
    const toolActive =
      /^(Crafter|Musician)/.test(c.originFeatName) ||
      pc.versatileFeat === 'Crafter' ||
      pc.versatileFeat === 'Musician';
    const toolsOk =
      !toolActive ||
      (pc.featToolChoices.length === 3 && new Set(pc.featToolChoices).size === 3);
    return miOk && toolsOk;
  };

  const pcValid = (pc: DraftPC, c: DraftContext | undefined, i: number): boolean =>
    !!c &&
    !!pc.scores &&
    pc.skillProficiencies.length === c.skillCount &&
    asiTotalOf(pc) === 3 &&
    nameIssue(i) === null &&
    (c.lineageOptions.length === 0 || !!pc.speciesLineage) &&
    (c.lineageAbilityChoices.length === 0 ||
      pc.speciesLineage === '' ||
      !!pc.lineageSpellAbility) &&
    (c.speciesSkillOptions.length === 0 || !!pc.speciesSkillChoice) &&
    (c.versatileFeatOptions.length === 0 || !!pc.versatileFeat) &&
    (pc.versatileFeat !== 'Skilled' || pc.versatileSkillChoices.length === 3) &&
    pc.originSkillChoices.length === c.originSkillCount &&
    featPicksComplete(pc, c);

  function asiTotalOf(pc: DraftPC) {
    return Object.values(pc.asi).reduce((a, b) => a + (b ?? 0), 0);
  }

  const allValid = drafts.every((pc, i) => pcValid(pc, contexts[i], i));

  // Build the party (for the review step); "Descend" then just hands the built party up.
  const buildAndReview = async () => {
    setBuilding(true);
    setBuildError(null);
    try {
      const choices = drafts.map(draftToChoice);
      const scores = drafts.map((pc) => pc.scores as AbilityScores);
      // Starting gold comes from each PC's chosen equipment option; no flat stipend.
      const party = await createParty(choices, scores, srdFinders);
      setReview(party);
    } catch (e) {
      setBuildError(String(e));
    } finally {
      setBuilding(false);
    }
  };

  if (loading) return <WizardStatus>Consulting the tome…</WizardStatus>;
  if (error || !index)
    return (
      <WizardStatus tone="var(--oxblood-lit)">
        {error || 'The tome could not be read.'}
      </WizardStatus>
    );

  const classNames = index.classes.map((c) => c.name);
  const speciesNames = index.species.map((s) => s.name);
  const backgroundNames = index.backgrounds.map((b) => b.name);
  const armorNames = index.armor.map((a) => a.name);

  if (review) {
    return (
      <PartyReview
        party={review}
        seed={runSeed}
        onEdit={() => setReview(null)}
        onDescend={() => onComplete(review)}
      />
    );
  }

  return (
    <div className="gt-screen">
      <header className="gt-topbar gt-gutter">
        <span className="gt-wordmark">
          <button onClick={onCancel} style={S.backBtn} title="Back to start">
            ‹
          </button>
          <Crest size={30} rays={false} style={{ color: 'var(--oxblood-lit)' }} />
          Assemble your party
        </span>
        <span style={S.readyPill}>
          <span style={{ color: 'var(--ash)' }}>seed {runSeed} · </span>
          {drafts.filter((pc, i) => pcValid(pc, contexts[i], i)).length}/4 ready
        </span>
      </header>

      <div
        className="gt-gutter gt-scroll"
        style={{ ...S.layout, ...(narrow ? S.layoutNarrow : null) }}
      >
        <aside style={{ ...S.leftCol, ...(narrow ? S.leftColNarrow : null) }}>
          <div style={{ ...S.rail, ...(narrow ? S.railNarrow : null) }}>
            {drafts.map((pc, i) => {
              const ok = pcValid(pc, contexts[i], i);
              return (
                <button
                  key={i}
                  onClick={() => setActive(i)}
                  style={{
                    ...S.tab,
                    ...(i === active ? S.tabActive : null),
                    borderColor: ok ? 'var(--accent-green)' : 'var(--line-lit)',
                  }}
                >
                  <span
                    style={{
                      ...S.tabSigil,
                      color: i === active ? 'var(--brass-lit)' : 'var(--bone-dim)',
                    }}
                  >
                    <Sigil cls={pc.className} size={28} />
                  </span>
                  <span style={S.tabText}>
                    {pc.name || `PC ${i + 1}`}
                    <span style={S.tabSub}>
                      {pc.species} {pc.className}
                    </span>
                  </span>
                  {ok && <span className="gt-lozenge" style={{ color: 'var(--accent-green)' }} />}
                </button>
              );
            })}
          </div>

          <InventoryPanel c={preview} />
        </aside>

        <div style={S.panelCol}>
          <div style={S.panelHead}>
            <span style={S.panelSigil}>
              <Sigil cls={draft.className} size={44} />
            </span>
            <div>
              <h2 style={S.panelTitle}>{draft.name || `PC ${active + 1}`}</h2>
              <span style={S.panelSub}>
                {draft.species} {draft.className} · {draft.background}
              </span>
            </div>
          </div>

          <div style={S.panel}>
            <label style={S.field}>
              <span style={S.label}>Name</span>
              <input
                value={draft.name}
                onChange={(e) => patch(active, { name: e.target.value })}
                style={{
                  ...S.input,
                  borderColor: nameIssue(active) ? 'var(--accent-red)' : 'var(--line-lit)',
                }}
                maxLength={20}
              />
              {nameIssue(active) && (
                <span style={{ ...S.dim, color: 'var(--accent-red)' }}>
                  {nameIssue(active) === 'empty'
                    ? 'Give this adventurer a name.'
                    : 'Each adventurer needs a distinct name.'}
                </span>
              )}
            </label>

            <div style={S.row3}>
              <Select
                label="Class"
                value={draft.className}
                options={classNames}
                onChange={setClass}
              />
              <Select
                label="Species"
                value={draft.species}
                options={speciesNames}
                onChange={setSpecies}
              />
              <Select
                label="Background"
                value={draft.background}
                options={backgroundNames}
                onChange={setBackground}
              />
            </div>

            {ctx && (
              <section style={S.section}>
                <h3 style={S.h3}>
                  {draft.species} traits <span style={S.dim}>({ctx.speciesTraits.length})</span>
                </h3>
                <ul style={S.traitList}>
                  {ctx.speciesTraits.map((t) => (
                    <li key={t.name} style={S.traitItem}>
                      <span style={S.traitName}>{t.name}</span>
                      <span style={S.traitDesc}>{t.desc}</span>
                    </li>
                  ))}
                </ul>

                {ctx.lineageOptions.length > 0 && (
                  <div style={{ ...S.row3, marginTop: 'var(--space-md)' }}>
                    <Select
                      label={ctx.lineageName ?? 'Lineage'}
                      value={draft.speciesLineage}
                      options={['', ...ctx.lineageOptions]}
                      onChange={(v) => patch(active, { speciesLineage: v })}
                    />
                    {ctx.lineageAbilityChoices.length > 0 && draft.speciesLineage !== '' && (
                      <div style={S.field}>
                        <span style={S.label}>Lineage spellcasting ability</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {ctx.lineageAbilityChoices.map((a) => (
                            <button
                              key={a}
                              type="button"
                              aria-pressed={draft.lineageSpellAbility === a}
                              onClick={() => patch(active, { lineageSpellAbility: a })}
                              style={{
                                ...S.chip,
                                ...(draft.lineageSpellAbility === a ? S.chipOn : null),
                              }}
                            >
                              {ABILITY_LABEL[a]}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {ctx.speciesSkillOptions.length > 0 && (
                  <div style={{ marginTop: 'var(--space-md)' }}>
                    <span style={S.label}>
                      {ctx.speciesSkillName ?? 'Species skill'} — pick one
                    </span>
                    <div style={{ ...S.skillGrid, marginTop: 4 }}>
                      {ctx.speciesSkillOptions.map((skill) => (
                        <button
                          key={skill}
                          aria-pressed={draft.speciesSkillChoice === skill}
                          onClick={() => patch(active, { speciesSkillChoice: skill })}
                          style={{
                            ...S.chip,
                            ...(draft.speciesSkillChoice === skill ? S.chipOn : null),
                          }}
                        >
                          {skill}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {ctx.versatileFeatOptions.length > 0 && (
                  <div style={{ ...S.field, marginTop: 'var(--space-md)' }}>
                    <span style={S.label}>Versatile — extra Origin feat</span>
                    <select
                      value={draft.versatileFeat}
                      onChange={(e) =>
                        patch(active, {
                          versatileFeat: e.target.value,
                          versatileMagicList: '',
                          versatileSkillChoices: [],
                        })
                      }
                      style={S.input}
                    >
                      <option value="">— choose —</option>
                      {ctx.versatileFeatOptions.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>

                    {draft.versatileFeat === 'Magic Initiate' && (
                      <>
                        <select
                          value={draft.versatileMagicList}
                          onChange={(e) =>
                            patch(active, {
                              versatileMagicList: e.target.value,
                              magicInitiateCantrips: [],
                              magicInitiateLevel1Spell: '',
                            })
                          }
                          style={{ ...S.input, marginTop: 4 }}
                        >
                          <option value="">— spell list —</option>
                          {(FEAT_CHOICES['Magic Initiate'].spellLists ?? []).map((l) => (
                            <option key={l} value={l}>
                              {l}
                            </option>
                          ))}
                        </select>
                        {renderMagicInitiatePicker(ctx)}
                      </>
                    )}

                    {(draft.versatileFeat === 'Crafter' ||
                      draft.versatileFeat === 'Musician') &&
                      renderToolPicker(draft.versatileFeat)}

                    {draft.versatileFeat === 'Skilled' && (
                      <div style={{ marginTop: 6 }}>
                        <span style={S.label}>Pick 3 ({draft.versatileSkillChoices.length}/3)</span>
                        <div style={{ ...S.skillGrid, marginTop: 4 }}>
                          {[...SKILL_NAMES].map((skill) => {
                            const on = draft.versatileSkillChoices.includes(skill);
                            return (
                              <button
                                key={skill}
                                aria-pressed={on}
                                onClick={() =>
                                  patch(active, {
                                    versatileSkillChoices: on
                                      ? draft.versatileSkillChoices.filter((s) => s !== skill)
                                      : draft.versatileSkillChoices.length < 3
                                        ? [...draft.versatileSkillChoices, skill]
                                        : draft.versatileSkillChoices,
                                  })
                                }
                                style={{ ...S.chip, ...(on ? S.chipOn : null) }}
                              >
                                {skill}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {ctx && (
              <section style={S.section}>
                <h3 style={S.h3}>
                  Origin feat <span style={S.dim}>· {draft.background}</span>
                </h3>
                <p style={S.traitName}>{ctx.originFeatName}</p>
                <p style={S.traitDesc}>{ctx.originFeatDesc}</p>
                {ctx.originFeatName.startsWith('Magic Initiate') && renderMagicInitiatePicker(ctx)}
                {backgroundToolFeat(ctx) && renderToolPicker(backgroundToolFeat(ctx)!)}
                {ctx.originSkillCount > 0 && (
                  <div style={{ marginTop: 'var(--space-sm)' }}>
                    <span style={S.label}>
                      Skilled — pick {ctx.originSkillCount} ({draft.originSkillChoices.length}/
                      {ctx.originSkillCount})
                    </span>
                    <div style={{ ...S.skillGrid, marginTop: 4 }}>
                      {ctx.originSkillOptions
                        .filter((skill) => !skillsTaken().has(skill))
                        .map((skill) => {
                          const on = draft.originSkillChoices.includes(skill);
                          return (
                            <button
                              key={skill}
                              aria-pressed={on}
                              onClick={() => {
                                if (on) {
                                  patch(active, {
                                    originSkillChoices: draft.originSkillChoices.filter(
                                      (s) => s !== skill,
                                    ),
                                  });
                                } else if (draft.originSkillChoices.length < ctx.originSkillCount) {
                                  patch(active, {
                                    originSkillChoices: [...draft.originSkillChoices, skill],
                                  });
                                }
                              }}
                              style={{ ...S.chip, ...(on ? S.chipOn : null) }}
                            >
                              {skill}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}
              </section>
            )}

            <section style={S.section}>
              <div style={S.sectionHead}>
                <h3 style={S.h3}>Ability scores</h3>
                <button
                  style={{ ...S.btn, opacity: draft.scores && rerollsLeft <= 0 ? 0.4 : 1 }}
                  onClick={roll}
                  disabled={!!draft.scores && rerollsLeft <= 0}
                >
                  {!draft.scores
                    ? 'Roll 4d6 drop lowest'
                    : rerollsLeft > 0
                      ? `Reroll (${rerollsLeft} left)`
                      : 'No rerolls left'}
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
                <p style={S.dim}>
                  Roll to assign your array (highest values go to your class's key stats).
                </p>
              )}
            </section>

            {!ctx ? (
              <p style={S.dim}>Resolving class & background…</p>
            ) : (
              <>
                <section style={S.section}>
                  <h3 style={S.h3}>
                    Background ability boost{' '}
                    <span style={S.dim}>(+3 total: one +2/one +1, or three +1s)</span>
                  </h3>
                  <AsiPicker
                    eligible={ctx.eligibleAbilities}
                    value={draft.asi}
                    onChange={(asi) => patch(active, { asi })}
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
                  {ctx.backgroundSkills.length > 0 && (
                    <p style={{ ...S.dim, marginBottom: 'var(--space-sm)' }}>
                      {draft.background} already grants {ctx.backgroundSkills.join(' & ')}.
                    </p>
                  )}
                  <div style={S.skillGrid}>
                    {ctx.skillOptions.map((skill) => {
                      const on = draft.skillProficiencies.includes(skill);
                      return (
                        <button
                          key={skill}
                          aria-pressed={on}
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
                      options={ctx.classEquip}
                      value={draft.classEquipmentChoice}
                      onChange={(v) => patch(active, { classEquipmentChoice: v })}
                    />
                    <LetterPick
                      label="Background equipment"
                      options={ctx.backgroundEquip}
                      value={draft.backgroundEquipmentChoice}
                      onChange={(v) => patch(active, { backgroundEquipmentChoice: v })}
                    />
                    <Select
                      label="Armor (optional)"
                      value={draft.armor}
                      options={['', ...armorNames]}
                      onChange={(v) => patch(active, { armor: v })}
                    />
                    {['Fighter', 'Paladin', 'Ranger'].includes(draft.className) && (
                      <Select
                        label="Fighting Style (optional)"
                        value={draft.fightingStyle}
                        options={['', 'defense', 'dueling', 'archery', 'great-weapon', 'protection']}
                        onChange={(v) =>
                          patch(active, { fightingStyle: v as DraftPC['fightingStyle'] })
                        }
                      />
                    )}
                    {SUBCLASS_BY_CLASS[draft.className] && (
                      <span style={{ ...S.dim, fontSize: '0.76rem', lineHeight: 1.4 }}>
                        Subclass: {SUBCLASS_BY_CLASS[draft.className]} — unlocks at level 3
                      </span>
                    )}
                  </div>
                  <div style={S.field}>
                    <span style={S.label}>Off-hand</span>
                    <button
                      type="button"
                      aria-pressed={draft.shield}
                      onClick={() => patch(active, { shield: !draft.shield })}
                      style={{
                        ...S.chip,
                        ...(draft.shield ? S.chipOn : null),
                        alignSelf: 'flex-start',
                      }}
                    >
                      {draft.shield ? '✦ Shield' : 'Carry a shield'}
                    </button>
                  </div>
                </section>
              </>
            )}
          </div>

          {buildError && (
            <p style={{ color: 'var(--accent-red)', marginTop: 'var(--space-md)' }}>{buildError}</p>
          )}

          <div style={S.footer}>
            <span style={S.dim}>
              {drafts.filter((pc, i) => pcValid(pc, contexts[i], i)).length}/4 ready
            </span>
            <button
              style={{ ...S.btnPrimary, opacity: allValid && !building ? 1 : 0.5 }}
              disabled={!allValid || building}
              onClick={buildAndReview}
            >
              {building ? 'Assembling…' : 'Review party'}
            </button>
          </div>
        </div>

        <aside style={{ ...S.sheetAside, ...(narrow ? S.sheetAsideNarrow : null) }}>
          <h3 style={{ ...S.h3, margin: 0 }}>Compiled sheet</h3>
          {preview ? (
            <ReviewCard c={preview} />
          ) : (
            <div style={S.reviewCard}>
              <p style={S.dim}>
                {draft.scores
                  ? 'Finish this adventurer — pick skills and any required choices — to see the built sheet.'
                  : 'Roll ability scores to preview the built sheet.'}
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function fmtMod(m: number): string {
  return m >= 0 ? `+${m}` : `${m}`;
}

/** Final check before committing: the four built sheets, headline numbers only. */
function PartyReview({
  party,
  seed,
  onEdit,
  onDescend,
}: {
  party: Party;
  seed: string;
  onEdit: () => void;
  onDescend: () => void;
}) {
  return (
    <div className="gt-screen">
      <header className="gt-topbar gt-gutter">
        <span className="gt-wordmark">
          <Crest size={30} rays={false} style={{ color: 'var(--oxblood-lit)' }} />
          Review your party
        </span>
        <span style={S.readyPill}>
          <span style={{ color: 'var(--ash)' }}>seed {seed} · </span>
          {party.gold} gp
        </span>
      </header>

      <div className="gt-gutter gt-scroll" style={{ paddingBlock: 'var(--space-xl)' }}>
        <div style={S.reviewGrid}>
          {party.members.map((m) => (
            <ReviewCard key={m.name} c={m} />
          ))}
        </div>

        <div style={{ ...S.footer, marginTop: 'var(--space-xl)' }}>
          <button style={S.btn} onClick={onEdit}>
            ‹ Keep editing
          </button>
          <button style={S.btnPrimary} onClick={onDescend}>
            Descend
          </button>
        </div>
      </div>
    </div>
  );
}

/** Left-column panel: the live preview PC's starting gear and coins. */
function InventoryPanel({ c }: { c: Character | null }) {
  const items = c?.inventory ?? [];
  return (
    <div style={S.invPanel}>
      <span style={S.label}>Starting gear</span>
      {!c ? (
        <span style={S.dim}>—</span>
      ) : items.length === 0 ? (
        <span style={S.dim}>Nothing carried.</span>
      ) : (
        items.map((it, i) => (
          <span key={`${it.name}-${i}`} style={S.invItem}>
            <span>{it.name}</span>
            {it.equipped && <span style={{ color: 'var(--brass-lit)' }}>equipped</span>}
          </span>
        ))
      )}
      {c && (
        <span style={{ ...S.invItem, borderTop: '1px solid var(--line-lit)', paddingTop: 4 }}>
          <span>Coins</span>
          <span style={{ color: 'var(--brass-lit)' }}>{c.gold} gp</span>
        </span>
      )}
    </div>
  );
}

function ReviewCard({ c }: { c: Character }) {
  const abilities = Object.keys(ABILITY_LABEL) as Ability[];
  const saves = new Set(c.savingThrowProficiencies ?? []);
  const skills = (c.proficiencies ?? []).filter((p) =>
    (SKILL_NAMES as readonly string[]).includes(p),
  );
  const isCaster = (c.spellSlotsMax ?? []).some((n) => n > 0) || (c.cantripsKnown ?? []).length > 0;
  return (
    <div style={S.reviewCard}>
      <div style={S.panelHead}>
        <span style={S.panelSigil}>
          <Sigil cls={c.characterClass ?? ''} size={40} />
        </span>
        <div>
          <h3 style={{ ...S.panelTitle, fontSize: '1.3rem' }}>{c.name}</h3>
          <span style={S.panelSub}>
            {c.race} {c.characterClass} · {c.background}
          </span>
        </div>
      </div>

      <div style={S.reviewStatRow}>
        <span>
          HP <b style={{ color: 'var(--brass-lit)' }}>{c.maxHP}</b>
        </span>
        <span>
          AC <b style={{ color: 'var(--brass-lit)' }}>{c.effectiveAC()}</b>
        </span>
        <span>
          Speed <b style={{ color: 'var(--brass-lit)' }}>{c.speed}</b>
        </span>
        <span>
          PB <b style={{ color: 'var(--brass-lit)' }}>+{c.proficiencyBonus}</b>
        </span>
      </div>

      <div style={S.reviewScores}>
        {abilities.map((a) => (
          <div key={a} style={S.scoreCell}>
            <span style={S.scoreLabel}>
              {ABILITY_LABEL[a]}
              {saves.has(a) && <span style={{ color: 'var(--accent-green)' }}> ◆</span>}
            </span>
            <span style={S.scoreVal}>{c.abilityScores[a]}</span>
            <span style={S.scoreMod}>{fmtMod(c.abilityModifier(a))}</span>
          </div>
        ))}
      </div>

      <p style={S.reviewLine}>
        <span style={S.reviewKey}>Skills</span> {skills.join(', ') || '—'}
      </p>
      {(c.feats ?? []).length > 0 && (
        <p style={S.reviewLine}>
          <span style={S.reviewKey}>Feats</span> {(c.feats ?? []).join(', ')}
        </p>
      )}
      {isCaster && (
        <p style={S.reviewLine}>
          <span style={S.reviewKey}>Spells</span> {(c.cantripsKnown ?? []).length} cantrips,{' '}
          {(c.spellsPrepared ?? []).length} prepared, slots [
          {(c.spellSlotsMax ?? []).slice(1).join('/')}]
        </p>
      )}
    </div>
  );
}

/** Full-screen crest + message, shared by the SRD loading and error states. */
function WizardStatus({ children, tone }: { children: React.ReactNode; tone?: string }) {
  return (
    <div
      className="gt-screen gt-screen--scroll"
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        gap: 'var(--space-lg)',
        textAlign: 'center',
        padding: 'var(--space-xl)',
      }}
    >
      <Crest size={120} style={{ color: 'var(--bone)' }} />
      <p
        className="gt-eyebrow"
        style={{ color: tone ?? 'var(--bone-dim)', fontSize: '0.8rem', maxWidth: '32ch' }}
      >
        {children}
      </p>
    </div>
  );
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
  options,
  value,
  onChange,
}: {
  label: string;
  /** letter -> the option's full contents, shown as a preview under the buttons. */
  options: Record<string, string>;
  value: string;
  onChange: (v: string) => void;
}) {
  const letters = Object.keys(options);
  return (
    <div style={S.field}>
      <span style={S.label}>{label}</span>
      <div style={{ display: 'flex', gap: 6 }}>
        {letters.map((l) => (
          <button
            key={l}
            aria-pressed={value === l}
            onClick={() => onChange(l)}
            style={{ ...S.chip, ...(value === l ? S.chipOn : null) }}
          >
            {l}
          </button>
        ))}
      </div>
      {options[value] && (
        <span style={{ ...S.dim, fontSize: '0.76rem', lineHeight: 1.4 }}>{options[value]}</span>
      )}
    </div>
  );
}

type Asi = Partial<Record<Ability, number>>;

function AsiRow({
  eligible,
  weight,
  picked,
  onPick,
}: {
  eligible: Ability[];
  weight: string;
  picked: Ability;
  onPick: (v: Ability) => void;
}) {
  return (
    <div style={S.asiRow}>
      <span style={S.asiWeight}>{weight}</span>
      <div style={S.skillGrid}>
        {eligible.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={picked === v}
            onClick={() => onPick(v)}
            style={{ ...S.chip, ...(picked === v ? S.chipOn : null) }}
          >
            {ABILITY_LABEL[v]}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Controlled +3 ability-boost picker. Its whole state is `value` -- no internal state to drift
 * out of sync when the parent swaps PCs. In "+2 / +1" mode the two rows can never land on the
 * same ability: picking one bumps the other to a still-free choice.
 */
function AsiPicker({
  eligible,
  value,
  onChange,
}: {
  eligible: Ability[];
  value: Asi;
  onChange: (asi: Asi) => void;
}) {
  const entries = Object.entries(value) as [Ability, number][];
  const mode: '2-1' | '1-1-1' = entries.length >= 3 ? '1-1-1' : '2-1';
  const two = entries.find(([, n]) => n === 2)?.[0] ?? eligible[0];
  const one = entries.find(([, n]) => n === 1)?.[0] ?? eligible[1] ?? eligible[0];
  const free = (avoid: Ability) => eligible.find((e) => e !== avoid) ?? avoid;

  const setMode = (m: '2-1' | '1-1-1') => {
    if (m === '1-1-1') {
      const next: Asi = {};
      for (const a of eligible.slice(0, 3)) next[a] = 1;
      onChange(next);
    } else {
      onChange({ [two]: 2, [two === one ? free(two) : one]: 1 });
    }
  };
  const pickTwo = (a: Ability) => onChange({ [a]: 2, [one === a ? free(a) : one]: 1 });
  const pickOne = (a: Ability) => onChange({ [two === a ? free(a) : two]: 2, [a]: 1 });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)' }}>
      <div style={S.asiRow}>
        <span style={S.asiWeight}>Split</span>
        <div style={{ display: 'flex', gap: 6 }}>
          {(['2-1', '1-1-1'] as const).map((mo) => (
            <button
              key={mo}
              type="button"
              aria-pressed={mode === mo}
              onClick={() => setMode(mo)}
              style={{ ...S.chip, ...(mode === mo ? S.chipOn : null) }}
            >
              {mo === '2-1' ? '+2 / +1' : '+1 / +1 / +1'}
            </button>
          ))}
        </div>
      </div>

      {mode === '2-1' ? (
        <>
          <AsiRow eligible={eligible} weight="+2" picked={two} onPick={pickTwo} />
          <AsiRow eligible={eligible} weight="+1" picked={one} onPick={pickOne} />
        </>
      ) : (
        <span style={S.dim}>
          +1 to{' '}
          {eligible
            .slice(0, 3)
            .map((a) => ABILITY_LABEL[a])
            .join(', ')}
        </span>
      )}

      {entries.length > 0 && (
        <span style={S.dim}>{entries.map(([k, v]) => `${ABILITY_LABEL[k]} +${v}`).join(', ')}</span>
      )}
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  pad: { paddingBlock: 'var(--space-xl)' },
  readyPill: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.75rem',
    color: 'var(--brass-lit)',
    letterSpacing: '0.08em',
  },
  h3: {
    fontSize: '0.95rem',
    letterSpacing: '0.12em',
    margin: '0 0 var(--space-sm)',
    color: 'var(--brass-lit)',
  },
  layout: {
    display: 'grid',
    gridTemplateColumns: 'minmax(190px, 240px) minmax(0, 1fr) minmax(250px, 340px)',
    gap: 'clamp(1rem, 2.5vw, 2rem)',
    paddingBlock: 'var(--space-xl)',
    alignItems: 'start',
  },
  layoutNarrow: { gridTemplateColumns: '1fr', gap: 'var(--space-md)' },
  leftCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-md)',
    position: 'sticky',
    top: 'var(--space-md)',
  },
  leftColNarrow: { position: 'static' },
  rail: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
    borderBottom: '1px solid var(--line-lit)',
  },
  railNarrow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderBottom: 'none',
    gap: 4,
  },
  sheetAside: {
    position: 'sticky',
    top: 'var(--space-md)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
  },
  sheetAsideNarrow: { position: 'static' },
  invPanel: {
    background: 'var(--slab)',
    border: '1px solid var(--line-lit)',
    padding: 'var(--space-md)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  invItem: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.75rem',
    color: 'var(--bone-dim)',
    display: 'flex',
    justifyContent: 'space-between',
    gap: 8,
  },
  tab: {
    padding: '0.7rem 0.9rem',
    background: 'var(--slab)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--line-lit)',
    borderBottomWidth: 0,
    color: 'var(--bone)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    textAlign: 'left',
  },
  tabActive: { background: 'var(--slab-2)', boxShadow: 'inset 3px 0 0 var(--brass)' },
  tabSigil: { display: 'grid', placeItems: 'center', width: 30, flex: 'none' },
  tabText: { display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 },
  tabSub: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.68rem',
    letterSpacing: '0.02em',
    textTransform: 'none',
    color: 'var(--ash)',
  },
  panelCol: { display: 'flex', flexDirection: 'column', gap: 'var(--space-md)', minWidth: 0 },
  panelHead: { display: 'flex', alignItems: 'center', gap: '0.9rem' },
  panelSigil: {
    display: 'grid',
    placeItems: 'center',
    width: 56,
    height: 56,
    color: 'var(--brass-lit)',
    border: '1px solid var(--line-lit)',
    background: 'var(--pitch)',
    flex: 'none',
  },
  panelTitle: {
    fontFamily: 'var(--font-display)',
    fontWeight: 700,
    fontSize: 'clamp(1.4rem, 3vw, 2rem)',
    letterSpacing: '0.08em',
    color: 'var(--bone)',
    margin: 0,
    textShadow: '3px 3px 0 var(--oxblood)',
  },
  panelSub: {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.72rem',
    color: 'var(--bone-dim)',
    letterSpacing: '0.04em',
  },
  panel: {
    background: 'var(--slab)',
    border: '2px solid var(--line-lit)',
    boxShadow: 'inset 0 0 0 1px var(--line)',
    padding: 'var(--space-lg)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-lg)',
  },
  section: { borderTop: '1px solid var(--line-lit)', paddingTop: 'var(--space-md)' },
  sectionHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  field: { display: 'flex', flexDirection: 'column', gap: 4, flex: 1 },
  label: {
    fontFamily: 'var(--font-display)',
    fontSize: '0.7rem',
    fontWeight: 600,
    letterSpacing: '0.16em',
    textTransform: 'uppercase',
    color: 'var(--ash)',
  },
  input: {
    background: 'var(--pitch)',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone)',
    padding: '0.45rem 0.6rem',
    fontFamily: 'var(--font-body)',
    fontSize: '0.9rem',
  },
  row3: { display: 'flex', gap: 'var(--space-md)', flexWrap: 'wrap' },
  scores: { display: 'flex', gap: 'var(--space-sm)', flexWrap: 'wrap' },
  scoreCell: {
    background: 'var(--pitch)',
    border: '1px solid var(--line)',
    borderTop: '3px solid var(--line-lit)',
    padding: 'var(--space-sm)',
    textAlign: 'center',
    minWidth: 68,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  scoreLabel: {
    fontFamily: 'var(--font-display)',
    fontSize: '0.7rem',
    fontWeight: 600,
    letterSpacing: '0.1em',
    color: 'var(--ash)',
  },
  scoreVal: {
    fontFamily: 'var(--font-mono)',
    fontWeight: 700,
    fontSize: '1.5rem',
    color: 'var(--brass-lit)',
  },
  scoreMod: { fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--bone-dim)' },
  skillGrid: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  asiRow: { display: 'flex', alignItems: 'center', gap: '0.7rem', flexWrap: 'wrap' },
  asiWeight: {
    width: 42,
    flex: 'none',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.8rem',
    fontWeight: 700,
    color: 'var(--brass-lit)',
    textAlign: 'right',
  },
  chip: {
    background: 'var(--pitch)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--line-lit)',
    color: 'var(--bone-dim)',
    padding: '0.3rem 0.7rem',
    cursor: 'pointer',
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    fontSize: '0.74rem',
  },
  chipOn: { background: 'var(--oxblood)', color: 'var(--bone)', borderColor: 'var(--oxblood)' },
  checkRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    marginTop: 'var(--space-sm)',
    color: 'var(--bone-dim)',
    fontSize: '0.9rem',
  },
  btn: {
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone)',
    padding: '0.45rem 0.9rem',
  },
  btnPrimary: {
    background: 'var(--oxblood)',
    border: '1px solid var(--oxblood)',
    color: 'var(--bone)',
    padding: '0.7rem 1.8rem',
    fontSize: '1rem',
  },
  footer: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 'var(--space-lg)',
  },
  dim: { color: 'var(--ash)', fontSize: '0.82rem' },
  traitList: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
  },
  traitItem: { display: 'flex', flexDirection: 'column', gap: 2 },
  traitName: {
    fontFamily: 'var(--font-display)',
    fontWeight: 600,
    fontSize: '0.82rem',
    letterSpacing: '0.06em',
    color: 'var(--brass-lit)',
    margin: 0,
  },
  traitDesc: {
    fontSize: '0.8rem',
    color: 'var(--bone-dim)',
    lineHeight: 1.45,
    margin: 0,
    whiteSpace: 'pre-line',
  },
  backBtn: {
    background: 'transparent',
    border: '1px solid var(--line-lit)',
    color: 'var(--bone-dim)',
    width: 26,
    height: 26,
    lineHeight: '22px',
    padding: 0,
    marginRight: 6,
    fontSize: '1.1rem',
    cursor: 'pointer',
  },
  reviewGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    gap: 'var(--space-lg)',
  },
  reviewCard: {
    background: 'var(--slab)',
    border: '2px solid var(--line-lit)',
    boxShadow: 'inset 0 0 0 1px var(--line)',
    padding: 'var(--space-lg)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-sm)',
  },
  reviewStatRow: {
    display: 'flex',
    gap: 'var(--space-md)',
    flexWrap: 'wrap',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.82rem',
    color: 'var(--bone-dim)',
    borderTop: '1px solid var(--line-lit)',
    paddingTop: 'var(--space-sm)',
  },
  reviewScores: { display: 'flex', gap: 4, flexWrap: 'wrap' },
  reviewLine: {
    fontSize: '0.8rem',
    color: 'var(--bone-dim)',
    lineHeight: 1.4,
    margin: 0,
  },
  reviewKey: {
    fontFamily: 'var(--font-display)',
    fontSize: '0.68rem',
    fontWeight: 600,
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    color: 'var(--ash)',
    marginRight: 6,
  },
};
