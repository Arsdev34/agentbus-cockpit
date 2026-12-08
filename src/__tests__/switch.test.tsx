// @vitest-environment jsdom
// A session's agent: each turn's agent in its header, no picker beside Send
// (a session has one agent, 0.6.14), and the agents an older mixed session
// names in its row.
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createEmptyUsage, sessionAgents } from '../data/turns';
import { CockpitEvent, DataSource, SavedAgent, SessionSummary } from '../types';
import { click, ev, flush, liveReplay, render, until } from './helpers';

const SAVED: SavedAgent[] = [
  { id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' },
  { id: 'a_haiku', name: 'Claude Code · haiku', harness: 'claude', access: 'subscription', model: 'haiku' },
  { id: 'codex', name: 'Codex', harness: 'codex', access: 'subscription' },
];

// Turn 1 on the haiku agent, turn 2 on codex.
function mixed(session = 's1'): CockpitEvent[] {
  const turn = (t: string, text: string, agent: string, agentId: string, reply: string) => [
    ev({ session, kind: 'turn.started', turn: t, text, agent, agent_id: agentId, folder: '/w' }),
    ev({ session, kind: 'model.requested', turn: t, exchange: `x-${t}`, model: agent === 'claude' ? 'claude-haiku' : 'gpt-x' }),
    ev({ session, kind: 'model.responded', turn: t, exchange: `x-${t}`, status: 200, text: reply, stop_reason: 'end_turn' }),
    ev({ session, kind: 'turn.completed', turn: t, exchange: `x-${t}`, outcome: 'finished' }),
  ];
  return [...turn('T1', 'remember OSPREY', 'claude', 'a_haiku', 'OK'), ...turn('T2', 'which bird?', 'codex', 'codex', 'OSPREY')];
}

function source(events: CockpitEvent[]) {
  const base = liveReplay(events);
  const resumable = <T extends { resumable?: boolean }>(list: T[]) => list.map((s) => ({ ...s, resumable: true }));
  const sendMessage = vi.fn(async (id: string) => ({ session: id, turn: 'Tnext', state: 'running' as const }));
  const src: DataSource = {
    ...base.source,
    getSessions: async () => resumable(await base.source.getSessions()),
    subscribe: (cb, snap) => base.source.subscribe!(cb, (list, c) => snap?.(resumable(list), c)),
    listAgents: async () => SAVED,
    sendMessage,
  };
  return { src, sendMessage, push: base.push };
}


async function setValue(el: Element | null, value: string) {
  if (!el) throw new Error('no field');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

async function send(c: HTMLElement, text: string) {
  await setValue(c.querySelector('#c-reply textarea'), text);
  await act(async () => {
    c.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
}

describe('the agent of a session and of each turn', () => {
  it('names the agent of each turn in its header', async () => {
    const { src } = source(mixed());
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelectorAll('#convo .tb-agent').length === 2, 'the turns');
    const names = [...r.container.querySelectorAll('#convo .tb-agent')].map((x) => x.textContent);
    expect(names).toEqual(['Claude Code · haiku', 'Codex']);
    r.unmount();
  });

  // A session has one agent (0.6.14): no picker beside Send, the header
  // names it, and a message names no agent, so the service runs it there.
  it('has no picker beside Send; the header names the session’s agent and a message names none', async () => {
    const { src, sendMessage } = source(mixed());
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#c-head .c-agent') !== null, 'the header');
    expect(r.container.querySelector('#c-reply [name="next_agent"]')).toBeNull();
    expect(r.container.querySelector('#c-reply .add-first')).toBeNull();
    expect(r.container.querySelector('#c-head .c-agent')!.textContent).toBe('Claude Code · haiku');
    expect((r.container.querySelector('#c-reply textarea') as HTMLTextAreaElement).placeholder).toBe('Message Claude Code · haiku…');
    await send(r.container, 'one more');
    await until(() => sendMessage.mock.calls.length === 1, 'the send');
    expect(sendMessage.mock.calls[0]).toEqual(['s1', { prompt: 'one more', agent: undefined, idempotency_key: expect.stringMatching(/^cockpit-msg-/) }]);
    r.unmount();
  });

  // An agent removed after the list was read is refused by the service. The
  // refusal names the agent, never its id, and leaves out the API's pointer.
  it('a refusal names the agent, not its id, without the API hint', async () => {
    const { src, sendMessage } = source(mixed());
    sendMessage.mockImplementation(async () => {
      throw new Error('agent "a_haiku" was removed; start a new session (GET /api/v0/agents lists them)');
    });
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#c-reply .go') !== null, 'Send');
    await send(r.container, 'still there?');
    await until(() => !!r.container.querySelector('.tb.pending.failed .form-error'), 'the refusal');
    expect(r.container.querySelector('.tb.pending.failed .form-error')!.textContent).toBe('agent "Claude Code · haiku" was removed; start a new session');
    r.unmount();
  });

  // A refused message stays where it was sent, with Edit and Dismiss; a
  // later turn goes below it, never above.
  it('a refused message stays above a later turn, and Dismiss clears it', async () => {
    const { src, sendMessage, push } = source(mixed());
    sendMessage.mockImplementationOnce(async () => {
      throw new Error('agent "codex" was removed; start a new session');
    });
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#c-reply .go') !== null, 'Send');
    await send(r.container, 'hi');
    await until(() => !!r.container.querySelector('.tb.pending.failed'), 'the refusal');
    await send(r.container, 'hi');
    await until(() => sendMessage.mock.calls.length === 2, 'the second send');
    await act(async () => {
      for (const e of [
        ev({ session: 's1', kind: 'turn.started', turn: 'T3', text: 'hi', agent: 'claude', agent_id: 'a_haiku', folder: '/w' }),
        ev({ session: 's1', kind: 'model.requested', turn: 'T3', exchange: 'x-T3', model: 'claude-haiku' }),
        ev({ session: 's1', kind: 'model.responded', turn: 'T3', exchange: 'x-T3', status: 200, text: 'hello', stop_reason: 'end_turn' }),
        ev({ session: 's1', kind: 'turn.completed', turn: 'T3', exchange: 'x-T3', outcome: 'finished' }),
      ])
        push(e);
    });
    await until(() => r.container.querySelectorAll('#convo .tb-agent').length === 3, 'the new turn');
    const failed = r.container.querySelector('#convo .tb.pending.failed')!;
    expect(failed).not.toBeNull();
    const turns = [...r.container.querySelectorAll('#convo .tb:not(.pending)')];
    const newest = turns[turns.length - 1];
    // The failure comes before the newest turn in the page.
    expect(failed.compareDocumentPosition(newest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(failed.querySelector('.pend-back')?.textContent).toBe('Edit');
    await click(failed.querySelector('.pend-dismiss'));
    expect(r.container.querySelector('#convo .tb.pending.failed')).toBeNull();
    r.unmount();
  });
});

describe('Send', () => {
  it('is one button, with no menu offering what is not built (Fork)', async () => {
    const { src } = source(mixed());
    const r = await render(<App dataSource={src} />);
    await until(() => r.container.querySelector('#c-reply .go') !== null, 'Send');
    expect(r.container.querySelector('#c-reply .send-mode')).toBeNull();
    expect(r.container.querySelector('#c-reply')!.textContent).not.toMatch(/Fork|coming soon/);
    r.unmount();
  });
});

describe('the agents that took part in a session', () => {
  const row = (agent: string, first?: string, firstId?: string): SessionSummary => ({
    id: 's',
    agent,
    first_agent: first,
    ...(firstId ? { first_agent_id: firstId } : {}),
    client: '',
    title: 's',
    started: '',
    last: '',
    open: false,
    turns: 2,
    usage: createEmptyUsage(),
  });
  const saved = [{ id: 'a_haiku', name: 'Claude Code · haiku', harness: 'claude', access: 'subscription' }];

  it('a session that switched agents lists both, first then latest', () => {
    expect(sessionAgents(row('codex', 'claude'))).toEqual(['Claude Code', 'Codex']);
    expect(sessionAgents(row('codex', 'claude', 'a_haiku'), saved)).toEqual(['Claude Code · haiku', 'Codex']);
  });

  it('a session on one agent lists it once', () => {
    expect(sessionAgents(row('claude', 'claude', 'a_haiku'), saved)).toEqual(['Claude Code · haiku']);
    expect(sessionAgents(row('codex'))).toEqual(['Codex']);
  });

  it('a saved agent since removed is named by its harness, never as a removed agent', () => {
    expect(sessionAgents(row('claude', 'claude', 'a_gone'), saved)).toEqual(['Claude Code']);
  });
});
