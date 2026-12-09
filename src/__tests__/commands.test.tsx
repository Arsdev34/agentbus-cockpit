// @vitest-environment jsdom
// Commands agents handed to AgentBus (run_command): found through their ons,
// read by id until they end, shown in the asking session and on the Runners page.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_ENDED, CommandLine, OUTPUT_KEPT } from '../components/CommandLine';
import { ConvoColumn } from '../components/ConvoColumn';
import { WorkspacesApi } from '../components/Workspaces';
import { commandEnd, commandIds, CommandsView, shortLine, useCommands } from '../data/commands';
import { askedType, askedWork } from '../data/askedWork';
import { ApiCommand, ApiOn, QueueSource, TurnsClient } from '../data/jobs';
import { buildTurns, createEmptyUsage } from '../data/turns';
import { RunnerInfo, SessionDetail, WorkspaceRow } from '../types';
import { click, ev, flush, render, unmountAll, MachinesView } from './helpers';

// The test's own clock: "2m 5s ago" stays 2m 5s however long the run takes.
const now = Date.UTC(2026, 11, 1, 12, 0, 0);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});
const ago = (s: number) => new Date(now - s * 1000).toISOString();
const cmd = (id: string, f: Partial<ApiCommand> = {}): ApiCommand => ({
  id,
  line: 'make gate',
  state: 'working',
  session: 's1',
  turn: 'T1',
  workspace: 'ws_a',
  timeout_minutes: 30,
  created: ago(125),
  ...f,
});
const LONG = 'npx vitest run --no-file-parallelism && npx tsc --noEmit && npm run build && ./scripts/check-everything-twice.sh';

