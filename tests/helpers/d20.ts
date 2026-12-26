import type { CheckResultView } from '../../src/game/rooms/skillCheck';

/** A check that comes up `natural`. */
export const die =
  (natural: number, mod = 3, dc = 12) =>
  (): CheckResultView => ({
    who: '',
    ability: 'dex',
    proficient: false,
    dc,
    roll: {
      rolls: [natural],
      chosen: natural,
      modifier: mod,
      total: natural + mod,
      mode: 'normal',
      isCriticalHit: natural === 20,
      isCriticalMiss: natural === 1,
    },
    success: natural + mod >= dc,
  });
