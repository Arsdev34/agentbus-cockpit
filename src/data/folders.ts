import { createContext, useContext } from 'react';
import { WorkspaceMode } from '../types';

// The last few folders a session was started in, kept in localStorage so they
// survive the tab: one list per machine (its id, a runner's connector), and
// one for a service that names no machine. Folders only: never a token or
// anything else. Recents are history, not settings.

const KEY = 'agentbus.folders';
const KEEP = 10;

const keyOf = (machine?: string) => (machine ? `${KEY}.${machine}` : KEY);

export function recentFolders(machine?: string): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(keyOf(machine)) ?? '[]');
    return Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string').slice(0, KEEP) : [];
  } catch {
    return [];
  }
}

export function rememberFolder(folder: string, machine?: string): void {
  try {
    const list = [folder, ...recentFolders(machine).filter((f) => f !== folder)].slice(0, KEEP);
    localStorage.setItem(keyOf(machine), JSON.stringify(list));
  } catch {
    // Storage blocked: the field just starts empty next time.
  }
}

// The mode of the last new session (direct, copy or sandbox), remembered per
// viewer so the dialog offers the same choice next time. Anything else, or
// storage blocked, reads as copy. A choice kept before Sandbox existed
// ('agentbus.sandbox': '0' for the folder as it is, '1' for a copy) still reads.
const MODE_KEY = 'agentbus.mode';
const OLD_SANDBOX_KEY = 'agentbus.sandbox';

export function lastMode(): WorkspaceMode {
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (m === 'direct' || m === 'copy' || m === 'sandbox') return m;
    return localStorage.getItem(OLD_SANDBOX_KEY) === '0' ? 'direct' : 'copy';
  } catch {
    return 'copy';
  }
}

export function rememberMode(mode: WorkspaceMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
    localStorage.removeItem(OLD_SANDBOX_KEY);
  } catch {
    // Storage blocked: a copy is offered next time.
  }
}

// The machine a session was last started on, so the dialog offers it first.
const MACHINE_KEY = 'agentbus.machine';

export function lastMachine(): string | undefined {
  try {
    return localStorage.getItem(MACHINE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberMachine(machine: string): void {
  try {
    localStorage.setItem(MACHINE_KEY, machine);
  } catch {
    // Storage blocked: the first online machine is offered next time.
  }
}

// A folder a runner reported, from GET /api/v0/folders. The path stays on the
// machine that owns it: name is its last part only.
export interface FolderInfo {
  ref: string;
  name: string;
  machine?: string;
  runner?: string;
  // How a copy of it is made, as its machine reported: the method, the one it
  // falls back to, since when, and reason (stale, not_reported or
  // older_agentbus) when the report cannot be trusted now.
  method?: string;
  fallback?: string;
  since?: string;
  reported_at?: string;
  reason?: string;
  // When an agent last worked in it, and whether the folder is gone from its
  // machine. A missing folder is never offered to start in.
  used?: string;
  missing?: boolean;
}

// The folder to show for a turn or session: the folder's name when the API
// lists its reference, else the path the turn named. A turn on a runner
// built from a snapshot names its copy's path there, not the person's folder.
export function folderLabel(folder: string | undefined, ref: string | undefined, folders: FolderInfo[]): string | undefined {
  if (ref) {
    const f = folders.find((x) => x.ref === ref);
    if (f?.name) return f.name;
  }
  return folder || undefined;
}

// The folders the service lists, for every screen that shows a folder. Empty
// when the source lists none.
export const FoldersContext = createContext<FolderInfo[]>([]);

export function useFolders(): FolderInfo[] {
  return useContext(FoldersContext);
}

// A session's folder reference: its row's, else its latest turn's.
export function sessionFolderRef(s: { folder_ref?: string; turnsList?: { folderRef?: string }[] }): string | undefined {
  if (s.folder_ref) return s.folder_ref;
  const turns = s.turnsList ?? [];
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].folderRef) return turns[i].folderRef;
  return undefined;
}

// How many recent folders the New session dialog offers.
export const RECENT_KEEP = 10;

// The folders sessions were started in, newest first, once each, at most
// RECENT_KEEP: read from the record (GET /api/v0/sessions carries each
// session's folder and workspace), so every browser shows the same list.
//
// machineOf gives a session's machine from its workspace (GET
// /api/v0/workspaces): a workspace with no machine is on the service's own
// machine. With machine given, only that machine's folders; a session whose
// machine is not known is left out. clean makes two spellings of one path one.
export function recentFromSessions(
  sessions: { folder?: string; workspace?: string; started: string }[],
  clean: (p: string) => string,
  machine?: string,
  machineOf?: (workspace: string) => string | undefined
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const newest = [...sessions].sort((a, b) => b.started.localeCompare(a.started));
  for (const s of newest) {
    if (!s.folder || isAgentBusCopy(s.folder)) continue;
    if (machine !== undefined && (!s.workspace || machineOf?.(s.workspace) !== machine)) continue;
    const c = clean(s.folder);
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(s.folder);
    if (out.length === RECENT_KEEP) break;
  }
  return out;
}

// Each path's short label: its last part, or as many of its last parts as it
// takes to tell it from the others in the list.
export function shortPaths(paths: string[]): Map<string, string> {
  const parts = paths.map((p) => p.replace(/\/+$/, '').split('/').filter(Boolean));
  const depth = parts.map(() => 1);
  for (let round = 0; round < 64; round++) {
    const label = (i: number) => parts[i].slice(-depth[i]).join('/');
    let changed = false;
    for (let i = 0; i < parts.length; i++) {
      const same = parts.map((_, j) => j).filter((j) => j !== i && label(j) === label(i));
      if (same.length === 0) continue;
      for (const j of [i, ...same]) if (depth[j] < parts[j].length) {
        depth[j]++;
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Every part needed: the path as it is.
  return new Map(paths.map((p, i) => [p, depth[i] < parts[i].length ? parts[i].slice(-depth[i]).join('/') : p]));
}

const WORKSPACE_ID = /^ws_[0-9a-f]{16}$/;

// AgentBus's own copies of a folder, in the two places they live: a ws_
// folder in the sessions folder of AgentBus's data folder
// (.../agentbus/sessions/ws_..., as ~/.local/share/agentbus by default) and a
// ws_ folder in agentbus-copies (.../agentbus-copies/ws_...). Never offered as
// a folder to start in. A project that merely has an agentbus folder above it
// or a ws_ folder in it is not one. A copy in a data folder of any other name
// (AGENTBUS_HOME) is told by its folder name: a workspace id, ws_ and 16 hex digits.
export function isAgentBusCopy(path: string): boolean {
  const parts = path.split('/').filter(Boolean);
  // Whatever the data folder is called (AGENTBUS_HOME moves it), a copy is
  // kept in a folder named by its workspace id: ws_ and 16 hex digits.
  if (parts.some((p) => WORKSPACE_ID.test(p))) return true;
  for (let i = 1; i < parts.length; i++) {
    if (!parts[i].startsWith('ws_')) continue;
    if (/^agentbus-copies$/i.test(parts[i - 1])) return true;
    if (parts[i - 1] === 'sessions' && i >= 2 && /^\.?agentbus$/i.test(parts[i - 2])) return true;
  }
  return false;
}
