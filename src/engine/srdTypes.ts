/**
 * Shapes of the Open5e 2024 SRD records that characterBuilder consumes, promoted from
 * dnd_mcp/src/characterBuilder.ts's private interfaces so the data layer can type its fetch
 * results. Only the fields the builder reads are modelled; records carry more.
 */

export interface Open5eFeature {
  name: string;
  feature_type: string;
  desc: string;
  gained_at: Array<{ level: number }>;
  /** Present on feature_type: "CLASS_TABLE_DATA" entries: a level -> value table. */
  data_for_class_table?: Array<{ level: number; column_value: string }>;
}

export interface Open5eClass {
  name: string;
  hit_dice: string;
  saving_throws: Array<{ name: string }>;
  features: Open5eFeature[];
}

export interface Open5eSubclass {
  name: string;
  subclass_of: { name: string };
  features: Open5eFeature[];
}

export interface Open5eSpecies {
  name: string;
  traits: Array<{ name: string; desc: string; type?: string | null; order?: number }>;
}

export interface Open5eBackground {
  name: string;
  benefits: Array<{ name: string; desc: string; type: string }>;
}

export interface Open5eArmor {
  name: string;
  ac_display: string;
}

export interface Open5eFeat {
  name: string;
  benefits: { desc: string }[];
}

/**
 * The set of async SRD lookups characterBuilder needs. The data layer (src/data/srdFinders.ts)
 * satisfies this shape from the bundled JSON; keeping it as an injected parameter lets
 * characterBuilder stay in the engine layer with no dependency on the loader.
 */
export interface SrdFinders {
  findClass(name: string): Promise<Open5eClass>;
  findSubclass(name: string): Promise<Open5eSubclass>;
  findSpecies(name: string): Promise<Open5eSpecies>;
  findBackground(name: string): Promise<Open5eBackground>;
  findFeat(name: string): Promise<Open5eFeat>;
  findArmor(name: string): Promise<Open5eArmor>;
}
