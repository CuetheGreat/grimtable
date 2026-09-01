/**
 * Text helpers for safely composing UI strings. Ported from dungeon-roguelike/src/game/textUtils.ts.
 * `sanitizeName` is defense at the boundary for a player-entered name that gets interpolated into
 * many UI strings; `escapeHtml` is for any place a dynamic value lands in raw markup.
 */

/** Escape the five HTML-significant characters so `text` renders literally. */
export function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Trim, collapse whitespace, strip markup-breaking characters, and bound the length of a player name. */
export function sanitizeName(name: string, maxLength = 20): string {
  return name
    .replace(/[<>&"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}
