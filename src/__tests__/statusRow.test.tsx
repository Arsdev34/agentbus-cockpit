// @vitest-environment jsdom
// One standard for every status row (his call 2026-12-08 21:50): Waiting on,
// its child rows and the session list all read
// kind · title · who runs it · state · time · Stop, with colour for the
// state and no icons.
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { SessionsColumn } from '../components/SessionsColumn';
import { AskedWork } from '../data/askedWork';
import { ApiCommand } from '../data/jobs';
import { rowWho, stateLook } from '../data/statusRow';
import { sessionAgent } from '../data/sessionAgent';
import { createEmptyUsage } from '../data/turns';
import { withTurnState } from '../data/turnState';
import { SavedAgent, SessionDetail, SessionSummary } from '../types';
import { click, ev, render } from './helpers';

const AGENTS: SavedAgent[] = [{ id: 'ag_rev', name: 'Reviewer', harness: 'claude', access: 'subscription', model: 'opus' } as SavedAgent];
const SESSION = { id: 'p', title: 'p', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;

// Made where it is used, so its time is read from the clock the test holds.
const agentWork = (): AskedWork => ({ id: 'b1', agent: 'ag_rev', harness: 'claude', turn: 't_b1', state: 'working', sinceMs: Date.now() - 65_000, title: 'Review the diff' });
const shellWork: AskedWork = { id: 'sh1', harness: 'shell', turn: 't_sh1', state: 'working', sinceMs: Date.now() - 5_000, title: 'npm test' };
const cmd = (f: Partial<ApiCommand> = {}): ApiCommand =>
  ({ id: 'c_1', line: 'make gate', state: 'working', session: '', turn: 'T1', workspace: 'w', created: new Date(Date.now() - 5000).toISOString(), ...f }) as ApiCommand;

const waiting = (props: Partial<React.ComponentProps<typeof ConvoColumn>>) =>
  render(<ConvoColumn session={SESSION} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} pending={[]} onPending={() => {}} keyed {...props} />);
const rowsOf = (c: HTMLElement) => [...c.querySelectorAll('.waiting-on .status-row')];
const part = (row: Element, cls: string) => row.querySelector(cls)?.textContent ?? null;

