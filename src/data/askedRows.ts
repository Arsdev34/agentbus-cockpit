// Which sessions the Sessions list shows (his call 2026-12-08 17:10): every
// session the person started, and every session another session asked an
// agent for (ask_agent, review_turn), each with an "asked by" link to its
// asker. A session that only runs a command (run_command: agent shell, or
// none) stays off the list; it opens from its asker, as before.
import { SessionSummary } from '../types';
import { SHELL_HARNESS } from './askedWork';

export function listed(s: Pick<SessionSummary, 'origin' | 'agent' | 'first_agent'>): boolean {
  if (s.origin?.kind !== 'asked') return true;
  const agent = s.first_agent || s.agent;
  return !!agent && agent !== SHELL_HARNESS;
}

// The session that asked for s, for its "asked by" link: its title, or its id
// when it has none or the list does not hold it.
export function askedBy(
  s: Pick<SessionSummary, 'origin'>,
  byId: (id: string) => Pick<SessionSummary, 'id' | 'title'> | undefined
): { id: string; label: string } | null {
  if (s.origin?.kind !== 'asked' || !s.origin.session) return null;
  const id = s.origin.session;
  return { id, label: byId(id)?.title?.trim() || id };
}
