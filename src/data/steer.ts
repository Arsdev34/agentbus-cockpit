// Steer (agentbus-notes plans/DESIGN_steer.md, 0.6.15): a new message to a
// session goes to its running turn as a note when the same agent runs that
// turn; otherwise it queues. The service decides, and the cockpit sends as
// always. A message offered as a note is pending until a model call takes it;
// then it is delivered, and stays a message that names the turn that got it.
// It makes no turn of its own and is never called canceled. If the running
// turn ends first, the message runs as an ordinary turn.
//
// Every API name steer uses is in STEER_API, so a rename is one edit here.
// Every other file reads steer's fields through the functions below.

import { CockpitEvent } from '../types';
import { harnessName } from '../words';

export const STEER_API = {
  // GET /api/v0/sessions/{id}/messages/{message}: one message. Its fields.
  messagePath: (session: string, message: string) =>
    `/api/v0/sessions/${encodeURIComponent(session)}/messages/${encodeURIComponent(message)}`,
  // The same route as the OpenAPI description lists it, any parameter names:
  // a service that has it steers.
  messageRoute: /^\/api\/v0\/sessions\/\{[^}]+\}\/messages\/\{[^}]+\}$/,
  state: 'state',
  turn: 'turn',
  deliveredTo: 'delivered_to',
  // A message's states.
  pending: 'pending',
  delivered: 'delivered',
  ranAsTurn: 'turn',
  // POST /api/v0/turns answers these besides the turn: the message's id, and
  // what steer did with it.
  sentMessage: 'message',
  sentSteer: 'steer',
  // The steer answers: offered to the running turn, or why it waits.
  offered: 'offered',
  tooLong: 'too_long',
  notSupported: 'not_supported',
  notesFull: 'notes_full',
  // A note piece of the receiving turn's context.added: the message id, and
  // who sent it ({kind, session, turn, agent}).
  noteKind: 'note',
  noteMessage: 'message',
  noteFrom: 'from',
  // A sender's kinds.
  person: 'person',
  agent: 'agent',
  agentbus: 'agentbus',
} as const;

// The longest message a note carries, in bytes (queue/notes.go). A longer
// one runs from its queued copy.
export const NOTE_BYTES = 2048;

// The harnesses steer does not reach: the gateway has no note for their
// format yet, so a message to their busy turn queues.
const NO_STEER = new Set(['agy']);

// Whether a service steers: its OpenAPI description lists the message route.
export function takesSteer(openapi: unknown): boolean {
  const paths = (openapi as { paths?: Record<string, unknown> })?.paths;
  return !!paths && Object.keys(paths).some((p) => STEER_API.messageRoute.test(p));
}

// What a message typed into a session's box does while a turn runs, by the
// rule (DESIGN_steer step 1): it goes to the running turn as a note when that
// turn runs on the same agent the message goes to, the agent's harness takes
// a note, and the message fits one. Otherwise it queues. why: one line when it
// will wait because the harness takes no note (agy) or it is too long.
export function steerOf(m: {
  steers: boolean;
  running?: { agent?: string; agentId?: string };
  agent: string;
  command: boolean;
  text: string;
}): { steer: boolean; why?: string } {
  const r = m.running;
  if (!m.steers || !r || m.command) return { steer: false };
  const runOn = r.agentId ?? r.agent;
  if (!runOn || runOn !== m.agent) return { steer: false };
  if (r.agent && NO_STEER.has(r.agent)) return { steer: false, why: notSteeredLine(STEER_API.notSupported, r.agent) };
  if (new TextEncoder().encode(m.text).length > NOTE_BYTES) return { steer: false, why: notSteeredLine(STEER_API.tooLong) };
  return { steer: true };
}

// One line saying why a message waits for the running turn to end, for the
// steer answers that say so. none for offered, and for notes_full, which
// clears by itself.
export function notSteeredLine(steer: string | undefined, harness?: string): string | undefined {
  if (steer === STEER_API.notSupported)
    return `${harness ? harnessName(harness) : 'This agent'} takes no message mid-turn, so this one runs after the turn.`;
  if (steer === STEER_API.tooLong) return 'Too long to give the running turn, so this one runs after it.';
  return undefined;
}

function str(o: unknown, key: string): string | undefined {
  const v = o && typeof o === 'object' ? (o as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' && v !== '' ? v : undefined;
}

// The send's steer facts: the message id, and what steer did with it.
export interface Sent {
  message?: string;
  steer?: string;
  pending: boolean;
}

export function sentOf(answer: unknown): Sent {
  return {
    message: str(answer, STEER_API.sentMessage),
    steer: str(answer, STEER_API.sentSteer),
    pending: str(answer, STEER_API.state) === STEER_API.pending,
  };
}

// Where a message stands (the message route): offered and waiting, delivered
// to a turn, or a turn of its own.
export type MessageState = { state: 'pending' } | { state: 'delivered'; deliveredTo: string } | { state: 'turn'; turn?: string };

export function messageOf(body: unknown): MessageState | null {
  const s = str(body, STEER_API.state);
  if (s === STEER_API.pending) return { state: 'pending' };
  if (s === STEER_API.delivered) {
    const to = str(body, STEER_API.deliveredTo);
    return to ? { state: 'delivered', deliveredTo: to } : null;
  }
  if (s === STEER_API.ranAsTurn) return { state: 'turn', turn: str(body, STEER_API.turn) };
  return null;
}

// Who sent a note.
export interface Sender {
  kind: string;
  session?: string;
  turn?: string;
  agent?: string;
}

// One steer note in a turn's record: a note piece that carries a message.
export interface SteerNote {
  message: string;
  from?: Sender;
  text: string;
  // The model call that first carried it.
  exchange?: string;
  time: string;
}

// The turn's steer notes, in the order its calls took them. A note with no
// message (such as "your folder changed") is AgentBus's own, not a steer.
export function steerNotes(events: CockpitEvent[] | undefined): SteerNote[] {
  const out: SteerNote[] = [];
  for (const e of events ?? []) {
    if (e.kind !== 'context.added') continue;
    const added = (e as unknown as { added?: unknown }).added;
    if (!Array.isArray(added)) continue;
    for (const p of added) {
      if (str(p, 'kind') !== STEER_API.noteKind) continue;
      const message = str(p, STEER_API.noteMessage);
      if (!message) continue;
      const f = (p as Record<string, unknown>)[STEER_API.noteFrom];
      const kind = str(f, 'kind');
      const from = kind ? { kind, session: str(f, 'session'), turn: str(f, 'turn'), agent: str(f, 'agent') } : undefined;
      out.push({ message, from, text: str(p, 'text') ?? '', exchange: e.exchange, time: e.time });
    }
  }
  return out;
}

export function fromPerson(from: Sender | undefined): boolean {
  return from?.kind === STEER_API.person;
}

// Who sent a steer, for a screen: "you" for the person, AgentBus for its own,
// else the sending agent's saved name, else its id or session.
export function senderName(from: Sender | undefined, agents?: { id: string; name: string }[]): string {
  if (!from) return 'an unknown sender';
  if (from.kind === STEER_API.person) return 'you';
  if (from.kind === STEER_API.agentbus) return 'AgentBus';
  return (from.agent && agents?.find((a) => a.id === from.agent)?.name) || from.agent || from.session || 'an agent';
}
