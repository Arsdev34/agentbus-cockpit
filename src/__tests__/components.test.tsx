// @vitest-environment jsdom
import { act, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { DIRECT_CHANGES, RightPanel } from '../components/RightPanel';
import { SessionsColumn } from '../components/SessionsColumn';
import { formatAgo } from '../utils/format';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { replyPreview, turnDetail } from '../data/turns';
import { SessionDetail, Turn } from '../types';
import { click, ev, jsonl, render, useSelection, openSession } from './helpers';

async function sessionFrom(events: ReturnType<typeof ev>[], id: string) {
  const src = new ReplayDataSource(jsonl(events));
  return (await openSession(src, id))!;
}

function toolSession() {
  return [
    ev({ kind: 'turn.started', session: 'c1', exchange: 'x1', text: 'run two tools' }),
    ev({ kind: 'model.requested', session: 'c1', exchange: 'x1', model: 'm' }),
    ev({ kind: 'model.responded', session: 'c1', exchange: 'x1', status: 200, stop_reason: 'tool_use' }),
    ev({ kind: 'tool.requested', session: 'c1', exchange: 'x1', tool_id: 'tA', tool_name: 'Alpha', tool_input: { command: 'a' } }),
    ev({ kind: 'tool.requested', session: 'c1', exchange: 'x1', tool_id: 'tB', tool_name: 'Beta', tool_input: { command: 'b' } }),
    ev({ kind: 'tool.requested', session: 'c1', exchange: 'x1', tool_id: 'tC', tool_name: 'Gamma', tool_input: { command: 'c' } }),
    // B finishes first and is fine; A fails afterwards; C never returns.
    ev({ kind: 'tool.completed', session: 'c1', exchange: 'x2', tool_id: 'tB', tool_output: 'ok' }),
    ev({ kind: 'tool.completed', session: 'c1', exchange: 'x2', tool_id: 'tA', tool_error: true, tool_output: 'no' }),
  ];
}

describe('RightPanel', () => {
  it('#1 opening a row in Model calls or Tools keeps the current tab', async () => {
    const session = await sessionFrom(toolSession(), 'c1');
    const turn = session.turnsList[0];

    // The parent keeps selectedEventId, as App does.
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    const tab = (label: string) =>
      Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent!.startsWith(label))!;

    await click(tab('Model calls'));
    await click(r.container.querySelector('#d-body tr.ev'));
    expect(tab('Model calls').className).toContain('on');

    await click(tab('Tools'));
    await click(r.container.querySelector('#d-body .tcard-h'));
    expect(tab('Tools').className).toContain('on');
    r.unmount();
  });
});

describe('RightPanel collapse', () => {
  it('R2#4 a collapsed row stays collapsed until something new is selected', async () => {
    const session = await sessionFrom(toolSession(), 'c1');
    const turn = session.turnsList[0];
    let rerender: (() => void) | null = null;
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      const [t, setT] = useState(turn);
      rerender = () => setT({ ...turn }); // the same turn, rebuilt (as a live event does)
      return <RightPanel turn={t} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    const open = () => r.container.querySelectorAll('#d-body tr.ev-open').length;
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Events'));
    // Rows start collapsed; open one, then collapse it.
    expect(open()).toBe(0);
    await click(r.container.querySelector('#d-body tr.ev'));
    expect(open()).toBe(1);
    await click(r.container.querySelector('#d-body tr.ev.sel'));
    expect(open()).toBe(0);
    await act(async () => rerender!());
    expect(open()).toBe(0);
    r.unmount();
  });
});

describe('RightPanel ledger rows', () => {
  async function openedThrough(tabLabel: string, pick: (t: Awaited<ReturnType<typeof sessionFrom>>['turnsList'][0]) => string) {
    const session = await sessionFrom(toolSession(), 'c1');
    const turn = session.turnsList[0];
    const Harness = () => {
      const [sel, setSel] = useSelection(pick(turn));
      return <RightPanel turn={turn} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    const tab = Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent!.startsWith(tabLabel));
    await click(tab);
    return r;
  }

  it('R3#3 a model row opened through its reply collapses on one click', async () => {
    const r = await openedThrough('Model calls', (t) => t.detail!.modelCalls[0].responded!.id);
    expect(r.container.querySelectorAll('#d-body tr.ev-open')).toHaveLength(1);
    await click(r.container.querySelector('#d-body tr.ev.sel'));
    expect(r.container.querySelectorAll('#d-body tr.ev-open')).toHaveLength(0);
    r.unmount();
  });

  it('R3#3 a tool row opened through its result collapses on one click', async () => {
    const r = await openedThrough('Tools', (t) => t.detail!.toolCalls[0].completed!.id);
    expect(r.container.querySelectorAll('#d-body .tcard-open')).toHaveLength(1);
    await click(r.container.querySelector('#d-body .tcard.sel .tcard-h'));
    expect(r.container.querySelectorAll('#d-body .tcard-open')).toHaveLength(0);
    r.unmount();
  });
});

