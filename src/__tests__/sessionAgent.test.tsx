// @vitest-environment jsdom
// A session's own agent (0.6.15): POST /api/v0/sessions names the agent the
// chat was started with, and the cockpit reads a session's agent from its
// row (agent, agent_id), not from its turns. An older service, which takes
// no agent on POST /sessions and names none on the row, still works.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { sessionAgent, takesSessionAgent } from '../data/sessionAgent';
import { createEmptyUsage } from '../data/turns';
import { DataSource, RunRequest, SavedAgent, SessionDetail, Turn } from '../types';
import { flush, jsonl, render } from './helpers';

const BASE = 'http://cockpit.test';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const DESCRIBED = { paths: {}, components: { schemas: { SessionRequest: { properties: { workspace: {}, title: {}, agent: {} } } } } };
const OLDER = { paths: {}, components: { schemas: { SessionRequest: { properties: { workspace: {}, title: {} } } } } };

afterEach(() => vi.unstubAllGlobals());

// A fake service: the description, then sessions and turns as made.
function service(openapi: unknown) {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      const method = init?.method ?? 'GET';
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (path === '/api/v0/openapi.json') return json(openapi);
      if (path === '/api/v0/sessions') return json({ session: 's_new', workspace: 'ws_1' }, 201);
      if (path === '/api/v0/turns') return json({ session: 's_new', turn: 'T1', state: 'working' }, 202);
      return json({ error: 'not here' }, 404);
    })
  );
  return calls;
}
const src = () => new LiveDataSource({ baseUrl: BASE, token: 't' });
const post = (calls: ReturnType<typeof service>, path: string) => calls.filter((c) => c.method === 'POST' && c.path === path);

