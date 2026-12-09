// @vitest-environment jsdom
// The status is the turn's state, with A2A's names (his decision, 2026-12-08):
// submitted, working, waiting-for-approval, completed, failed, canceled. Only
// AgentBus sets them (his call, 10:25: there is no input-required). Session
// rows carry the latest turn's state, for display only.
// 1. The status icons show the latest turn's state; the word is in the tooltip.
// 2. Turn views use the new names.
// 3. Nothing reads the session status any more: not status or status_seq on a
//    row, not session.status_changed. Waiting on rows come from the asked
//    turn's state.
// 4. An older service's names (queued, running, finished, stopped) are mapped
//    in one place, where each state enters the cockpit.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { runningAsks, workTree } from '../data/tree';
import { ApiTurn, outcome, TurnsClient } from '../data/jobs';
import { LiveDataSource } from '../data/LiveDataSource';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { TURN_STATES, turnState } from '../data/turnState';
import { createEmptyUsage } from '../data/turns';
import { CockpitEvent, DataSource, SessionSummary } from '../types';
import { stateLabel } from '../utils/format';
import { STATE } from '../words';
import { ev, flush, jsonl, render, unmountAll, until } from './helpers';

const BASE = 'http://cockpit.test';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function row(id: string, fields: Record<string, unknown> = {}): SessionSummary {
  return { id, title: id, agent: 'claude', client: 'claude', turns: 1, usage: createEmptyUsage(), ...fields } as unknown as SessionSummary;
}

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The App over a replayed session whose rows the test sets, with the stream's
// events in its hands.
async function app(fields: () => Record<string, unknown>, opts: { holdRereads?: boolean } = {}) {
  const base = [ev({ session: 'p', kind: 'turn.started', turn: 'T1', text: 'fix it', agent: 'claude', folder: '/w' })];
  const replay = new ReplayDataSource(jsonl(base));
  let reads = 0;
  const rows = async () => {
    // holdRereads: every read after the first never answers.
    if (opts.holdRereads && reads++ > 0) return new Promise<SessionSummary[]>(() => {});
    return (await replay.getSessions()).map((s) => ({ ...s, ...fields() }) as SessionSummary);
  };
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
  return { r, push: (e: CockpitEvent) => act(async () => onEvent!(e)) };
}

// The list's state: its icon, or, while the turn is at work, the running
// dot, whose colour carries it (his 18:30 note), its word as the tooltip.
const listed = (c: HTMLElement) => c.querySelector('#sessions [data-session="p"] .turn-state, #sessions [data-session="p"] .s-icons .live');
const header = (c: HTMLElement) => c.querySelector('#c-head .turn-state');

describe('1. the status icons show the latest turn’s state', () => {
  it('a row’s state shows in the list and the header, its word only in the tooltip, and moves when the row is read again', async () => {
    let state = 'waiting-for-approval';
    const { r, push } = await app(() => ({ state }));
    await until(() => listed(r.container)?.getAttribute('title') === 'waiting for approval' && header(r.container)?.getAttribute('title') === 'waiting for approval', 'the first state');
    expect(listed(r.container)!.textContent).toBe('');
    // The latest turn ends: the rows are read again, with its new state.
    state = 'completed';
    await push(ev({ session: 'p', kind: 'turn.completed', turn: 'T1', seq: 9 }));
    await until(() => listed(r.container)?.getAttribute('title') === 'completed', 'the new state');
    expect(header(r.container)!.getAttribute('title')).toBe('completed');
    r.unmount();
  });

  it('keeps no state of its own: a turn event alone changes nothing; the row as read is what shows', async () => {
    // His rule, 2026-12-08: a session stores no state, only its turns do.
    // The cockpit shows the row's field as given and never sets it itself.
    // The rows are not read again, so only a copy of the cockpit's own could
    // change what shows.
    const { r, push } = await app(() => ({ state: 'working' }), { holdRereads: true });
    await until(() => listed(r.container)?.getAttribute('title') === 'working', 'the row’s state');
    await push(ev({ session: 'p', kind: 'turn.completed', turn: 'T1', seq: 9 }));
    for (let i = 0; i < 3; i++) await flush();
    expect(listed(r.container)!.getAttribute('title')).toBe('working');
    expect(header(r.container)!.getAttribute('title')).toBe('working');
    r.unmount();
  });

  it('every state has its own icon and word', async () => {
    const words = TURN_STATES.map((s) => STATE[s]);
    expect(words).toEqual(['submitted', 'working', 'waiting for approval', 'completed', 'failed', 'canceled']);
    expect(TURN_STATES as readonly string[]).not.toContain('input-required');
  });
});

