/**
 * Skin tones a hero can have, kept apart from the 3D figure so party creation can offer them
 * without loading three.js.
 *
 * @module ui/inventory/complexion
 */

export interface Tone {
  skin: string;
  /** Hair that goes with it; without one, the species' own. */
  hair?: string;
  /** Hair grows in coils, or is worn in locs, and the face is sculpted to match. */
  coiled?: boolean;
}

export const TONES: Record<string, Tone> = {
  Fair: { skin: '#e6bb9a' },
  Tan: { skin: '#c98d63' },
  Olive: { skin: '#a8794c', hair: '#2a1c15' },
  Brown: { skin: '#85532f', hair: '#1d1310', coiled: true },
  Umber: { skin: '#5e3720', hair: '#17100e', coiled: true },
  Ebony: { skin: '#3f2417', hair: '#120d0c', coiled: true },
};

/** Species whose skin comes in these tones. The rest are green, grey, red or scaled. */
export const hasTones = (species: string) =>
  ['Human', 'Dwarf', 'Elf', 'Gnome', 'Halfling'].includes(species);
