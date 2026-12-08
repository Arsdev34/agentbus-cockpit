// Work a session asked another agent for (ask_agent, review_turn), while it
// waits and while it runs. Read from what the cockpit already holds: the asked
// session's row (GET /api/v0/sessions: origin asked, open) and its turns on
// the turn list (GET /api/v0/turns, read every few seconds), which carries a
// queued turn before any event of it is recorded. Nothing new is asked of the
// service.
import { CockpitEvent, SessionSummary } from '../types';
import { ApiOn, ApiTurn } from './jobs';
import { pairToolCalls } from './turns';
import { formatElapsed, RUNNER_WAIT_MS, steadyNow } from './liveStatus';
import { stateWordOf, turnAtWork, TurnState } from './turnState';
import { STATE } from '../words';

// One thread under asked work, in the tree of asks below it: the thread its
// agent asked in turn, and so on down. doing is what it does now: running,
// queued, or waiting on its own asks. turnState is the state of its turn at
// hand (A2A names): the cockpit shows it as an icon, never as a word.
export interface WaitNode {
  id: string;
  agent?: string;
  harness?: string;
  doing: 'working' | 'submitted' | 'waiting';
  turnState?: TurnState;
  below: WaitNode[];
}

// The threads `session` asked for that are still at work, each with its own
// subtree: a turn of it submitted or at work (working, waiting-for-approval),
// its run open, or a thread below it at work. A builder whose own turn ended
// while it waits on its reviewer is still at work. seen guards against a loop
// in the records.
export function waitTree(
  sessions: SessionSummary[],
  session: string,
  turnsOf?: (session: string) => ApiTurn[],
  seen: Set<string> = new Set([session])
): WaitNode[] {
  const out: WaitNode[] = [];
  for (const s of sessions) {
    if (s.origin?.kind !== 'asked' || s.origin.session !== session || seen.has(s.id)) continue;
    seen.add(s.id);
    const turns = turnsOf?.(s.id) ?? [];
    const running = turns.find((t) => turnAtWork(t.state));
    const queued = turns.find((t) => t.state === 'submitted');
    const below = waitTree(sessions, s.id, turnsOf, seen);
    if (!running && !queued && !s.open && below.length === 0) continue;
    const doing = running || s.open ? 'working' : queued ? 'submitted' : 'waiting';
    const st = (running ?? queued)?.state ?? s.state;
    out.push({
      id: s.id,
      agent: s.first_agent_id ?? (running ?? queued ?? turns[0])?.agent_id ?? s.agent,
      harness: (running ?? queued ?? turns[0])?.agent ?? s.first_agent ?? s.agent,
      doing,
      ...(st ? { turnState: st } : {}),
      below,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// What a thread in the tree does, in the turn state words: working,
// submitted, or waiting.
export function doingWord(d: WaitNode['doing']): string {
  return d === 'working' ? STATE.working : d === 'submitted' ? STATE.submitted : STATE.waiting;
}

// The subtree as words, each thread named by name(): "Reviewer (Codex),
// working", or deeper, "Builder, waiting on Reviewer (Codex), working".
// Threads side by side are joined with "; ".
export function waitTreeLine(nodes: WaitNode[], name: (n: WaitNode) => string): string {
  return nodes
    .map((n) => `${name(n)}, ${n.doing === 'waiting' && n.below.length > 0 ? `waiting on ${waitTreeLine(n.below, name)}` : doingWord(n.doing)}`)
    .join('; ');
}

export interface AskedWork {
  // The asked session.
  id: string;
  // The saved agent (or harness) doing the work.
  agent?: string;
  // The turn that asked for it.
  by?: string;
  // The watched turn, when the work is read from an on.
  turn?: string;
  // The watched turn is a review (review_turn), from the turn list.
  review?: boolean;
  // waiting: no turn of the thread runs, but it waits on work it asked for in
  // turn (below).
  state: 'submitted' | 'working' | 'waiting';
  // The threads it asked for in turn that are still at work, with theirs
  // (waitTree). Absent when there are none.
  below?: WaitNode[];
  // The asked turn's state (A2A names), shown as an icon: the watched turn's,
  // else the latest turn's from the session row.
  turnState?: TurnState;
  // When the work started running (ms), when the turn list says.
  sinceMs?: number;
  // The asked session's title, from the sessions list.
  title?: string;
  // The harness of the asked turn's agent. shell is the no-model agent that
  // runs a command (run_command, once a command is an ordinary asked turn):
  // the work is then a command, and its session's title its command line.
  harness?: string;
  // Why queued work waits, from the turn's own fields: ahead is how many of
  // the asked session's turns are before it, and behind the one directly
  // before it (its number and state) when the turn list has it.
  ahead?: number;
  behind?: { turn: string; number?: number; state: string };
  // The turn's place in its session's queue (the turn list's own order), its
  // number, and whether AgentBus delivered it (a result) rather than a person
  // or an agent asking. Read from the same list as the conversation's queue.
  place?: number;
  number?: number;
  delivered?: boolean;
}

// The turn directly before a queued turn in its own session: the latest asked
// of those still queued or running. Undefined when the list has none.
export function blockerOf(t: ApiTurn, turns: ApiTurn[]): AskedWork['behind'] {
  const when = (x: ApiTurn) => x.asked || x.started || '';
  const before = turns
    .filter((x) => x.id !== t.id && (turnAtWork(x.state) || x.state === 'submitted') && (!when(t) || when(x) <= when(t)))
    .sort((a, b) => when(a).localeCompare(when(b)));
  const last = before[before.length - 1];
  return last ? { turn: last.id, number: last.number, state: last.state } : undefined;
}

// Why a queued turn waits, from its fields and its session's turns.
function waitOf(t: ApiTurn | undefined, turns: ApiTurn[]): Pick<AskedWork, 'ahead' | 'behind'> {
  if (!t || t.state !== 'submitted') return {};
  const ahead = typeof t.ahead === 'number' && t.ahead > 0 ? t.ahead : undefined;
  return ahead ? { ahead, behind: blockerOf(t, turns) } : {};
}

// The work `session` waits on that is queued or running, oldest first.
//
// With the ons (GET /api/v0/ons), that is every turn an on delivers to this
// session, whoever registered it -- the turn an on names, or each queued or
// running turn of the session an on's filter names: several sessions may wait on one turn, and a
// coordinator that took over another's work shows it, while the one it replaced
// does not. One line per watched turn. A turn the list does not have, or one
// that ended (its result is on its way), is left out, and so is the session's
// own turn.
//
// Without them (an older service, or before the first read), it is the work
// the session started: the asked sessions whose origin names it. A session that
// ended (its turn completed, failed or was canceled, or ran and closed) is left out:
// its result comes back as a turn of the asking session.
export function askedWork(
  sessions: SessionSummary[],
  session: string,
  turnsOf?: (session: string) => ApiTurn[],
  ons?: ApiOn[] | null,
  turnById?: (turn: string) => ApiTurn | undefined
): AskedWork[] {
  if (ons && turnById) return waitedOn(sessions, session, ons, turnById, turnsOf);
  const out: AskedWork[] = [];
  for (const s of sessions) {
    if (s.origin?.kind !== 'asked' || s.origin.session !== session) continue;
    const turns = turnsOf?.(s.id) ?? [];
    const running = turns.find((t) => turnAtWork(t.state));
    const queued = turns.find((t) => t.state === 'submitted');
    const st = (running ?? queued)?.state ?? s.state;
    const base = {
      id: s.id,
      agent: s.first_agent_id ?? running?.agent_id ?? turns[0]?.agent_id ?? s.agent,
      by: s.origin.turn,
      title: s.title || undefined,
      turn: (running ?? queued)?.id,
      harness: (running ?? queued ?? turns[0])?.agent ?? s.agent,
      ...(st ? { turnState: st } : {}),
    };
    const below = waitTree(sessions, s.id, turnsOf, new Set([session, s.id]));
    const more = below.length > 0 ? { below } : {};
    if (running || s.open) {
      const at = running?.started ? Date.parse(running.started) : NaN;
      out.push({ ...base, state: 'working', sinceMs: isNaN(at) ? undefined : at, ...more });
    } else if (queued) {
      out.push({ ...base, state: 'submitted', ...waitOf(queued, turns), ...more });
    } else if (below.length > 0) {
      out.push({ ...base, state: 'waiting', ...more });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// The turns the ons say `session` waits on: see askedWork.
function waitedOn(
  sessions: SessionSummary[],
  session: string,
  ons: ApiOn[],
  turnById: (turn: string) => ApiTurn | undefined,
  turnsOf?: (session: string) => ApiTurn[]
): AskedWork[] {
  const out: AskedWork[] = [];
  const seen = new Set<string>();
  const add = (on: ApiOn, t: ApiTurn | undefined) => {
    if (!t || seen.has(t.id) || t.session === session || (t.state !== 'submitted' && !turnAtWork(t.state))) return;
    seen.add(t.id);
    const row = sessions.find((s) => s.id === t.session);
    const at = turnAtWork(t.state) && t.started ? Date.parse(t.started) : NaN;
    out.push({
      id: t.session,
      agent: t.agent_id ?? row?.first_agent_id ?? t.agent,
      by: on.by?.session === session ? on.by.turn : undefined,
      turn: t.id,
      review: t.kind === 'review' || undefined,
      state: turnAtWork(t.state) ? 'working' : 'submitted',
      turnState: t.state,
      sinceMs: isNaN(at) ? undefined : at,
      title: row?.title || undefined,
      harness: t.agent,
      place: turnsOf?.(t.session).findIndex((x) => x.id === t.id),
      number: t.number,
      delivered: t.origin?.kind === 'result' || undefined,
      ...waitOf(t, turnsOf?.(t.session) ?? []),
    });
  };
  for (const on of ons) {
    if (on.event !== 'turn.completed' || on.session !== session) continue;
    // An on over one turn: that turn.
    if (on.turn) add(on, turnById(on.turn));
    // An on over a whole session: each of its turns still queued or running.
    else if (on.filter?.session) for (const t of turnsOf?.(on.filter.session) ?? []) add(on, t);
  }
  // A thread whose turns all ended but which is still at work (asks of its
  // own): one waiting row, so a builder waiting on its reviewer
  // stays in view. Only a thread one of this session's ons covers: work a
  // coordinator handed over to another is the other's to show.
  const listed = new Set(out.map((w) => w.id));
  const covered = new Set<string>();
  for (const on of ons) {
    if (on.event !== 'turn.completed' || on.session !== session) continue;
    if (on.filter?.session) covered.add(on.filter.session);
    const t = on.turn ? turnById(on.turn) : undefined;
    if (t) covered.add(t.session);
  }
  for (const n of waitTree(sessions, session, turnsOf)) {
    if (listed.has(n.id) || !covered.has(n.id) || n.doing === 'working' || n.doing === 'submitted') continue;
    const row = sessions.find((s) => s.id === n.id);
    out.push({ id: n.id, agent: n.agent, by: row?.origin?.turn, title: row?.title || undefined, harness: n.harness, state: 'waiting', turnState: n.turnState });
  }
  // Every row carries the threads below it still at work.
  for (const w of out) {
    const below = waitTree(sessions, w.id, turnsOf, new Set([session, w.id]));
    if (below.length > 0) w.below = below;
  }
    // One session after another; within a session, the turn list's own order
  // (the one the conversation's queue follows), not a sort of ours.
  const at = (w: AskedWork) => (w.place !== undefined && w.place >= 0 ? w.place : 0);
  return out.sort((a, b) => a.id.localeCompare(b.id) || at(a) - at(b) || (a.turn ?? '').localeCompare(b.turn ?? ''));
}

// True when the asking turn's events show the ask as a review: the tool call
// whose result names the asked session is review_turn (the agentbus app; a
// harness may prefix it, as claude's mcp__agentbus__review_turn).
export function askedReview(events: CockpitEvent[] | undefined, asked: string): boolean {
  if (!events) return false;
  for (const p of pairToolCalls(events, events)) {
    const out = p.completed?.tool_output;
    const text = typeof out === 'string' ? out : out === undefined ? '' : JSON.stringify(out);
    if (text.includes(asked)) return /review_turn$/.test(p.requested.tool_name ?? '');
  }
  return false;
}

// When the cockpit first saw each piece of asked work queued, on the steady
// local clock. Kept for the page's life, so a switch away and back does not
// start the wait over.
const firstQueued = new Map<string, number>();

// Forgets every wait counted so far (tests).
export function resetQueuedWaits(): void {
  firstQueued.clear();
}

// How long the cockpit has seen asked work `id` queued (ms). The first call
// starts the count.
export function queuedWaitMs(id: string, at = steadyNow()): number {
  let since = firstQueued.get(id);
  if (since === undefined) {
    since = at;
    firstQueued.set(id, since);
  }
  return at - since;
}

// The status line for one piece of asked work, in plain words:
// "Codex review submitted · starts when this turn ends",
// "Codex is reviewing · 2m 5s", "Codex is working on it · 40s".
// Queued behind nothing, it waits like a sent message: "Waiting for Codex"
// until it has been queued RUNNER_WAIT_MS (waitedMs), then "Codex submitted ·
// waiting for a runner". With no waitedMs it names the runner at once.
export function askedLine(w: AskedWork, name: string, review: boolean, askerRunning: boolean, now: number, waitedMs?: number): string {
  if (w.state === 'waiting') return `${name} is waiting`;
  if (w.state === 'submitted') {
    if (askerRunning) return `${name}${review ? ' review' : ''} submitted · starts when this turn ends`;
    // Behind its own session's earlier turns: says which, from the turn list.
    if (w.ahead) {
      const b = w.behind;
      const which = b ? `behind ${b.number ? `turn ${b.number}` : 'its earlier turn'}, ${stateWordOf(b.state)}` : `behind ${w.ahead === 1 ? '1 earlier turn' : `${w.ahead} earlier turns`}`;
      return `${name}${review ? ' review' : ''} submitted · ${which}`;
    }
    if (waitedMs !== undefined && waitedMs < RUNNER_WAIT_MS) return review ? `Waiting for the ${name} review` : `Waiting for ${name}`;
    return `${name}${review ? ' review' : ''} submitted · waiting for a runner`;
  }
  const what = `${name} ${review ? 'is reviewing' : 'is working on it'}`;
  return w.sinceMs !== undefined ? `${what} · ${formatElapsed(now - w.sinceMs)}` : what;
}

// The harness of the no-model agent that runs a command.
export const SHELL_HARNESS = 'shell';

// Whether asked work is a command (its agent's harness is shell) or an agent's turn.
export function askedType(w: Pick<AskedWork, 'harness'>): 'command' | 'agent' {
  return w.harness === SHELL_HARNESS ? 'command' : 'agent';
}

// One session's turns the asking session waits on, in queue order: the head is
// the running turn, else the first queued one.
export interface WaitingSession {
  id: string;
  head: AskedWork;
  turns: AskedWork[];
  // How many turns wait behind the head.
  waiting: number;
}

// One row per session, whoever asked for its turns. Keeps the input's order:
// sessions by first appearance, turns as given (the queue's order).
export function waitingSessions(asked: AskedWork[]): WaitingSession[] {
  const by = new Map<string, AskedWork[]>();
  for (const w of asked) by.set(w.id, [...(by.get(w.id) ?? []), w]);
  return [...by].map(([id, turns]) => {
    const head = turns.find((t) => t.state === 'working') ?? turns[0];
    return { id, head, turns, waiting: turns.length - 1 };
  });
}

// What a waited-on session is doing, without naming the agent (the row names
// it): "working 18m 3s", "reviewing 2m", "submitted · behind turn 2, working".
export function askedDoing(w: AskedWork, review: boolean, askerRunning: boolean, now: number, waitedMs?: number): string {
  if (w.state === 'waiting') return 'waiting';
  if (w.state === 'working') {
    const what = review ? 'reviewing' : 'working';
    return w.sinceMs !== undefined ? `${what} ${formatElapsed(now - w.sinceMs)}` : what;
  }
  const q = review ? 'review submitted' : STATE.submitted;
  if (askerRunning) return `${q} · starts when this turn ends`;
  if (w.ahead) {
    const b = w.behind;
    return `${q} · ${b ? `behind ${b.number ? `turn ${b.number}` : 'its earlier turn'}, ${stateWordOf(b.state)}` : `behind ${w.ahead === 1 ? '1 earlier turn' : `${w.ahead} earlier turns`}`}`;
  }
  if (waitedMs !== undefined && waitedMs < RUNNER_WAIT_MS) return review ? 'waiting to start the review' : 'waiting to start';
  return `${q} · waiting for a runner`;
}
