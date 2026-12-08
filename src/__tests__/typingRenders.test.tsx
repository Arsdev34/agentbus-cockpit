// @vitest-environment jsdom
// Typing in the message box renders no turn again. A long session (1,148
// turns, the size of the person's main one) re-rendered its whole history on
// every keystroke, and each key took visibly long to show. Counted in renders,
// not time: each turn reads its notes once per render (turnNotes), and each
// reply is one Markdown render.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const counts = vi.hoisted(() => ({ notes: 0, markdown: 0 }));
vi.mock('../data/turns', async (load) => {
  const real = await load<typeof import('../data/turns')>();
  return {
    ...real,
    turnNotes: (...a: Parameters<typeof real.turnNotes>) => {
      counts.notes++;
      return real.turnNotes(...a);
    },
  };
});
vi.mock('../components/Markdown', async (load) => {
  const real = await load<typeof import('../components/Markdown')>();
  const Counted: typeof real.Markdown = (p) => {
    counts.markdown++;
    return real.Markdown(p);
  };
  return { ...real, Markdown: Counted };
});

import { ConvoColumn } from '../components/ConvoColumn';
import { createEmptyUsage } from '../data/turns';
import { SessionDetail, Turn } from '../types';
import { render, unmountAll } from './helpers';

// Long enough that a re-render of every turn would show, and counted, so
// the claim (no turn renders again) holds at any length: 300, not the 1,148
// of the session that showed it, keeps the test quick on a loaded machine.
const LONG = 300;
const onSelectTurn = () => {};

function turn(i: number, fields: Partial<Turn> = {}): Turn {
  return {
    id: `T${i}`,
    turnNumber: i,
    sessionId: 's',
    startedAt: '2026-11-09T01:00:00Z',
    endedAt: '2026-11-09T01:01:00Z',
    prompt: `prompt ${i}`,
    reply: `reply **${i}**`,
    agent: 'claude',
    agentId: 'claude',
    state: 'completed',
    usage: null,
    costUsd: null,
    costComplete: true,
    ...fields,
  };
}

function session(turns: Turn[]): SessionDetail {
  return {
    id: 's',
    title: 's',
    agent: 'claude',
    turns: turns.length,
    turnsList: turns,
    usage: createEmptyUsage(),
    resumable: true,
  } as unknown as SessionDetail;
}

async function type(el: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  counts.notes = 0;
  counts.markdown = 0;
});
afterEach(() => unmountAll());

describe('typing in a long session', () => {
  it('renders no turn again: only the box changes', async () => {
    const turns = Array.from({ length: LONG }, (_, i) => turn(i + 1));
    const onDraftChange = vi.fn();
    const r = await render(
      <ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={onSelectTurn} onSend={async () => undefined} resumable onDraftChange={onDraftChange} />
    );
    // The first render shows every turn once.
    expect(counts.notes).toBe(LONG);
    expect(counts.markdown).toBe(LONG);
    const history = r.container.querySelector('.c-in')!.innerHTML;
    const input = r.container.querySelector('#input') as HTMLTextAreaElement;

    counts.notes = 0;
    counts.markdown = 0;
    for (const v of ['h', 'he', 'hel', 'hell', 'hello']) await type(input, v);

    expect(counts.notes).toBe(0);
    expect(counts.markdown).toBe(0);
    expect(r.container.querySelector('.c-in')!.innerHTML).toBe(history);
    // The draft itself still moves as before: the box shows it, Send takes
    // it, and the caller keeps it for this session.
    expect(input.value).toBe('hello');
    expect((r.container.querySelector('button.go') as HTMLButtonElement).disabled).toBe(false);
    expect(onDraftChange).toHaveBeenLastCalledWith('s', 'hello');
  });

  it('still renders the one turn that changed', async () => {
    const turns = Array.from({ length: 50 }, (_, i) => turn(i + 1));
    const r = await render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={onSelectTurn} />);
    counts.notes = 0;
    counts.markdown = 0;
    // The service lists a new reply for the last turn: a new object for it,
    // the same objects for the rest, as App builds the list.
    const next = [...turns.slice(0, -1), { ...turns[49], reply: 'a new reply' }];
    await act(async () => {
      r.root.render(<ConvoColumn session={session(next)} selectedTurn={null} onSelectTurn={onSelectTurn} />);
    });
    expect(counts.notes).toBe(1);
    expect(counts.markdown).toBe(1);
    expect(r.container.querySelectorAll('.m-agent')[49].textContent).toBe('a new reply');
  });

  it('a render of the caller with new callbacks and the same turns renders no turn, and a click reaches the newest', async () => {
    const turns = Array.from({ length: 50 }, (_, i) => turn(i + 1));
    const first = vi.fn();
    const r = await render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={first} onOpenSession={() => {}} />);
    counts.notes = 0;
    const newest = vi.fn();
    await act(async () => {
      r.root.render(<ConvoColumn session={session(turns)} selectedTurn={null} onSelectTurn={newest} onOpenSession={() => {}} />);
    });
    expect(counts.notes).toBe(0);
    await act(async () => {
      (r.container.querySelectorAll('.tb.pick')[2] as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(first).not.toHaveBeenCalled();
    expect(newest).toHaveBeenCalledWith(turns[2]);
  });

  it('selecting a turn renders the turns whose mark changed, and no other', async () => {
    const turns = Array.from({ length: 50 }, (_, i) => turn(i + 1));
    const r = await render(<ConvoColumn session={session(turns)} selectedTurn={turns[3]} onSelectTurn={onSelectTurn} />);
    counts.notes = 0;
    await act(async () => {
      r.root.render(<ConvoColumn session={session(turns)} selectedTurn={turns[7]} onSelectTurn={onSelectTurn} />);
    });
    expect(counts.notes).toBe(2);
    const marked = [...r.container.querySelectorAll('.tb.sel')];
    expect(marked).toHaveLength(1);
    expect(marked[0].querySelector('.tb-h b')!.textContent).toBe('Turn 8');
  });
});
