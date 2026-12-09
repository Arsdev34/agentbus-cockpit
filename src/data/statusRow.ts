// One standard for every status row (his call 2026-12-08 21:50): Waiting on,
// its child rows and the session list all read
//
//   kind · title · who runs it · state · time · Stop
//
// kind is command when the agent is shell, else agent. who runs it is
// "Claude Code · opus", or "shell". state is one of the six A2A words, or
// "waiting on N" when the row's own turn is done and N children are not.
// Colour carries the state, in the theme's own classes; rows have no icons.
// This file is the one place that turns a row's facts into those words.
import { SavedAgent } from '../types';
import { harnessName } from '../words';
import { stateWord, TurnState, turnState } from './turnState';
import { SHELL_HARNESS } from './askedWork';

export type RowKind = 'command' | 'agent';

// A state's word and its colour class: run (blue) for working, warn (amber)
// for waiting, bad (red) for failed, dim for the rest.
export interface StateLook {
  word: string;
  cls: 'run' | 'warn' | 'bad' | 'dim';
}

// The colour of each state in a row; its word is stateWord's, the one word
// table (words.ts STATE).
const TONE: Record<TurnState, StateLook['cls']> = {
  submitted: 'dim',
  working: 'run',
  'waiting-for-approval': 'warn',
  completed: 'dim',
  failed: 'bad',
  canceled: 'dim',
};

// A row's state as its word and colour. waitingOn > 0: the row's own turn is
// done and that many children are not. A state the cockpit does not know
// reads as submitted (turnState maps every older name, running included).
export function stateLook(state: string | undefined, waitingOn = 0): StateLook {
  if (waitingOn > 0) return { word: `waiting on ${waitingOn}`, cls: 'warn' };
  const s = turnState(state) ?? 'submitted';
  return { word: stateWord(s), cls: TONE[s] };
}

// The state a row shows from what a piece of work is doing and its turn's
// own state: the turn's A2A state while it is at work (so waiting for
// approval shows), else what it does.
export function rowState(doing: 'submitted' | 'working' | 'waiting', turn?: string): TurnState {
  const t = turnState(turn);
  if (doing === 'working') return t === 'waiting-for-approval' ? t : 'working';
  if (doing === 'submitted') return 'submitted';
  return t ?? 'completed';
}

export interface RowWho {
  kind: RowKind;
  // Empty when the row does not say who runs it (shown as nothing).
  who: string;
}

// Who runs a row: kind and who. agent is a saved agent's id or a harness,
// harness its harness (shell for a command; a session's own, from its row:
// data/sessionAgent.ts), model the turn's model when known. A row that names
// no harness is an agent's and names no one: nothing is guessed.
export function rowWho(r: { agent?: string; harness?: string; model?: string }, agents?: SavedAgent[]): RowWho {
  const saved = r.agent ? agents?.find((a) => a.id === r.agent) : undefined;
  const harness = r.harness || saved?.harness || (r.agent && !saved ? r.agent : '');
  if (harness === SHELL_HARNESS) return { kind: 'command', who: SHELL_HARNESS };
  if (!harness) return { kind: 'agent', who: '' };
  const model = r.model || saved?.model;
  return { kind: 'agent', who: model ? `${harnessName(harness)} · ${model}` : harnessName(harness) };
}
