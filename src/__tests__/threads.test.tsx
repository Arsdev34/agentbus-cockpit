// @vitest-environment jsdom
// Threads (0.6.14): a session has one agent and a place in the tree of asks.
// The picker beside Send is gone and the header names the agent; a delivered
// answer is a reply card; the person's sessions are listed, filterable by
// agent; and Waiting on shows the whole subtree. The status shown is the
// latest turn's state (turnState.test.tsx).
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn } from '../components/ConvoColumn';
import { SessionsColumn } from '../components/SessionsColumn';
import { askedWork, waitTree } from '../data/askedWork';
import { ApiTurn } from '../data/jobs';
import { deliveredResult } from '../data/replies';
import { createEmptyUsage, turnOrigin } from '../data/turns';
import { SavedAgent, SessionDetail, SessionSummary, Turn } from '../types';
import { choose, ev, liveReplay, render, rowSession, unmountAll, until } from './helpers';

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
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_2', state: 'submitted' as const }));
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
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_1', state: 'submitted' as const }));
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

  it('shows from which agent, the ask, the asked turn’s state, the result and a link to the child thread, never as the person', async () => {
    const t = turn({ id: 'T2', turnNumber: 2, prompt, origin: { kind: 'result', session: 'c', turn: 't_c1', agent: 'ag_reviewer', replyTo: 'm_0123456789abcdef' } });
    const opened: string[] = [];
    const r = await render(
      <ConvoColumn
        session={session([turn(), t])}
        selectedTurn={null}
        onSelectTurn={() => {}}
        agents={AGENTS}
        onOpenSession={(id) => opened.push(id)}
        replyFacts={() => ({ ask: 'review the export button' })}
      />
    );
    const card = r.container.querySelector('.tb .reply-card')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('.reply-h .t')!.textContent).toBe('from Reviewer · answers review the export button');
    // The result says "finished": an older service's word, read as A2A's.
    expect(card.querySelector('.reply-h .d')!.textContent).toBe('completed');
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

describe('4. the person’s sessions are listed, by agent', () => {
  const started = (session: string, turn: string, agent: string, origin?: unknown) =>
    ev({ session, kind: 'turn.started', turn, text: `do ${session}`, agent: 'claude', agent_id: agent, folder: '/w', ...(origin ? { origin } : {}) });

  it('lists asked agent threads and cuts the list to one agent', async () => {
    const lr = liveReplay(
      [started('p', 'T1', 'ag_builder'), started('q', 'Q1', 'ag_reviewer'), started('c', 'C1', 'ag_reviewer', { kind: 'asked', session: 'p', turn: 'T1' })],
      { listAgents: async () => AGENTS }
    );
    const r = await render(<App dataSource={lr.source} />);
    const listed = () => Array.from(r.container.querySelectorAll('#sessions [data-session]')).map((x) => rowSession(x));
    await until(() => listed().includes('q') && listed().includes('p') && listed().includes('c'), 'all three listed');
    await choose(r.container.querySelector('#sessions')!, 'list_agent', 'ag_reviewer');
    await until(() => !listed().includes('p'), 'only the reviewer’s sessions');
    expect([...listed()].sort()).toEqual(['c', 'q']);
    await choose(r.container.querySelector('#sessions')!, 'list_agent', '');
    await until(() => listed().includes('p'), 'every agent again');
    r.unmount();
  });

  it('an asked thread’s header links back to its asker', async () => {
    const onOpen = vi.fn();
    const r = await render(
      <ConvoColumn
        session={session([turn({ sessionId: 'c' })], { id: 'c', origin: { kind: 'asked', session: 'p', turn: 'T1' } } as Partial<SessionDetail>)}
        selectedTurn={null}
        onSelectTurn={() => {}}
        onOpenSession={onOpen}
      />
    );
    await act(async () => r.container.querySelector<HTMLButtonElement>('#c-head .origin-link[data-session-link="p"]')!.click());
    expect(onOpen).toHaveBeenCalledWith('p');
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
        ev({ session: 'c', kind: 'turn.started', turn: 'C1', text: 'do c', agent: 'codex', agent_id: 'ag_reviewer', folder: '/w' }),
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
    row('b', { first_agent_id: 'ag_builder', origin: { kind: 'asked', session: 'chief', turn: 'T1' } }),
    row('r', { first_agent_id: 'ag_reviewer', first_agent: 'codex', agent: 'codex', origin: { kind: 'asked', session: 'b', turn: 'B1' } }),
  ];
  const turns: ApiTurn[] = [
    { id: 'B1', session: 'b', agent: 'claude', agent_id: 'ag_builder', folder: '/w', state: 'completed' },
    { id: 'R1', session: 'r', agent: 'codex', agent_id: 'ag_reviewer', folder: '/w', state: 'working' },
  ] as ApiTurn[];
  const turnsOf = (s: string) => turns.filter((t) => t.session === s);

  it('keeps a builder that waits on its reviewer, with the reviewer under it', () => {
    const [w] = askedWork(sessions, 'chief', turnsOf);
    expect(w).toMatchObject({ id: 'b', state: 'waiting' });
    expect(w.below!.map((n) => [n.id, n.doing])).toEqual([['r', 'working']]);
    // The same from the ons, which see no running turn of Builder's.
    const ons = [{ id: 'on_1', event: 'turn.completed', session: 'chief', filter: { session: 'b' } }];
    const [o] = askedWork(sessions, 'chief', turnsOf, ons as never, (id) => turns.find((t) => t.id === id));
    expect(o).toMatchObject({ id: 'b', state: 'waiting' });
    const tree = waitTree(sessions, 'chief', turnsOf);
    expect(tree.map((n) => [n.agent, n.doing, n.below.map((b) => [b.agent, b.doing])])).toEqual([['ag_builder', 'waiting', [['ag_reviewer', 'working']]]]);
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

  it('reads Builder "waiting on 1", with Reviewer a child row under it, working (0.6.15)', async () => {
    const asked = askedWork(sessions, 'chief', turnsOf);
    const r = await render(
      <ConvoColumn session={session([turn()], { id: 'chief', first_agent_id: undefined })} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} asked={asked} />
    );
    const rows = [...r.container.querySelectorAll('.waiting-on .status-row')];
    expect(rows.map((x) => x.querySelector('.row-state')!.textContent)).toEqual(['waiting on 1', 'working']);
    expect(rows.map((x) => x.getAttribute('data-look'))).toEqual(['warn', 'run']);
    expect(rows.map((x) => x.classList.contains('child'))).toEqual([false, true]);
    expect(rows[1].querySelector('.row-who')!.textContent).toBe('Codex');
  });
});
