import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The cockpit's look is defined once: one selected and hover style for every
// list, one for every table, one set of buttons, one yes/no control. These
// read the sources and fail on the regressions that came back most often: a
// list with its own selected colour, a button with its own one-off style, a
// list row that left out the shared class, a yes/no drawn as a select.

// Read from disk: the test runner gives a stylesheet no text of its own.
const css = ['base.css', 'app.css', 'markdown.css', 'narrow.css'].map((f) => readFileSync(new URL(`../styles/${f}`, import.meta.url), 'utf8')).join('\n');
const tsx = import.meta.glob(['../components/*.tsx', '../*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

// rules is every CSS rule as [selector, body], comments and at-rule heads left out.
function rules(src: string): [string, string][] {
  const plain = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: [string, string][] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(plain); m; m = re.exec(plain)) out.push([m[1].trim().replace(/^@[^{]*$/, ''), m[2]]);
  return out;
}

describe('one look', () => {
  const all = rules(css);

  it('a picked row looks the same in every list and every table', () => {
    // A picked state that paints a background or a shadow: only the shared
    // rules, and the controls whose "on" is their own state (a Seg's chosen
    // option, a switch, a tab's underline).
    const own = /\.nd-seg\b|\.sw\.on|\.tab\.on|\.strip i\.on/;
    const painted = all
      .filter(([sel, body]) => /\.(on|sel|lvl-sel)\b|aria-(current|selected)/.test(sel) && /\b(background|box-shadow)\s*:/.test(body))
      .map(([sel]) => sel)
      .filter((sel) => !own.test(sel));
    expect(painted).toEqual([
      '.pick.on, .pick.sel, .pick.on:hover, .pick.sel:hover',
      '.grid tr.sel td, .grid tr.sel:hover td',
    ]);
    expect(css).not.toMatch(/--sel-row|--sel-bar/);
  });

  it('every list row takes the shared class', () => {
    // A queued turn is not a row to pick: it opens nothing.
    const rows = /className=\{?[`"]((?:prow|sess|side-chat|tb)(?=[\s`"$])[^`"]*)[`"]/g;
    const missing: string[] = [];
    for (const [f, src] of Object.entries(tsx)) {
      for (let m = rows.exec(src); m; m = rows.exec(src)) if (!/\bpick\b/.test(m[1]) && !m[1].startsWith('tb pending')) missing.push(`${f}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });

  it('no button has a look of its own', () => {
    const oneOff = /\.(connect-go|rn-btn|cs-btn|cs-open|rb-go|rb-fix|head-btn|pg-save|new-session|add-agent|ag-(edit|remove|yes|keep))\b/;
    const styled = all
      .filter(([sel, body]) => oneOff.test(sel) && /\b(background|border|color)\s*:/.test(body))
      .map(([sel]) => sel);
    expect(styled).toEqual([]);
  });

  it('a yes or a no is a Switch, never a select, a checkbox or a two-way Seg', () => {
    const yesNo = /options=\{\[\s*\{\s*value:\s*["'](off|on|yes|no|true|false)["'][^}]*\},\s*\{\s*value:\s*["'](off|on|yes|no|true|false)["'][^}]*\},?\s*\]\}/;
    const found = Object.entries(tsx)
      .filter(([, src]) => yesNo.test(src) || /role="checkbox"|<Checkbox\b/.test(src))
      .map(([f]) => f);
    expect(found).toEqual([]);
  });
});

describe('one type scale', () => {
  it('small text takes one of the three steps, never a size of its own', () => {
    // Every font size under 0.875rem is var(--fs-xs), var(--fs-s) or
    // var(--fs-m); the steps themselves are set once, on :root.
    const sizes = rules(css)
      .filter(([sel]) => sel !== ':root')
      .flatMap(([sel, body]) => [...body.matchAll(/font-size:\s*([^;]+)/g)].map((m) => [sel, m[1].trim()] as [string, string]));
    const small = sizes.filter(([, v]) => {
      if (/max\(/.test(v)) return true;
      const rem = /^([0-9.]+)rem$/.exec(v);
      return !!rem && Number(rem[1]) < 0.875;
    });
    expect(small).toEqual([]);
    const steps = new Set(sizes.map(([, v]) => v).filter((v) => v.startsWith('var(')));
    expect([...steps].sort()).toEqual(['var(--fs-m)', 'var(--fs-s)', 'var(--fs-xs)']);
  });
});

describe('the turn header', () => {
  it('cuts a long title, never "turn 1 of 2"', () => {
    const all = rules(css);
    const body = (sel: string) => all.find(([s]) => s === sel)?.[1] ?? '';
    expect(body('#p-head .colhead-title')).toMatch(/display:\s*flex/);
    expect(body('#p-head .colhead-title > *')).toMatch(/flex:\s*none/);
    expect(body('#p-head .colhead-title > .ph-t')).toMatch(/min-width:\s*0.*text-overflow:\s*ellipsis/);
    // "Turn 1 of 2" first, then the prompt, which is the part that is cut.
    expect(tsx['../components/RightPanel.tsx']).toMatch(/<span className="ph-n">[\s\S]*?<\/span>\s*<span className="ch-sub ph-t">/);
  });
});

describe('the rename pencil', () => {
  it('shows on hover of its card or header and on keyboard focus, quiet, the same in both', () => {
    // His call, 2026-11-17: clicking the name renames, so the pencil stays out
    // of sight until its card or the header is hovered, or it has keyboard focus.
    const all = rules(css);
    const base = all.filter(([sel]) => sel === '.s-rename, .c-rename').map(([, body]) => body).join(';');
    expect(base).toMatch(/opacity:\s*0\b/);
    expect(base).toMatch(/color:\s*var\(--ink3\)/);
    const shown = all.find(([sel, body]) => sel.includes('.sess-row:hover .s-rename') && /opacity:\s*1\b/.test(body))?.[0] ?? '';
    for (const sel of ['.sess-row:hover .s-rename', '#c-head:hover .c-rename', '.s-rename:focus-visible', '.c-rename:focus-visible']) {
      expect(shown).toContain(sel);
    }
    // Still in the page, so it can be reached by keyboard: never removed.
    const removed = all.filter(([sel, body]) => /\.(s|c)-rename\b/.test(sel) && /visibility:\s*hidden|display:\s*none/.test(body));
    expect(removed).toEqual([]);
  });
});

describe('one button', () => {
  it('defines .btn once, and no dialog builds its own shell', () => {
    expect(rules(css).filter(([sel]) => sel === '.btn')).toHaveLength(1);
    // Every dialog is Dialog.tsx: no other file draws a modal back or an Esc listener of its own.
    const own = Object.entries(tsx)
      .filter(([f, src]) => !f.endsWith('/Dialog.tsx') && /className="modal-back"/.test(src))
      .map(([f]) => f);
    expect(own).toEqual([]);
  });

  it('shows no placeholder for what does not work yet', () => {
    const found = Object.entries(tsx)
      .filter(([, src]) => /coming soon|Coming next|Not available yet/i.test(src))
      .map(([f]) => f);
    expect(found).toEqual([]);
  });
});

describe('an opened table row', () => {
  it('fills its row and never widens the table: its detail scrolls inside', () => {
    const all = rules(css);
    expect(all.find(([sel]) => sel === '.ev-in')?.[1]).toMatch(/width:\s*0;\s*min-width:\s*100%/);
    expect(all.find(([sel]) => sel === '.ev-in .term')?.[1]).toMatch(/overflow:\s*auto/);
    // Events and Model calls both wrap their opened detail.
    expect(tsx['../components/RightPanel.tsx'].match(/className="ev-in"/g)).toHaveLength(2);
  });
});

describe('the apply panel', () => {
  it('keeps its bar at the foot, outside the scroll, so no file row shows below it', () => {
    const all = rules(css);
    const bar = all.find(([sel]) => sel === '.apply-panel .ap-actions')?.[1] ?? '';
    expect(bar).toMatch(/flex:\s*none/);
    expect(bar).not.toMatch(/sticky/);
    // The buttons sit on one row that never wraps; a note goes on its own line under it.
    for (const sel of ['.apply-panel .ap-row', '.apply-panel .ap-review']) {
      const body = all.find(([s]) => s === sel)?.[1] ?? '';
      expect(body).toMatch(/display:\s*flex/);
      expect(body).not.toMatch(/flex-wrap/);
    }
    // #d-body is the one area that scrolls, as in every other panel.
    expect(all.find(([sel]) => sel === '#d-body')?.[1]).toMatch(/overflow-y:\s*auto/);
  });

  it('the conversation never scrolls sideways; wide content wraps or scrolls in its own box', () => {
    const body = (sel: string) => rules(css).filter(([s]) => s.split(',').map((x) => x.trim()).includes(sel)).map(([, b]) => b).join(';');
    expect(body('#c-msgs')).toMatch(/overflow-x:\s*hidden/);
    expect(body('.m-user .bubble')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(body('.md-reply img')).toMatch(/max-width:\s*100%/);
    expect(body('.md-reply .md-code pre')).toMatch(/overflow-x:\s*auto/);
    expect(body('.md-reply .md-table')).toMatch(/overflow-x:\s*auto/);
  });

  it('the scroll-to-the-newest button centres on the message box, not the whole column', () => {
    // Its strip takes the box's own width; centred on the column, it drifts
    // right of the box when the panel is closed or a side column folded.
    const width = (sel: string) =>
      rules(css)
        .filter(([s, b]) => s.split(',').map((x) => x.trim()).includes(sel) && /max-width:/.test(b))
        .map(([, b]) => /max-width:\s*([^;]+)/.exec(b)![1].trim())
        .pop();
    expect(width('.c-jump-at')).toBeDefined();
    expect(width('.c-jump-at')).toBe(width('#c-reply .box'));
  });

  it('the AgentBus card and dialogs take the theme, not the navy column or fixed colours', () => {
    // The navy column changes the tokens for everything in it; the card and the
    // dialogs reset them by sitting in every token block beside :root.
    const blocks = rules(css).filter(([sel]) => /(^|,)\s*:root\b/.test(sel)).map(([sel]) => sel.split(',').map((x) => x.trim()));
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      expect(b).toContain('.modal-back');
      expect(b).toContain('.bus-card');
    }
    const fixed = rules(css).filter(([sel, body]) => /\.bus-card\b/.test(sel) && !/:root/.test(sel) && /#[0-9a-fA-F]{3,6}\b/.test(body));
    expect(fixed).toEqual([]);
  });

  it('every chat bubble and the message box use the one bubble radius', () => {
    const bubble = /(\.bubble\b|(^|[\s,])\.box\b)/;
    const radii = rules(css).filter(([sel, body]) => bubble.test(sel) && /border-radius\s*:/.test(body));
    expect(radii.length).toBeGreaterThan(0);
    for (const [sel, body] of radii) expect([sel, /border-radius\s*:\s*([^;]+)/.exec(body)![1].trim()]).toEqual([sel, 'var(--bubble-radius)']);
    expect(css).toMatch(/--bubble-radius:\s*0\.85em;/);
  });

  it('the session chart scrolls in its box instead of drawing past it, bars sharing it down to 2px', () => {
    const body = (sel: string) => rules(css).find(([s]) => s === sel)?.[1] ?? '';
    expect(body('.ctx-bars')).toMatch(/overflow-x: auto/);
    expect(body('.ctx-bars')).toMatch(/border: 1px solid var\(--line\)/);
    expect(body('.ctx-track')).toMatch(/display: flex/);
    expect(body('.ctx-bar')).toMatch(/flex: 1 1 0/);
    expect(body('.ctx-bar')).toMatch(/min-width: 2px/);
    expect(body('.ctx-track.dense')).toMatch(/gap: 1px/);
  });

  it('a queued message’s Edit and Cancel are small and quiet like the foot’s other text', () => {
    expect(css).toMatch(/\.tb-foot \.link-btn \{[^}]*font-size: var\(--fs-s\)/);
  });
});

describe('theme contrast', () => {
  const baseCss = readFileSync(new URL('../styles/base.css', import.meta.url), 'utf8');
  const darkAt = baseCss.indexOf('@media (prefers-color-scheme: dark)');
  const lightBlock = baseCss.slice(0, darkAt);
  const darkBlock = baseCss.slice(darkAt);

  function token(block: string, name: string): string {
    const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
    if (!m) throw new Error(`missing token ${name}`);
    return m[1];
  }

  function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }

  function ratio(fg: string, bg: string): number {
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  }

  it('muted text (--ink3) meets WCAG AA 4.5:1 on every surface it renders on in light and dark mode', () => {
    for (const [mode, block] of [['light', lightBlock], ['dark', darkBlock]] as const) {
      const ink3 = token(block, '--ink3');
      for (const surface of ['--panel', '--bg', '--hover', '--code-bg']) {
        const bg = token(block, surface);
        expect(ratio(ink3, bg), `${mode} --ink3 (${ink3}) on ${surface} (${bg})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