describe('2. turn views use the new names', () => {
  it('the turn and queue labels say submitted, working, completed, canceled', () => {
    const t = (state: string) => ({ id: 't', session: 's', agent: 'claude', folder: '', state }) as ApiTurn;
    expect(['submitted', 'working', 'waiting-for-approval', 'completed', 'failed', 'canceled'].map((s) => outcome(t(s)).label)).toEqual([
      'submitted',
      'working',
      'waiting for approval',
      'completed',
      'failed',
      'canceled',
    ]);
    expect(stateLabel({ state: 'working' })).toBe('working');
    expect(stateLabel({ state: 'completed' })).toBe('completed');
    expect(stateLabel({ state: 'completed', stopped: true })).toBe('canceled');
    // An older record's outcome word reads in the new name too.
    expect(stateLabel({ state: 'completed', outcome: 'finished' })).toBe('completed');
  });
});

describe('3. nothing reads the session status', () => {
  it('a row’s status and a session.status_changed show nothing', async () => {
    const { r, push } = await app(() => ({ status: 'input-required', status_seq: 5 }));
    await until(() => !!r.container.querySelector('#sessions [data-session="p"]'), 'the row');
    await flush();
    expect(listed(r.container)).toBeNull();
    await push(ev({ session: 'p', kind: 'session.status_changed', seq: 9, session_status: 'input-required', unanswered: true }));
    for (let i = 0; i < 3; i++) await flush();
    expect(listed(r.container)).toBeNull();
    expect(header(r.container)).toBeNull();
    expect(r.container.textContent).not.toContain('stopped without answering');
    expect(r.container.textContent).not.toContain('needs input');
    r.unmount();
  });

  it('Waiting on lists an asked thread by its turn’s state, never by a status', () => {
    const sessions = [
      row('chief'),
      // A status that says working, but no turn of it is at work: not listed.
      row('b', { status: 'working', origin: { kind: 'asked', session: 'chief', turn: 'T1' } }),
      // A turn held by an Ask rule is at work: listed, with its state.
      row('r', { origin: { kind: 'asked', session: 'chief', turn: 'T1' } }),
    ];
    const turns = [
      { id: 'B1', session: 'b', agent: 'claude', folder: '/w', state: 'completed' },
      { id: 'R1', session: 'r', agent: 'codex', folder: '/w', state: 'waiting-for-approval' },
    ] as ApiTurn[];
    const waits = runningAsks(workTree(sessions, (s) => turns.filter((t) => t.session === s)), 'chief');
    expect(waits.map((w) => [w.id, w.doing])).toEqual([['r', 'waiting-for-approval']]);
  });
});

describe('4. an older service’s names are mapped in one place', () => {
  it('maps queued, running, finished and stopped, and keeps the new names', () => {
    // input-required is no state any more: a turn an older service marked so
    // ran to its end, so it reads as completed. "needs input" too.
    expect(turnState('input-required')).toBe('completed');
    expect(turnState('needs input')).toBe('completed');
    expect(['queued', 'running', 'finished', 'stopped', 'failed'].map(turnState)).toEqual(['submitted', 'working', 'completed', 'canceled', 'failed']);
    for (const s of TURN_STATES) expect(turnState(s)).toBe(s);
    expect(turnState('constructor')).toBeUndefined();
    expect(turnState(undefined)).toBeUndefined();
  });

  it('the live source maps the session rows and the turns it reads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === '/api/v0/sessions') {
          return json({ store: 'st', seq: 5, sessions: [{ ...row('a'), state: 'running' }, { ...row('b'), state: 'finished' }, { ...row('c'), state: 'input-required' }], next_before: null });
        }
        if (url.pathname === '/api/v0/turns') {
          const t = (id: string, state: string, n: number) => ({ id, session: 'a', agent: 'claude', folder: '/w', started_seq: n, started: '2026-12-08T09:00:00Z', state, number: n });
          return json({ store: 'st', seq: 5, turns: [t('T3', 'running', 3), t('T2', 'stopped', 2), t('T1', 'finished', 1)], next_before: null });
        }
        return json({ error: 'unexpected' }, 500);
      })
    );
    const src = new LiveDataSource({ baseUrl: BASE });
    expect((await src.getSessions()).map((s) => s.state)).toEqual(['working', 'completed', 'completed']);
    const turns = (await src.getTurns('a')).turns;
    expect(turns.map((t) => [t.id, t.state])).toEqual([
      ['T1', 'completed'],
      ['T2', 'canceled'],
      ['T3', 'working'],
    ]);
    expect(turns[1].stopped).toBe(true);
  });

  it('the turn list maps its rows', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ turns: [{ id: 'q', session: 's', agent: 'claude', folder: '', state: 'queued' }, { id: 'w', session: 's', agent: 'claude', folder: '', state: 'working' }] }))
    );
    const rows = await new TurnsClient(BASE, 'tok').listTurns();
    expect(rows.map((t) => t.state)).toEqual(['submitted', 'working']);
  });
});
