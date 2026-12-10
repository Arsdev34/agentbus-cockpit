// @vitest-environment jsdom
// The mode moves onto the agent (0.6.15, DESIGN_authority item 2): the agent
// dialog has Mode after Description, Direct for a new agent (people make the
// chiefs, which run Direct), always saved as mode; a turn its session gives
// more room than the agent's mode is refused with 409, shown in the API's
// words with a link to the agent.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsDialog } from '../components/AgentsDialog';
import { ConvoColumn } from '../components/ConvoColumn';
import { LiveDataSource } from '../data/LiveDataSource';
import { modeRefused } from '../data/agentMode';
import { createEmptyUsage } from '../data/turns';
import { AgentFields, Harness, SavedAgent, SessionDetail } from '../types';
import { click, flush, render, unmountAll } from './helpers';

const HARNESSES: Harness[] = [
  { name: 'claude', label: 'Claude Code', found: true, runners: [], access: [{ kind: 'subscription', label: 'Claude subscription', models: ['opus'], any_model: true }] } as Harness,
];
const AGENT = { id: 'ag_b', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'sandbox' } as SavedAgent;

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

const dialog = (p: { edit?: SavedAgent; createAgent?: (f: AgentFields) => Promise<SavedAgent>; updateAgent?: (id: string, f: AgentFields) => Promise<SavedAgent> }) =>
  render(
    <AgentsDialog
      loadHarnesses={async () => HARNESSES}
      createAgent={p.createAgent ?? vi.fn()}
      updateAgent={p.updateAgent ?? vi.fn()}
      onClose={() => undefined}
      edit={p.edit}
    />
  );
const labels = () =>
  Array.from(document.querySelectorAll('.agent-form .ad-set :is(.nd-field, label) > span:first-child')).map((s) => s.textContent);
const picked = () => document.querySelector('.agent-form [data-mode][aria-checked="true"]')?.getAttribute('data-mode');

describe('the agent dialog’s Mode', () => {
  const note = () => document.querySelector('.agent-form [data-mode]')!.closest('.nd-field')!.querySelector('.nd-note')!.textContent;

  it('sits after Description and before Harness, with no (optional) mark; Direct for a new agent', async () => {
    const r = await dialog({});
    await flush();
    expect(labels()).toEqual(['Name', 'Description (optional)', 'Mode', 'Harness', 'Access', 'Model (optional)']);
    expect(picked()).toBe('direct');
    expect(note()).toBe('Works in your folder, like your terminal.');
    r.unmount();
  });

  it('each choice has its one line', async () => {
    const r = await dialog({});
    await flush();
    const lines: Record<string, string | null> = {};
    for (const m of ['copy', 'sandbox', 'direct']) {
      await click(document.querySelector(`.agent-form [data-mode="${m}"]`));
      lines[m] = note();
    }
    expect(lines).toEqual({
      direct: 'Works in your folder, like your terminal.',
      copy: 'Works in a copy. Your folder changes only when you apply.',
      sandbox: 'Works in a copy, under your Sandbox rules.',
    });
    r.unmount();
  });

  it('Edit shows the saved mode; an agent saved before modes shows Copy', async () => {
    for (const [edit, want] of [
      [AGENT, 'sandbox'],
      [{ ...AGENT, mode: 'copy' }, 'copy'],
      [{ ...AGENT, mode: undefined }, 'copy'],
    ] as Array<[SavedAgent, string]>) {
      const r = await dialog({ edit });
      await flush();
      expect(picked()).toBe(want);
      r.unmount();
    }
  });
});

