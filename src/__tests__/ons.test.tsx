// @vitest-environment jsdom
// 0.6.7: the ons are read (GET /api/v0/ons); every answer of a turn comes
// from the single turn's replies; and a close answers 202 at once, its row
// staying until the record says the workspace closed, and saying so when it
// never does. Waiting on follows who asked, not the ons (his rule,
// 2026-12-09): tree.test.tsx.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { CLOSE_STALL_MS, WorkspacesApi } from '../components/Workspaces';
import { ApiOn, TurnsClient } from '../data/jobs';
import { LiveDataSource } from '../data/LiveDataSource';
import { createEmptyUsage } from '../data/turns';
import { CloseState, RunnerInfo, SessionDetail, Turn, WorkspaceRow } from '../types';
import { click, flush, render, unmountAll, MachinesView } from './helpers';

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});


describe('the ons', () => {
  const ons: ApiOn[] = [{ id: 'on_1', event: 'turn.completed', turn: 'tb1', session: 'c_new', by: { session: 'c_new', turn: 'T_new' } }];

  it('reads GET /api/v0/ons, and null from a service that has no list', async () => {
    let status = 200;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        expect(new URL(input).pathname).toBe('/api/v0/ons');
        return new Response(JSON.stringify({ ons }), { status, headers: { 'Content-Type': 'application/json' } });
      })
    );
    const c = new TurnsClient('http://x', 'tok');
    expect(await c.listOns()).toEqual(ons);
    status = 405;
    expect(await c.listOns()).toBeNull();
  });
});

describe('every answer from the single turn', () => {
  it('getTurnText carries the replies', async () => {
    const replies = [
      { text: 'the table', time: '2026-11-26T14:56:49Z' },
      { text: 'the build finished', time: '2026-11-26T15:00:56Z' },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ turn: { id: 'T1', session: 's', prompt: 'p', reply: 'the build finished', replies } }), { status: 200 }))
    );
    const t = await new LiveDataSource({ baseUrl: 'http://x' }).getTurnText('s', 'T1');
    expect(t.replies).toEqual(replies);
    expect(t.reply).toBe('the build finished');
  });

  it('the chat shows each answer without the turn being opened', async () => {
    const t = {
      id: 'T1', turnNumber: 1, sessionId: 's', startedAt: '2026-11-26T14:50:00Z', prompt: 'pick', agent: 'claude', state: 'completed',
      usage: null, costUsd: null, costComplete: true, reply: 'the build finished',
      answers: [
        { text: 'the table', time: '2026-11-26T14:56:49Z' },
        { text: 'the build finished', time: '2026-11-26T15:00:56Z' },
      ],
    } as Turn;
    const s = { id: 's', title: 's', agent: 'claude', turns: 1, turnsList: [t], usage: createEmptyUsage() } as unknown as SessionDetail;
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} />);
    expect([...r.container.querySelectorAll('.tb .m-agent')].map((e) => e.textContent?.trim())).toEqual(['the table', 'the build finished']);
  });
});

describe('Close with a 202 reply', () => {
  const runners: RunnerInfo[] = [
    { id: 'run_a', name: 'mac', role: 'runner', machine: 'con_a', online: true, last_seen: new Date().toISOString(), labels: [], harnesses: [] },
  ];
  const open: WorkspaceRow[] = [{ workspace: 'ws_1', sandbox: true, machine: 'con_a', folder: '/p/app', created: new Date().toISOString() }];

  it('keeps the row Closing… and reads again soon, then goes once the record says closed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    let rows = open;
    const a: WorkspacesApi = { list: vi.fn(async () => rows), close: vi.fn(async (): Promise<CloseState> => ({ state: 'submitted' })) };
    const r = await render(<MachinesView runners={runners} error={null} onBack={() => {}} workspaces={a} />);
    await flush();
    await click(r.container.querySelector('.ws-close'));
    await flush();
    expect(r.container.querySelector('.ws-close')!.textContent).toBe('Closing…');
    const reads = (a.list as ReturnType<typeof vi.fn>).mock.calls.length;
    rows = [{ ...open[0], closed: new Date().toISOString() }];
    // Read again within seconds, not at the 30 s page poll.
    vi.advanceTimersByTime(3000);
    await flush();
    expect((a.list as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(reads);
    expect(r.container.querySelector('tr[data-workspace="ws_1"]')).toBeNull();
  });

  it('a close that never runs is said, with Close to ask again, not Closing… for ever', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] });
    const a: WorkspacesApi = { list: vi.fn(async () => open), close: vi.fn(async (): Promise<CloseState> => ({ state: 'submitted' })) };
    const r = await render(<MachinesView runners={runners} error={null} onBack={() => {}} workspaces={a} />);
    await flush();
    await click(r.container.querySelector('.ws-close'));
    await flush();
    expect(r.container.querySelector('.ws-stalled')).toBeNull();
    vi.advanceTimersByTime(CLOSE_STALL_MS + 3000);
    await flush();
    expect(r.container.querySelector('tr[data-workspace="ws_1"]')).not.toBeNull();
    expect(r.container.querySelector('.ws-close')!.textContent).toBe('Close');
    expect(r.container.querySelector('.ws-stalled')!.textContent).toMatch(/not closed yet/);
    // Asking again starts the wait over.
    await click(r.container.querySelector('.ws-close'));
    await flush();
    expect(r.container.querySelector('.ws-close')!.textContent).toBe('Closing…');
    expect(r.container.querySelector('.ws-stalled')).toBeNull();
  });
});