describe('Changes tab', () => {
  // 0.6.5: a Direct session keeps no record of its turns' changes, so the tab
  // says so plainly and reads no diff; a sandbox session still reads it.
  it('a Direct session says its changes went into the folder, with no file list', async () => {
    const session = await sessionFrom(toolSession(), 'c1');
    for (const sandbox of [false, true]) {
      const loadDiff = vi.fn(async () => ({ files: null }) as never);
      const r = await render(
        <RightPanel turn={session.turnsList[0]} totalTurns={1} session={{ ...session, sandbox }} loadDiff={loadDiff} />
      );
      await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Changes'));
      const text = r.container.querySelector('#d-body')!.textContent;
      if (sandbox) {
        expect(loadDiff).toHaveBeenCalled();
        expect(text).not.toContain(DIRECT_CHANGES);
      } else {
        expect(loadDiff).not.toHaveBeenCalled();
        expect(text).toContain(DIRECT_CHANGES);
      }
      r.unmount();
    }
  });
});

describe('ConvoColumn', () => {
  it('#2 matches tool results by tool_id and shows failed, ok or no result in the Tools tab', async () => {
    const session = await sessionFrom(toolSession(), 'c1');
    const r = await render(<RightPanel turn={session.turnsList[0]} totalTurns={1} />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent === 'Tools'));
    const status = (name: string) => {
      const card = Array.from(r.container.querySelectorAll('#d-body .tcard')).find((c) => c.querySelector('.k')!.textContent === name);
      return card!.querySelector('.d')!.textContent;
    };
    // Alpha has tool_error; Beta has no error flag, so it is only "done";
    // Gamma never returned, and the turn is not live.
    expect(status('Alpha')).toBe('failed');
    expect(status('Beta')).toBe('ok');
    expect(status('Gamma')).toBe('no result');
    // The three came from one reply: one line for the group.
    expect(r.container.querySelector('#d-body .tgroup-t')!.textContent).toBe('3 tools from call 1 · they finish together');
    r.unmount();
  });

  it('the chat shows each turn\'s prompt and reply, and no calls, tools or Show details', async () => {
    const session = await sessionFrom(toolSession(), 'c1');
    const r = await render(<ConvoColumn session={session} selectedTurn={session.turnsList[0]} panelOpen level="turn" onSelectTurn={() => {}} />);
    expect(r.container.querySelector('.tb .bubble')!.textContent).toBe('run two tools');
    expect(r.container.querySelectorAll('.wl, .wlines, .work-h, .tb-cont')).toHaveLength(0);
    r.unmount();
  });

  it('shows the turn list states: running, finished by its outcome, failed', async () => {
    const events = [
      // A turn with no turn.completed and no run: running, whatever its reply.
      ev({ kind: 'turn.started', session: 'st', turn: 'R', exchange: 'xr', text: 'one' }),
      ev({ kind: 'model.requested', session: 'st', turn: 'R', exchange: 'xr' }),
      ev({ kind: 'model.responded', session: 'st', turn: 'R', exchange: 'xr', status: 200, stop_reason: 'tool_use' }),
      // A run whose agent exited 1: failed.
      ev({ kind: 'run.started', session: 'st', turn: 'F', hold: 'h1' }),
      ev({ kind: 'turn.started', session: 'st', turn: 'F', exchange: 'xf', text: 'two' }),
      ev({ kind: 'run.ended', session: 'st', turn: 'F', hold: 'h1', exit_code: 1 }),
      // A run whose agent exited 0: finished, shown by its outcome.
      ev({ kind: 'run.started', session: 'st', turn: 'D', hold: 'h2' }),
      ev({ kind: 'turn.started', session: 'st', turn: 'D', exchange: 'xd', text: 'three' }),
      ev({ kind: 'turn.completed', session: 'st', turn: 'D', exchange: 'xd', outcome: 'max_tokens' }),
      ev({ kind: 'run.ended', session: 'st', turn: 'D', hold: 'h2', exit_code: 0 }),
    ];
    const s = await sessionFrom(events, 'st');
    expect(s.turnsList.map((t) => t.state)).toEqual(['working', 'failed', 'completed']);

    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} />);
    // A finished turn shows no state in the conversation; the others do.
    const shown = Array.from(r.container.querySelectorAll('.tb-state')).map((x) => x.textContent);
    expect(shown).toEqual(['working', 'failed']);
    expect(r.container.querySelector('.tb-state.bad')!.textContent).toBe('failed');
    r.unmount();
  });
});

