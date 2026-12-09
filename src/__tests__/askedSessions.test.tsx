// @vitest-environment jsdom
// The Sessions list (his call 2026-12-08 17:10): a session another session
// asked an agent for is listed, with an "asked by" link to its asker; a
// command another session ran stays off the list; the person's own sessions
// are unchanged; the agent filter still applies to asked rows.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { DataSource, SavedAgent } from '../types';
import { choose, ev, liveReplay, render, rowSession, shownSession, until } from './helpers';

const AGENTS: SavedAgent[] = [
  { id: 'ag_builder', name: 'Builder', harness: 'claude', access: 'subscription' },
  { id: 'ag_reviewer', name: 'Reviewer', harness: 'codex', access: 'subscription' },
];

const started = (session: string, turn: string, agentId: string, agent: string, origin?: unknown) =>
  ev({ session, kind: 'turn.started', turn, text: `do ${session}`, agent, agent_id: agentId, folder: '/w', ...(origin ? { origin } : {}) });

const ASKED = { kind: 'asked', session: 'p', turn: 'T1' };

async function app(extra: Partial<DataSource> = {}) {
  const lr = liveReplay(
    [
      started('p', 'T1', 'ag_builder', 'claude'),
      started('c', 'C1', 'ag_reviewer', 'codex', ASKED),
      started('k', 'K1', '', 'shell', ASKED),
    ],
    { listAgents: async () => AGENTS, ...extra }
  );
  const r = await render(<App dataSource={lr.source} />);
  const listed = () => Array.from(r.container.querySelectorAll('#sessions [data-session]')).map((x) => rowSession(x));
  await until(() => listed().includes('p') && listed().includes('c'), 'the person and asked sessions listed');
  const rowOf = (id: string) => r.container.querySelector(`#sessions [data-session="${id}"]`)!.closest('.sess-row')!;
  return { r, listed, rowOf };
}

describe('asked sessions in the Sessions list', () => {
  it('an asked agent session shows, with an "asked by" link to its asker', async () => {
    const { r, rowOf } = await app();
    const line = rowOf('c').querySelector('.s-from');
    expect(line?.textContent).toMatch(/^asked by /);
    const link = line!.querySelector<HTMLButtonElement>('.s-asker')!;
    // The asker by its title (a replayed session is titled by its first words).
    expect(link.textContent).toBe('do p');
    await act(async () => link.click());
    await until(() => shownSession(r.container) === 'p', 'the asker open');
    r.unmount();
  });

  it('the "asked by" link leaves a new-session draft and shows the asker', async () => {
    const { r, rowOf } = await app({ getHarnesses: async () => [{ name: 'claude', found: true }], createWorkspace: async () => 'ws_fresh', startInWorkspace: async () => ({ session: 'fresh', turn: 'F1', state: 'working' as const }) });
    // Open a draft: New session, a folder, the dialog sent.
    await act(async () => r.container.querySelector<HTMLButtonElement>('#sessions .new-session')!.click());
    const folder = r.container.querySelector('.new-dialog input[name="folder"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(folder, '/work/fresh');
      folder.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      r.container.querySelector('.new-dialog')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await until(() => shownSession(r.container) !== 'p' && !r.container.querySelector('.new-dialog'), 'the draft open');
    await act(async () => rowOf('c').querySelector<HTMLButtonElement>('.s-from .s-asker')!.click());
    await until(() => shownSession(r.container) === 'p', 'the asker shown, the draft gone');
    r.unmount();
  });

  it('an asked command session stays off the list', async () => {
    const { r, listed } = await app();
    expect(listed()).not.toContain('k');
    r.unmount();
  });

  it('a person session is unchanged: no asked-by line', async () => {
    const { r, rowOf } = await app();
    expect(rowOf('p').querySelector('.s-from')).toBeNull();
    r.unmount();
  });

  it('the agent filter applies to asked rows', async () => {
    const { r, listed } = await app();
    await choose(r.container.querySelector('#sessions')!, 'list_agent', 'ag_reviewer');
    await until(() => !listed().includes('p'), 'only the reviewer’s sessions');
    expect(listed()).toEqual(['c']);
    await choose(r.container.querySelector('#sessions')!, 'list_agent', 'ag_builder');
    await until(() => !listed().includes('c'), 'only the builder’s sessions');
    expect(listed()).toEqual(['p']);
    r.unmount();
  });
});
