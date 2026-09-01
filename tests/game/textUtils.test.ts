import { describe, test, expect } from 'vitest';
import { escapeHtml, sanitizeName } from '../../src/game/textUtils';

describe('escapeHtml', () => {
  test('escapes all five HTML-significant characters', () => {
    expect(escapeHtml(`<img src=x onerror="a"'>&`)).toBe(
      '&lt;img src=x onerror=&quot;a&quot;&#39;&gt;&amp;',
    );
  });
});

describe('sanitizeName', () => {
  test('strips markup characters, collapses whitespace, and bounds length', () => {
    expect(sanitizeName('  <b>Ma  rk</b>  ')).toBe('bMa rk/b');
    expect(sanitizeName('x'.repeat(50))).toHaveLength(20);
    expect(sanitizeName('Aria', 10)).toBe('Aria');
  });
});
