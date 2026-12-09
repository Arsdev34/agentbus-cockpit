// @vitest-environment jsdom
// Waiting on: one row per session, whoever asked for its turns. Every row
// reads kind · title · who runs it · state · time · Stop (0.6.15,
// components/StatusRow.tsx). A click opens its turns in queue order, as
// child rows. A command shows under its session, or as a row of its own when
// it belongs to no session.
import { describe, expect, it, vi, afterEach } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { askedWork } from '../data/askedWork';
import { ApiCommand, ApiOn, ApiTurn } from '../data/jobs';
import { createEmptyUsage } from '../data/turns';
import { SavedAgent, SessionDetail, SessionSummary } from '../types';
import { click, render, unmountAll } from './helpers';

afterEach(unmountAll);

const SAVED: SavedAgent[] = [{ id: 'claude', name: 'Claude Code · opus', harness: 'claude', access: 'subscription' }];
const session = { id: 'c1', title: 'coordinator', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;
const row = (id: string, title: string) => ({ id, title, agent: 'claude', first_agent_id: 'claude' }) as unknown as SessionSummary;
const t = (id: string, state: ApiTurn['state'], f: Partial<ApiTurn> = {}): ApiTurn =>
  ({ id, session: 'b1', agent: 'claude', agent_id: 'claude', folder: '/w', state, ...f }) as ApiTurn;

// The builder b1: a running turn (asked first) and two queued AgentBus
// deliveries. The ids sort the other way round from the queue, to show the
// order comes from the turn list, not from a sort of ours.
const queue: ApiTurn[] = [
  t('t_z_run', 'working', { number: 7, asked: '2026-12-01T16:00:00Z', started: '2026-12-01T16:00:01Z' }),
  t('t_m_res1', 'submitted', { number: 8, asked: '2026-12-01T16:36:55Z', ahead: 1, origin: { kind: 'result' } as never }),
  t('t_a_res2', 'submitted', { number: 9, asked: '2026-12-01T16:40:00Z', ahead: 2, origin: { kind: 'result' } as never }),
];
const ons: ApiOn[] = [{ id: 'on_1', event: 'turn.completed', filter: { session: 'b1' }, session: 'c1', by: { session: 'c1', turn: 'T1' } }];
const sessions = [row('c1', 'coordinator'), row('b1', 'unlistable folder never taken as removed')];
const work = () => askedWork(sessions, 'c1', (s) => queue.filter((x) => x.session === s), ons, (id) => queue.find((x) => x.id === id));

const Column: React.FC<{ asked?: ReturnType<typeof work>; stop?: (t: string) => Promise<'stopping' | 'not-running'>; commands?: ApiCommand[]; waited?: ApiCommand[] }> = ({ asked = work(), stop, commands, waited }) => (
  <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={[]} onPending={() => {}} asked={asked} onStopAsked={stop} agentCommands={commands} waitedCommands={waited} keyed />
);
const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.waiting-on .wait-row'));
const cmd = (id: string, f: Partial<ApiCommand> = {}): ApiCommand => ({ id, line: 'make gate', state: 'working', session: 'b1', turn: 'T9', workspace: 'ws_a', created: new Date(Date.now() - 5000).toISOString(), ...f });

describe('Waiting on: one row per session', () => {
  it('a session with a running turn and two queued deliveries is one row reading "2 waiting", and opens to its three turns in queue order', async () => {
    const r = await render(<Column />);
    expect(rows(r.container).length).toBe(1);
    const text = rows(r.container)[0].querySelector('.live-text')!.textContent!;
    expect(text).toMatch(/^unlistable folder never taken as removed · Claude Code · working · (\d+m )?\d+s$/);
    expect(r.container.querySelector('.wait-row[data-type="turn"]')).toBeNull();
    await click(rows(r.container)[0].querySelector('.wait-text'));
    const turns = Array.from(r.container.querySelectorAll('.wait-row[data-type="turn"]'));
    expect(turns.map((x) => x.getAttribute('data-turn'))).toEqual(['t_z_run', 't_m_res1', 't_a_res2']);
    expect(turns.map((x) => x.querySelector('.live-text')!.textContent)).toEqual([
      expect.stringMatching(/^Turn 7 · Claude Code · working/),
      'Turn 8 · Claude Code · submitted',
      'Turn 9 · Claude Code · submitted',
    ]);
    // Still one group; a second click closes it.
    expect(r.container.querySelectorAll('.wait-group').length).toBe(1);
    await click(rows(r.container)[0].querySelector('.wait-more'));
    expect(r.container.querySelector('.wait-row[data-type="turn"]')).toBeNull();
  });

  it('Stop targets the running turn, whatever order the turns come in', async () => {
    const stop = vi.fn(async () => 'stopping' as const);
    const shuffled = work().slice().reverse();
    const r = await render(<Column asked={shuffled} stop={stop} />);
    await click(rows(r.container)[0].querySelector('.wait-stop'));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith('t_z_run');
  });

  it('a command shows under its session', async () => {
    const r = await render(<Column commands={[cmd('c_1')]} />);
    const group = r.container.querySelector('.wait-group[data-session="b1"]')!;
    expect(group).not.toBeNull();
    const inside = Array.from(group.querySelectorAll('.wait-row'));
    expect(inside.map((x) => x.getAttribute('data-type'))).toEqual(['agent', 'command']);
    expect(inside[1].querySelector('.row-title')!.textContent).toBe('make gate');
    // One command only, not repeated as a row of its own.
    expect(r.container.querySelectorAll('.wait-row[data-type="command"]').length).toBe(1);
    // Commands of the waited-on session reach the list through waitedCommands too.
    const r2 = await render(<Column waited={[cmd('c_2')]} />);
    expect(r2.container.querySelector('.wait-group[data-session="b1"] .wait-row[data-type="command"]')).not.toBeNull();
  });

  it('a command with no session shows as its own row', async () => {
    const r = await render(<Column commands={[cmd('c_3', { session: '' })]} />);
    expect(rows(r.container).map((x) => x.getAttribute('data-type'))).toEqual(['agent', 'command']);
    // It sits outside the session's group.
    expect(r.container.querySelector('.wait-group .wait-row[data-type="command"]')).toBeNull();
    expect(r.container.querySelector('.waiting-on > .wait-row[data-type="command"]')).not.toBeNull();
  });

  it('a command row reads command · its line · shell · working · time, the whole line on hover', async () => {
    const r = await render(<Column commands={[cmd('c_4', { line: 'cd /x && make gate > log; tail log' })]} />);
    const row = r.container.querySelector('.wait-row[data-type="command"]')!;
    expect(row.querySelector('.wait-type')!.textContent).toBe('command');
    expect(row.querySelector('.live-text')!.textContent).toMatch(/^cd \/x && make gate > log; tail log · shell · working · \d+s$/);
    expect(row.querySelector('.row-title')!.getAttribute('title')).toBe('cd /x && make gate > log; tail log');
  });
});
