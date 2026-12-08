// @vitest-environment jsdom
// Threads (0.6.14): a session has one agent, a status, and a place in the
// tree of asks. The picker beside Send is gone and the header names the
// agent; each thread shows its status in the list and the header, live; a
// delivered answer is a reply card; every thread of every agent is listed,
// filterable by agent; and Waiting on shows the whole subtree.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn } from '../components/ConvoColumn';
import { SessionsColumn } from '../components/SessionsColumn';
import { askedWork, waitTree, waitTreeLine } from '../data/askedWork';
import { ApiTurn } from '../data/jobs';
import { deliveredResult } from '../data/replies';
import { statusFromEvent, statusLabel, statusWord, THREAD_STATUSES, withLiveStatus } from '../data/threadStatus';
import { createEmptyUsage, turnOrigin } from '../data/turns';
import { CockpitEvent, DataSource, SavedAgent, SessionDetail, SessionSummary, Turn } from '../types';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { choose, ev, flush, jsonl, liveReplay, render, rowSession, shownSession, unmountAll, until } from './helpers';

const AGENTS: SavedAgent[] = [
  { id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' },
  { id: 'ag_reviewer', name: 'Reviewer', harness: 'codex', access: 'subscription' },
] as SavedAgent[];

function turn(fields: Partial<Turn> = {}): Turn {
  return {
    id: 'T1',
    turnNumber: 1,
    sessionId: 'p',
    startedAt: '2026-12-07T07:00:00Z',
    prompt: 'fix the test',
    agent: 'claude',
    agentId: 'ag_builder',
    state: 'finished',
    usage: null,
    costUsd: null,
    costComplete: true,
    ...fields,
  } as Turn;
}

function session(turns: Turn[], fields: Partial<SessionDetail> = {}): SessionDetail {
  return {
    id: 'p',
    title: 'p',
    agent: 'claude',
    first_agent_id: 'ag_builder',
    turns: turns.length,
    turnsList: turns,
    usage: createEmptyUsage(),
    ...fields,
  } as unknown as SessionDetail;
}

function row(id: string, fields: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    agent: 'claude',
    client: 'claude',
    title: id,
    started: '2026-12-07T07:00:00Z',
    last: '2026-12-07T07:00:00Z',
    open: false,
    turns: 1,
    usage: createEmptyUsage(),
    ...fields,
  } as SessionSummary;
}

