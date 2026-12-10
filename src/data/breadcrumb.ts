// Where a session sits in the tree of asks (his call 2026-12-08 17:20): walk
// the asked-by links (origin kind asked, origin.session) up from the open
// session to a session nobody asked, such as "Coordinator 2 › steer ›
// reviewer". Read from the sessions list the cockpit already holds, so the
// walk makes no request of its own.

export interface CrumbSession {
  id: string;
  title?: string;
  origin?: { kind: string; session?: string };
}

export interface Crumb {
  id: string;
  label: string;
}

// How many askers up the walk goes at most.
export const CRUMB_DEPTH = 12;

// The path from the top asker down to the open session, the open session last.
// A session nobody asked gives [] (its header stays as it is). The walk stops
// at a session already seen (a loop), at CRUMB_DEPTH, or at a parent the list
// does not hold, and keeps what it found so far.
export function breadcrumb(open: CrumbSession, byId: (id: string) => CrumbSession | undefined): Crumb[] {
  const label = (s: CrumbSession) => s.title?.trim() || s.id;
  const path: Crumb[] = [{ id: open.id, label: label(open) }];
  const seen = new Set([open.id]);
  let cur = open;
  while (path.length <= CRUMB_DEPTH && cur.origin?.kind === 'asked' && cur.origin.session) {
    const up = cur.origin.session;
    if (seen.has(up)) break;
    const parent = byId(up);
    if (!parent) break;
    seen.add(up);
    path.unshift({ id: parent.id, label: label(parent) });
    cur = parent;
  }
  return path.length > 1 ? path : [];
}

// The askers the header shows, on one short line: the top asker and the
// direct one, with null for the levels between them ("…"). The whole path is
// on the map.
export function shownAskers(path: Crumb[]): (Crumb | null)[] {
  const up = path.slice(0, -1);
  return up.length > 2 ? [up[0], null, up[up.length - 1]] : up;
}
