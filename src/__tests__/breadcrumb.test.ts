// The session header's breadcrumb: the asked-by links walked up to a session
// nobody asked.
import { describe, expect, it } from 'vitest';
import { breadcrumb, CRUMB_DEPTH, CrumbSession } from '../data/breadcrumb';

const asked = (id: string, by: string, title?: string): CrumbSession => ({ id, title, origin: { kind: 'asked', session: by } });
const lookup = (list: CrumbSession[]) => (id: string) => list.find((s) => s.id === id);

describe('breadcrumb', () => {
  it('three levels give three parts, top first; a missing title shows the id', () => {
    const list = [{ id: 's1', title: 'Coordinator 2' }, asked('s2', 's1', 'steer'), asked('s3', 's2')];
    expect(breadcrumb(list[2], lookup(list))).toEqual([
      { id: 's1', label: 'Coordinator 2' },
      { id: 's2', label: 'steer' },
      { id: 's3', label: 's3' },
    ]);
  });

  it('a session nobody asked gives none, and so does a delivered result origin', () => {
    expect(breadcrumb({ id: 's1', title: 'mine' }, lookup([]))).toEqual([]);
    expect(breadcrumb({ id: 's1', origin: { kind: 'result', session: 's0' } }, lookup([{ id: 's0' }]))).toEqual([]);
  });

  it('a loop stops at the session already seen, with what was found', () => {
    const list = [asked('a', 'c', 'A'), asked('b', 'a', 'B'), asked('c', 'b', 'C')];
    expect(breadcrumb(list[2], lookup(list)).map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });

  it('a parent the list does not hold ends the walk there', () => {
    const list = [asked('s2', 'gone', 'steer'), asked('s3', 's2', 'reviewer')];
    expect(breadcrumb(list[1], lookup(list)).map((c) => c.label)).toEqual(['steer', 'reviewer']);
    expect(breadcrumb(list[0], lookup(list))).toEqual([]);
  });

  it('a chain deeper than the limit stops at it', () => {
    const list: CrumbSession[] = [{ id: 'x0' }];
    for (let i = 1; i <= CRUMB_DEPTH + 5; i++) list.push(asked(`x${i}`, `x${i - 1}`));
    expect(breadcrumb(list[list.length - 1], lookup(list)).length).toBe(CRUMB_DEPTH + 1);
  });
});