async function type(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(container: HTMLElement) {
  await act(async () => {
    container.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe('1. a session has one agent', () => {
  it('has no agent picker beside Send; the header names the session’s agent', async () => {
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_2', state: 'queued' as const }));
    const r = await render(
      <ConvoColumn session={session([turn()])} resumable selectedTurn={null} onSelectTurn={() => {}} onSend={onSend} agents={AGENTS} />
    );
    expect(r.container.querySelector('[name="next_agent"]')).toBeNull();
    expect(r.container.querySelector('#c-head .c-agent')!.textContent).toBe('Builder');
    // A message names no agent: the service runs it on the session's own.
    await type(r.container.querySelector('#input') as HTMLTextAreaElement, 'go on');
    await submit(r.container);
    expect((onSend.mock.calls[0] as unknown as [string, string | undefined])[1]).toBeUndefined();
  });

  it('a new session’s first message goes to the agent it was started on', async () => {
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_1', state: 'queued' as const }));
    const r = await render(
      <ConvoColumn
        session={session([], { first_agent_id: undefined })}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={onSend}
        agents={AGENTS}
        defaultAgent="ag_reviewer"
      />
    );
    expect(r.container.querySelector('#c-head .c-agent')!.textContent).toBe('Reviewer');
    await type(r.container.querySelector('#input') as HTMLTextAreaElement, 'review this');
    await submit(r.container);
    expect((onSend.mock.calls[0] as unknown as [string, string])[1]).toBe('ag_reviewer');
  });
});

describe('2. thread status', () => {
  it('has one plain word for each of the seven statuses', () => {
    const words = THREAD_STATUSES.map(statusWord);
    expect(words).toEqual(['working', 'waiting for approval', 'answered', 'needs input', 'failed', 'rejected', 'stopped']);
  });

  it('shows on each session in the list and in the header', async () => {
    const r = await render(
      <SessionsColumn
        sessions={[row('a', { status: 'input-required', first_agent_id: 'ag_builder' }), row('b', { status: 'answered' }), row('c')]}
        selectedSessionId={null}
        onSelectSession={() => {}}
        agents={AGENTS}
      />
    );
    const status = (id: string) => r.container.querySelector(`#sessions [data-session="${id}"] .thread-status`)?.textContent ?? null;
    expect(status('a')).toBe('needs input');
    expect(status('b')).toBe('answered');
    // An older service sends none: nothing is shown.
    expect(status('c')).toBeNull();
    const h = await render(<ConvoColumn session={session([turn()])} selectedTurn={null} onSelectTurn={() => {}} status="failed" />);
    expect(h.container.querySelector('#c-head .thread-status')!.textContent).toBe('failed');
  });

  // Part B's names: a row's status and status_seq; the event's
  // session_status, turn, by and unanswered, ordered by its seq.
  it('reads session_status from the event, and orders it against a row by status_seq', () => {
    const e = ev({ session: 'p', kind: 'session.status_changed', seq: 9, session_status: 'input-required', turn: 'T1', by: 'agentbus', unanswered: true });
    const live = statusFromEvent(e)!;
    expect(live).toEqual({ status: 'input-required', unanswered: true, seq: 9 });
    expect(statusFromEvent(ev({ session: 'p', kind: 'session.status_changed', status: 'answered' as never }))).toBeUndefined();
    // An older row gives way to the event; a newer one replaces it.
    expect(withLiveStatus(row('p', { status: 'working', status_seq: 5 }), live)).toMatchObject({ status: 'input-required', unanswered: true });
    const newer = withLiveStatus(row('p', { status: 'working', status_seq: 12 }), live);
    expect(newer.status).toBe('working');
    expect(newer.unanswered).toBeUndefined();
    expect(statusLabel('input-required', true)).toBe('stopped without answering');
    expect(statusLabel('input-required')).toBe('needs input');
  });

  it('moves live on session.status_changed, at once, and a newer row wins', async () => {
    // The service's row: what GET /api/v0/sessions answers now.
    let stored: Partial<SessionSummary> = { status: 'working', status_seq: 5 };
    const base = [ev({ session: 'p', kind: 'turn.started', turn: 'T1', text: 'fix it', agent: 'claude', folder: '/w' })];
    const replay = new ReplayDataSource(jsonl(base));
    const rows = async () => (await replay.getSessions()).map((s) => ({ ...s, ...stored }));
    let onEvent: ((e: CockpitEvent) => void) | null = null;
    const source: DataSource = {
      getSessions: rows,
      getTurns: (id) => replay.getTurns(id),
      getTurn: (s, t) => replay.getTurn(s, t),
      subscribe: (cb, onSnapshot) => {
        onEvent = cb;
        rows().then((list) => onSnapshot?.(list));
        return () => {};
      },
    };
    const r = await render(<App dataSource={source} />);
    const listed = () => r.container.querySelector('#sessions [data-session="p"] .thread-status')?.textContent ?? null;
    const header = () => r.container.querySelector('#c-head .thread-status')?.textContent ?? null;
    await until(() => listed() === 'working' && header() === 'working', 'the first status');
    // The event says the session settled unanswered. The row read again
    // still holds the older change (seq 5): the event's status stands.
    await act(async () =>
      onEvent!(ev({ session: 'p', kind: 'session.status_changed', seq: 9, session_status: 'input-required', turn: 'T1', by: 'agentbus', unanswered: true }))
    );
    for (let i = 0; i < 5 && listed() !== 'stopped without answering'; i++) await flush();
    expect(listed()).toBe('stopped without answering');
    expect(header()).toBe('stopped without answering');
    // A later change is on the row (seq 12): the row wins on its next read.
    stored = { status: 'working', status_seq: 12 };
    await act(async () => onEvent!(ev({ session: 'p', kind: 'session.renamed', seq: 13 })));
    await until(() => listed() === 'working', 'the newer row');
    expect(header()).toBe('working');
    r.unmount();
  });
});

describe('3. a delivered answer is a reply card', () => {
  const prompt = [
    '[AgentBus] This message is from AgentBus, not from the person: the turn you asked for has ended, and this is its result.',
    '',
    'Agent: Reviewer (id ag_reviewer)',
    'Turn: t_c1, finished',
    'Session: c',
    'Changed files: 0',
    '',
    'Its final reply:',
    '',
    '```',
    'No findings. **Ship it.**',
    '```',
  ].join('\n');

  it('reads the origin’s reply_to', () => {
    expect(turnOrigin({ kind: 'result', session: 'c', turn: 't_c1', agent: 'ag_reviewer', reply_to: 'm_0123456789abcdef' })?.replyTo).toBe('m_0123456789abcdef');
    expect(deliveredResult(prompt)).toEqual({ state: 'finished', reply: 'No findings. **Ship it.**' });
  });

  it('shows from which agent, the ask, its status, the result and a link to the child thread, never as the person', async () => {
    const t = turn({ id: 'T2', turnNumber: 2, prompt, origin: { kind: 'result', session: 'c', turn: 't_c1', agent: 'ag_reviewer', replyTo: 'm_0123456789abcdef' } });
    const opened: string[] = [];
    const r = await render(
      <ConvoColumn
        session={session([turn(), t])}
        selectedTurn={null}
        onSelectTurn={() => {}}
        agents={AGENTS}
        onOpenSession={(id) => opened.push(id)}
        replyFacts={() => ({ status: 'answered', ask: 'review the export button' })}
      />
    );
    const card = r.container.querySelector('.tb .reply-card')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('.reply-h .t')!.textContent).toBe('from Reviewer · answers review the export button');
    expect(card.querySelector('.reply-h .d')!.textContent).toBe('answered');
    expect(card.querySelector('.md-reply')!.textContent).toBe('No findings. Ship it.');
    // Never the person's bubble, and none of AgentBus's prose.
    expect(r.container.querySelectorAll('.bubble.delivered').length).toBe(0);
    expect(r.container.textContent).not.toContain('This message is from AgentBus');
    await act(async () => card.querySelector<HTMLButtonElement>('.origin-link[data-session-link="c"]')!.click());
    expect(opened).toEqual(['c']);
  });

  it('its body is not a turn reply, so the scroll to a turn’s reply never takes it', async () => {
    const t = turn({ id: 'T2', turnNumber: 2, prompt, reply: 'Thanks, applying.', origin: { kind: 'result', session: 'c', turn: 't_c1', agent: 'ag_reviewer', replyTo: 'm_0123456789abcdef' } });
    const r = await render(<ConvoColumn session={session([turn(), t])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} />);
    const block = r.container.querySelectorAll('#convo .tb')[1];
    expect(block.querySelector('.reply-card .reply-body')!.textContent).toBe('No findings. Ship it.');
    expect(block.querySelector('.reply-card .m-agent')).toBeNull();
    // The scroll target is the agent's own reply to the delivered result.
    const replies = block.querySelectorAll('.m-agent');
    expect(replies[replies.length - 1].textContent).toBe('Thanks, applying.');
  });

  it('marks a result that is only a preview, and not a whole one', async () => {
    const origin = { kind: 'result' as const, session: 'c', turn: 't_c1', agent: 'ag_reviewer', replyTo: 'm_0123456789abcdef' };
    const cut = turn({ id: 'T2', turnNumber: 2, prompt, origin, promptTruncated: true });
    const r = await render(<ConvoColumn session={session([turn(), cut])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} />);
    expect(r.container.querySelector('.reply-card .reply-more')!.textContent).toBe('…');
    const whole = await render(<ConvoColumn session={session([turn(), { ...cut, promptTruncated: false }])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} />);
    expect(whole.container.querySelector('.reply-card .reply-more')).toBeNull();
  });

  it('an older record, with no reply_to, keeps today’s look', async () => {
    const t = turn({ id: 'T2', turnNumber: 2, prompt, origin: { kind: 'result', session: 'c', turn: 't_c1', agent: 'ag_reviewer' } });
    const r = await render(<ConvoColumn session={session([turn(), t])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} />);
    expect(r.container.querySelector('.reply-card')).toBeNull();
    expect(r.container.querySelector('.bubble.delivered')!.textContent).toContain('This message is from AgentBus');
  });
});

describe('4. every thread is listed, by agent', () => {
  const started = (session: string, turn: string, agent: string, origin?: unknown) =>
    ev({ session, kind: 'turn.started', turn, text: `do ${session}`, agent: 'claude', agent_id: agent, folder: '/w', ...(origin ? { origin } : {}) });

  it('lists asked threads too, cuts the list to one agent, and a child links back to its asker', async () => {
    const lr = liveReplay(
      [started('p', 'T1', 'ag_builder'), started('c', 'C1', 'ag_reviewer', { kind: 'asked', session: 'p', turn: 'T1' })],
      { listAgents: async () => AGENTS }
    );
    const r = await render(<App dataSource={lr.source} />);
    const listed = () => Array.from(r.container.querySelectorAll('#sessions [data-session]')).map((x) => rowSession(x));
    await until(() => listed().includes('c') && listed().includes('p'), 'both threads listed');
    await choose(r.container.querySelector('#sessions')!, 'list_agent', 'ag_reviewer');
    await until(() => !listed().includes('p'), 'only the reviewer’s threads');
    expect(listed()).toEqual(['c']);
    await choose(r.container.querySelector('#sessions')!, 'list_agent', '');
    await until(() => listed().includes('p'), 'every thread again');
    // The child thread's header links to the thread that asked.
    await act(async () => r.container.querySelector<HTMLButtonElement>('#sessions button[data-session="c"]')!.click());
    await until(() => shownSession(r.container) === 'c', 'the child open');
    await act(async () => r.container.querySelector<HTMLButtonElement>('#c-head .origin-link[data-session-link="p"]')!.click());
    await until(() => shownSession(r.container) === 'p', 'back in the asking thread');
    r.unmount();
  });
});

describe('4b. one agent picked with no sessions', () => {
  it('says so, rather than showing an empty list', async () => {
    const r = await render(
      <SessionsColumn sessions={[]} selectedSessionId={null} onSelectSession={() => {}} agents={AGENTS} listAgent="ag_reviewer" onListAgent={() => {}} />
    );
    expect(r.container.querySelector('#sessions .no-agent-sessions')!.textContent).toBe('No sessions of Reviewer.');
    const all = await render(<SessionsColumn sessions={[]} selectedSessionId={null} onSelectSession={() => {}} agents={AGENTS} listAgent={null} onListAgent={() => {}} />);
    expect(all.container.querySelector('.no-agent-sessions')).toBeNull();
  });
});

describe('4c. the agent filter when its agent is removed', () => {
  it('shows every agent again', async () => {
    let saved = AGENTS;
    const lr = liveReplay(
      [
        ev({ session: 'p', kind: 'turn.started', turn: 'T1', text: 'do p', agent: 'claude', agent_id: 'ag_builder', folder: '/w' }),
        ev({ session: 'c', kind: 'turn.started', turn: 'C1', text: 'do c', agent: 'codex', agent_id: 'ag_reviewer', folder: '/w', origin: { kind: 'asked', session: 'p', turn: 'T1' } }),
      ],
      { listAgents: async () => saved }
    );
    const r = await render(<App dataSource={lr.source} />);
    const listed = () => Array.from(r.container.querySelectorAll('#sessions [data-session]')).map((x) => rowSession(x));
    await until(() => listed().includes('c') && listed().includes('p'), 'both listed');
    await choose(r.container.querySelector('#sessions')!, 'list_agent', 'ag_reviewer');
    await until(() => !listed().includes('p'), 'the reviewer’s only');
    // The reviewer is removed: the agents are read again on settings.changed.
    saved = AGENTS.filter((a) => a.id !== 'ag_reviewer');
    await act(async () => lr.push(ev({ session: '', kind: 'settings.changed', setting: 'agents' })));
    await until(() => listed().includes('p'), 'every agent again');
    expect(listed()).toContain('c');
    expect(r.container.querySelector('#sessions .no-agent-sessions')).toBeNull();
    r.unmount();
  });
});

describe('5. Waiting on shows the whole subtree', () => {
  // Chief asked Builder; Builder's own turn ended, and it waits on the
  // review it asked Reviewer for, which runs.
  const sessions = [
    row('chief', { first_agent_id: 'ag_chief' }),
    row('b', { first_agent_id: 'ag_builder', status: 'working', origin: { kind: 'asked', session: 'chief', turn: 'T1' } }),
    row('r', { first_agent_id: 'ag_reviewer', first_agent: 'codex', status: 'working', origin: { kind: 'asked', session: 'b', turn: 'B1' } }),
  ];
  const turns: ApiTurn[] = [
    { id: 'B1', session: 'b', agent: 'claude', agent_id: 'ag_builder', folder: '/w', state: 'finished' },
    { id: 'R1', session: 'r', agent: 'codex', agent_id: 'ag_reviewer', folder: '/w', state: 'running' },
  ] as ApiTurn[];
  const turnsOf = (s: string) => turns.filter((t) => t.session === s);

  it('keeps a builder that waits on its reviewer, with the reviewer under it', () => {
    const [w] = askedWork(sessions, 'chief', turnsOf);
    expect(w).toMatchObject({ id: 'b', state: 'waiting' });
    expect(w.below!.map((n) => [n.id, n.doing])).toEqual([['r', 'running']]);
    // The same from the ons, which see no running turn of Builder's.
    const ons = [{ id: 'on_1', event: 'turn.completed', session: 'chief', filter: { session: 'b' } }];
    const [o] = askedWork(sessions, 'chief', turnsOf, ons as never, (id) => turns.find((t) => t.id === id));
    expect(o).toMatchObject({ id: 'b', state: 'waiting' });
    expect(waitTreeLine(waitTree(sessions, 'chief', turnsOf), (n) => n.agent!)).toBe('ag_builder, waiting on ag_reviewer, running');
  });

  it('with ons, lists a waiting thread only when one of this session’s ons covers it', () => {
    const byId = (id: string) => turns.find((t) => t.id === id);
    // Chief's on was taken over by another coordinator: none is Chief's now.
    const handed = [{ id: 'on_1', event: 'turn.completed', session: 'other', filter: { session: 'b' } }];
    expect(askedWork(sessions, 'chief', turnsOf, handed as never, byId)).toEqual([]);
    // An on over one of Builder's turns covers Builder too.
    const one = [{ id: 'on_2', event: 'turn.completed', session: 'chief', turn: 'B1' }];
    expect(askedWork(sessions, 'chief', turnsOf, one as never, byId).map((w) => [w.id, w.state])).toEqual([['b', 'waiting']]);
  });

  it('reads "Builder, waiting on Reviewer (Codex), running"', async () => {
    const asked = askedWork(sessions, 'chief', turnsOf);
    const r = await render(
      <ConvoColumn session={session([turn()], { id: 'chief', first_agent_id: undefined })} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} asked={asked} />
    );
    const line = r.container.querySelector('.m-asked .live-text')!;
    expect(line.querySelector('.asked-agent')!.textContent).toBe('Builder');
    expect(line.querySelector('.asked-line')!.textContent).toBe('waiting on Reviewer (Codex), running');
  });
});
