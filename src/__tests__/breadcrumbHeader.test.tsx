// @vitest-environment jsdom
// The session header's breadcrumb (his call 2026-12-08 17:20): each asker up
// to a session nobody asked, a link, then the open session's title, not a
// link. A session nobody asked keeps its header as it was.
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { createEmptyUsage } from '../data/turns';
import { CrumbSession } from '../data/breadcrumb';
import { SessionDetail } from '../types';
import { render } from './helpers';

const LIST: CrumbSession[] = [
  { id: 's1', title: 'Coordinator 2' },
  { id: 's2', title: 'steer', origin: { kind: 'asked', session: 's1' } },
  { id: 's3', title: 'reviewer', origin: { kind: 'asked', session: 's2' } },
];
const sessionOf = (id: string) => LIST.find((s) => s.id === id);

function detail(s: CrumbSession): SessionDetail {
  return { id: s.id, title: s.title, origin: s.origin, agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;
}

describe('the header breadcrumb', () => {
  it('three levels: two linked askers, then the open session, not a link', async () => {
    const open = vi.fn();
    const r = await render(<ConvoColumn session={detail(LIST[2])} selectedTurn={null} onSelectTurn={() => {}} onOpenSession={open} sessionOf={sessionOf} />);
    const head = r.container.querySelector('#c-head')!;
    const links = Array.from(head.querySelectorAll<HTMLButtonElement>('.origin-link'));
    expect(links.map((l) => l.textContent)).toEqual(['Coordinator 2', 'steer']);
    expect(head.querySelector('.colhead-title')!.textContent).toBe('reviewer');
    expect(head.textContent).toContain('Coordinator 2›steer›reviewer');
    expect(head.textContent).not.toContain('Asked by another');
    await act(async () => links[0].click());
    expect(open).toHaveBeenCalledWith('s1');
    r.unmount();
  });

  it('a session nobody asked keeps its header: no links, its title alone', async () => {
    const r = await render(<ConvoColumn session={detail(LIST[0])} selectedTurn={null} onSelectTurn={() => {}} onOpenSession={() => {}} sessionOf={sessionOf} />);
    const head = r.container.querySelector('#c-head')!;
    expect(head.querySelectorAll('.origin-link').length).toBe(0);
    expect(head.querySelector('.colhead-title')!.textContent).toBe('Coordinator 2');
    r.unmount();
  });

  it('an asker the list does not hold keeps the plain asked-by link', async () => {
    const lone: CrumbSession = { id: 's9', title: 'lone', origin: { kind: 'asked', session: 'gone' } };
    const r = await render(<ConvoColumn session={detail(lone)} selectedTurn={null} onSelectTurn={() => {}} onOpenSession={() => {}} sessionOf={sessionOf} />);
    const links = Array.from(r.container.querySelectorAll('#c-head .origin-link'));
    expect(links.map((l) => l.getAttribute('data-session-link'))).toEqual(['gone']);
    r.unmount();
  });
});
