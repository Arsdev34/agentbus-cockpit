// @vitest-environment jsdom
// A sign-in dot on each saved agent, and beside the picker near Send: green
// when it can run, yellow when it cannot yet. An agent on a plan reads its
// tool's own sign-in from what the machines report; one on a key reads the
// keys. A click opens Machines for a plan, Keys for a key.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AgentsDialog } from '../components/AgentsDialog';
import { signInOf } from '../components/SignInDot';
import { CockpitEvent, DataSource, Harness, RunnerInfo, SavedAgent, SubscriptionList } from '../types';
import { click, ev, flush, liveReplay, render, unmountAll, until } from './helpers';

const SAVED: SavedAgent[] = [
  { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' },
  { id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' },
  { id: 'or', name: 'Router', harness: 'claude', access: 'openrouter', key_env: 'OPENROUTER_API_KEY' },
];

// Since 0.6.11 the list says nothing of a connection: a plan's sign-in is
// on its machine.
const SUBS: SubscriptionList = {
  subscriptions: [{ harness: 'claude' }, { harness: 'codex' }] as SubscriptionList['subscriptions'],
};

// One machine: Claude Code signed in there, Codex installed but not.
const MACHINES: RunnerInfo[] = [
  {
    id: 'r1',
    name: 'mac',
    role: 'runner',
    online: true,
    last_seen: '2026-12-06T10:00:00Z',
    labels: [],
    harnesses: [
      { name: 'claude', found: true, login: 'yes' },
      { name: 'codex', found: true, login: 'no' },
    ],
  },
];

// One finished turn on codex, so the picker starts on Codex.
function events(): CockpitEvent[] {
  return [
    ev({ session: 's1', kind: 'turn.started', turn: 'T1', text: 'hi', agent: 'codex', agent_id: 'codex', folder: '/w' }),
    ev({ session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1', model: 'gpt-x' }),
    ev({ session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'ok', stop_reason: 'end_turn' }),
    ev({ session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
  ];
}

function source(subs: SubscriptionList = SUBS, agents: () => SavedAgent[] = () => SAVED) {
  const base = liveReplay(events());
  const resumable = <T extends { resumable?: boolean }>(list: T[]) => list.map((s) => ({ ...s, resumable: true }));
  const listSubscriptions = vi.fn(async () => subs);
  const src: DataSource = {
    ...base.source,
    getSessions: async () => resumable(await base.source.getSessions()),
    subscribe: (cb, snap) => base.source.subscribe!(cb, (list, c) => snap?.(resumable(list), c)),
    listAgents: async () => agents(),
    sendMessage: vi.fn(async (id: string) => ({ session: id, turn: 'Tnext', state: 'working' as const })),
    listSubscriptions,
    listRunners: async () => MACHINES,
    getSettings: async () => ({ value: { version: 1 } as never, etag: '"1"' }),
    getPolicy: async () => ({ value: {}, etag: '"1"' }),
    patchPolicy: async (p) => ({ value: p, etag: '"1"' }),
    getInstructions: async () => ({ value: '', etag: '"1"' }),
    putInstructions: async (t) => ({ value: t, etag: '"1"' }),
  };
  return { src, listSubscriptions };
}


const rowDot = (c: HTMLElement, id: string) => c.querySelector(`#agents [data-agent="${id}"] .signin-dot`) as HTMLElement | null;
// The session's agent's dot, beside its name in the conversation's header.
const sendDot = (c: HTMLElement) => c.querySelector('#c-head .c-agent .signin-dot') as HTMLElement | null;

afterEach(() => {
  unmountAll();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

describe('signInOf', () => {
  const claude = SAVED[0];
  const router = SAVED[2];
  it('is green when a machine reports the tool signed in, and names it', () => {
    expect(signInOf(claude, SUBS, MACHINES)).toEqual({ ok: true, title: 'Claude Code is signed in on mac' });
  });
  it('does not mark a plan agent ready when its signed-in machine is offline', () => {
    expect(signInOf(claude, SUBS, [{ ...MACHINES[0], online: false }])).toEqual({
      ok: false,
      title: 'Claude Code has no online signed-in machine; mac is offline',
    });
  });
  it('uses an online signed-out machine over an offline signed-in one', () => {
    const machines = [
      { ...MACHINES[0], online: false },
      { ...MACHINES[0], id: 'r2', name: 'linux', harnesses: [{ name: 'claude', found: true, login: 'no' }] },
    ];
    expect(signInOf(claude, SUBS, machines)).toEqual({ ok: false, title: 'Claude Code is not signed in on linux' });
  });
  it('keeps an online machine with an uncheckable login unknown', () => {
    const machines = [
      { ...MACHINES[0], online: false },
      { ...MACHINES[0], id: 'r2', name: 'linux', harnesses: [{ name: 'claude', found: true, login: 'unknown', reason: 'no_status_command' }] },
    ];
    expect(signInOf(claude, SUBS, machines)).toBeUndefined();
  });
  it('is yellow when the machines report the tool not signed in, and never says connect', () => {
    const no = signInOf(SAVED[1], SUBS, MACHINES);
    expect(no).toEqual({ ok: false, title: 'Codex is not signed in on mac' });
    expect(no!.title).not.toMatch(/connect/i);
  });
  it('shows nothing for a plan agent until the machines are read, when there are none, or none reports', () => {
    expect(signInOf(claude, SUBS, undefined)).toBeUndefined();
    expect(signInOf(claude, SUBS, null)).toBeUndefined();
    expect(signInOf(claude, SUBS, [])).toBeUndefined();
    const unknown = [{ ...MACHINES[0], harnesses: [{ name: 'claude', found: true, login: 'unknown' }] }];
    expect(signInOf(claude, SUBS, unknown)).toBeUndefined();
  });
  it('is green for an OpenRouter agent with a key set in Settings or in its environment variable', () => {
    expect(signInOf(router, SUBS)).toEqual({ ok: false, title: 'OpenRouter key is not set — open Settings to add it' });
    expect(signInOf(router, { ...SUBS, api_keys: { openrouter: { set: true } } })).toEqual({ ok: true, title: 'OpenRouter key is set' });
    // Its key_env being set where control runs shows it set, from env_keys.
    expect(signInOf(router, { ...SUBS, env_keys: { OPENROUTER_API_KEY: true } })).toEqual({ ok: true, title: 'OpenRouter key is set' });
    expect(signInOf(router, { ...SUBS, env_keys: { OPENROUTER_API_KEY: false } })?.ok).toBe(false);
    expect(signInOf(router, undefined)).toBeUndefined();
  });
  it('shows an api agent from its vendor key in subscriptions', () => {
    const api = { ...claude, access: 'api' };
    expect(signInOf(api, SUBS)).toEqual({ ok: false, title: 'Anthropic API key is not set — open Settings to add it' });
    expect(signInOf(api, { ...SUBS, api_keys: { anthropic: { set: true } } })).toEqual({ ok: true, title: 'Anthropic API key is set' });
    expect(signInOf(api, undefined)).toBeUndefined();
  });
});

describe('the sign-in dot in the cockpit', () => {
  it('shows an offline signed-in machine as unavailable in the agent list', async () => {
    const { src } = source();
    src.listRunners = async () => [{ ...MACHINES[0], online: false }];
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'claude') !== null, 'the dot');
    expect(rowDot(r.container, 'claude')?.getAttribute('data-signin')).toBe('no');
    expect(rowDot(r.container, 'claude')?.getAttribute('title')).toBe('Claude Code has no online signed-in machine; mac is offline');
  });

  it('marks each saved agent green or yellow, with a title that says which', async () => {
    const { src } = source();
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'codex') !== null, 'the dots');
    const ok = rowDot(r.container, 'claude')!;
    expect(ok.getAttribute('data-signin')).toBe('ok');
    expect(ok.classList.contains('pending')).toBe(false);
    expect(ok.getAttribute('title')).toBe('Claude Code is signed in on mac');
    const no = rowDot(r.container, 'codex')!;
    expect(no.getAttribute('data-signin')).toBe('no');
    expect(no.classList.contains('pending')).toBe(true);
    expect(no.getAttribute('title')).toBe('Codex is not signed in on mac');
    expect(rowDot(r.container, 'or')!.getAttribute('data-signin')).toBe('no');
    // No Connect button on agents.
    expect([...r.container.querySelectorAll('#agents button')].some((b) => /connect/i.test(b.textContent ?? ''))).toBe(false);
  });

  it('turns an OpenRouter agent green when a key is set in Settings', async () => {
    const { src } = source({ ...SUBS, api_keys: { openrouter: { set: true } } });
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'or') !== null, 'the dot');
    expect(rowDot(r.container, 'or')!.getAttribute('data-signin')).toBe('ok');
    expect(rowDot(r.container, 'or')!.getAttribute('title')).toBe('OpenRouter key is set');
  });

  it('opens Settings on Keys when clicked, without picking the agent', async () => {
    const { src, listSubscriptions } = source();
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'codex') !== null, 'the dots');
    // Codex is picked, as the newest session ran on it; the dot is clicked
    // on another agent's row.
    expect(r.container.querySelector('#agents [data-agent="codex"]')!.classList.contains('on')).toBe(true);
    const reads = listSubscriptions.mock.calls.length;
    await click(rowDot(r.container, 'or'));
    await flush();
    expect(window.location.pathname).toBe('/settings');
    // An OpenRouter agent's dot opens Keys, where its key is set.
    expect(window.location.hash).toBe('#keys');
    await until(() => r.container.querySelector('[data-part="keys"]') !== null, 'the Keys tab');
    expect(r.container.querySelector('[data-part="keys"]')!.getAttribute('aria-current')).toBe('true');
    expect(r.container.querySelector('.pg-main .colhead')!.textContent).toContain('Keys');
    // Back on the cockpit, the subscriptions are read again.
    await act(async () => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await until(() => rowDot(r.container, 'codex') !== null, 'the cockpit again');
    expect(listSubscriptions.mock.calls.length).toBeGreaterThan(reads);
    expect(r.container.querySelector('#agents [data-agent="or"]')!.classList.contains('on')).toBe(false);
    expect(r.container.querySelector('#agents [data-agent="codex"]')!.classList.contains('on')).toBe(true);
  });

  it('reads the agents again with the subscriptions on coming back, so a key set in Settings shows', async () => {
    let subs: SubscriptionList = SUBS;
    const { src } = source(SUBS);
    src.listSubscriptions = async () => subs;
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'or') !== null, 'the dot');
    expect(rowDot(r.container, 'or')!.getAttribute('data-signin')).toBe('no');
    await click(rowDot(r.container, 'or'));
    await flush();
    expect(window.location.pathname).toBe('/settings');
    // The key is now set in Settings: the subscriptions read says so.
    subs = { ...SUBS, api_keys: { openrouter: { set: true } } };
    await act(async () => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await until(() => rowDot(r.container, 'or')?.getAttribute('data-signin') === 'ok', 'the dot turning green');
    // And removed: the read says so, and the dot turns yellow again.
    await click(rowDot(r.container, 'or'));
    await flush();
    subs = SUBS;
    await act(async () => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await until(() => rowDot(r.container, 'or')?.getAttribute('data-signin') === 'no', 'the dot turning yellow');
  });

  it('opens Settings on its first part from the Settings link', async () => {
    const { src } = source();
    const r = await render(<App dataSource={src} />);
    await until(() => rowDot(r.container, 'codex') !== null, 'the dots');
    const link = [...r.container.querySelectorAll('a')].find((a) => a.textContent?.trim() === 'Settings')!;
    await act(async () => {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    await flush();
    expect(r.container.querySelector('[data-part="sandbox"]')!.getAttribute('aria-current')).toBe('true');
  });

  it('shows the session’s agent’s dot beside its name in the header', async () => {
    const { src } = source();
    // A plan agent's dot opens Machines, where each machine's login is.
    const r = await render(<App dataSource={src} />);
    await until(() => sendDot(r.container) !== null, 'the send-box dot');
    expect(sendDot(r.container)!.getAttribute('data-signin')).toBe('no');
    expect(sendDot(r.container)!.getAttribute('title')).toBe('Codex is not signed in on mac');
    expect(r.container.querySelector('#c-reply .signin-dot')).toBeNull();
    await click(sendDot(r.container));
    await flush();
    expect(window.location.pathname).toBe('/machines');
  });
});

describe('the sign-in card of a plan agent', () => {
  // agy runs there, but nothing reads its sign-in yet: the runner has no
  // status command for it.
  const AGY: RunnerInfo[] = [
    { id: 'r1', name: 'mac', role: 'runner', online: true, last_seen: '2026-12-06T10:00:00Z', labels: [], harnesses: [{ name: 'agy', found: true }] },
  ];
  const harnesses = [
    { name: 'agy', label: 'Antigravity', found: true, runners: [], access: [{ kind: 'subscription', label: 'Google plan', models: [], any_model: true }] },
  ] as unknown as Harness[];

  it("says can't check when no machine reports the tool's sign-in", async () => {
    const { container } = await render(
      <AgentsDialog loadHarnesses={async () => harnesses} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => undefined} machines={AGY} />,
    );
    await flush();
    const card = container.querySelector('.own-signin[data-harness="agy"]');
    expect(card?.querySelector('.cs-status')?.textContent).toBe("can't check");
    expect(card?.textContent).not.toContain('no report');
  });
});
