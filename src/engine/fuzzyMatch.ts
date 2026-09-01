/**
 * Pure fuzzy name matching, used as a fallback when an exact SRD lookup misses. Vendored from
 * dnd_mcp/src/fuzzyMatch.ts as-is. No I/O, no dependencies.
 */

function levenshtein(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp: number[][] = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i++) dp[i][0] = i;
  for (let j = 0; j < cols; j++) dp[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j - 1], dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[rows - 1][cols - 1];
}

/**
 * Finds the closest match to `query` among `candidates` (case-insensitive). Prefers a substring
 * match over edit distance, but only resolves when exactly one candidate is the best fit; an
 * ambiguous tie returns undefined so the caller falls back to its plain "not found" error.
 */
export function fuzzyMatch(query: string, candidates: string[]): string | undefined {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery || candidates.length === 0) return undefined;

  const containing = candidates.filter((c) => c.toLowerCase().includes(normalizedQuery));
  if (containing.length > 0) {
    containing.sort((a, b) => a.length - b.length);
    return containing.length === 1 || containing[0].length < containing[1].length
      ? containing[0]
      : undefined;
  }

  const maxDistance = Math.max(1, Math.floor(normalizedQuery.length * 0.3));
  let best: string | undefined;
  let bestDistance = Infinity;
  let tied = false;
  for (const candidate of candidates) {
    const distance = levenshtein(normalizedQuery, candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      tied = false;
    } else if (distance === bestDistance) {
      tied = true;
    }
  }
  return best !== undefined && bestDistance <= maxDistance && !tied ? best : undefined;
}

/**
 * Normalizes a display name to the SRD API's hyphenated index convention, e.g. "Ammunition, +1"
 * -> "ammunition-1", "Adult Red Dragon" -> "adult-red-dragon". Vendored from dnd_mcp/src/srd.ts.
 */
export function srdSlugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/\+/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
