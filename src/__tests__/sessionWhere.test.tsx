// @vitest-environment jsdom
// The session header says where the session runs, as a fact: the folder of a
// Direct session, or Copy or Sandbox. A label, not a control (his call
// 2026-12-09 05:45: the agent's mode decides it).
import { afterEach, describe, expect, it } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { createEmptyUsage } from '../data/turns';
import { SessionDetail, WorkspaceMode } from '../types';
import { render, unmountAll } from './helpers';

afterEach(() => unmountAll());

const header = async (mode: WorkspaceMode | undefined, folder?: string) => {
  const session = { id: 's', title: 'work', agent: 'claude', folder, ...(mode ? { mode } : {}), turns: 0, turnsList: [], usage: createEmptyUsage() } as unknown as SessionDetail;
  const r = await render(<ConvoColumn session={session} resumable selectedTurn={null} onSelectTurn={() => {}} />);
  return r.container.querySelector('#c-head')!;
};

describe('the session header’s where label', () => {
  it('reads Copy, Sandbox, or a Direct session’s folder', async () => {
    expect((await header('copy', '/Users/ana/app')).querySelector('.c-where')!.textContent).toBe('Copy');
    expect((await header('sandbox', '/Users/ana/app')).querySelector('.c-where')!.textContent).toBe('Sandbox');
    const direct = (await header('direct', '/Users/ana/app/')).querySelector('.c-where')!;
    expect(direct.textContent).toBe('app');
    expect(direct.getAttribute('title')).toContain('/Users/ana/app');
  });

  it('is a label: nothing in it can be clicked or picked, and the mode shows once', async () => {
    const head = await header('sandbox', '/Users/ana/app');
    const where = head.querySelector('.c-where')!;
    expect(where.tagName).toBe('SPAN');
    expect(where.querySelector('button, a, input, [role="radio"]')).toBeNull();
    expect(head.querySelector('[data-mode]')).toBeNull();
    // Not also the shield beside the title.
    expect(head.querySelector('.s-sandbox')).toBeNull();
  });

  it('a Direct session that names no folder shows none', async () => {
    expect((await header('direct')).querySelector('.c-where')).toBeNull();
  });
});
