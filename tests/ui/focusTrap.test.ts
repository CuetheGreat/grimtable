import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { focusableWithin, trapTab } from '../../src/ui/keybinds/focusTrap';

/**
 * Pure focus-trap helpers for OverlayPanel (U3). Attribute-based, no layout reads — so the
 * assertions below are exactly what runs in a real browser. What jsdom can NOT check (real
 * sequential Tab navigation between elements, CSS `display:none` visibility) is a manual
 * browser pass per the plan's U3 Execution note.
 */

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.appendChild(root);
});
afterEach(() => {
  root.remove();
});

function html(markup: string): HTMLDivElement {
  root.innerHTML = markup;
  return root;
}

describe('focusableWithin', () => {
  test('returns tabbable elements in DOM order', () => {
    const c = html(`
      <a href="#one">one</a>
      <button>two</button>
      <input />
      <select><option>x</option></select>
      <textarea></textarea>
      <div tabindex="0">five</div>
    `);
    expect(focusableWithin(c).map((el) => el.tagName.toLowerCase())).toEqual([
      'a',
      'button',
      'input',
      'select',
      'textarea',
      'div',
    ]);
  });

  test('skips disabled, tabindex<0, [hidden], and aria-hidden (self or ancestor)', () => {
    const c = html(`
      <button id="keep">keep</button>
      <button disabled>no</button>
      <button tabindex="-1">no</button>
      <button hidden>no</button>
      <button aria-hidden="true">no</button>
      <div aria-hidden="true"><button>no — hidden ancestor</button></div>
    `);
    expect(focusableWithin(c).map((el) => el.id)).toEqual(['keep']);
  });

  test('an empty container yields no focusables', () => {
    expect(focusableWithin(html('<p>nothing here</p>'))).toEqual([]);
  });
});

describe('trapTab', () => {
  test('Tab from the last focusable wraps to the first', () => {
    const c = html('<button id="a">a</button><button id="b">b</button>');
    (c.querySelector('#b') as HTMLElement).focus();
    trapTab(c, new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
    expect(document.activeElement).toBe(c.querySelector('#a'));
  });

  test('Shift+Tab from the first focusable wraps to the last', () => {
    const c = html('<button id="a">a</button><button id="b">b</button>');
    (c.querySelector('#a') as HTMLElement).focus();
    trapTab(c, new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }));
    expect(document.activeElement).toBe(c.querySelector('#b'));
  });

  test('with a single focusable, Tab and Shift+Tab both keep it', () => {
    const c = html('<button id="only">only</button>');
    (c.querySelector('#only') as HTMLElement).focus();
    trapTab(c, new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
    expect(document.activeElement).toBe(c.querySelector('#only'));
    trapTab(c, new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }));
    expect(document.activeElement).toBe(c.querySelector('#only'));
  });

  test('with no focusables, Tab moves focus to the container itself', () => {
    const c = html('<p>no controls</p>');
    c.tabIndex = -1;
    trapTab(c, new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
    expect(document.activeElement).toBe(c);
  });

  test('a non-Tab key is a no-op', () => {
    const c = html('<button id="a">a</button><button id="b">b</button>');
    (c.querySelector('#b') as HTMLElement).focus();
    trapTab(c, new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(document.activeElement).toBe(c.querySelector('#b'));
  });
});
