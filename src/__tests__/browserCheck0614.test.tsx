// @vitest-environment jsdom
// The fixes from his browser check of 0.6.14 (2026-12-08):
// 1. The status is an icon, with the word only in its tooltip: in the
//    session rows, the header and Waiting on. Since his 09:20 decision it
//    is the latest turn's state (turnState.test.tsx).
// 2. The Sessions list leaves out every session another session asked for
//    (origin kind asked): asked agents and commands alike. Each opens from
//    its asker. The filter by agent stays.
// 3. An agent has a Description, under Name, when new and on edit.
// 4. The access labels are the same for every harness.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { AgentsDialog } from '../components/AgentsDialog';
import { ConvoColumn } from '../components/ConvoColumn';
import { SessionsColumn } from '../components/SessionsColumn';
import { askedWork } from '../data/askedWork';
import { ApiTurn } from '../data/jobs';
import { createEmptyUsage } from '../data/turns';
import { Harness, SavedAgent, SessionDetail, SessionSummary, Turn } from '../types';
import { choose, click, ev, flush, liveReplay, render, rowSession, shownSession, unmountAll, until } from './helpers';

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

const AGENTS: SavedAgent[] = [
  { id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' },
  { id: 'ag_reviewer', name: 'Reviewer', harness: 'codex', access: 'subscription' },
] as SavedAgent[];

function row(id: string, fields: Partial<SessionSummary> = {}): SessionSummary {
  return { id, title: id, agent: 'claude', client: 'claude', turns: 1, usage: createEmptyUsage(), ...fields } as unknown as SessionSummary;
}

function session(fields: Partial<SessionDetail> = {}): SessionDetail {
  const turn = {
    id: 'T1',
    turnNumber: 1,
    sessionId: 'p',
    startedAt: '2026-12-07T07:00:00Z',
    prompt: 'fix it',
    agent: 'claude',
    agentId: 'ag_builder',
    state: 'completed',
    usage: null,
    costUsd: null,
    costComplete: true,
  } as unknown as Turn;
  return { id: 'p', title: 'p', agent: 'claude', first_agent_id: 'ag_builder', turns: 1, turnsList: [turn], usage: createEmptyUsage(), ...fields } as unknown as SessionDetail;
}

// Every state word the cockpit has, and the session status words it had
// before. None may show as text in a row or the header.
const WORDS = ['submitted', 'working', 'waiting for approval', 'input required', 'completed', 'failed', 'canceled', 'answered', 'needs input', 'stopped without answering'];

describe('1. the status is an icon, the word only in its tooltip', () => {
  it('in a session row: the latest turn’s state as an icon titled with its word, and no word in the text', async () => {
    const r = await render(
      <SessionsColumn
        sessions={[row('a', { state: 'waiting-for-approval', first_agent_id: 'ag_builder' }), row('b', { state: 'canceled' }), row('c')]}
        selectedSessionId={null}
        onSelectSession={() => {}}
        agents={AGENTS}
      />
    );
    const icon = (id: string) => r.container.querySelector(`#sessions [data-session="${id}"] .s-icons .turn-state`);
    expect(icon('a')!.getAttribute('title')).toBe('waiting for approval');
    expect(icon('a')!.querySelector('svg')).not.toBeNull();
    expect(icon('a')!.textContent).toBe('');
    expect(icon('b')!.getAttribute('title')).toBe('canceled');
    // A service that sends no state: no icon.
    expect(icon('c')).toBeNull();
    const text = r.container.querySelector('#sessions [data-session="a"]')!.textContent!;
    expect(text).toContain('Builder');
    for (const w of WORDS) expect(text).not.toContain(w);
  });

  it('in the session header: an icon in the status slot, no word', async () => {
    const r = await render(<ConvoColumn session={session()} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} state="failed" />);
    const icon = r.container.querySelector('#c-head .s-icons .turn-state')!;
    expect(icon.getAttribute('title')).toBe('failed');
    expect(icon.getAttribute('data-state')).toBe('failed');
    const head = r.container.querySelector('#c-head')!.textContent!;
    for (const w of WORDS) expect(head).not.toContain(w);
  });

  it('in Waiting on (0.6.15): each thread is a row with its state as a word in its colour, and no icon', async () => {
    // Chief asked Builder, whose turn waits for approval; Builder asked
    // Reviewer, whose turn is working.
    const sessions = [
      row('chief', { first_agent_id: 'ag_chief' }),
      row('b', { first_agent_id: 'ag_builder', origin: { kind: 'asked', session: 'chief', turn: 'T1' } }),
      row('r', { first_agent_id: 'ag_reviewer', first_agent: 'codex', origin: { kind: 'asked', session: 'b', turn: 'B1' } }),
    ];
    const turns = [
      { id: 'B1', session: 'b', agent: 'claude', agent_id: 'ag_builder', folder: '/w', state: 'waiting-for-approval' },
      { id: 'R1', session: 'r', agent: 'codex', agent_id: 'ag_reviewer', folder: '/w', state: 'working' },
    ] as ApiTurn[];
    const asked = askedWork(sessions, 'chief', (s) => turns.filter((t) => t.session === s));
    const r = await render(
      <ConvoColumn session={session({ id: 'chief', first_agent_id: undefined })} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} asked={asked} />
    );
    const rows = [...r.container.querySelectorAll('.waiting-on .status-row')];
    // Builder's row, and Reviewer under it as a child row: each state a word in its colour.
    expect(rows.map((x) => x.querySelector('.row-state')!.textContent)).toEqual(['waiting for approval', 'working']);
    expect(rows.map((x) => x.getAttribute('data-look'))).toEqual(['warn', 'run']);
    expect(r.container.querySelector('.waiting-on .turn-state')).toBeNull();
  });
});

