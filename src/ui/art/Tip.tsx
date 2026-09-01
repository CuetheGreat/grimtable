/**
 * A small themed tooltip — replaces native `title=` so hints match the house style and are
 * keyboard-reachable. Pure CSS: the wrapper is focusable and the bubble shows on `:hover` /
 * `:focus-within` (see `.gt-tip` in styles.css). Keep `content` short.
 *
 * @module ui/art/Tip
 */

export interface TipProps {
  content: React.ReactNode;
  /** Side the bubble opens toward. Default `bottom` so top-of-viewport triggers never clip. */
  placement?: 'top' | 'bottom';
  /** Horizontal anchor. `end` right-aligns the bubble — use it near the right edge of the screen. */
  align?: 'center' | 'end';
  children: React.ReactNode;
  style?: React.CSSProperties;
}

export function Tip({ content, placement = 'bottom', align = 'center', children, style }: TipProps) {
  return (
    <span className={`gt-tip gt-tip--${placement} gt-tip--${align}`} tabIndex={0} style={style}>
      {children}
      <span className="gt-tip__bubble" role="tooltip">
        {content}
      </span>
    </span>
  );
}