describe('ConvoColumn turns not yet opened', () => {
  const row = (n: number, fields: Partial<Turn>): Turn => ({
    id: `T${n}`,
    turnNumber: n,
    sessionId: 'lst',
    startedAt: '2026-11-06T09:00:00Z',
    prompt: `prompt ${n}`,
    state: 'completed',
    usage: null,
    costUsd: null,
    costComplete: true,
    ...fields,
  });
  const session = (turnsList: Turn[]): SessionDetail => ({
    id: 'lst',
    agent: 'claude',
    client: '',
    title: 'lst',
    started: '2026-11-06T09:00:00Z',
    last: '2026-11-06T09:10:00Z',
    open: false,
    turns: turnsList.length,
    usage: { input_tokens: 0, output_tokens: 0 },
    turnsList,
  });

  it('shows the list row\'s reply, model and call count; an opened turn shows its own events', async () => {
    const opened = turnDetail([
      ev({ kind: 'turn.started', session: 'lst', turn: 'T3', exchange: 'o1', text: 'prompt 3' }),
      ev({ kind: 'model.requested', session: 'lst', turn: 'T3', exchange: 'o1', model: 'm-detail' }),
      ev({ kind: 'model.responded', session: 'lst', turn: 'T3', exchange: 'o1', status: 200, text: 'The whole answer.' }),
    ]);
    const s = session([
      row(1, { reply: 'First part.\n\nSecond part', replyTruncated: true, model: 'claude-opus-5-5', modelCalls: 7 }),
      row(2, { modelCalls: 0 }),
      // Opened: App has merged the turn's whole reply onto turn.reply (from the
      // single turn, else the detail), and the view shows that, not the events'
      // partial text. The model and call count still come from the detail.
      row(3, { reply: 'The whole answer.', model: 'm-list', modelCalls: 9, detail: opened }),
      // A service older than these fields: the prompt only, as before.
      row(4, {}),
    ]);
    const r = await render(<ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} />);
    const blocks = Array.from(r.container.querySelectorAll('#convo .tb'));
    const head = (i: number) => blocks[i].querySelector('.tb-h')!.textContent;
    const answer = (i: number) => blocks[i].querySelector('.m-agent');

    expect(head(0)).toBe('Turn 1 claude-opus-5-5 · 7 model calls');
    expect(answer(0)!.className).toContain('preview');
    expect(Array.from(answer(0)!.querySelectorAll('p')).map((p) => p.textContent)).toEqual(['First part.', 'Second part…']);

    expect(head(1)).toBe('Turn 2 0 model calls');
    expect(answer(1)).toBeNull();

    expect(head(2)).toBe('Turn 3 m-detail · 1 model call');
    expect(answer(2)!.textContent).toBe('The whole answer.');
    expect(answer(2)!.className).not.toContain('preview');

    expect(head(3)).toBe('Turn 4');
    expect(answer(3)).toBeNull();
    r.unmount();
  });
});

describe('replyPreview', () => {
  it('keeps 500 characters, never splits one, and says when it cut', () => {
    expect(replyPreview('short')).toEqual({ text: 'short', truncated: false });
    const exact = '😀'.repeat(500);
    expect(replyPreview(exact)).toEqual({ text: exact, truncated: false });
    const cut = replyPreview('😀'.repeat(501));
    expect(Array.from(cut.text)).toHaveLength(500);
    expect(cut.truncated).toBe(true);
    expect(replyPreview('a\u0000b')).toEqual({ text: 'a\u0000b', truncated: false });
  });
});