describe('2. a command another session ran stays out of the list; an asked agent is listed (0.6.15)', () => {
  const started = (session: string, turn: string, agent: string, harness: string, origin?: unknown) =>
    ev({ session, kind: 'turn.started', turn, text: `do ${session}`, agent: harness, agent_id: agent, folder: '/w', ...(origin ? { origin } : {}) });

  it('lists an asked agent but not a command, and the agent filter stays', async () => {
    const lr = liveReplay(
      [
        started('p', 'T1', 'ag_builder', 'claude'),
        started('q', 'Q1', 'ag_reviewer', 'codex'),
        started('c', 'C1', 'ag_reviewer', 'codex', { kind: 'asked', session: 'p', turn: 'T1' }),
        // A command from run_command: a turn of the shell agent.
        ev({ session: 'cmd', kind: 'turn.started', turn: 'K1', text: 'cd /Users/x/repo && npm test', agent: 'shell', folder: '/w', origin: { kind: 'asked', session: 'p', turn: 'T1' } }),
      ],
      { listAgents: async () => AGENTS }
    );
    const r = await render(<App dataSource={lr.source} />);
    const listed = () => Array.from(r.container.querySelectorAll('#sessions [data-session]')).map((x) => rowSession(x));
    await until(() => listed().includes('p') && listed().includes('q'), 'the person’s sessions listed');
    await until(() => listed().includes('c'), 'the asked agent session listed');
    expect(listed()).not.toContain('cmd');
    // The filter by agent: the reviewer's sessions, its own and the one asked of it.
    await choose(r.container.querySelector('#sessions')!, 'list_agent', 'ag_reviewer');
    await until(() => !listed().includes('p'), 'only the reviewer’s sessions');
    expect([...listed()].sort()).toEqual(['c', 'q']);
    await choose(r.container.querySelector('#sessions')!, 'list_agent', '');
    await until(() => listed().includes('p'), 'every agent again');
    // The default session is one the person started, never an asked one.
    expect(['p', 'q']).toContain(shownSession(r.container));
    // A new turn of the asked session keeps it in the list, once.
    await act(async () => lr.push(ev({ session: 'c', kind: 'turn.started', turn: 'C2', text: 'again', agent: 'codex', agent_id: 'ag_reviewer', folder: '/w', origin: { kind: 'asked', session: 'p', turn: 'T1' } })));
    await flush();
    expect(listed().filter((x) => x === 'c')).toEqual(['c']);
    r.unmount();
  });
});

