// @vitest-environment jsdom
// Steer (DESIGN_steer.md, 0.6.15): a message to the agent of a working turn
// goes to that turn as a note. The cockpit sends as always. It shows Send
// rather than Queue where the message steers; a message offered to the turn
// with a small "sent to the running turn" mark; a delivered one as "delivered
// to turn N" with a link and no turn of its own; the steer note inside the
// turn that took it, with its sender and message id; and why a message
// waits (agy, too long).
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConvoColumn, Pending, QUEUED_POLL_MS } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { createEmptyUsage, turnDetail } from '../data/turns';
import { MessageState, STEER_API, steerOf, takesSteer } from '../data/steer';
import { SavedAgent, SessionDetail, Started, Turn } from '../types';
import { click, ev, render } from './helpers';

const AGENTS: SavedAgent[] = [
  { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' },
  { id: 'agy', name: 'Antigravity', harness: 'agy', access: 'subscription' },
  { id: 'a_rev', name: 'Reviewer', harness: 'codex', access: 'subscription' },
];

function turn(n: number, fields: Partial<Turn> = {}): Turn {
  return {
    id: `T${n}`,
    turnNumber: n,
    sessionId: 's',
    startedAt: '2026-12-08T10:00:00Z',
    prompt: `prompt ${n}`,
    state: 'completed',
    agent: 'claude',
    agentId: 'claude',
    usage: createEmptyUsage(),
    ...fields,
  } as Turn;
}

function session(turns: Turn[]): SessionDetail {
  return { id: 's', title: 's', agent: turns[0]?.agent ?? 'claude', turns: turns.length, turnsList: turns, usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;
}

async function type(container: HTMLElement, text: string): Promise<void> {
  const box = container.querySelector('textarea') as HTMLTextAreaElement;
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const goLabel = (c: HTMLElement) => c.querySelector('button.go')?.textContent;
const whyLine = (c: HTMLElement) => c.querySelector('.reply-why')?.textContent ?? null;

// A column that keeps its own pending list, sending with send.
function column(turns: Turn[], send: () => Promise<Started>, getMessage?: (s: string, m: string) => Promise<MessageState | null>, onSelect = vi.fn()) {
  let pending: Pending[] = [];
  const Column = () => (
    <ConvoColumn
      session={session(turns)}
      selectedTurn={null}
      onSelectTurn={onSelect}
      agents={AGENTS}
      onSend={send}
      steers
      getMessage={getMessage}
      pending={pending}
      onPending={(u) => {
        pending = u(pending);
      }}
      keyed
    />
  );
  return Column;
}

async function sendText(r: { container: HTMLElement; root: { render: (n: React.ReactNode) => void } }, Column: React.FC, text: string) {
  await type(r.container, text);
  await act(async () => {
    (r.container.querySelector('form.box') as HTMLFormElement).requestSubmit();
  });
  await act(async () => r.root.render(<Column />));
}

const STEERED = (steer: string, state: string): Started => ({ session: 's', turn: 'T3', state, sent: { message: 'm_abc', steer, pending: state === 'pending' } }) as unknown as Started;

describe('steer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('the button says Send where the message goes to the working turn, Queue where it waits', async () => {
    const working = [turn(1), turn(2, { state: 'working' })];
    const at = async (turns: Turn[], steers: boolean, text: string) => {
      const r = await render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} steers={steers} />);
      await type(r.container, text);
      const label = goLabel(r.container);
      r.unmount();
      return label;
    };
    expect(await at(working, true, 'also check the tests')).toBe('Send');
    expect(await at(working, true, '!ls')).toBe('Queue');
    expect(await at(working, false, 'also check the tests')).toBe('Queue');
    expect(await at([turn(1), turn(2, { state: 'working', agent: 'shell', agentId: undefined })], true, 'next')).toBe('Queue');
    expect(await at([turn(1)], true, 'next')).toBe('Send');
  });

  it('a message too long for a note, or for another agent, queues', () => {
    const running = { agent: 'claude', agentId: 'claude' };
    expect(steerOf({ steers: true, running, agent: 'claude', command: false, text: 'x'.repeat(2048) }).steer).toBe(true);
    expect(steerOf({ steers: true, running, agent: 'claude', command: false, text: 'x'.repeat(2049) }).steer).toBe(false);
    expect(steerOf({ steers: true, running, agent: 'a_rev', command: false, text: 'hi' }).steer).toBe(false);
  });

  it('a busy agy turn takes no note: the box queues and says why in one line, only on a service that steers', async () => {
    const turns = [turn(1, { agent: 'agy', agentId: 'agy' }), turn(2, { state: 'working', agent: 'agy', agentId: 'agy' })];
    const r = await render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} steers />);
    expect(whyLine(r.container)).toBeNull();
    await type(r.container, 'also check the tests');
    expect(goLabel(r.container)).toBe('Queue');
    expect(whyLine(r.container)).toBe('Antigravity takes no message mid-turn, so this one runs after the turn.');
    r.unmount();
    const old = await render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} onSend={async () => undefined} steers={false} />);
    await type(old.container, 'also check the tests');
    expect(whyLine(old.container)).toBeNull();
    old.unmount();
  });

  it('a message offered to the working turn shows as the person’s message, marked sent to the running turn', async () => {
    const Column = column([turn(1), turn(2, { state: 'working' })], async () => STEERED('offered', 'pending'));
    const r = await render(<Column />);
    await sendText(r, Column, 'also check the tests');
    const row = r.container.querySelector('.tb.pending');
    expect(row?.querySelector('.bubble')?.textContent).toBe('also check the tests');
    expect(row?.querySelector('.tb-state')?.textContent).toBe('sent to the running turn');
    r.unmount();
  });

  it('once delivered it reads delivered to turn N, a link, with no turn of its own and never canceled', async () => {
    vi.useFakeTimers();
    const receiver = turn(2, { state: 'working' });
    const onSelect = vi.fn();
    const getMessage = vi.fn(async (): Promise<MessageState> => ({ state: 'delivered', deliveredTo: 'T2' }));
    const Column = column([turn(1), receiver], async () => STEERED('offered', 'pending'), getMessage, onSelect);
    const r = await render(<Column />);
    await sendText(r, Column, 'also check the tests');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUED_POLL_MS);
    });
    await act(async () => r.root.render(<Column />));
    expect(getMessage).toHaveBeenCalledWith('s', 'm_abc');
    const row = r.container.querySelector('.tb.pending.delivered');
    expect(row?.querySelector('.tb-state')?.textContent).toBe('delivered to turn 2');
    expect(r.container.textContent).not.toMatch(/cancel(l)?ed/i);
    expect(r.container.querySelectorAll('.tb:not(.pending)').length).toBe(2);
    await click(row?.querySelector('.delivered-to'));
    expect(onSelect).toHaveBeenCalledWith(receiver);
    r.unmount();
  });

  it('a delivered or still-offered message stays when later turns are listed, from a source that keeps no keys', async () => {
    // Neither has a turn of its own yet, so a newer turn is never its turn,
    // not even one listed with the id a delivered one would have taken.
    let pending: Pending[] = [
      { key: 'k1', prompt: 'also check the tests', state: 'delivered', deliveredTo: 'T2', turn: 'T3', turnsAtSend: 2 } as Pending,
      { key: 'k2', prompt: 'and the docs', state: 'pending', turn: 'T4', turnsAtSend: 2 } as Pending,
    ];
    const Column: React.FC<{ turns: Turn[] }> = ({ turns }) => (
      <ConvoColumn
        session={session(turns)}
        selectedTurn={null}
        onSelectTurn={vi.fn()}
        agents={AGENTS}
        steers
        pending={pending}
        onPending={(u) => {
          pending = u(pending);
        }}
      />
    );
    const r = await render(<Column turns={[turn(1), turn(2)]} />);
    await act(async () => r.root.render(<Column turns={[turn(1), turn(2), turn(3)]} />));
    await act(async () => r.root.render(<Column turns={[turn(1), turn(2), turn(3)]} />));
    expect(pending.map((p) => p.state)).toEqual(['delivered', 'pending']);
    expect(r.container.querySelector('.tb.pending.delivered .tb-state')?.textContent).toBe('delivered to turn 2');
    r.unmount();
  });

  it('a message the working turn did not take waits as any queued message', async () => {
    vi.useFakeTimers();
    const getMessage = vi.fn(async (): Promise<MessageState> => ({ state: 'turn', turn: 'T3' }));
    const Column = column([turn(1), turn(2, { state: 'working' })], async () => STEERED('offered', 'pending'), getMessage);
    const r = await render(<Column />);
    await sendText(r, Column, 'also check the tests');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUED_POLL_MS);
    });
    await act(async () => r.root.render(<Column />));
    expect(r.container.querySelector('.tb.pending.queued')).not.toBeNull();
    expect(r.container.querySelector('.tb.pending.delivered')).toBeNull();
    r.unmount();
  });

  it('not_supported and too_long say in one line why the message waits', async () => {
    const agy = [turn(1, { agent: 'agy', agentId: 'agy' }), turn(2, { state: 'working', agent: 'agy', agentId: 'agy' })];
    const C1 = column(agy, async () => STEERED('not_supported', 'submitted'));
    const r1 = await render(<C1 />);
    await sendText(r1, C1, 'hi');
    expect(r1.container.querySelector('.tb.pending .tb-state')?.textContent).toBe('submitted · Antigravity takes no message mid-turn, so this one runs after the turn.');
    r1.unmount();
    const C2 = column([turn(1), turn(2, { state: 'working' })], async () => STEERED('too_long', 'submitted'));
    const r2 = await render(<C2 />);
    await sendText(r2, C2, 'hi');
    expect(r2.container.querySelector('.tb.pending .tb-state')?.textContent).toBe('submitted · Too long to give the running turn, so this one runs after it.');
    r2.unmount();
  });

  it('the live source reads the send answer, the message route, and whether the service steers', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.includes('/openapi.json')) return new Response(JSON.stringify({ paths: { '/api/v0/turns': {}, '/api/v0/sessions/{id}/messages/{message}': {} } }));
        if (url.includes('/messages/')) return new Response(JSON.stringify({ id: 'm_abc', session: 's', state: 'delivered', delivered_to: 'T2', steer: 'offered' }));
        return new Response(JSON.stringify({ session: 's', turn: 'T3', state: 'pending', message: 'm_abc', steer: 'offered' }), { status: 202 });
      })
    );
    const src = new LiveDataSource({ baseUrl: 'http://x' });
    expect((await src.sendMessage('s', { prompt: 'hi' })).sent).toEqual({ message: 'm_abc', steer: 'offered', pending: true });
    expect(await src.getMessage('s', 'm_abc')).toEqual({ state: 'delivered', deliveredTo: 'T2' });
    expect(urls[1]).toBe('http://x/api/v0/sessions/s/messages/m_abc');
    expect(await src.steers()).toBe(true);
    expect(takesSteer({ paths: { '/api/v0/turns/{id}': {} } })).toBe(false);
    expect(STEER_API.messageRoute.test('/api/v0/sessions/{id}/messages/{message}')).toBe(true);
  });

  it('a steer note in a turn shows with its sender and message id', async () => {
    const events = [
      ev({ session: 's', kind: 'turn.started', turn: 'T2', text: 'go', agent: 'claude' }),
      ev({
        session: 's',
        kind: 'context.added',
        turn: 'T2',
        exchange: 'x4',
        added: [
          { kind: 'note', bytes: 20, text: 'also check the tests', note: 7, message: 'm_abc', from: { kind: 'person' } },
          { kind: 'note', bytes: 10, text: 'your folder changed', note: 8 },
          { kind: 'note', bytes: 9, text: 'use main', note: 9, message: 'm_def', from: { kind: 'agent', session: 's9', turn: 't9', agent: 'a_rev' } },
        ],
      } as never),
    ];
    const t = turn(2, { detail: turnDetail(events) });
    const r = await render(<ConvoColumn session={session([turn(1), t])} selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} />);
    const notes = Array.from(r.container.querySelectorAll('.m-steer'));
    expect(notes.map((n) => n.getAttribute('data-message'))).toEqual(['m_abc', 'm_def']);
    expect(notes[0].querySelector('.m-origin')?.textContent).toBe('Steer from you · message m_abc');
    expect(notes[0].querySelector('.bubble')?.textContent).toBe('also check the tests');
    expect(notes[1].querySelector('.m-origin')?.textContent).toBe('Steer from Reviewer · message m_def');
    r.unmount();
  });
});
