// @vitest-environment jsdom
// Agents ask agents. A delivered result shows as such and names the agent that
// did the work and links to the session it ran in; a turn another agent asked
// for says so. An asked session stays off the sessions list, so the asking
// conversation is where the person opens it: from the delivered result, and
// from the line asked work shows while it runs. The live source reads origin
// from the turn list.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { createEmptyUsage } from '../data/turns';
import { SavedAgent, SessionDetail, Turn } from '../types';
import { runningAsks, workTree } from '../data/tree';
import { ApiTurn, QueueSource } from '../data/jobs';
import { ev, liveReplay, render, rowSession, shownSession, flushTurns, until, untilAdvanced } from './helpers';
import { RUNNER_WAIT_MS } from '../data/liveStatus';

const SAVED: SavedAgent[] = [
  { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' },
  { id: 'deepseek', name: 'DeepSeek flash', harness: 'claude', access: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' },
];

function turn(id: string, n: number, fields: Partial<Turn> = {}): Turn {
  return {
    id,
    turnNumber: n,
    sessionId: 'p',
    startedAt: '2026-11-09T01:00:00Z',
    prompt: `prompt ${id}`,
    agent: 'claude',
    agentId: 'claude',
    state: 'completed',
    usage: null,
    costUsd: null,
    costComplete: true,
    ...fields,
  };
}

function session(turns: Turn[]): SessionDetail {
  return {
    id: 'p',
    title: 'p',
    agent: 'claude',
    turns: turns.length,
    turnsList: turns,
    usage: createEmptyUsage(),
  } as unknown as SessionDetail;
}

describe('asked work in the conversation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a delivered result says who did the work; with no way to open a session, no link', async () => {
    const s = session([
      turn('T1', 1, { prompt: 'run all two on this' }),
      turn('T2', 2, {
        prompt: '[AgentBus] This message is from AgentBus, not from the person',
        origin: { kind: 'result', session: 'child1', turn: 'tc', turnKind: 'turn', agent: 'deepseek' },
      }),
      turn('T3', 3, { origin: { kind: 'result', session: 'rs', turnKind: 'review', agent: 'codex' } }),
    ]);
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} />);
    const lines = Array.from(r.container.querySelectorAll('.m-origin')).map((x) => x.textContent);
    expect(lines).toEqual([
      'Result from DeepSeek flash, sent by AgentBus',
      'Result from Codex, sent by AgentBus',
    ]);
    // No link opens the session that did the work.
    expect(r.container.querySelector('.m-origin .origin-link')).toBeNull();
    const bubbles = r.container.querySelectorAll('.tb .bubble');
    expect(bubbles[0].classList.contains('delivered')).toBe(false);
    expect(bubbles[1].classList.contains('delivered')).toBe(true);
    r.unmount();
  });

  it('a delivered result is itself the link to the session the work ran in; it opens that, not the turn', async () => {
    const s = session([
      turn('T1', 1, { prompt: 'run all two on this' }),
      turn('T2', 2, {
        prompt: '[AgentBus] This message is from AgentBus, not from the person',
        origin: { kind: 'result', session: 'child1', turn: 'tc', turnKind: 'turn', agent: 'deepseek' },
      }),
    ]);
    const opened: string[] = [];
    const picked: string[] = [];
    const r = await render(
      <ConvoColumn
        session={s}
        selectedTurn={null}
        onSelectTurn={(t) => picked.push(t.id)}
        agents={SAVED}
        onOpenSession={(id) => opened.push(id)}
      />
    );
    const line = r.container.querySelector('.m-origin')!;
    // No extra words: the label is the link.
    expect(line.textContent).toBe('Result from DeepSeek flash, sent by AgentBus');
    const link = line.querySelector<HTMLButtonElement>('button.origin-link')!;
    expect(link.textContent).toBe(line.textContent);
    expect(link.classList.contains('link-btn')).toBe(true);
    await act(async () => link.click());
    expect(opened).toEqual(['child1']);
    expect(picked).toEqual([]);
    r.unmount();
  });

  it('an asked turn says so; with no way to open a session, no link', async () => {
    const s = session([turn('C1', 1, { origin: { kind: 'asked', session: 'p0', turn: 'T1' } })]);
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} />);
    expect(r.container.querySelector('.m-origin')!.textContent).toBe('Asked by another agent');
    expect(r.container.querySelector('.origin-link')).toBeNull();
    r.unmount();
  });

  it('an asked turn is itself the link back to the session that asked', async () => {
    const s = session([turn('C1', 1, { origin: { kind: 'asked', session: 'p0', turn: 'T1' } })]);
    const opened: string[] = [];
    const picked: string[] = [];
    const r = await render(
      <ConvoColumn session={s} selectedTurn={null} onSelectTurn={(t) => picked.push(t.id)} agents={SAVED} onOpenSession={(id) => opened.push(id)} />
    );
    const line = r.container.querySelector('.m-origin')!;
    expect(line.textContent).toBe('Asked by another agent');
    const link = line.querySelector<HTMLButtonElement>('button.origin-link[data-session-link="p0"]')!;
    expect(link.textContent).toBe('Asked by another agent');
    await act(async () => link.click());
    expect(opened).toEqual(['p0']);
    expect(picked).toEqual([]);
    r.unmount();
  });

  it('the live source reads origin from GET /api/v0/turns, and leaves out a kind it does not know', async () => {
    const row = (id: string, seq: number, origin?: unknown) => ({
      id,
      session: 'p',
      agent: 'claude',
      folder: '/w',
      prompt: id,
      started_seq: seq,
      started: '2026-11-09T01:00:00Z',
      state: 'completed',
      usage: null,
      cost_usd: 0,
      cost_complete: true,
      origin,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            store: 'st',
            seq: 9,
            turns: [
              row('T3', 3, { kind: 'later' }),
              row('T2', 2, { kind: 'result', session: 'c', turn: 'tc', turn_kind: 'review', agent: 'codex' }),
              row('T1', 1),
            ],
            next_before: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    const list = await new LiveDataSource({ baseUrl: 'http://cockpit.test' }).getTurns('p');
    expect(list.turns.map((t) => t.origin)).toEqual([
      undefined,
      { kind: 'result', session: 'c', turn: 'tc', turnKind: 'review', agent: 'codex' },
      undefined,
    ]);
  });
});

