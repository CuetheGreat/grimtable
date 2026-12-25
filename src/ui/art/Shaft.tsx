/**
 * The descent, drawn: a cross-section of the dungeon with one stratum per floor and a lantern on a
 * rope hanging at `floor`. {@link Shaft} is the full-bleed scene behind the start and end screens;
 * {@link DepthGauge} is the same idea as a slim in-run readout.
 *
 * @module ui/art/Shaft
 */

import type { CSSProperties, ReactNode } from 'react';
import { depthHue } from './depth';

const hueVar = (floor: number, total: number) =>
  ({ '--stratum-hue': depthHue(floor, total) }) as CSSProperties;

const floorsOf = (total: number) => Array.from({ length: total }, (_, i) => i + 1);

export function Shaft({
  floor,
  total = 15,
  surface,
  children,
}: {
  /** Where the lantern comes to rest. */
  floor: number;
  total?: number;
  /** Content standing on the ground above the first floor. */
  surface?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="gt-screen gt-screen--scroll">
      <div className="gt-shaft">
        {surface && <div className="gt-shaft__surface">{surface}</div>}
        <div className="gt-shaft__earth">
          <div className="gt-shaft__strata" aria-hidden>
            {floorsOf(total).map((f) => (
              <div key={f} className="gt-stratum" data-lit={f === floor} style={hueVar(f, total)}>
                <span>{f}</span>
              </div>
            ))}
            <div className="gt-shaft__hole">
              <div
                className="gt-shaft__rope"
                style={{ height: `${((floor - 0.5) / total) * 100}%` }}
              >
                <Lantern />
              </div>
            </div>
          </div>
          <div className="gt-shaft__content">{children}</div>
        </div>
      </div>
    </div>
  );
}

function Lantern() {
  return (
    <svg className="gt-lantern" viewBox="0 0 32 44" width="32" height="44">
      <path d="M10 10a6 6 0 0 1 12 0" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="M7 10h18l2 5H5zM6 36h20v5H6z" fill="currentColor" />
      <path d="M8 15h16v21H8z" className="gt-lantern__glass" />
      <path d="M16 19c4 5 5 7 5 10a5 5 0 0 1-10 0c0-3 1-5 5-10z" className="gt-lantern__flame" />
    </svg>
  );
}

/** One tick per floor, coloured by depth. Vertical beside the run, horizontal on small screens. */
export function DepthGauge({ floor, total }: { floor: number; total: number }) {
  return (
    <div className="gt-gauge" role="img" aria-label={`Floor ${floor} of ${total}`}>
      {floorsOf(total).map((f) => (
        <span
          key={f}
          className="gt-gauge__tick"
          data-state={f < floor ? 'past' : f === floor ? 'here' : 'below'}
          style={hueVar(f, total)}
        >
          {f}
        </span>
      ))}
    </div>
  );
}
