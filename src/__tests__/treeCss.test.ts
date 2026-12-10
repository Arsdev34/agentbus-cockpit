import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The dots' colours, read from the stylesheet (jsdom
// lays nothing out). The browser check is by eye.
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// Every rule for sel, joined: the cascade applies them all.
const rule = (sel: string) => {
  const re = new RegExp(`(^|\\n)${sel.replace(/[.#*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g');
  const all = [...css.matchAll(re)].map((m) => m[2]);
  expect(all.length, sel).toBeGreaterThan(0);
  return all.join(';');
};

describe('the state dots', () => {
  it('take the theme colours, one meaning each, and blue is not one of them', () => {
    expect(rule('.live.run')).toMatch(/var\(--green-dot\)/);
    expect(rule('.live.warn')).toMatch(/var\(--amber-dot\)/);
    expect(rule('.live.bad')).toMatch(/var\(--bad\)/);
    expect(rule('.live.dim')).toMatch(/var\(--ink3\)/);
    expect(css).not.toMatch(/\.live\.[a-z]+\s*\{[^}]*--blue/);
  });
});