describe('asked work across sessions', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const started = (session: string, turn: string, text: string, agent: string, origin?: unknown) => [
    ev({ session, kind: 'turn.started', turn, text, agent, agent_id: agent, folder: '/w', ...(origin ? { origin } : {}) }),
    ev({ session, kind: 'model.requested', turn, exchange: `x-${turn}`, model: 'm' }),
    ev({ session, kind: 'model.responded', turn, exchange: `x-${turn}`, status: 200, text: 'ok', stop_reason: 'end_turn' }),
    ev({ session, kind: 'turn.completed', turn, exchange: `x-${turn}`, outcome: 'finished' }),
  ];
  const parent = [
    ...started('p', 'T1', 'run codex on this', 'claude'),
    ...started('p', 'T2', '[AgentBus] result', 'claude', { kind: 'result', session: 'c', turn: 'C1', turn_kind: 'turn', agent: 'codex' }),
    ...started('p', 'T3', '[AgentBus] result', 'claude', { kind: 'result', session: 'n', turn: 'N1', job_kind: 'turn', agent: 'codex' }),
  ];
  const child = (id: string, turn: string) => started(id, turn, 'do it', 'codex', { kind: 'asked', session: 'p', turn: 'T1' });

  it('the replay source reads origin from turn.started', async () => {
    const lr = liveReplay([...parent, ...child('c', 'C1')]);
    const turns = (await lr.source.getTurns('p')).turns;
    expect(turns.map((t) => t.origin?.kind)).toEqual([undefined, 'result', 'result']);
    expect((await lr.source.getTurns('c')).turns[0].origin).toEqual({ kind: 'asked', session: 'p', turn: 'T1', turnKind: undefined, agent: undefined });
  });

  it('the list shows the person session, not its asked child; a finished asked child opens from its result', async () => {
    const lr = liveReplay([...parent, ...child('c', 'C1')], { listAgents: async () => SAVED });
    const r = await render(<App dataSource={lr.source} />);
    // The person's session is shown, with its two delivered results as text.
    await until(() => shownSession(r.container) === 'p' && r.container.querySelectorAll('.m-origin').length === 2, 'the parent');
    const listed = () => Array.from(r.container.querySelectorAll('#sessions [data-session]')).map((x) => rowSession(x));
    expect(listed()).toContain('p');
    // An asked session is not listed (2026-12-09): it opens from its asker.
    expect(listed()).not.toContain('c');
    // The finished child shows no waiting line; its result links to it.
    expect(r.container.querySelector('.waiting-on')).toBeNull();
    const link = r.container.querySelector<HTMLButtonElement>('.m-origin .origin-link[data-session-link="c"]')!;
    expect(link).not.toBeNull();
    await act(async () => link.click());
    await until(() => shownSession(r.container) === 'c', 'the asked child open');
    // It opens and stays open.
    expect(r.container.querySelector('.m-origin')!.textContent).toBe('Asked by another agent');
    await flushTurns();
    expect(shownSession(r.container)).toBe('c');
    // Its "Asked by another agent" leads back to the session that asked.
    await act(async () => r.container.querySelector<HTMLButtonElement>('.m-origin .origin-link[data-session-link="p"]')!.click());
    await until(() => shownSession(r.container) === 'p', 'back in the asking session');
    r.unmount();
  });

  it('a running asked session shows a waiting line that opens it, gone when it ends', async () => {
    // The parent's own turn is idle; a child it asked is still running: its
    // run holds it open (run.started, no run.ended yet).
    const runningParent = [...started('p', 'T1', 'run codex on this', 'claude')];
    const runningChild = [
      ev({ session: 'c', kind: 'run.started', hold: 'h-c', agent: 'codex', agent_id: 'codex', folder: '/w' }),
      ev({ session: 'c', kind: 'turn.started', turn: 'C1', text: 'do it', agent: 'codex', agent_id: 'codex', folder: '/w', origin: { kind: 'asked', session: 'p', turn: 'T1' } }),
      ev({ session: 'c', kind: 'model.requested', turn: 'C1', exchange: 'x-C1', model: 'm' }),
    ];
    const lr = liveReplay([...runningParent, ...runningChild], { listAgents: async () => SAVED });
    const r = await render(<App dataSource={lr.source} />);
    await until(
      () => shownSession(r.container) === 'p' && r.container.querySelector('.waiting-on .wait-row[data-session="c"] .wait-state')?.textContent === 'working' && !!r.container.querySelector('.waiting-on .wait-row[data-session="c"] .wait-title .origin-link'),
      'the asking session with a waiting line'
    );
    const listed = () => Array.from(r.container.querySelectorAll('#sessions [data-session]')).map((x) => rowSession(x));
    expect(listed()).not.toContain('c'); // an asked session is not listed
    expect(r.container.querySelector('#c-waiting')).toBeNull(); // no line above the conversation
    expect(r.container.querySelectorAll('.m-origin').length).toBe(0); // no result delivered yet
    // The child's run ends: the waiting line goes.
    lr.push(ev({ session: 'c', kind: 'run.ended', hold: 'h-c' }));
    await until(() => r.container.querySelector('.waiting-on .wait-row') === null, 'the waiting line gone');
    r.unmount();
  });

  it('the running line of asked work opens the asked session', async () => {
    const runningParent = [...started('p', 'T1', 'run codex on this', 'claude')];
    const runningChild = [
      ev({ session: 'c', kind: 'run.started', hold: 'h-c', agent: 'codex', agent_id: 'codex', folder: '/w' }),
      ev({ session: 'c', kind: 'turn.started', turn: 'C1', text: 'do it', agent: 'codex', agent_id: 'codex', folder: '/w', origin: { kind: 'asked', session: 'p', turn: 'T1' } }),
      ev({ session: 'c', kind: 'model.requested', turn: 'C1', exchange: 'x-C1', model: 'm' }),
    ];
    const lr = liveReplay([...runningParent, ...runningChild], { listAgents: async () => SAVED });
    const r = await render(<App dataSource={lr.source} />);
    await until(() => shownSession(r.container) === 'p' && !!r.container.querySelector('.waiting-on .wait-row[data-session="c"] .wait-title .origin-link'), 'the running line');
    await act(async () => r.container.querySelector<HTMLButtonElement>('.waiting-on .wait-row[data-session="c"] .wait-title .origin-link')!.click());
    await until(() => shownSession(r.container) === 'c', 'the asked session open');
    r.unmount();
  });

  it('queued asked work shows at the foot and dots its asking row, then runs, then goes', async () => {
    const parentIdle = [...started('p', 'T1', 'review my changes', 'claude')];
    // The child is recorded (its asked origin), but no run holds it: the turn
    // list is what says it waits, then runs.
    const childRow = [
      ev({ session: 'c', kind: 'turn.started', turn: 'C1', text: 'review', agent: 'codex', agent_id: 'codex', folder: '/w', origin: { kind: 'asked', session: 'p', turn: 'T1' } }),
    ];
    vi.useFakeTimers();
    let rows: ApiTurn[] = [{ id: 'C1', session: 'c', agent: 'codex', agent_id: 'codex', folder: '/w', state: 'submitted', asked: '2026-11-24T14:50:50Z' }];
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => rows, stop: async () => {} };
    const lr = liveReplay([...parentIdle, ...childRow], { listAgents: async () => SAVED });
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    const line = () => {
      const row = r.container.querySelector('.waiting-on .wait-row[data-session="c"]');
      if (!row) return null;
      const time = row.querySelector('.wait-time')?.textContent;
      return `${row.querySelector('.wait-state')!.textContent}${time ? ` ${time}` : ''}`;
    };
    const dotted = () =>
      Array.from(r.container.querySelectorAll('#sessions [data-session]')).some((x) => rowSession(x) === 'p' && x.querySelector('.s-icons .live'));
    // Just queued: submitted, however long it waits.
    await until(() => shownSession(r.container) === 'p' && line() === 'submitted', 'the waiting line');
    expect(dotted()).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RUNNER_WAIT_MS + 500);
    });
    await untilAdvanced(() => line() === 'submitted', 'the queued line', queue.pollMs!);
    expect(dotted()).toBe(true);
    // A runner starts it.
    rows = [{ ...rows[0], state: 'working', started: new Date(Date.now() - 3000).toISOString() }];
    await untilAdvanced(() => /^working \d+s$/.test(line() ?? ''), 'the running line', queue.pollMs!);
    expect(dotted()).toBe(true);
    // It ends: the line and the dot go.
    rows = [{ ...rows[0], state: 'completed', ended: new Date().toISOString() }];
    await untilAdvanced(() => line() === null, 'the line gone', queue.pollMs!);
    expect(dotted()).toBe(false);
    r.unmount();
  });
});


