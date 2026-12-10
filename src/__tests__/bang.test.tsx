// @vitest-environment jsdom
// A "!" message in a session's chat runs its line as a turn of the shell
// agent in that session (POST /api/v0/turns, agent shell), queued like any
// message, and its turn shows as a command: the line, its state, and once it
// ended how, with the end of its output. The conversation's agent stays the
// one before it.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorHarnesses, ConvoColumn, editText } from '../components/ConvoColumn';
import { sessionAgent } from '../data/sessionAgent';
import { bangLine, turnCommand } from '../data/commands';
import { LiveDataSource } from '../data/LiveDataSource';
import { createEmptyUsage } from '../data/turns';
import { SessionDetail, Turn } from '../types';
import { click, flush, render, unmountAll } from './helpers';

function turn(fields: Partial<Turn> = {}): Turn {
  return {
    id: 'T1',
    turnNumber: 1,
    sessionId: 'p',
    startedAt: '2026-12-01T07:00:00Z',
    prompt: 'fix the test',
    agent: 'claude',
    agentId: 'ag_claude',
    state: 'completed',
    usage: null,
    costUsd: null,
    costComplete: true,
    ...fields,
  } as Turn;
}

function session(turns: Turn[]): SessionDetail {
  return { id: 'p', title: 'p', agent: 'claude', turns: turns.length, turnsList: turns, usage: createEmptyUsage() } as unknown as SessionDetail;
}

const agents = [{ id: 'ag_claude', name: 'Claude', harness: 'claude', access: 'subscription' }] as never;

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
  vi.unstubAllGlobals();
});

describe('a "!" line\'s output', () => {
  it('comes from the single turn, as its prompt does: the list carries only how many bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ turn: { id: 't_b', session: 's', agent: 'shell', prompt: 'ls', output: 'a.txt\n', output_bytes: 6, state: 'completed' } }), {
          status: 200,
        })
      )
    );
    const t = await new LiveDataSource({ baseUrl: 'http://x' }).getTurnText('s', 't_b');
    expect(t).toMatchObject({ prompt: 'ls', output: 'a.txt\n' });
  });
});

describe('reading a "!" message', () => {
  it('takes the line after a leading "!", and nothing from any other message', () => {
    expect(bangLine('!ls -la')).toBe('ls -la');
    expect(bangLine('  ! make test  ')).toBe('make test');
    expect(bangLine('!')).toBeNull();
    expect(bangLine('!   ')).toBeNull();
    expect(bangLine('run ls! please')).toBeNull();
    expect(bangLine('ls')).toBeNull();
  });
});

describe('Edit of a queued "!" message', () => {
  it('puts the "!" back on a line read from the record, whatever the line starts with', () => {
    expect(editText({ prompt: 'ls', agent: 'shell', fromRecord: true })).toBe('!ls');
    expect(editText({ prompt: '! false', agent: 'shell', fromRecord: true })).toBe('!! false');
    // One sent from this page kept its "!".
    expect(editText({ prompt: '!! false', agent: 'shell' })).toBe('!! false');
    expect(editText({ prompt: 'hello', agent: 'ag_claude', fromRecord: true })).toBe('hello');
  });
});

describe('sending a "!" message', () => {
  it('starts a turn of the shell agent in the session with the line alone', async () => {
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_bang', state: 'submitted' as const }));
    const r = await render(
      <ConvoColumn session={session([turn()])} resumable selectedTurn={null} onSelectTurn={() => {}} onSend={onSend} agents={agents} />
    );
    await type(r.container.querySelector('#input') as HTMLTextAreaElement, '!ls -la');
    await submit(r.container);
    expect(onSend).toHaveBeenCalledTimes(1);
    const [prompt, agent] = onSend.mock.calls[0] as unknown as [string, string, string];
    expect(prompt).toBe('ls -la');
    expect(agent).toBe('shell');
    // Queued like any message, waiting for the command, not an agent.
    expect(r.container.querySelector('.tb.pending .bubble')?.textContent).toBe('!ls -la');
    expect(r.container.querySelector('.tb.pending .tb-state')?.textContent).toBe('waiting for the command');
  });

  it('sends a message without "!" to the session\'s own agent: it names none', async () => {
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_2', state: 'submitted' as const }));
    const r = await render(
      <ConvoColumn session={session([turn()])} resumable selectedTurn={null} onSelectTurn={() => {}} onSend={onSend} agents={agents} />
    );
    await type(r.container.querySelector('#input') as HTMLTextAreaElement, 'ls');
    await submit(r.container);
    const [prompt, agent] = onSend.mock.calls[0] as unknown as [string, string, string];
    expect(prompt).toBe('ls');
    expect(agent).toBeUndefined();
  });

  it('sends "!" alone to the agent: it has no line to run', async () => {
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_2', state: 'submitted' as const }));
    const r = await render(
      <ConvoColumn session={session([turn()])} resumable selectedTurn={null} onSelectTurn={() => {}} onSend={onSend} agents={agents} />
    );
    await type(r.container.querySelector('#input') as HTMLTextAreaElement, '!');
    await submit(r.container);
    expect(onSend.mock.calls[0] as unknown).toEqual(['!', undefined, expect.any(String)]);
  });

  it('a session whose agent was removed still runs a line on the shell agent', async () => {
    const onSend = vi.fn(async () => ({ session: 'p', turn: 't_bang', state: 'submitted' as const }));
    const r = await render(
      <ConvoColumn
        session={session([turn({ agentId: 'ag_gone' })])}
        resumable
        selectedTurn={null}
        onSelectTurn={() => {}}
        onSend={onSend}
        agents={agents}
      />
    );
    const input = r.container.querySelector('#input') as HTMLTextAreaElement;
    const go = () => r.container.querySelector('#c-reply form button[type="submit"]') as HTMLButtonElement;
    await type(input, '!pwd');
    expect(go().disabled).toBe(false);
    await submit(r.container);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect((onSend.mock.calls[0] as unknown as [string, string])[1]).toBe('shell');
  });
});

