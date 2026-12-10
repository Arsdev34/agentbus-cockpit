// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { click, ev, flush, jsonl, liveReplay, render } from './helpers';
import type { TurnText } from '../types';

const stubClipboard = () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.assign(navigator, { clipboard: { writeText } });
  return writeText;
};

// The conversation's own reply block (the turn panel renders result-md too).
const convo = (r: { container: HTMLElement }) => r.container.querySelector('.m-agent.md-reply:not(.result-md)');
const convoButtons = (r: { container: HTMLElement }) =>
  r.container.querySelectorAll('.m-agent.md-reply:not(.result-md) .m-copy-row button.copy');

describe('the reply copy button in the conversation', () => {
  it('sits under the reply and copies its markdown source', async () => {
    const base = [
      ev({ seq: 1, session: 's1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 's1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: '**bold** prompt' }),
      ev({ seq: 3, session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
      ev({ seq: 4, session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: '**bold** reply\n\n- item' }),
      ev({ seq: 5, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
    ];
    const { source } = liveReplay(base);
    const r = await render(<App dataSource={source} />);
    for (let i = 0; i < 3; i++) await flush();

    expect(convo(r)).toBeTruthy();
    expect(convoButtons(r).length).toBe(1);
    const writeText = stubClipboard();
    await click(convoButtons(r)[0]);
    expect(writeText).toHaveBeenCalledWith('**bold** reply\n\n- item');
    r.unmount();
  });

  it('a resumed turn shows each earlier answer with its own copy of its source', async () => {
    const base = [
      ev({ seq: 1, session: 's1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 's1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'the prompt' }),
      ev({ seq: 3, session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
      ev({ seq: 4, session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'first answer' }),
      ev({ seq: 5, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
      ev({ seq: 6, session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x2' }),
      ev({ seq: 7, session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x2', status: 200, text: 'second answer' }),
      ev({ seq: 8, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x2', outcome: 'finished' }),
    ];
    const r = await render(<App dataSource={new ReplayDataSource(jsonl(base))} />);
    for (let i = 0; i < 3; i++) await flush();

    const replies = r.container.querySelectorAll('.m-agent.md-reply:not(.result-md)');
    expect(replies.length).toBe(2);
    expect(replies[0].classList.contains('earlier')).toBe(true);
    const btns = convoButtons(r);
    expect(btns.length).toBe(2);
    const writeText = stubClipboard();
    await click(btns[0]);
    expect(writeText).toHaveBeenLastCalledWith('first answer');
    await click(btns[1]);
    expect(writeText).toHaveBeenLastCalledWith('second answer');
    r.unmount();
  });

  it('a failed final read drops the stale running text; a later read shows the finished reply', async () => {
    const base = [
      ev({ seq: 1, session: 's1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 's1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'the prompt' }),
      ev({ seq: 3, session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
      ev({ seq: 4, session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'partial reply' }),
    ];
    const { source, push } = liveReplay(base);
    let failReads = false;
    const texts: Record<string, TurnText> = {
      's1\nT1': { prompt: 'the prompt', reply: 'STALE RUNNING SNAPSHOT' },
    };
    const reads: string[] = [];
    const flaky = Object.assign(Object.create(Object.getPrototypeOf(source)), source, {
      getTurnText: (sid: string, tid: string) => {
        reads.push(tid);
        if (failReads) return Promise.reject(new Error('read failed'));
        const t = texts[`${sid}\n${tid}`];
        return t ? Promise.resolve(t) : Promise.reject(new Error(`no text for ${tid}`));
      },
    });
    const r = await render(<App dataSource={flaky} />);
    for (let i = 0; i < 3; i++) await flush();

    const agentText = () => (convo(r)?.textContent ?? '');
    // While running, the read text is shown over the streamed chunk.
    expect(reads).toContain('T1');
    expect(agentText()).toContain('STALE RUNNING SNAPSHOT');

    // The turn settles; its final read fails: the stale running text must
    // be dropped, the streamed chunk stays as the preview.
    failReads = true;
    await act(async () => {
      push(ev({ seq: 5, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }));
    });
    for (let i = 0; i < 5; i++) await flush();
    expect(reads.filter((t) => t === 'T1').length).toBeGreaterThanOrEqual(2);
    expect(agentText()).not.toContain('STALE RUNNING SNAPSHOT');
    expect(agentText()).toContain('partial reply');

    // The next read succeeds: the finished reply shows, with a working copy.
    failReads = false;
    texts['s1\nT1'] = { prompt: 'the prompt', reply: 'final reply' };
    await act(async () => {
      push(ev({ seq: 6, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }));
    });
    for (let i = 0; i < 5; i++) await flush();
    expect(agentText()).toContain('final reply');
    const btn = convoButtons(r)[0];
    expect(btn).toBeTruthy();
    const writeText = stubClipboard();
    await click(btn);
    expect(writeText).toHaveBeenCalledWith('final reply');
    r.unmount();
  });
});


describe('the reply copy button: truncation', () => {
  it('a preview-only reply offers no copy; a fully loaded one does', async () => {
    const long = 'x'.repeat(501);
    const base = [
      ev({ seq: 1, session: 's1', kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ seq: 2, session: 's1', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'the long prompt' }),
      ev({ seq: 3, session: 's1', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
      ev({ seq: 4, session: 's1', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: long }),
      ev({ seq: 5, session: 's1', kind: 'turn.completed', turn: 'T1', exchange: 'x1', outcome: 'finished' }),
      ev({ seq: 6, session: 's1', kind: 'turn.started', turn: 'T2', exchange: 'x2', text: 'the short prompt' }),
      ev({ seq: 7, session: 's1', kind: 'model.requested', turn: 'T2', exchange: 'x2' }),
      ev({ seq: 8, session: 's1', kind: 'model.responded', turn: 'T2', exchange: 'x2', status: 200, text: 'short reply' }),
      ev({ seq: 9, session: 's1', kind: 'turn.completed', turn: 'T2', exchange: 'x2', outcome: 'finished' }),
    ];
    const src = new ReplayDataSource(jsonl(base));
    // Nothing but the turn list: the details stay unloaded, so each reply
    // is only its preview — exactly the state the guard is for.
    (src as unknown as { getTurn: () => Promise<null> }).getTurn = () => Promise.resolve(null);
    const r = await render(<App dataSource={src} />);
    for (let i = 0; i < 3; i++) await flush();

    const replies = r.container.querySelectorAll('.m-agent.md-reply:not(.result-md)');
    expect(replies.length).toBe(2);
    const longBlock = [...replies].find((el) => (el.textContent ?? '').includes('xxxx'))!;
    const shortBlock = [...replies].find((el) => el !== longBlock)!;
    expect(longBlock).toBeTruthy();
    expect(shortBlock).toBeTruthy();
    expect(longBlock.querySelector('.m-copy-row')).toBeNull();
    expect(shortBlock.querySelector('.m-copy-row')).toBeTruthy();
    const writeText = stubClipboard();
    await click(shortBlock.querySelector('button.copy')!);
    expect(writeText).toHaveBeenCalledWith('short reply');
    r.unmount();
  });
});
