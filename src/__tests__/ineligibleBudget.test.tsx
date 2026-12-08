// @vitest-environment jsdom
// Two marks from the framework: the history budget a turn ran under, drawn
// on the context meter beside the compaction mark; and agy's login state
// "ineligible", in plain words on the New agent sign-in card and in the
// Machines login cell. A tool with no status command still reads "can't
// check".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextMeter } from '../components/ContextMeter';
import { AgentsDialog } from '../components/AgentsDialog';
import { signInOf } from '../components/SignInDot';
import { ContextWindow, Harness, ModelList, RunnerInfo } from '../types';
import { flush, MachinesView, render, unmountAll } from './helpers';

afterEach(() => unmountAll());

const base: ContextWindow = {
  model: 'claude-opus-5-5',
  harness: 'claude',
  window_tokens: 200000,
  window_known: true,
  used_tokens: 100000,
  percent_full: 50,
  compaction_point: 0.8,
  compaction_pct: 80,
  compaction_source: 'default',
  compaction_is_default: true,
};

describe('the history budget mark', () => {
  it('draws a second mark at the budget the turn recorded, beside the compaction mark', async () => {
    const r = await render(<ContextMeter window={{ ...base, history_budget: 0.4, history_budget_pct: 40 }} />);
    await flush();
    const marks = r.container.querySelectorAll('.ctx-meter .mk');
    expect(marks.length).toBe(2);
    const budget = r.container.querySelector('.ctx-meter .mk[data-mark="history-budget"]') as HTMLElement;
    expect(budget.style.left).toBe('40%');
    expect(budget.getAttribute('title')).toContain('AgentBus history budget, 40%');
    const compaction = r.container.querySelector('.ctx-meter .mk[data-mark="compaction"]') as HTMLElement;
    expect(compaction.style.left).toBe('80%');
    expect(r.container.querySelector('.tab-sum')!.textContent).toContain('AgentBus history budget, 40%');
    expect(r.container.querySelector('.ctx-meter')!.getAttribute('aria-label')).toContain('AgentBus history budget, 40%');
  });

  it('shows no budget mark for a turn that recorded none', async () => {
    const r = await render(<ContextMeter window={base} />);
    await flush();
    expect(r.container.querySelectorAll('.ctx-meter .mk').length).toBe(1);
    expect(r.container.querySelector('[data-mark="history-budget"]')).toBeNull();
    expect(r.container.textContent).not.toContain('history budget,');
  });
});

const agyMachine = (login: string, reason?: string): RunnerInfo => ({
  id: 'r1',
  name: 'mac',
  role: 'runner',
  online: true,
  last_seen: '2026-12-06T10:00:00Z',
  labels: [],
  harnesses: [{ name: 'agy', found: true, version: '1.0.0', login, reason }],
});

describe('agy ineligible, as a sign-in', () => {
  const agy = { id: 'agy', name: 'Antigravity', harness: 'agy', access: 'subscription' };

  it('the dot is yellow and says the account is not eligible', () => {
    expect(signInOf(agy, null, [agyMachine('ineligible')])).toEqual({
      ok: false,
      title: 'Antigravity on mac: not eligible: verify this Google account',
    });
    // A tool with no status says nothing, as before.
    expect(signInOf(agy, null, [agyMachine('unknown', 'no_status_command')])).toBeUndefined();
  });

  const harnesses: Harness[] = [
    { name: 'agy', label: 'Antigravity', found: true, runners: [], access: [{ kind: 'subscription', label: 'Google sign-in', models: [], any_model: true }] } as Harness,
  ];
  const dialog = (machines: RunnerInfo[]) => (
    <AgentsDialog
      loadHarnesses={async () => harnesses}
      createAgent={vi.fn()}
      updateAgent={vi.fn()}
      onClose={() => undefined}
      machines={machines}
      loadModels={async () => ({ harness: 'agy', access: 'subscription', models: [], source: 'fixed' }) as ModelList}
    />
  );

  it('the New agent card says not eligible, on which machine', async () => {
    const r = await render(dialog([agyMachine('ineligible')]));
    await flush();
    const card = document.querySelector('.own-signin')!;
    expect(card.querySelector('.cs-status')!.textContent).toBe('not eligible: verify this Google account');
    expect(card.textContent).toContain('on mac');
    expect(card.textContent).toContain('with an eligible account');
    r.unmount();
  });

  it("the New agent card says can't check for a tool with no status", async () => {
    const r = await render(dialog([agyMachine('unknown', 'no_status_command')]));
    await flush();
    const card = document.querySelector('.own-signin')!;
    expect(card.querySelector('.cs-status')!.textContent).toBe("can't check");
    expect(card.textContent).not.toContain('eligible');
    r.unmount();
  });

  it("the Machines login cell says not eligible, and can't check for a tool with no status", async () => {
    const r = await render(<MachinesView runners={[agyMachine('ineligible')]} error={null} />);
    const cell = () => r.container.querySelector('.rn-harnesses [data-harness="agy"] td:nth-child(3)')!;
    expect(cell().textContent).toBe('not eligible: verify this Google account');
    expect(cell().className).toBe('bad');
    r.unmount();
    const r2 = await render(<MachinesView runners={[agyMachine('unknown', 'no_status_command')]} error={null} />);
    const cell2 = r2.container.querySelector('.rn-harnesses [data-harness="agy"] td:nth-child(3)')!;
    expect(cell2.textContent).toBe("can't check");
    expect(cell2.className).toBe('dim');
  });
});