describe('every status row has one standard', () => {
  it('a shell row says command and shell', async () => {
    expect(rowWho({ harness: 'shell' })).toEqual({ kind: 'command', who: 'shell' });
    const r = await waiting({ asked: [shellWork], agentCommands: [cmd()] });
    const rows = rowsOf(r.container);
    expect(rows.map((x) => part(x, '.wait-type'))).toEqual(['command', 'command']);
    expect(rows.map((x) => part(x, '.row-who'))).toEqual(['shell', 'shell']);
    r.unmount();
  });

  it('an agent row says agent and the harness with its model', async () => {
    expect(rowWho({ agent: 'ag_rev' }, AGENTS)).toEqual({ kind: 'agent', who: 'Claude Code · opus' });
    expect(rowWho({ harness: 'codex', model: 'gpt-6' })).toEqual({ kind: 'agent', who: 'Codex · gpt-6' });
    // The clock holds still from the fixture to the assertion.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-08T21:00:00Z'));
    const r = await waiting({ asked: [agentWork()] });
    const [row] = rowsOf(r.container);
    expect(part(row, '.wait-type')).toBe('agent');
    expect(part(row, '.live-text')).toBe('Review the diff · Claude Code · opus · working · 1m 5s');
    r.unmount();
    vi.useRealTimers();
  });

  it('a row takes shell from its session’s own agent, and guesses nothing when it names none', () => {
    const own = sessionAgent({ agent: 'shell' });
    expect(rowWho({ agent: own.id, harness: own.harness })).toEqual({ kind: 'command', who: 'shell' });
    expect(rowWho({})).toEqual({ kind: 'agent', who: '' });
  });

  it('each of the six states gives its word and colour', () => {
    expect(
      ['submitted', 'working', 'waiting-for-approval', 'completed', 'failed', 'canceled'].map((s) => {
        const l = stateLook(s);
        return [l.word, l.cls];
      })
    ).toEqual([
      ['submitted', 'dim'],
      ['working', 'run'],
      ['waiting for approval', 'warn'],
      ['completed', 'dim'],
      ['failed', 'bad'],
      ['canceled', 'dim'],
    ]);
  });

  it('"waiting on N" shows when the row’s own turn is done and its children are not', async () => {
    expect(stateLook('completed', 2)).toEqual({ word: 'waiting on 2', cls: 'warn' });
    const below = [
      { id: 'r1', agent: 'ag_rev', harness: 'claude', doing: 'working' as const, below: [] },
      { id: 'r2', harness: 'shell', doing: 'submitted' as const, below: [] },
    ];
    const r = await waiting({ asked: [{ id: 'b1', agent: 'ag_rev', harness: 'claude', state: 'waiting', title: 'Build', below }] });
    const rows = rowsOf(r.container);
    expect(rows.map((x) => part(x, '.row-state'))).toEqual(['waiting on 2', 'working', 'submitted']);
    expect(rows[0].getAttribute('data-look')).toBe('warn');
    expect(rows.map((x) => part(x, '.wait-type'))).toEqual(['agent', 'agent', 'command']);
    r.unmount();
    // The session list shows the same.
    const s = { id: 'p', title: 'Coordinator', agent: 'claude', turns: 1, usage: createEmptyUsage(), last: '2026-12-08T10:00:00Z' } as unknown as SessionSummary;
    const list = await render(<SessionsColumn sessions={[s]} selectedSessionId={null} onSelectSession={() => {}} agents={AGENTS} waitingOn={{ p: 3 }} />);
    expect(part(list.container.querySelector('#sessions .status-row')!, '.row-state')).toBe('waiting on 3');
    list.unmount();
  });

  it('never shows "running": an older service’s running reads working', async () => {
    expect(stateLook('running')).toEqual({ word: 'working', cls: 'run' });
    // As read from an older service: its state is mapped where it enters (jobs.ts).
    const r = await waiting({ asked: [shellWork], agentCommands: [withTurnState(cmd({ state: 'running' as never }))] });
    expect(rowsOf(r.container).length).toBe(2);
    expect(r.container.querySelector('.waiting-on')!.textContent).not.toMatch(/running/);
    expect(r.container.querySelector('.waiting-on .run-spin, .waiting-on .turn-state, .waiting-on svg.state')).toBeNull();
    r.unmount();
  });

  it('Stop sits in the same place in Waiting on, its child rows and the session list', async () => {
    const lastIsStop = (row: Element) => row.lastElementChild!.classList.contains('row-stop') && !!row.lastElementChild!.querySelector('.wait-stop');
    // Waiting on: a head row and, opened, its turns as child rows.
    const stop = vi.fn(async () => 'stopping' as const);
    const two: AskedWork[] = [agentWork(), { ...agentWork(), turn: 't_b2', state: 'submitted', sinceMs: undefined }];
    const r = await waiting({ asked: two, onStopAsked: stop });
    await click(r.container.querySelector('.wait-more'));
    const rows = rowsOf(r.container);
    expect(rows.map((x) => x.classList.contains('child'))).toEqual([false, true, true]);
    expect(rows.every(lastIsStop)).toBe(true);
    r.unmount();
    // The session list: a running session's row.
    const s = { id: 'p', title: 'Coordinator', agent: 'claude', state: 'working', turns: 1, usage: createEmptyUsage(), last: '2026-12-08T10:00:00Z' } as unknown as SessionSummary;
    const live = { p: { turn: 'T1', events: [ev({ session: 'p', kind: 'turn.started', turn: 'T1', text: 'go', agent: 'claude', time: new Date().toISOString() })] } };
    const onStopTurn = vi.fn(async () => 'stopping');
    const list = await render(<SessionsColumn sessions={[s]} selectedSessionId={null} onSelectSession={() => {}} agents={AGENTS} live={live} onStopTurn={onStopTurn} />);
    const row = list.container.querySelector('#sessions .status-row')!;
    expect(lastIsStop(row)).toBe(true);
    expect(part(row, '.wait-type')).toBe('agent');
    expect(part(row, '.row-state')).toBe('working');
    await click(row.querySelector('.wait-stop'));
    expect(onStopTurn).toHaveBeenCalledWith('T1');
    expect(part(row, '.wait-stop')).toBe('Stopping…');
    list.unmount();
  });

  it('a row that now shows another turn offers Stop afresh, not "Stopping…"', async () => {
    const s = { id: 'p', title: 'Coordinator', agent: 'claude', state: 'working', turns: 1, usage: createEmptyUsage(), last: '2026-12-08T10:00:00Z' } as unknown as SessionSummary;
    const liveOf = (turn: string) => ({ p: { turn, events: [ev({ session: 'p', kind: 'turn.started', turn, text: 'go', agent: 'claude', time: new Date().toISOString() })] } });
    const onStopTurn = vi.fn(async () => 'stopping');
    const view = (turn: string) => <SessionsColumn sessions={[s]} selectedSessionId={null} onSelectSession={() => {}} agents={AGENTS} live={liveOf(turn)} onStopTurn={onStopTurn} />;
    const list = await render(view('T1'));
    await click(list.container.querySelector('#sessions .wait-stop'));
    expect(part(list.container.querySelector('#sessions .status-row')!, '.wait-stop')).toBe('Stopping…');
    await act(async () => list.root.render(view('T2')));
    const stop = list.container.querySelector<HTMLButtonElement>('#sessions .wait-stop')!;
    expect(stop.textContent).toBe('Stop');
    expect(stop.disabled).toBe(false);
    list.unmount();
  });
});