describe('RightPanel model calls', () => {
  function replySession() {
    return [
      ev({ kind: 'turn.started', session: 'm1', turn: 'T1', exchange: 'x1', text: 'hello' }),
      ev({ kind: 'model.requested', session: 'm1', turn: 'T1', exchange: 'x1', model: 'claude-sonnet-5' }),
      ev({ kind: 'model.responded', session: 'm1', turn: 'T1', exchange: 'x1', status: 200, stop_reason: 'tool_use', text: 'ONLY-ONCE reply', usage: { input_tokens: 3, output_tokens: 4 }, cost_usd: 0.31, cost_complete: true }),
      ev({ kind: 'model.requested', session: 'm1', turn: 'T1', exchange: 'x2', model: 'claude-haiku-5-5' }),
      ev({ kind: 'model.responded', session: 'm1', turn: 'T1', exchange: 'x2', status: 200, stop_reason: 'end_turn', text: 'second' }),
      ev({ kind: 'model.requested', session: 'm1', turn: 'T1', exchange: 'x3', model: 'claude-sonnet-5' }),
      ev({ kind: 'model.responded', session: 'm1', turn: 'T1', exchange: 'x3', status: 200, stop_reason: 'end_turn', text: 'third' }),
    ];
  }

  async function panel(pick: (t: Awaited<ReturnType<typeof sessionFrom>>['turnsList'][0]) => string) {
    const turn = (await sessionFrom(replySession(), 'm1')).turnsList[0];
    const Harness = () => {
      const [sel, setSel] = useSelection(pick(turn));
      return <RightPanel turn={turn} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    return render(<Harness />);
  }
  const tab = (r: { container: HTMLElement }, label: string) =>
    Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent!.startsWith(label));
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it('an opened model call shows its reply text once, and its cost', async () => {
    const r = await panel((t) => t.detail!.modelCalls[0].requested.id);
    await click(tab(r, 'Model calls'));
    const open = r.container.querySelector('#d-body tr.ev-open')!;
    expect(count(open.textContent!, 'ONLY-ONCE reply')).toBe(1);
    expect(count(open.textContent!, 'tool_use')).toBe(1);
    expect(open.textContent).toContain('$0.31');
    r.unmount();
  });

  it('the Events tab still shows a request row with its reply figures', async () => {
    const r = await panel((t) => t.detail!.modelCalls[0].requested.id);
    const open = r.container.querySelector('#d-body tr.ev-open')!;
    expect(open.textContent).toContain('Stop reason');
    expect(open.textContent).toContain('tool_use');
    expect(open.textContent).toContain('ONLY-ONCE reply');
    r.unmount();
  });

  it('the Model calls summary line names the distinct models the calls used', async () => {
    const r = await panel((t) => t.detail!.modelCalls[0].requested.id);
    await click(tab(r, 'Model calls'));
    const head = r.container.querySelector('#d-body .tab-sum')!.textContent;
    expect(head).toBe('3 calls · claude-sonnet-5, claude-haiku-5-5 · ≥$0.31');
    expect(head).not.toContain('Haiku 5.5');
    r.unmount();
  });
});

describe('the session card', () => {
  it('says how long ago a session was active', () => {
    const now = Date.parse('2026-11-07T12:00:00Z');
    expect(formatAgo('2026-11-07T11:59:30Z', now)).toBe('just now');
    expect(formatAgo('2026-11-07T11:57:00Z', now)).toBe('3 min ago');
    expect(formatAgo('2026-11-07T11:00:00Z', now)).toBe('1 hour ago');
    expect(formatAgo('2026-11-05T12:00:00Z', now)).toBe('2 days ago');
    expect(formatAgo('', now)).toBe('');
    expect(formatAgo('not a time', now)).toBe('');
  });

  it('the last-active time moves on with the clock, with no new event', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      vi.setSystemTime(Date.parse('2026-11-07T12:00:00Z'));
      const rows = [{
        id: 'a', agent: 'claude', client: 'c', title: 't', started: '2026-11-07T11:59:50Z', last: '2026-11-07T11:59:50Z',
        open: true, turns: 1, usage: { input_tokens: 1, output_tokens: 0 },
      }];
      const r = await render(<SessionsColumn sessions={rows} selectedSessionId={null} onSelectSession={() => {}} />);
      const meta = () => r.container.querySelector('.sess .s-m')!.textContent;
      expect(meta()).toContain('just now');
      await act(async () => {
        vi.advanceTimersByTime(3 * 60_000);
      });
      expect(meta()).toContain('3 min ago');
      r.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the selected card holds the session id with a copy button; the others are buttons without it', async () => {
    const rows = ['a', 'b'].map((id) => ({
      id, agent: 'claude', client: 'c', title: `title ${id}`, started: '2026-11-05T09:00:00Z', last: '2026-11-05T09:10:00Z',
      open: false, turns: 2, usage: { input_tokens: 1200, output_tokens: 0 },
    }));
    const picked: string[] = [];
    const r = await render(<SessionsColumn sessions={rows} selectedSessionId="a" onSelectSession={(id) => picked.push(id)} />);
    const on = r.container.querySelector('.sess.on')!;
    expect(on.tagName).toBe('DIV');
    expect(on.querySelector('.s-id code')!.textContent).toBe('a');
    expect(on.querySelector('.s-id button.copy')).not.toBeNull();
    const other = r.container.querySelector('button.sess')!;
    expect(other.querySelector('.s-id')).toBeNull();
    expect(other.querySelector('.s-m')!.textContent).toMatch(/^1\.2k tokens · \d+ days? ago$/);
    expect(other.querySelector('.s-m')!.getAttribute('title')).toMatch(/^2 turns · last active /);
    await click(other);
    expect(picked).toEqual(['b']);
    r.unmount();
  });
});