const submit = async () =>
  act(async () => {
    document.querySelector('.agent-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

describe('the mode is saved', () => {
  it('a new agent always sends mode on POST: Direct untouched, or the one picked', async () => {
    for (const pick of [null, 'copy', 'sandbox', 'direct']) {
      const createAgent = vi.fn(async (f: AgentFields) => ({ ...f, id: 'ag_new' }) as SavedAgent);
      const r = await dialog({ createAgent });
      await flush();
      if (pick) await click(document.querySelector(`.agent-form [data-mode="${pick}"]`));
      await submit();
      expect(createAgent).toHaveBeenCalledTimes(1);
      expect(createAgent.mock.calls[0][0].mode).toBe(pick ?? 'direct');
      r.unmount();
    }
  });

  it('a 400 on save shows the API’s text where save errors show, and the dialog stays open', async () => {
    const said = 'mode is required: one of direct, copy, sandbox';
    const onClose = vi.fn();
    const createAgent = vi.fn(async () => {
      throw Object.assign(new Error(said), { status: 400 });
    });
    const r = await render(
      <AgentsDialog loadHarnesses={async () => HARNESSES} createAgent={createAgent} updateAgent={vi.fn()} onClose={onClose} />
    );
    await flush();
    await submit();
    expect(document.querySelector('.agent-form .form-error')?.textContent).toContain(said);
    expect(onClose).not.toHaveBeenCalled();
    r.unmount();
  });

  it('an edit sends the saved mode on PUT', async () => {

    const updateAgent = vi.fn(async (_id: string, f: AgentFields) => ({ ...f, id: 'ag_b' }) as SavedAgent);
    const e = await dialog({ edit: AGENT, updateAgent });
    await flush();
    await submit();
    expect(updateAgent).toHaveBeenCalledWith('ag_b', expect.objectContaining({ mode: 'sandbox' }));
    e.unmount();
  });

  it('the live source sends mode in the body', async () => {
    const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const path = new URL(input).pathname;
        calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : {} });
        return new Response(JSON.stringify({ id: 'ag_b', name: 'Builder', harness: 'claude', access: 'subscription', mode: 'copy' }));
      })
    );
    const s = new LiveDataSource({ baseUrl: 'http://cockpit.test', token: 't' });
    await s.createAgent({ name: 'Builder', harness: 'claude', access: 'subscription', mode: 'copy' });
    await s.updateAgent('ag_b', { name: 'Builder', harness: 'claude', access: 'subscription', mode: 'sandbox' });
    expect(calls.filter((c) => c.method !== 'GET').map((c) => [c.method, c.path, c.body.mode])).toEqual([
      ['POST', '/api/v0/agents', 'copy'],
      ['PUT', '/api/v0/agents/ag_b', 'sandbox'],
    ]);
  });
});

describe('a turn its agent’s mode refuses', () => {
  const REFUSAL = 'the session runs in direct mode, more room than its agent Builder may have (sandbox)';
  const session = { id: 'p', title: 'p', agent: 'claude', agent_id: 'ag_b', mode: 'direct', turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
  const refuse = (status: number) => async () => {
    throw Object.assign(new Error(REFUSAL), { status });
  };
  const send = async (r: { container: HTMLElement }) => {
    const box = r.container.querySelector('#input') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'build it');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (r.container.querySelector('#c-reply button.go') as HTMLButtonElement).click());
    await flush();
  };

  it('409 shows the API’s text where send errors show, with a link that opens the agent', async () => {
    const onOpenAgent = vi.fn();
    const r = await render(
      <ConvoColumn session={session} resumable selectedTurn={null} onSelectTurn={() => {}} agents={[AGENT]} onSend={refuse(409)} onOpenAgent={onOpenAgent} />
    );
    await send(r);
    const foot = r.container.querySelector('.tb.pending.failed .tb-foot')!;
    expect(foot.querySelector('.notice, [role="alert"], .inline')?.textContent ?? foot.textContent).toContain(REFUSAL);
    const link = foot.querySelector<HTMLButtonElement>('.pend-agent')!;
    expect(link.textContent).toBe('Open Builder');
    await click(link);
    expect(onOpenAgent).toHaveBeenCalledWith(AGENT);
    r.unmount();
  });

  it('another refusal, or a session with no more room than the agent, gets no link', async () => {
    expect(modeRefused({ status: 400 }, 'direct', AGENT)).toBe(false);
    expect(modeRefused({ status: 409 }, 'sandbox', AGENT)).toBe(false);
    expect(modeRefused({ status: 409 }, 'copy', { ...AGENT, mode: undefined })).toBe(false);
    expect(modeRefused({ status: 409 }, 'copy', AGENT)).toBe(true);
    const r = await render(
      <ConvoColumn session={session} resumable selectedTurn={null} onSelectTurn={() => {}} agents={[AGENT]} onSend={refuse(400)} onOpenAgent={vi.fn()} />
    );
    await send(r);
    expect(r.container.querySelector('.tb.pending.failed')!.textContent).toContain(REFUSAL);
    expect(r.container.querySelector('.pend-agent')).toBeNull();
    r.unmount();
  });
});
