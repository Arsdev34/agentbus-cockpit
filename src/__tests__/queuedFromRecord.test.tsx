// @vitest-environment jsdom
// The conversation shows the session's queued turns from the record (the turn
// list, queued first), whoever asked for them, merged with the browser's own
// just-sent messages by turn id, with Edit and Cancel on each.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn, Pending, TOO_LATE } from '../components/ConvoColumn';
import { createEmptyUsage, neverStarted } from '../data/turns';
import { ApiTurn, QueueSource } from '../data/jobs';
import { SavedAgent, SessionDetail } from '../types';
import { CockpitEvent } from '../types';
import { click, ev, flush, liveReplay, render, shownSession, untilAdvanced } from './helpers';

const SAVED: SavedAgent[] = [{ id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' }];
const session = { id: 'p', title: 'p', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;

const Column: React.FC<{ queued: { id: string; prompt?: string; ahead?: number; key?: string }[]; pending?: Pending[]; cancel?: (t: string) => Promise<'stopping' | 'not-running'> }> = ({ queued, pending = [], cancel }) => (
  <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={pending} onPending={() => {}} queuedTurns={queued} onCancelQueued={cancel} keyed />
);
const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.tb.pending.queued'));
const prompts = (c: HTMLElement) => rows(c).map((r) => r.querySelector('.bubble')!.textContent);

describe('queued turns from the record', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a queued turn this browser did not send shows up, with its place in line', async () => {
    const r = await render(<Column queued={[{ id: 't_other', prompt: 'review this from my phone', ahead: 1 }]} />);
    expect(prompts(r.container)).toEqual(['review this from my phone']);
    expect(rows(r.container)[0].querySelector('.tb-state')!.textContent).toBe('submitted · runs after the working turn');
    r.unmount();
  });

  it('a just-sent message is shown once: it is the record’s turn once the list has it', async () => {
    const mine: Pending = { key: 'k1', prompt: 'make it blue', turnsAtSend: 0, state: 'submitted', turn: 't_mine', ahead: 1 };
    // Before the list has it: the browser's own row only.
    const r = await render(<Column queued={[]} pending={[mine]} />);
    expect(prompts(r.container)).toEqual(['make it blue']);
    // The list now has it (by turn id, then also by key), and another turn too.
    await act(async () => {
      r.root.render(<Column queued={[{ id: 't_mine', ahead: 2 }, { id: 't_other', prompt: 'other', ahead: 3 }]} pending={[mine]} />);
    });
    expect(prompts(r.container)).toEqual(['make it blue', 'other']);
    // Matched by its key alone, when the answer to the send has not come back.
    const sending: Pending = { key: 'k2', prompt: 'by key', turnsAtSend: 0, state: 'sending' };
    await act(async () => {
      r.root.render(<Column queued={[{ id: 't_k2', key: 'k2', prompt: 'by key' }]} pending={[sending]} />);
    });
    expect(Array.from(r.container.querySelectorAll('.tb.pending .bubble')).map((b) => b.textContent)).toEqual(['by key']);
    r.unmount();
  });

  it('Cancel works on a queued turn from elsewhere; Edit puts its text in the box', async () => {
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Column queued={[{ id: 't_other', prompt: 'from the phone' }]} cancel={cancel} />);
    await click(rows(r.container)[0].querySelector('.pend-edit'));
    await flush();
    expect(cancel).toHaveBeenCalledWith('t_other');
    expect(rows(r.container)).toEqual([]);
    expect((r.container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('from the phone');
    r.unmount();
    // Cancel, with the turn already started: it stays, and says so.
    const late = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'not-running');
    const r2 = await render(<Column queued={[{ id: 't_x', prompt: 'too late' }]} cancel={late} />);
    await click(rows(r2.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(rows(r2.container).length).toBe(1);
    expect(rows(r2.container)[0].textContent).toContain(TOO_LATE);
    r2.unmount();
  });

  it('through the app: a queued turn of the shown session in the turn list shows with its text, and Cancel stops it', async () => {
    vi.useFakeTimers();
    const lr = liveReplay(
      [
        ev({ session: 'p', kind: 'session.registered', agent: 'claude', folder: '/w' }),
        ev({ session: 'p', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'first', agent: 'claude', agent_id: 'claude', folder: '/w' }),
        ev({ session: 'p', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
        ev({ session: 'p', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'done' }),
        ev({ session: 'p', kind: 'run.ended', turn: 'T1' }),
      ],
      { listAgents: async () => SAVED, getTurnText: async () => ({ prompt: 'queued by another agent' }), stopTurn: vi.fn(async () => 'stopping' as const) }
    );
    let list: ApiTurn[] = [{ id: 'Tq', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z' }];
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list, stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    await untilAdvanced(
      () => shownSession(r.container) === 'p' && r.container.querySelector('.tb.pending.queued .bubble')?.textContent === 'queued by another agent',
      'the queued turn with its text',
      queue.pollMs!
    );
    expect(prompts(r.container)).toEqual(['queued by another agent']);
    await click(rows(r.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(lr.source.stopTurn).toHaveBeenCalledWith('Tq');
    r.unmount();
  });

  // Two sessions, p shown, q with a queued turn of its own.
  const twoSessions = (extra: Record<string, unknown> = {}) => {
    const one = (s: string): CockpitEvent[] => [
      ev({ session: s, kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ session: s, kind: 'turn.started', turn: `T${s}`, exchange: `x${s}`, text: `first of ${s}`, agent: 'claude', agent_id: 'claude', folder: '/w' }),
      ev({ session: s, kind: 'model.requested', turn: `T${s}`, exchange: `x${s}` }),
      ev({ session: s, kind: 'model.responded', turn: `T${s}`, exchange: `x${s}`, status: 200, text: 'done' }),
      ev({ session: s, kind: 'run.ended', turn: `T${s}` }),
    ];
    return liveReplay([...one('p'), ...one('q')], { listAgents: async () => SAVED, ...extra });
  };
  // The queue is read every pollMs (10) of the test's clock.
  const wait = (ok: () => boolean, what: string) => untilAdvanced(ok, what, 10);

  it('while another session loads, the conversation on screen shows only its own queued turns, and Cancel and the prompt read stay with it', async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    const getTurnText = vi.fn(async (_s: string, id: string) => ({ prompt: `text of ${id}` }));
    const stopTurn = vi.fn(async () => 'stopping' as const);
    const lr = twoSessions({
      getTurnText,
      stopTurn,
      getTurns: async (id: string) => {
        if (id === 'q') await gate;
        return lr.replay().getTurns(id);
      },
    });
    const list: ApiTurn[] = [
      { id: 'Qp', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z' },
      { id: 'Qq', session: 'q', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:01Z' },
    ];
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list, stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    await wait(() => !!r.container.querySelector('#sessions [data-session="p"]'), 'the session row');
    await click(r.container.querySelector('#sessions [data-session="p"]'));
    await wait(() => shownSession(r.container) === 'p' && prompts(r.container).length === 1, 'p with its queued turn');
    expect(prompts(r.container)).toEqual(['text of Qp']);
    // Pick q: its turns are still loading, so p stays on screen.
    await click(r.container.querySelector('#sessions [data-session="q"]'));
    // Twenty refreshes of the queue while q loads.
    for (let i = 0; i < 20; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      await flush();
    }
    expect(shownSession(r.container)).toBe('p');
    // p's column shows p's queued turn only, and q's was never read for it.
    expect(prompts(r.container)).toEqual(['text of Qp']);
    expect(getTurnText.mock.calls.some(([s, id]) => s === 'q' || id === 'Qq')).toBe(false);
    await click(rows(r.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(stopTurn).toHaveBeenCalledWith('Qp');
    expect(stopTurn).not.toHaveBeenCalledWith('Qq');
    release();
    await wait(() => shownSession(r.container) === 'q', 'q shown');
    expect(shownSession(r.container)).toBe('q');
    r.unmount();
  });

  it('a message the browser marked failed, which the record lists as queued by its key, is that queued turn: Cancel stops it', async () => {
    const failed: Pending = { key: 'k9', prompt: 'my words', turnsAtSend: 0, state: 'failed', error: 'the answer did not come back' };
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Column queued={[{ id: 't_k9', key: 'k9', ahead: 2 }]} pending={[failed]} cancel={cancel} />);
    // One row, queued, with its own prompt and the record's place in line; no failure, no Retry.
    expect(prompts(r.container)).toEqual(['my words']);
    expect(rows(r.container)[0].querySelector('.tb-state')!.textContent).toBe('submitted · runs after 2 turns');
    expect(r.container.querySelectorAll('.tb.pending').length).toBe(1);
    expect(rows(r.container)[0].textContent).not.toContain('did not come back');
    await click(rows(r.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(cancel).toHaveBeenCalledWith('t_k9');
    // Not listed as queued: it stays failed, as before.
    const r2 = await render(<Column queued={[]} pending={[failed]} cancel={cancel} />);
    expect(rows(r2.container)).toEqual([]);
    expect(r2.container.querySelectorAll('.tb.pending.failed, .tb.pending').length).toBe(1);
    r.unmount();
    r2.unmount();
  });

  it('Edit waits for the queued prompt to be read; Cancel works meanwhile', async () => {
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Column queued={[{ id: 't_slow' }]} cancel={cancel} />);
    const edit = rows(r.container)[0].querySelector('.pend-edit') as HTMLButtonElement;
    const stop = rows(r.container)[0].querySelector('.pend-cancel') as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(stop.disabled).toBe(false);
    await click(edit);
    await flush();
    expect(cancel).not.toHaveBeenCalled();
    // The text arrives: Edit works, and puts the real prompt back.
    await act(async () => {
      r.root.render(<Column queued={[{ id: 't_slow', prompt: 'the real words' }]} cancel={cancel} />);
    });
    const edit2 = rows(r.container)[0].querySelector('.pend-edit') as HTMLButtonElement;
    expect(edit2.disabled).toBe(false);
    await click(edit2);
    await flush();
    expect(cancel).toHaveBeenCalledWith('t_slow');
    expect((r.container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('the real words');
    r.unmount();
  });

  it('a prompt read that failed is tried again on the next refresh of the queue, and a read that worked is not asked for twice', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const getTurnText = vi.fn(async (_s: string, id: string) => {
      if (id === 'Qp' && ++calls === 1) throw new Error('network');
      return { prompt: `text of ${id}` };
    });
    const lr = twoSessions({ getTurnText });
    const list: ApiTurn[] = [
      { id: 'Qp', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z' },
      { id: 'Qp2', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 2, asked: '2026-12-01T10:00:01Z' },
    ];
    // The same two queued turns on every refresh: nothing else changes.
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list.map((t) => ({ ...t })), stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    await wait(() => !!r.container.querySelector('#sessions [data-session="p"]'), 'the session row');
    await click(r.container.querySelector('#sessions [data-session="p"]'));
    await wait(() => shownSession(r.container) === 'p' && prompts(r.container).includes('text of Qp'), 'the text read again');
    expect(prompts(r.container)).toEqual(['text of Qp', 'text of Qp2']);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(getTurnText.mock.calls.filter(([, id]) => id === 'Qp2').length).toBe(1);
    r.unmount();
  });

  // A turn the record lists as stopped, as the session's turn list carries it.
  const turnRow = (id: string, n: number, extra: Record<string, unknown> = {}) =>
    ({ id, turnNumber: n, sessionId: 'p', startedAt: '', prompt: 'same words', state: 'canceled', stopped: true, modelCalls: 0, agent: 'claude', usage: null, costUsd: null, costComplete: true, ...extra });
  const withTurns = (list: unknown[]) => ({ ...session, turnsList: list, turns: list.length }) as unknown as SessionDetail;
  const Col2: React.FC<{ s: SessionDetail; cancel?: (t: string) => Promise<'stopping' | 'not-running'>; queued?: { id: string; prompt?: string }[] }> = ({ s, cancel, queued = [] }) => (
    <ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={[]} onPending={() => {}} queuedTurns={queued} onCancelQueued={cancel} keyed />
  );

  it('a turn stopped before it started is read from the record: no start time, or no model call and no tool event', () => {
    expect(neverStarted(turnRow('a', 1) as never)).toBe(true);
    expect(neverStarted(turnRow('b', 1, { startedAt: '2026-12-01T07:10:41Z', startedSeq: 9, modelCalls: 0 }) as never)).toBe(true);
    // It ran: a model call, or a tool event, or it was not stopped.
    expect(neverStarted(turnRow('c', 1, { startedAt: '2026-12-01T07:10:41Z', startedSeq: 9, modelCalls: 2 }) as never)).toBe(false);
    expect(neverStarted(turnRow('d', 1, { startedAt: '2026-12-01T07:10:41Z', startedSeq: 9, modelCalls: 0, detail: { modelCalls: [], toolCalls: [{}] } }) as never)).toBe(false);
    expect(neverStarted(turnRow('e', 1, { state: 'completed', stopped: undefined }) as never)).toBe(false);
  });

  it('a stopped-before-it-started turn shows nothing, no card and no line; a stopped turn that ran is still a card', async () => {
    const s = withTurns([turnRow('t_old', 618), turnRow('t_ran', 619, { startedAt: '2026-12-01T07:00:00Z', startedSeq: 3, modelCalls: 2 })]);
    const r = await render(<Col2 s={s} />);
    expect(r.container.querySelector('[data-turn="t_old"]')).toBeNull();
    expect(r.container.textContent).not.toContain('cancelled before it started');
    // Only the turn that ran is a card; the cancelled one's text is not shown.
    expect(Array.from(r.container.querySelectorAll('.tb-h b')).map((b) => b.textContent)).toEqual(['Turn 619']);
    expect(r.container.textContent).not.toContain('Turn 618');
    r.unmount();
  });

  it('Edit of a queued message hides the stopped original: once the list shows it stopped, only the new queued copy shows', async () => {
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Col2 s={withTurns([])} cancel={cancel} queued={[{ id: 't_old', prompt: 'same words' }]} />);
    await click(rows(r.container)[0].querySelector('.pend-edit'));
    await flush();
    // The record now lists the original as stopped, and the new copy as queued.
    await act(async () => {
      r.root.render(<Col2 s={withTurns([turnRow('t_old', 618)])} cancel={cancel} queued={[{ id: 't_new', prompt: 'same words' }]} />);
    });
    expect(r.container.textContent).not.toContain('cancelled before it started');
    expect(r.container.querySelectorAll('.tb-h').length).toBe(0);
    expect(prompts(r.container)).toEqual(['same words']);
    r.unmount();
    // A Cancel shows nothing either.
    const r2 = await render(<Col2 s={withTurns([])} cancel={cancel} queued={[{ id: 't_c', prompt: 'drop me' }]} />);
    await click(rows(r2.container)[0].querySelector('.pend-cancel'));
    await flush();
    await act(async () => {
      r2.root.render(<Col2 s={withTurns([turnRow('t_c', 5)])} cancel={cancel} />);
    });
    expect(r2.container.textContent).not.toContain('cancelled before it started');
    expect(r2.container.querySelectorAll('.tb-h').length).toBe(0);
    expect(prompts(r2.container)).toEqual([]);
    r2.unmount();
  });

  it('Edit and Cancel on a queued message are the small foot buttons, not browser-sized links', async () => {
    const r = await render(<Col2 s={withTurns([])} cancel={async () => 'stopping'} queued={[{ id: 't_x', prompt: 'hi' }]} />);
    const foot = rows(r.container)[0].querySelector('.tb-foot')!;
    for (const c of ['pend-edit', 'pend-cancel']) expect(foot.querySelector(`.${c}`)!.className).toContain('link-btn');
    r.unmount();
  });

  it('a failed message sent after a stopped, never-started turn stays visible with Edit and Dismiss when a later turn appears', async () => {
    // B failed after stopped turn A (turnsAtSend 1); then turn C arrives.
    const b: Pending = { key: 'kB', prompt: 'my lost words', turnsAtSend: 1, state: 'failed', error: 'refused' };
    const Col3: React.FC<{ s: SessionDetail }> = ({ s }) => (
      <ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={[b]} onPending={() => {}} queuedTurns={[]} keyed />
    );
    const a = turnRow('t_a', 1);
    const c = turnRow('t_c', 2, { startedAt: '2026-12-01T07:00:00Z', startedSeq: 3, modelCalls: 1, state: 'completed', stopped: undefined });
    const r = await render(<Col3 s={withTurns([a, c])} />);
    expect(r.container.querySelector('.tb.pending.failed .bubble')?.textContent).toBe('my lost words');
    expect(r.container.querySelector('.pend-back')).not.toBeNull();
    expect(r.container.querySelector('.pend-dismiss')).not.toBeNull();
    // The same with the quiet line hidden (the person's own Edit): still there.
    r.unmount();
  });

  it('queued turns render in the record’s queue order, one list: a delivery queued before the person’s message comes first, both with the queued line, and only the person’s has Edit and Cancel', async () => {
    const mine: Pending = { key: 'kM', prompt: 'my later words', turnsAtSend: 0, state: 'submitted', turn: 't_mine', ahead: 1 };
    const r = await render(
      <Column
        pending={[mine]}
        cancel={async () => 'stopping'}
        queued={[
          { id: 't_result', prompt: '[AgentBus] command result', ahead: 1, byOthers: true } as never,
          { id: 't_mine', ahead: 2 },
        ]}
      />
    );
    expect(prompts(r.container)).toEqual(['[AgentBus] command result', 'my later words']);
    const [first, second] = rows(r.container);
    expect(first.querySelector('.tb-state')!.textContent).toBe('submitted · runs after the working turn');
    expect(second.querySelector('.tb-state')!.textContent).toBe('submitted · runs after 2 turns');
    expect(first.querySelector('.pend-edit')).toBeNull();
    expect(first.querySelector('.pend-cancel')).toBeNull();
    expect(second.querySelector('.pend-edit')).not.toBeNull();
    expect(second.querySelector('.pend-cancel')).not.toBeNull();
    r.unmount();
  });

  it('a message just sent that the record does not list yet goes last', async () => {
    const sending: Pending = { key: 'kS', prompt: 'just sent', turnsAtSend: 0, state: 'sending' };
    const r = await render(
      <Column pending={[sending]} queued={[{ id: 't_a', prompt: 'first in queue', ahead: 1 }, { id: 't_b', prompt: 'second', ahead: 2, byOthers: true } as never]} />
    );
    expect(Array.from(r.container.querySelectorAll('.tb.pending .bubble')).map((b) => b.textContent)).toEqual(['first in queue', 'second', 'just sent']);
    r.unmount();
  });
});
