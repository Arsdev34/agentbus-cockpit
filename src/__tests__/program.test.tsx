// @vitest-environment jsdom
// A shell turn or command is named by the program it runs: the first word of
// its line after env assignments and a path, from one small table, with a
// verb "running" for any other.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { liveStatus } from '../data/liveStatus';
import { programOf } from '../data/program';
import { createEmptyUsage } from '../data/turns';
import { workTree } from '../data/tree';
import { CockpitEvent, SessionDetail } from '../types';
import { ev, render } from './helpers';

// The test's own clock: work started 5 s ago reads 5 s however slow the run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 1, 12, 0, 0));
});
afterEach(() => vi.useRealTimers());

describe('the program a line runs', () => {
  it('is its first word, after env assignments and a path', () => {
    expect(programOf('coderabbit review --agent --uncommitted').name).toBe('coderabbit');
    expect(programOf('coderabbit review').verb).toBe('reviewing');
    expect(programOf('CI=1 FOO="a b" /usr/local/bin/npm test').name).toBe('npm');
    expect(programOf('env GOFLAGS=-v go test ./...').name).toBe('go');
    expect(programOf('make gate')).toEqual({ name: 'make', verb: 'running' });
    expect(programOf('npm run build')).toEqual({ name: 'npm', verb: 'running' });
  });
  it('takes the path off before looking for env, and never reads an inherited property as a verb', () => {
    expect(programOf('/usr/bin/env CI=1 npm test').name).toBe('npm');
    expect(programOf('constructor')).toEqual({ name: 'constructor', verb: 'running' });
    expect(programOf('toString --x')).toEqual({ name: 'toString', verb: 'running' });
  });
  it('skips leading cd segments joined by && or ;', () => {
    expect(programOf('cd /x && make gate > log; tail log')).toEqual({ name: 'make', verb: 'running' });
    expect(programOf('cd "/a b/c"; cd sub && CI=1 npm test').name).toBe('npm');
    expect(programOf('cd /x;coderabbit review').name).toBe('coderabbit');
    // Only leading cds: a cd later in the line, or a cd with nothing after it, is itself.
    expect(programOf('make gate && cd /x').name).toBe('make');
    expect(programOf('cd /x').name).toBe('cd');
  });
  it('is the program’s own word, "running" unless a better verb is clearly known', () => {
    expect(programOf('./scripts/check.sh --fast')).toEqual({ name: 'check.sh', verb: 'running' });
    expect(programOf('ls -la')).toEqual({ name: 'ls', verb: 'running' });
    expect(programOf('').name).toBe('command');
  });
});

describe('a running shell turn is not "starting shell"', () => {
  const started = (text: string): CockpitEvent[] => [ev({ session: 's', kind: 'turn.started', turn: 'T1', text, agent: 'shell', folder: '/w', time: '2026-12-01T09:00:00Z' })];
  it('reads as the program and what it does, with the time', () => {
    const t0 = Date.parse('2026-12-01T09:00:00Z');
    const st = liveStatus(started('coderabbit review --agent'), t0 + 5000, 'shell');
    expect(st.running).toBe(true);
    expect(st.line).toBe('coderabbit · reviewing · 5s');
    expect(st.line.toLowerCase()).not.toContain('starting');
    expect(liveStatus(started('npm test'), t0 + 5000, 'shell').line).toMatch(/^npm · running/);
  });
});

describe('a command row has one shape, from an asked shell turn or a run_command row', () => {
  const session = { id: 'p', title: 'p', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;
  const line = 'coderabbit review --agent --uncommitted';
  it('in Waiting on, for a shell turn and for a run_command row', async () => {
    // An asked session that runs a command, and a run_command row.
    const tree = workTree([
      { id: 'p', title: 'p' } as never,
      { id: 'sh1', title: line, agent: 'shell', state: 'working', origin: { kind: 'asked', session: 'p', turn: 'T1' } } as never,
    ]);
    const waits = tree.node('p')!.children;
    const cmd = { id: 'c_1', line, state: 'working', session: 'p', turn: 'T1', workspace: 'w', timeout_minutes: 30, created: new Date(Date.now() - 5000).toISOString() } as never;
    for (const props of [{ waits }, { agentCommands: [cmd] }]) {
      const r = await render(<ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={[]} onSend={async () => undefined} pending={[]} onPending={() => {}} keyed {...props} />);
      const row = r.container.querySelector('.waiting-on .wait-row')!;
      // One line: the line (whole on hover), its state, Stop's place; no
      // type badge and no harness.
      expect(row.querySelector('.wait-title')!.getAttribute('title')).toBe(line);
      expect(row.querySelector('.wait-state')!.textContent).toBe('working');
      expect(row.querySelector('.wait-type, .row-who')).toBeNull();
      expect(row.querySelector('.wait-stop-slot')).not.toBeNull();
      r.unmount();
    }
  });
  it('in the conversation', async () => {
    const { CommandLine } = await import('../components/CommandLine');
    const c = { id: 'c_1', line, state: 'working', session: 'p', turn: 'T1', workspace: 'w', timeout_minutes: 30, created: new Date(Date.now() - 5000).toISOString() } as never;
    const r = await render(<CommandLine c={c} />);
    expect(r.container.querySelector('.cmd-agent')!.textContent).toBe('coderabbit · reviewing');
    expect(r.container.querySelector('.cmd-agent')!.getAttribute('title')).toBe(line);
    expect(r.container.textContent!.toLowerCase()).not.toContain('command');
    r.unmount();
  });
});
