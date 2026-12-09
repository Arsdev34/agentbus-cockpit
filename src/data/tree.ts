// The tree of asks (his rule, 2026-12-09 18:20): a session another session
// asked for (origin kind asked) sits under its asker, to any depth. Every
// view shows one level of it plus counts; the map is the one place the whole
// tree is drawn. The Sessions list, Waiting on and the map all read this one
// tree, so they cannot disagree.
//
// It is built from what the cockpit already holds: the session rows
// (GET /api/v0/sessions, kept live by the event stream) and the turn list
// (GET /api/v0/turns, read every few seconds). It asks nothing of its own.
import { SessionSummary } from '../types';
import { ApiTurn } from './jobs';
import { stateWord, turnAtWork, turnState, TurnState } from './turnState';

// The harness of the no-model agent that runs a command (run_command).
export const SHELL_HARNESS = 'shell';
const SHELL = SHELL_HARNESS;

// What a session does now:
//   working / waiting-for-approval / submitted  its own turn, at work or queued
//   waiting    its own turns are done, but a session it asked is not
//   done       nothing under way; state is its latest turn's
export type Doing = 'working' | 'waiting-for-approval' | 'submitted' | 'waiting' | 'done';

export interface TreeNode {
  id: string;
  row: SessionSummary;
  // The session that asked for it, when the list holds that session.
  parent?: string;
  // The sessions it asked for, oldest first.
  children: TreeNode[];
  doing: Doing;
  // Something under way here or anywhere below.
  live: boolean;
  // How many of the sessions it asked are still under way: the one count every
  // view shows. Finished asks are never counted.
  running: number;
  // When what it does now started (ms): its turn's start, or when a queued
  // turn was asked. Absent when the turn list does not say.
  sinceMs?: number;
  // Its queued and running turns, as the turn list has them: what Stop stops.
  turns: string[];
  // When nothing is under way: how its latest turn ended, from the turn list
  // when that holds it. It wins over the row's state, which can lag behind.
  ended?: TurnState;
}

export interface WorkTree {
  // The sessions nobody in the list asked for, in the list's own order.
  roots: TreeNode[];
  node: (id: string) => TreeNode | undefined;
}

// A session the person started: not asked for by another session, and not a
// command. The Sessions list shows only these.
export function startedByPerson(s: Pick<SessionSummary, 'origin' | 'agent' | 'first_agent'>): boolean {
  if (s.origin?.kind === 'asked') return false;
  return (s.first_agent || s.agent) !== SHELL;
}

// A session that runs a command (its agent is the shell).
export function isCommand(s: Pick<SessionSummary, 'agent' | 'first_agent'>): boolean {
  return (s.first_agent || s.agent) === SHELL;
}

function own(s: SessionSummary, turns: ApiTurn[]): Pick<TreeNode, 'doing' | 'sinceMs' | 'turns' | 'ended'> {
  const atWork = turns.find((t) => turnAtWork(turnState(t.state)));
  const queued = turns.find((t) => turnState(t.state) === 'submitted');
  const stop = turns.filter((t) => turnAtWork(turnState(t.state)) || turnState(t.state) === 'submitted').map((t) => t.id);
  const at = (v?: string) => {
    const ms = v ? Date.parse(v) : NaN;
    return isNaN(ms) ? undefined : ms;
  };
  if (atWork) {
    const st = turnState(atWork.state) as TurnState;
    return { doing: st === 'waiting-for-approval' ? st : 'working', sinceMs: at(atWork.started), turns: stop };
  }
  if (queued) return { doing: 'submitted', sinceMs: at(queued.asked), turns: stop };
  // The turn list holds the session's latest turn, and it is over.
  const newest = Math.max(0, ...turns.map((t) => t.number ?? 0));
  if (newest > 0 && newest >= (s.turns ?? 0)) {
    const last = turnState(turns.find((t) => t.number === newest)?.state);
    return { doing: 'done', turns: stop, ...(last ? { ended: last } : {}) };
  }
  // Otherwise the turn list does not hold the latest turn yet (it holds the
  // newest turns only, read every few seconds): the row's own state, kept
  // current by the stream.
  const row = turnState(s.state);
  if (row === 'working' || row === 'waiting-for-approval') return { doing: row, turns: stop };
  if (s.open) return { doing: 'working', turns: stop };
  if (row === 'submitted') return { doing: 'submitted', turns: stop };
  return { doing: 'done', turns: stop };
}