const HARNESSES = [
  {
    name: 'claude',
    label: 'Claude Code',
    found: true,
    runners: [],
    access: [
      { kind: 'subscription', label: "Claude Code's own login", models: [], any_model: true },
      { kind: 'openrouter', label: 'OpenRouter', models: ['x/y'], any_model: true },
      { kind: 'api', label: 'Anthropic API key', models: [], any_model: true, key_name: 'anthropic' },
    ],
  },
  {
    name: 'codex',
    label: 'Codex',
    found: true,
    runners: [],
    access: [
      { kind: 'subscription', label: 'ChatGPT sign-in', models: [], any_model: true },
      { kind: 'openrouter', label: 'OpenRouter key', models: ['x/y'], any_model: true },
    ],
  },
] as unknown as Harness[];

async function setValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function save(c: HTMLElement) {
  await act(async () => {
    c.querySelector('form.agent-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
}

describe('3. an agent has a Description', () => {
  it('a new agent: the field sits under Name and is sent', async () => {
    const createAgent = vi.fn(async (f) => ({ id: 'ag_new', ...f }) as SavedAgent);
    const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => {}} />);
    await flush();
    const fields = [...r.container.querySelectorAll('form.agent-form label > span:first-child')].map((x) => x.textContent);
    expect(fields.indexOf('Description (optional)')).toBe(fields.indexOf('Name') + 1);
    await setValue(r.container.querySelector('input[name="description"]')!, '  Reviews backend changes  ');
    await save(r.container);
    expect(createAgent).toHaveBeenCalledTimes(1);
    expect(createAgent.mock.calls[0][0]).toMatchObject({ description: 'Reviews backend changes' });
  });

  it('a new agent with none sends none', async () => {
    const createAgent = vi.fn(async (f) => ({ id: 'ag_new', ...f }) as SavedAgent);
    const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={createAgent} updateAgent={vi.fn()} onClose={() => {}} />);
    await flush();
    await save(r.container);
    expect(createAgent.mock.calls[0][0]).not.toHaveProperty('description');
  });

  it('edit shows the stored one, saves a change, and an emptied one clears it', async () => {
    const edit = { id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription', description: 'Builds the cockpit' } as SavedAgent;
    const updateAgent = vi.fn(async (_id: string, f) => ({ id: 'ag_builder', ...f }) as SavedAgent);
    const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={updateAgent} onClose={() => {}} edit={edit} />);
    await flush();
    const input = r.container.querySelector<HTMLInputElement>('input[name="description"]')!;
    expect(input.value).toBe('Builds the cockpit');
    await setValue(input, 'Builds and tests the cockpit');
    await save(r.container);
    expect(updateAgent.mock.calls[0]).toEqual(['ag_builder', expect.objectContaining({ description: 'Builds and tests the cockpit' })]);

    const again = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={updateAgent} onClose={() => {}} edit={edit} />);
    await flush();
    await setValue(again.container.querySelector<HTMLInputElement>('input[name="description"]')!, '');
    await save(again.container);
    expect(updateAgent.mock.calls[1][1]).toMatchObject({ description: '' });
  });
});

describe('4. access labels are the same for every harness', () => {
  const labels = (c: HTMLElement) => [...c.querySelectorAll('[role="radiogroup"][aria-label="Access"] [role="radio"]')].map((x) => x.textContent);

  it('Claude and Codex both read Subscription, OpenRouter key, API key', async () => {
    const r = await render(<AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={vi.fn()} updateAgent={vi.fn()} onClose={() => {}} />);
    await flush();
    expect(labels(r.container)).toEqual(['Subscription', 'OpenRouter key', 'API key']);
    expect(r.container.textContent).not.toContain('own login');
    await click(r.container.querySelector('[data-harness="codex"]'));
    expect(labels(r.container)).toEqual(['Subscription', 'OpenRouter key']);
    expect(r.container.textContent).not.toContain('ChatGPT sign-in');
  });
});