afterEach(() => {
  unmountAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('finding commands', () => {
  it('takes the ids of command ons (turn c_...), once each, and leaves turn and session ons out', () => {
    const ons: ApiOn[] = [
      { id: 'on_1', event: 'turn.completed', turn: 'c_1', session: 's1' },
      { id: 'on_2', event: 'turn.completed', turn: 't_9', session: 's1' },
      { id: 'on_3', event: 'turn.completed', filter: { session: 'b1' }, session: 's1' },
      { id: 'on_4', event: 'turn.completed', turn: 'c_1', session: 's2' },
      { id: 'on_5', event: 'turn.completed', turn: 'c_2', session: 's2' },
    ];
    expect(commandIds(ons)).toEqual(['c_1', 'c_2']);
    expect(commandIds(null)).toEqual([]);
  });

  it('reads each command until it ends, then keeps it as it ended, after its on is gone', async () => {
    vi.useFakeTimers({ now });
    let state: ApiCommand = cmd('c_1');
    const src: QueueSource = { address: 'x', listTurns: async () => [], stop: async () => {}, getCommand: vi.fn(async () => state) };
    let view: CommandsView | undefined;
    const Probe = ({ ons }: { ons: ApiOn[] }) => {
      view = useCommands(src, ons);
      return null;
    };
    const on: ApiOn = { id: 'on_1', event: 'turn.completed', turn: 'c_1', session: 's1' };
    const r = await render(<Probe ons={[on]} />);
    await flush();
    expect(view!.ofSession('s1').map((c) => c.state)).toEqual(['working']);
    state = cmd('c_1', { state: 'completed', exit_code: 0, output: 'ok\n', duration_ms: 240_000 });
    // The on goes when it delivers; the command is still read till it ends.
    await act(async () => r.root.render(<Probe ons={[]} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(view!.ofSession('s1').map((c) => c.state)).toEqual(['completed']);
    const reads = (src.getCommand as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    // Ended: never read again.
    expect((src.getCommand as ReturnType<typeof vi.fn>).mock.calls.length).toBe(reads);
    expect(view!.ofSession('s2')).toEqual([]);
  });

  it('the client reads GET /api/v0/commands/{id} and stops with POST .../stop; 404 is no command, 409 has ended', async () => {
    const calls: string[] = [];
    let status = 200;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        return new Response(JSON.stringify(status === 200 ? cmd('c_1') : { error: 'x' }), { status });
      })
    );
    const c = new TurnsClient('http://svc', 't');
    expect((await c.getCommand('c_1'))!.line).toBe('make gate');
    status = 404;
    expect(await c.getCommand('c_1')).toBeNull();
    status = 202;
    expect(await c.stopCommand('c_1')).toBe('stopping');
    status = 409;
    expect(await c.stopCommand('c_1')).toBe('not-running');
    expect(calls).toEqual(['GET /api/v0/commands/c_1', 'GET /api/v0/commands/c_1', 'POST /api/v0/commands/c_1/stop', 'POST /api/v0/commands/c_1/stop']);
  });
});

describe('a command in the chat', () => {
  it('while it runs: the line shortened (whole on hover), how long it has run, and Stop', async () => {
    const onStop = vi.fn(async () => 'stopping' as const);
    const r = await render(<CommandLine c={cmd('c_1', { line: LONG })} onStop={onStop} />);
    const line = r.container.querySelector('.sh-line')!;
    expect(line.getAttribute('title')).toBe(LONG);
    expect(line.textContent).toBe(`$ ${shortLine(LONG)}`);
    expect(line.textContent!.endsWith('…')).toBe(true);
    expect(r.container.querySelector('.cmd-time')!.textContent).toMatch(/^2m 5s$/);
    expect(r.container.querySelector('.spin')).not.toBeNull();
    await click(r.container.querySelector('.cmd-stop'));
    expect(onStop).toHaveBeenCalledWith('c_1');
    expect(r.container.querySelector('.cmd-stop')!.textContent).toBe('Stopping…');
  });

  it('a Stop after it ended says so', async () => {
    const r = await render(<CommandLine c={cmd('c_1')} onStop={async () => 'not-running'} />);
    await click(r.container.querySelector('.cmd-stop'));
    expect(r.container.textContent).toContain(COMMAND_ENDED);
  });

  it('once it ended: its exit code and how long it ran, and the end of its output folded', async () => {
    const out = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
    const r = await render(
      <CommandLine c={cmd('c_1', { state: 'failed', reason: 'exit', exit_code: 2, output: out, output_bytes: 90_000, duration_ms: 242_000 })} onStop={async () => 'stopping'} />
    );
    expect(r.container.querySelector('.sh-exit')!.textContent).toBe('✕ exit 2');
    expect(r.container.querySelector('.sh-meta')!.textContent).toBe('ran 4m 2s');
    expect(r.container.querySelector('.cmd-stop')).toBeNull();
    expect(r.container.querySelector('.sh-out')).toBeNull();
    const fold = r.container.querySelector('.sh-fold')!;
    expect(fold.textContent).toBe('Show the end of its output (12 lines)');
    await click(fold);
    expect(r.container.querySelector('.sh-out')!.textContent).toBe(out);
    expect(r.container.querySelector('.sh-note')!.textContent).toBe(OUTPUT_KEPT(90_000));
  });

  it('says how it ended in plain words', () => {
    expect(commandEnd(cmd('c', { state: 'completed', exit_code: 0 }))).toBe('exit 0');
    expect(commandEnd(cmd('c', { state: 'failed', reason: 'timeout', timed_out: true }))).toBe('timed out after 30 min');
    expect(commandEnd(cmd('c', { state: 'failed', reason: 'runner_lost' }))).toBe('its runner was lost');
    expect(commandEnd(cmd('c', { state: 'canceled' }))).toBe('canceled');
  });

  it('shows under the turn that asked for it, or at the foot when that turn is not on screen', async () => {
    const events = [
      ev({ session: 's1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'run the gate' }),
      ev({ session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
    ];
    const turns = buildTurns('s1', events);
    const s = { id: 's1', title: 'S', agent: 'claude', turns: 1, turnsList: turns, usage: createEmptyUsage() } as unknown as SessionDetail;
    const r = await render(
      <ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agentCommands={[cmd('c_1'), cmd('c_2', { turn: 'T_old', line: 'make deploy' })]} onStopCommand={async () => 'stopping'} />
    );
    const msgs = [...r.container.querySelectorAll('#c-msgs .tb.pick, #c-msgs [data-command]')].map((e) => e.getAttribute('data-command') ?? 'turn');
    expect(msgs).toEqual(['turn', 'c_1', 'c_2']);
    expect(r.container.querySelector('.tb.pick + [data-command="c_1"], .tb.pick ~ [data-command="c_1"]')).not.toBeNull();
  });
});

describe('a machine’s commands on the Runners page', () => {
  const runners: RunnerInfo[] = [
    { id: 'run_a', name: 'mac', role: 'runner', machine: 'con_a', online: true, last_seen: ago(0), labels: [], harnesses: [] },
    { id: 'run_b', name: 'box', role: 'runner', machine: 'con_b', online: true, last_seen: ago(0), labels: [], harnesses: [] },
  ];
  const rows: WorkspaceRow[] = [
    { workspace: 'ws_a', sandbox: true, machine: 'con_a', folder: '/a', created: ago(600) },
    { workspace: 'ws_b', sandbox: true, machine: 'con_b', folder: '/b', created: ago(600) },
  ];
  const api: WorkspacesApi = { list: async () => rows, close: async () => ({ state: 'submitted' }) };

  it('lists each machine’s queued and running commands with their task, and Stop', async () => {
    const commands = [
      cmd('c_1', { line: LONG }),
      cmd('c_2', { state: 'submitted', line: 'make e2e' }),
      cmd('c_3', { state: 'completed', exit_code: 0 }),
      cmd('c_4', { workspace: 'ws_b', line: 'make other' }),
    ];
    const onStop = vi.fn(async () => 'stopping' as const);
    const r = await render(
      <MachinesView runners={runners} error={null} onBack={() => {}} workspaces={api} taskOf={(w) => (w === 'ws_a' ? 'Fix the gate' : undefined)} commands={commands} onStopCommand={onStop} />
    );
    await flush();
    const ids = () => [...r.container.querySelectorAll('table.rn-commands tr[data-command]')].map((x) => x.getAttribute('data-command'));
    expect(ids()).toEqual(['c_1', 'c_2']);
    const row1 = r.container.querySelector('tr[data-command="c_1"]')!;
    expect(row1.querySelector('.cmd-line')!.getAttribute('title')).toBe(LONG);
    expect(row1.querySelector('.cmd-task')!.textContent).toBe('Fix the gate');
    expect(row1.querySelector('.cmd-state')!.textContent).toMatch(/running · 2m \d+s/);
    expect(r.container.querySelector('tr[data-command="c_2"] .cmd-state')!.textContent).toBe('submitted');
    await click(row1.querySelector('.cmd-stop'));
    expect(onStop).toHaveBeenCalledWith('c_1');
    await click(r.container.querySelector('[data-runner="run_b"]'));
    await flush();
    expect(ids()).toEqual(['c_4']);
  });
});

describe('Waiting on: everything a session waits for, above the message box', () => {
  const session = { id: 's1', title: 'S', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
  const agents = [{ id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' }] as never[];
  const agentWork = { id: 'b1', agent: 'codex', harness: 'codex', turn: 't_b1', state: 'working' as const, sinceMs: now - 65_000, title: 'Build the export button' };
  const shellWork = { id: 'sh1', agent: 'shell', harness: 'shell', turn: 't_sh1', state: 'working' as const, sinceMs: now - 30_000, title: LONG };
  const rows = (c: HTMLElement) => [...c.querySelectorAll('#c-reply .waiting-on .wait-row')];
  const types = (c: HTMLElement) => rows(c).map((r) => r.querySelector('.wait-type')!.textContent);

  it('an asked agent turn and a running command both show, each with its type, how long, and Stop', async () => {
    const stopAsked = vi.fn(async () => 'stopping' as const);
    const stopCommand = vi.fn(async () => 'stopping' as const);
    const r = await render(
      <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={agents} asked={[agentWork]} onStopAsked={stopAsked}
        agentCommands={[cmd('c_1', { line: LONG })]} onStopCommand={stopCommand} />
    );
    // The list is above the input, not in the chat.
    expect(r.container.querySelector('#c-msgs .wait-row')).toBeNull();
    expect(r.container.querySelector('#c-reply .waiting-on .sub-h')!.textContent).toBe('Waiting on');
    // A command says command, not agent (0.6.15).
    expect(types(r.container)).toEqual(['agent', 'command']);
    const [a, c] = rows(r.container);
    expect(a.querySelector('.row-title')!.textContent).toBe('Build the export button');
    expect(a.querySelector('.live-text')!.textContent).toMatch(/^Build the export button · Codex · working · 1m \ds$/);
    // Titled by its command line, cut short; the whole line is on hover.
    expect(c.querySelector('.row-title')!.getAttribute('title')).toBe(LONG);
    expect(c.querySelector('.row-who')!.textContent).toBe('shell');
    expect(c.querySelector('.row-state')!.textContent).toBe('working');
    expect(c.querySelector('.row-time')!.textContent).toMatch(/^2m \ds$/);
    await click(a.querySelector('.wait-stop'));
    expect(stopAsked).toHaveBeenCalledWith('t_b1');
    expect(a.querySelector('.wait-stop')!.textContent).toBe('Stopping…');
    await click(c.querySelector('.wait-stop'));
    expect(stopCommand).toHaveBeenCalledWith('c_1');
  });

  it('a finished one leaves the list, and the list goes with its last row; the output stays under its answer', async () => {
    const events = [
      ev({ session: 's1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'run the gate' }),
      ev({ session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
    ];
    const s = { ...session, turns: 1, turnsList: buildTurns('s1', events) } as SessionDetail;
    const view = (asked: (typeof agentWork)[], commands: ApiCommand[]) => (
      <ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={agents} asked={asked} agentCommands={commands} onStopCommand={async () => 'stopping'} />
    );
    const r = await render(view([agentWork], [cmd('c_1')]));
    expect(types(r.container)).toEqual(['agent', 'command']);
    // The command ends: its row goes, the agent's stays.
    const done = cmd('c_1', { state: 'completed', exit_code: 0, output: 'ok', duration_ms: 1000 });
    await act(async () => r.root.render(view([agentWork], [done])));
    expect(types(r.container)).toEqual(['agent']);
    // Its output view is still under the answer that started it.
    expect(r.container.querySelector('#c-msgs [data-command="c_1"] .sh-exit')!.textContent).toBe('✓ exit 0');
    // The agent's turn ends: nothing is waited on, and the list is gone.
    await act(async () => r.root.render(view([], [done])));
    expect(r.container.querySelector('.waiting-on')).toBeNull();
  });

  it('a turn of the shell agent is a command: typed by its harness, its title the command line, shown once', async () => {
    // After the fork a command is an asked turn; a /commands row with the same id is not shown twice.
    const r = await render(
      <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={agents} asked={[shellWork]} onStopAsked={async () => 'stopping'}
        agentCommands={[cmd('t_sh1', { line: LONG })]} onStopCommand={async () => 'stopping'} />
    );
    expect(types(r.container)).toEqual(['command']);
    const [row] = rows(r.container);
    expect(row.querySelector('.row-title')!.getAttribute('title')).toBe(LONG);
    expect(row.querySelector('.row-who')!.textContent).toBe('shell');
    expect(row.querySelector('.row-state')!.textContent).toBe('working');
    expect(row.querySelector('.row-time')!.textContent).toMatch(/^(29|3\d)s$/);
    expect(row.querySelector('.wait-stop')).not.toBeNull();
  });

  it('asked work carries its turn and its agent’s harness, from the ons and from the origin', () => {
    const turns = [{ id: 't_sh1', session: 'sh1', agent: 'shell', folder: '/f', state: 'working', started: ago(30) }] as never[];
    const sessions = [{ id: 's1', title: 'S' }, { id: 'sh1', title: 'make gate', agent: 'shell', origin: { kind: 'asked', session: 's1', turn: 'T1' } }] as never[];
    const of = (id: string) => (id === 'sh1' ? turns : []);
    const viaOn = askedWork(sessions, 's1', of, [{ id: 'on_1', event: 'turn.completed', filter: { session: 'sh1' }, session: 's1' }], (id) => (turns as { id: string }[]).find((t) => t.id === id) as never);
    const viaOrigin = askedWork(sessions, 's1', of);
    for (const [w] of [viaOn, viaOrigin]) {
      expect([w.turn, w.harness, w.title, askedType(w)]).toEqual(['t_sh1', 'shell', 'make gate', 'command']);
    }
    expect(askedType({ harness: 'codex' })).toBe('agent');
  });
});

describe('a service that no longer serves /api/v0/commands/{id} (410)', () => {
  it('the command is forgotten: nothing shows, and it is not read again', async () => {
    vi.useFakeTimers({ now });
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(new URL(url).pathname);
        return new Response(JSON.stringify({ error: 'gone' }), { status: 410 });
      })
    );
    const src = new TurnsClient('http://svc', 't');
    expect(await src.getCommand('c_0')).toBeNull();
    calls.length = 0;
    let view: CommandsView | undefined;
    const Probe = ({ ons }: { ons: ApiOn[] }) => {
      view = useCommands(src, ons);
      return null;
    };
    const ons: ApiOn[] = [{ id: 'on_1', event: 'turn.completed', turn: 'c_1', session: 's1' }];
    const r = await render(<Probe ons={ons} />);
    await flush();
    expect(calls).toEqual(['/api/v0/commands/c_1']);
    expect(view!.all).toEqual([]);
    // A minute on, with its on still listed: no second read.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(calls).toEqual(['/api/v0/commands/c_1']);
    // Another command's on arrives: only the new one is read, once.
    await act(async () => r.root.render(<Probe ons={[...ons, { id: 'on_2', event: 'turn.completed', turn: 'c_2', session: 's1' }]} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(calls).toEqual(['/api/v0/commands/c_1', '/api/v0/commands/c_2']);
  });
});

describe('Stop on a command the service answers 410 for', () => {
  // The service served the command once, then the route went away.
  const service = () => {
    let gone = false;
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        return gone ? new Response(JSON.stringify({ error: 'gone' }), { status: 410 }) : new Response(JSON.stringify(cmd('c_1')), { status: 200 });
      })
    );
    return { calls, go: () => (gone = true) };
  };

  it('reads as a Stop that came too late: "It had already ended."', async () => {
    const svc = service();
    svc.go();
    const src = new TurnsClient('http://svc', 't');
    expect(await src.stopCommand('c_1')).toBe('not-running');
    const r = await render(<CommandLine c={cmd('c_1')} onStop={(id) => src.stopCommand(id)} />);
    await click(r.container.querySelector('.cmd-stop'));
    await flush();
    expect(r.container.textContent).toContain(COMMAND_ENDED);
    expect(r.container.textContent).not.toContain('gone');
  });

  it('a row already showing for it is dropped on the next read, and it is not read again', async () => {
    vi.useFakeTimers({ now });
    const svc = service();
    const src = new TurnsClient('http://svc', 't');
    let view: CommandsView | undefined;
    const session = { id: 's1', title: 'S', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
    const Probe = () => {
      view = useCommands(src, [{ id: 'on_1', event: 'turn.completed', turn: 'c_1', session: 's1' }]);
      return <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agentCommands={view?.ofSession('s1')} onStopCommand={view?.stop} />;
    };
    const r = await render(<Probe />);
    await flush();
    const row = () => r.container.querySelector('.waiting-on [data-command="c_1"]');
    expect(row()).not.toBeNull();
    // The route goes; Stop is answered 410, and the read that follows drops the row.
    svc.go();
    await click(row()!.querySelector('.wait-stop'));
    await flush();
    expect(svc.calls.slice(-2)).toEqual(['POST /api/v0/commands/c_1/stop', 'GET /api/v0/commands/c_1']);
    expect(row()).toBeNull();
    expect(r.container.querySelector('[data-command="c_1"]')).toBeNull();
    expect(view!.all).toEqual([]);
    const n = svc.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(svc.calls.length).toBe(n);
  });
});