describe('an asked-work row names the session', () => {
  const at = (id: string, f: Partial<ApiTurn>): ApiTurn => ({ id, session: 'b1', agent: 'codex', agent_id: 'codex', folder: '/f', state: 'submitted', ...f }) as ApiTurn;
  const sessions = [
    { id: 'c1', title: 'coordinator' },
    { id: 'b1', title: 'Build the export button for the reports page and its tests', origin: { kind: 'asked', session: 'c1', turn: 'T1' } },
  ] as never[];
  const turns = [
    at('tb2', { number: 2, state: 'working', asked: '2026-11-27T10:00:00Z', started: '2026-11-27T10:00:01Z' }),
    at('tb3', { number: 3, state: 'submitted', asked: '2026-11-27T10:01:00Z', ahead: 1 }),
  ];

  it('the line shows the title first, cut short, whole on hover', async () => {
    const s = { id: 'c1', title: 'coordinator', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
    const waits = runningAsks(workTree(sessions, (id) => turns.filter((t) => t.session === id).map((t) => ({ ...t, state: 'submitted' }) as ApiTurn)), 'c1');
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} waits={waits} />);
    const t = r.container.querySelector('.waiting-on .wait-row .wait-title')!;
    expect(t.getAttribute('title')).toBe('Build the export button for the reports page and its tests');
    expect(t.textContent).toBe('Build the export button for the reports page…');
    expect(r.container.querySelector('.waiting-on .wait-row .wait-state')!.textContent).toBe('submitted');
    r.unmount();
  });
});