describe('a new chat sends its agent', () => {
  it('POST /api/v0/sessions names the chat’s agent, and the turn its own', async () => {
    const calls = service(DESCRIBED);
    await src().startInWorkspace('ws_1', { agent: 'shell', sessionAgent: 'ag_builder', prompt: 'ls' });
    expect(post(calls, '/api/v0/sessions')[0].body).toEqual({ workspace: 'ws_1', agent: 'ag_builder' });
    expect(post(calls, '/api/v0/turns')[0].body).toMatchObject({ agent: 'shell', prompt: 'ls' });
  });

  it('the service says whether it takes the agent, from one read of its description', async () => {
    const calls = service(DESCRIBED);
    const s = src();
    expect(await s.takesSessionAgent()).toBe(true);
    expect(await s.steers()).toBe(false);
    expect(calls.filter((c) => c.path === '/api/v0/openapi.json')).toHaveLength(1);
    expect(takesSessionAgent(OLDER)).toBe(false);
  });

  // The whole path: the New session dialog, then a "!" first message.
  const startChat = async (takes: boolean) => {
    const sent: RunRequest[] = [];
    const replay = new ReplayDataSource(jsonl([]));
    const source: DataSource = {
      getSessions: async () => [],
      getTurns: async () => ({ turns: [] }),
      getTurn: (s, t) => replay.getTurn(s, t),
      getHarnesses: async () => [{ name: 'claude', found: true }],
      listAgents: async () => [{ id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' }],
      createWorkspace: async () => 'ws_fresh',
      takesSessionAgent: async () => takes,
      startInWorkspace: async (_w, req) => {
        sent.push(req);
        return { session: 'fresh', turn: 'Tfresh', state: 'working' as const };
      },
      subscribe: (_cb, onSnapshot) => {
        onSnapshot?.([]);
        return () => {};
      },
    };
    const r = await render(<App dataSource={source} />);
    await flush();
    await flush();
    const set = (sel: string, value: string) => {
      const el = r.container.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => (r.container.querySelector('#sessions .new-session') as HTMLButtonElement).click());
    await flush();
    await act(async () => set('.new-dialog input[name="folder"]', '/work/fresh'));
    await act(async () => {
      r.container.querySelector('.new-dialog')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    await act(async () => set('#c-reply textarea', '!ls'));
    await act(async () => {
      r.container.querySelector('#c-reply form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    r.unmount();
    return sent;
  };

  it('a chat whose first message is a "!" line gives its session the chat’s agent', async () => {
    const [req] = await startChat(true);
    expect(req).toMatchObject({ agent: 'shell', sessionAgent: 'ag_builder', prompt: 'ls' });
  });

  it('an older service gets no agent on POST /api/v0/sessions, which it would refuse', async () => {
    const [req] = await startChat(false);
    expect(req.agent).toBe('shell');
    expect(req.sessionAgent).toBeUndefined();
    const calls = service(OLDER);
    await src().startInWorkspace('ws_1', { agent: 'ag_builder', prompt: 'hi' });
    expect(post(calls, '/api/v0/sessions')[0].body).toEqual({ workspace: 'ws_1' });
  });
});

const AGENTS: SavedAgent[] = [
  { id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' },
  { id: 'ag_other', name: 'Other', harness: 'codex', access: 'subscription' },
] as SavedAgent[];
const turn = (id: string, f: Partial<Turn>): Turn =>
  ({ id, turnNumber: 1, sessionId: 'p', startedAt: '2026-12-08T10:00:00Z', prompt: 'x', state: 'completed', usage: null, costUsd: null, costComplete: true, ...f }) as Turn;

describe('the session’s agent is read from its row (was currentAgent)', () => {
  it('the row’s agent_id and agent name the session’s agent, whatever its turns say', () => {
    // The turns say ag_other ran last; the row says the session is Builder's.
    const turns = [turn('T1', { agent: 'codex', agentId: 'ag_other' })];
    expect(sessionAgent({ agent: 'claude', agent_id: 'ag_builder' }, turns)).toEqual({ id: 'ag_builder', harness: 'claude' });
    // A command session: shell, and no saved agent.
    expect(sessionAgent({ agent: 'shell' }, turns)).toEqual({ id: '', harness: 'shell' });
  });

  it('the message box names the row’s agent, and a new chat whose first turn was a "!" line sends none', async () => {
    const s = {
      id: 'p', title: 'p', agent: 'claude', agent_id: 'ag_builder', turns: 1, usage: createEmptyUsage(), resumable: true,
      turnsList: [turn('T1', { agent: 'shell', prompt: 'ls' })],
    } as unknown as SessionDetail;
    const onSend = vi.fn(async () => undefined);
    const r = await render(
      <ConvoColumn session={s} resumable selectedTurn={null} onSelectTurn={() => {}} agents={AGENTS} defaultAgent="ag_other" onSend={onSend} pending={[]} onPending={() => {}} keyed />
    );
    expect(r.container.querySelector('.c-agent')!.getAttribute('data-agent')).toBe('ag_builder');
    // The session has its agent, so the next message names none: it runs on it.
    const box = r.container.querySelector('#c-reply textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'go on');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (r.container.querySelector('#c-reply button.go') as HTMLButtonElement).click());
    await flush();
    expect(onSend).toHaveBeenCalledWith('go on', undefined, expect.any(String));
    r.unmount();
  });
});

describe('an older service still works', () => {
  it('a row with no agent of its own reads the agent from first_agent_id, else the latest turn that is not a "!" line', () => {
    const turns = [turn('T1', { agent: 'claude', agentId: 'ag_builder' }), turn('T2', { agent: 'shell' })];
    expect(sessionAgent({ agent: 'claude' }, turns)).toEqual({ id: 'ag_builder', harness: 'claude' });
    expect(sessionAgent({ agent: 'claude', first_agent_id: 'ag_other' }, turns).id).toBe('ag_other');
    // The id and its harness come from the same place, never one from each.
    expect(sessionAgent({ agent: 'codex', first_agent_id: 'ag_builder', first_agent: 'claude' }, turns)).toEqual({ id: 'ag_builder', harness: 'claude' });
    expect(sessionAgent({ agent: 'codex' }, turns)).toEqual({ id: 'ag_builder', harness: 'claude' });
    // A command session there has an empty agent: its turns say shell.
    expect(sessionAgent({ agent: '' }, [turn('T1', { agent: 'shell' })])).toEqual({ id: '', harness: 'shell' });
  });
});