// The tree of every session in sessions. turnsOf gives a session's turns from
// the turn list. An asker the list does not hold makes its session a root; a
// loop in the records is cut where it closes.
export function workTree(sessions: SessionSummary[], turnsOf?: (session: string) => ApiTurn[]): WorkTree {
  const byId = new Map<string, TreeNode>();
  for (const s of sessions) {
    if (byId.has(s.id)) continue;
    byId.set(s.id, { id: s.id, row: s, children: [], live: false, running: 0, ...own(s, turnsOf?.(s.id) ?? []) });
  }
  const roots: TreeNode[] = [];
  for (const n of byId.values()) {
    const up = n.row.origin?.kind === 'asked' ? n.row.origin.session : undefined;
    // Linking n under up must not close a loop: walk up from up.
    let loop = false;
    for (let p = up ? byId.get(up) : undefined, steps = 0; p && steps <= byId.size; p = p.parent ? byId.get(p.parent) : undefined, steps++) {
      if (p.id === n.id) {
        loop = true;
        break;
      }
    }
    const parent = up && !loop ? byId.get(up) : undefined;
    if (parent) {
      n.parent = parent.id;
      parent.children.push(n);
    } else roots.push(n);
  }
  const started = (n: TreeNode) => n.row.started ?? '';
  // live and running, from the leaves up.
  const settle = (n: TreeNode): boolean => {
    n.children.sort((a, b) => started(a).localeCompare(started(b)) || a.id.localeCompare(b.id));
    let running = 0;
    for (const c of n.children) if (settle(c)) running++;
    n.running = running;
    if (n.doing === 'done' && running > 0) n.doing = 'waiting';
    n.live = n.doing !== 'done';
    return n.live;
  };
  for (const r of roots) settle(r);
  return { roots, node: (id) => byId.get(id) };
}

// The sessions a session asked that are still under way: one level, for its
// Waiting on.
export function runningAsks(tree: WorkTree, session: string): TreeNode[] {
  return tree.node(session)?.children.filter((c) => c.live) ?? [];
}

// Every queued or running turn at a node and below it: what its Stop stops.
export function turnsBelow(n: TreeNode): string[] {
  return [...n.turns, ...n.children.flatMap(turnsBelow)];
}

// A dot's colour class, one meaning each, from the theme's own state
// colours (app.css .live): run is the cockpit's green running dot
// (--green-dot), warn amber for a call held for you (--amber-dot), bad red
// for failed (--bad), dim grey for the rest (--ink3): queued, waiting on its
// asks, completed, canceled. The list, Waiting on and the map all take it
// from here.
export type Tone = 'run' | 'warn' | 'bad' | 'dim';

export function toneOf(st: TurnState): Tone {
  return TONE[st];
}

const TONE: Record<TurnState, Tone> = {
  submitted: 'dim',
  working: 'run',
  'waiting-for-approval': 'warn',
  completed: 'dim',
  failed: 'bad',
  canceled: 'dim',
};

// A node's state as its word (words.ts STATE, the one word table) and its
// dot's colour (toneOf). A node whose own turn is done while its asks run
// waits: grey, "waiting on N".
export function doingLook(n: Pick<TreeNode, 'doing' | 'running' | 'row' | 'ended'>): { word: string; cls: Tone } {
  if (n.doing === 'waiting') return { word: `waiting on ${n.running}`, cls: 'dim' };
  const st: TurnState = n.doing === 'done' ? endedState(n) : n.doing;
  return { word: stateWord(st), cls: toneOf(st) };
}

// The count of a node's asks under way, the same words in the list and on
// the map.
export function belowWord(running: number): string {
  return `${running} running below`;
}

// What a node is, for its small grey pill: a command (the shell runs it) or
// an agent's session.
export function kindOf(row: Pick<SessionSummary, 'agent' | 'first_agent'>): 'agent' | 'command' {
  return isCommand(row) ? 'command' : 'agent';
}

// How a session with nothing under way ended: its latest turn's state from
// the turn list, else its row's. A row that still says working or queued has
// not caught up; it reads as completed.
export function endedState(n: Pick<TreeNode, 'row' | 'ended'>): TurnState {
  const st = n.ended ?? turnState(n.row.state);
  return st && !turnAtWork(st) && st !== 'submitted' ? st : 'completed';
}
