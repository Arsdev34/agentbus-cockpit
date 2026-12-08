import { STATE } from '../words';

// A turn's state, with A2A's names (his decisions, 2026-12-08). Only AgentBus
// sets it; an agent never does (an agent with a question asks it in its
// reply). The API sends
// them on each turn (GET /api/v0/turns, /sessions/{id}/turns, /turns/{id})
// and, for display only, the latest turn's state on each session row.
//
//   submitted             asked, not started yet
//   working               its agent is at work
//   waiting-for-approval  a call is held by an Ask rule
//   completed             ended well
//   failed                ended with an error
//   canceled              someone stopped it
//
// An older service sends the earlier names (queued, running, finished,
// stopped), and may send input-required, a state that no longer exists.
// turnState maps them here, where every state enters the cockpit, so nothing
// else knows which version it talks to.
export const TURN_STATES = [
  'submitted',
  'working',
  'waiting-for-approval',
  'completed',
  'failed',
  'canceled',
] as const;

export type TurnState = (typeof TURN_STATES)[number];

const EARLIER: Readonly<Record<string, TurnState>> = {
  queued: 'submitted',
  running: 'working',
  finished: 'completed',
  stopped: 'canceled',
  // input-required (and "needs input", the word an older cockpit showed for
  // it) meant the agent's turn had ended and it waited for the next
  // message: the turn ran to its end without an error, which AgentBus
  // records as completed.
  'input-required': 'completed',
  'needs input': 'completed',
};

// The state a service sent, under its A2A name. Undefined when it sent none
// or one the cockpit does not know.
export function turnState(v: unknown): TurnState | undefined {
  if (typeof v !== 'string') return undefined;
  if ((TURN_STATES as readonly string[]).includes(v)) return v as TurnState;
  return Object.prototype.hasOwnProperty.call(EARLIER, v) ? EARLIER[v] : undefined;
}

// A row with its state under the A2A name. A state the cockpit does not know
// is kept as sent, so it still shows in the service's own word.
export function withTurnState<T extends { state?: unknown }>(row: T): T {
  const s = turnState(row.state);
  return s && s !== row.state ? { ...row, state: s } : row;
}

// The turn is over: nothing more runs for it.
const OVER: ReadonlySet<string> = new Set<TurnState>(['completed', 'failed', 'canceled']);

export function turnOver(s: string | undefined): boolean {
  return !!s && OVER.has(s);
}

// The turn's agent is at work on it now, a held call included.
export function turnAtWork(s: string | undefined): boolean {
  return s === 'working' || s === 'waiting-for-approval';
}

// The word for each state, on screen (words.ts STATE): the tooltip of the
// status icon, and the state in turn views.
const WORDS: Record<TurnState, string> = STATE;

export function stateWord(s: TurnState): string {
  return WORDS[s];
}

// The word for a state as sent: its A2A word, or the service's own word for a
// state the cockpit does not know.
export function stateWordOf(s: string): string {
  const t = turnState(s);
  return t ? WORDS[t] : s;
}

// Colour only for status: the cockpit's own ok, warn and bad classes.
const TONE: Partial<Record<TurnState, string>> = {
  'waiting-for-approval': 'warn',
  completed: 'ok',
  failed: 'bad',
};

export function stateTone(s: TurnState): string {
  return TONE[s] ?? '';
}
