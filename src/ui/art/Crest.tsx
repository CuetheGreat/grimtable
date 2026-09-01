/**
 * The GRIMTABLE crest — a Saul-Bass memento-mori mark: a rayed lozenge holding a blunt skull over
 * crossed picks. Two inks only (`currentColor` for the linework, `--oxblood` for the wound).
 * Used oversized on the landing hero and small beside the run wordmark.
 *
 * @module ui/art/Crest
 */

export interface CrestProps {
  size?: number;
  style?: React.CSSProperties;
  /** Draw the outer ray burst (landing hero) or not (inline wordmark). */
  rays?: boolean;
}

export function Crest({ size = 96, style, rays = true }: CrestProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role="img"
      aria-label="Grimtable crest"
      style={{ flex: 'none', display: 'block', ...style }}
    >
      <g fill="none" stroke="currentColor" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round">
        {rays &&
          Array.from({ length: 12 }).map((_, i) => {
            const a = (i * Math.PI) / 6;
            const r1 = 52;
            const r2 = i % 3 === 0 ? 60 : 56;
            return (
              <line
                key={i}
                x1={60 + Math.cos(a) * r1}
                y1={60 + Math.sin(a) * r1}
                x2={60 + Math.cos(a) * r2}
                y2={60 + Math.sin(a) * r2}
              />
            );
          })}
        {/* rayed lozenge frame */}
        <path d="M60 8 108 60 60 112 12 60z" />
        <path d="M60 18 98 60 60 102 22 60z" strokeWidth={1.5} />

        {/* crossed picks behind */}
        <path d="M38 78 78 40M74 36l8 2 2 8M46 84l-8-2-2-8" />
        <path d="M82 78 42 40M46 36l-8 2-2 8M74 84l8-2 2-8" />
      </g>

      {/* blunt skull */}
      <g transform="translate(60 58)">
        <path
          d="M0-20c-13 0-21 9-21 21 0 7 3 11 6 14v9h30v-9c3-3 6-7 6-14 0-12-8-21-21-21z"
          fill="var(--ink)"
          stroke="currentColor"
          strokeWidth={3}
        />
        <circle cx="-8" cy="2" r="5" fill="var(--oxblood)" />
        <circle cx="8" cy="2" r="5" fill="var(--oxblood)" />
        <path d="M0 8 -4 16h8z" fill="currentColor" />
        <path d="M-7 24v6M0 24v7M7 24v6" stroke="currentColor" strokeWidth={3} strokeLinecap="round" />
      </g>
    </svg>
  );
}