describe('a turn of the shell agent in the chat', () => {
  const ran = turn({
    id: 't_bang',
    turnNumber: 2,
    prompt: 'npm test',
    agent: 'shell',
    agentId: undefined,
    state: 'failed',
    exitCode: 1,
    output: 'FAIL one\nFAIL two\n',
    outputBytes: 18,
    error: 'FAIL two',
    endedAt: '2026-12-01T07:00:03Z',
    durationMs: 3000,
  });

  it('shows as a command: its line, how it ended, and its output on request', async () => {
    const r = await render(<ConvoColumn session={session([turn(), ran])} selectedTurn={null} onSelectTurn={() => {}} />);
    const cmd = r.container.querySelector('[data-command="t_bang"]')!;
    expect(cmd).not.toBeNull();
    expect(cmd.getAttribute('data-state')).toBe('failed');
    expect(cmd.querySelector('.sh-line')?.textContent).toBe('$ npm test');
    expect(cmd.querySelector('.sh-exit')?.textContent).toBe('✕ exit 1');
    // No agent bubble, no model facts for it.
    expect(cmd.closest('.cmd-turn')?.querySelector('.m-user')).toBeNull();
    await click(cmd.querySelector('.sh-fold'));
    expect(cmd.querySelector('.sh-out')?.textContent).toBe('FAIL one\nFAIL two');
    // The exit code says it failed; the error line is not repeated.
    expect(cmd.querySelector('.form-error')).toBeNull();
  });

  it('while it runs shows its time and a Stop that stops the turn', async () => {
    const onStopAsked = vi.fn(async () => 'stopping' as const);
    const running = turn({ id: 't_bang', turnNumber: 2, prompt: 'sleep 9', agent: 'shell', agentId: undefined, state: 'working' });
    const r = await render(
      <ConvoColumn session={session([turn(), running])} selectedTurn={null} onSelectTurn={() => {}} onStopAsked={onStopAsked} />
    );
    const cmd = r.container.querySelector('[data-command="t_bang"]')!;
    expect(cmd.getAttribute('data-state')).toBe('working');
    expect(cmd.querySelector('.cmd-agent')?.textContent).toMatch(/^sleep · running/);
    await click(cmd.querySelector('.cmd-stop'));
    await flush();
    expect(onStopAsked).toHaveBeenCalledWith('t_bang');
  });

  it('leaves the conversation on the agent before it (an older service, whose row names no agent of its own)', () => {
    expect(sessionAgent({}, [turn(), ran]).id).toBe('ag_claude');
  });

  it('the author harnesses are the recorded ones of the turns being applied, past commands and a deleted saved agent', () => {
    // ag_builder was deleted: the saved list no longer has it, but the turn
    // recorded its harness.
    const built = turn({ id: 'T1', agent: 'claude', agentId: 'ag_builder' });
    expect(authorHarnesses([built, ran], ['T1', 't_bang'], [{ id: 'ag_claude', harness: 'claude' }])).toEqual(['claude']);
    expect(authorHarnesses([built], ['T1'], undefined)).toEqual(['claude']);
    // An older record without the harness: the saved agent names it.
    const old = turn({ id: 'T1', agent: undefined, agentId: 'ag_cx' });
    expect(authorHarnesses([old], ['T1'], [{ id: 'ag_cx', harness: 'codex' }])).toEqual(['codex']);
    // A later turn not being applied (a review) does not count.
    const review = turn({ id: 'T2', turnNumber: 2, agent: 'codex', agentId: 'ag_cx' });
    expect(authorHarnesses([built, review], ['T1'])).toEqual(['claude']);
    // Several authors, each once.
    expect(authorHarnesses([built, review, turn({ id: 'T3', turnNumber: 3, agent: 'claude' })], ['T1', 'T2', 'T3'])).toEqual(['claude', 'codex']);
    // Nothing being applied, or its turns not loaded: no author, never the latest turn.
    expect(authorHarnesses([built, review], [])).toEqual([]);
    expect(authorHarnesses([built], ['T9'])).toEqual([]);
    expect(authorHarnesses([], ['T1'])).toEqual([]);
  });

  it('reads as a command from the turn record', () => {
    expect(turnCommand(ran)).toMatchObject({ id: 't_bang', line: 'npm test', state: 'failed', exit_code: 1, output: 'FAIL one\nFAIL two\n', output_bytes: 18 });
    expect(turnCommand(turn({ agent: 'shell', state: 'failed', error: 'its runner was lost' })).error).toBe('its runner was lost');
    expect(turnCommand(turn({ agent: 'shell', state: 'canceled', stopped: true })).state).toBe('canceled');
  });
});
