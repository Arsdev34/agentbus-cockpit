// A thread's status: the status of its latest ask (0.6.14). A session row
// carries it in status, with status_seq, the seq of the change that set it
// (GET /api/v0/sessions and /sessions/{id}; absent when none). The event
// session.status_changed says it moved: session_status is the new status,
// with turn, by, and unanswered (true when AgentBus set input-required
// because the session settled without answering). The words are the
// cockpit's, one per status.
import { CockpitEvent, SessionSummary } from '../types';

export const THREAD_STATUSES = [
  'working',
  'waiting-for-approval',
  'answered',
  'input-required',
  'failed',
  'rejected',
  'stopped',
] as const;

export type ThreadStatus = (typeof THREAD_STATUSES)[number];

// The event that says a thread's status changed.
export const STATUS_CHANGED = 'session.status_changed';

const WORDS: Record<ThreadStatus, string> = {
  working: 'working',
  'waiting-for-approval': 'waiting for approval',
  answered: 'answered',
  'input-required': 'needs input',
  failed: 'failed',
  rejected: 'rejected',
  stopped: 'stopped',
};

// Colour only for status: the cockpit's own ok, warn and bad classes.
const TONE: Partial<Record<ThreadStatus, string>> = {
  'waiting-for-approval': 'warn',
  answered: 'ok',
  'input-required': 'warn',
  failed: 'bad',
  rejected: 'bad',
};

// A status the cockpit knows, else undefined (an older service sends none).
export function threadStatus(v: unknown): ThreadStatus | undefined {
  return typeof v === 'string' && (THREAD_STATUSES as readonly string[]).includes(v) ? (v as ThreadStatus) : undefined;
}

export function statusWord(s: ThreadStatus): string {
  return WORDS[s];
}

export function statusTone(s: ThreadStatus): string {
  return TONE[s] ?? '';
}

// True while the thread's latest ask is still open: its agent has not
// answered it, whether or not a turn of it runs now.
export function statusOpen(s: ThreadStatus | undefined): boolean {
  return s === 'working' || s === 'waiting-for-approval';
}

// The status of a session row, when its service sends one.
export function statusOf(s: Pick<SessionSummary, 'status'> | undefined): ThreadStatus | undefined {
  return threadStatus(s?.status);
}

// The words for a status. input-required that AgentBus set because the
// session settled unanswered reads as what happened.
export function statusLabel(s: ThreadStatus, unanswered?: boolean): string {
  return unanswered && s === 'input-required' ? 'stopped without answering' : WORDS[s];
}

// A status as session.status_changed gave it, with the seq of that change.
export interface LiveThreadStatus {
  status: ThreadStatus;
  unanswered?: boolean;
  seq?: number;
}

export function statusFromEvent(e: CockpitEvent): LiveThreadStatus | undefined {
  if (e.kind !== STATUS_CHANGED) return undefined;
  const status = threadStatus(e.session_status);
  if (!status) return undefined;
  return { status, unanswered: e.unanswered === true || undefined, seq: typeof e.seq === 'number' ? e.seq : undefined };
}

// A row with the latest status change the stream gave for it. The row wins
// only when its status_seq is newer than the event's seq; otherwise the
// event's status stands, with its unanswered, which a row does not carry.
export function withLiveStatus(row: SessionSummary, live: LiveThreadStatus | undefined): SessionSummary {
  if (!live) return row;
  if (typeof row.status_seq === 'number' && typeof live.seq === 'number' && row.status_seq > live.seq) return row;
  if (row.status === live.status && row.unanswered === live.unanswered) return row;
  return { ...row, status: live.status, unanswered: live.unanswered };
}
