// The commands agents handed to AgentBus (run_command), for the asking
// session's chat and the Runners page.
//
// The API has no list of commands. A command's result reaches its session
// through an on control registers for it, over the command's id (an on whose
// turn is c_...), so the ons the cockpit already reads (GET /api/v0/ons) name
// every command still queued or running. Each is read by id
// (GET /api/v0/commands/{id}) until it ends, then kept as it ended: the on is
// gone by then. A command that ended before this page read the ons is not
// found; its result shows as the turn it was delivered as.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Turn } from '../types';
import { ApiCommand, ApiOn, QueueSource } from './jobs';
import { turnAtWork } from './turnState';
import { STATE } from '../words';

// How often a submitted or working command is read again.
export const COMMAND_POLL_MS = 5000;

export function isCommandId(id: string | undefined): id is string {
  return !!id && id.startsWith('c_');
}

export function commandEnded(c: Pick<ApiCommand, 'state'>): boolean {
  return c.state !== 'submitted' && !turnAtWork(c.state);
}

// The command ids the ons name, in their order, once each.
export function commandIds(ons: ApiOn[] | null | undefined): string[] {
  const out: string[] = [];
  for (const on of ons ?? []) if (isCommandId(on.turn) && !out.includes(on.turn)) out.push(on.turn);
  return out;
}

export interface CommandsView {
  // Every command found, oldest asked first.
  all: ApiCommand[];
  // The commands a session asked for.
  ofSession(session: string): ApiCommand[];
  // Stops one; read again at once.
  stop?(id: string): Promise<'stopping' | 'not-running'>;
}

export function useCommands(src: QueueSource | undefined, ons: ApiOn[] | null | undefined): CommandsView | undefined {
  const can = !!src?.getCommand;
  const [byId, setById] = useState<ReadonlyMap<string, ApiCommand>>(new Map());
  const known = useRef<Set<string>>(new Set());
  const gone = useRef<Set<string>>(new Set());
  const [kick, setKick] = useState(0);
  const ids = commandIds(ons).join(',');
  const latest = useRef(byId);
  latest.current = byId;
  useEffect(() => {
    if (!can || !src) return;
    // Only a command not known to have ended is read.
    const open = () => [...known.current].filter((id) => {
      const c = latest.current.get(id);
      return !c || !commandEnded(c);
    });
    if (open().length === 0) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      const got = await Promise.all(open().map((id) => src.getCommand!(id).then((c) => [id, c] as const, () => [id, undefined] as const)));
      if (!active) return;
      setById((cur) => {
        const next = new Map(cur);
        for (const [id, c] of got) {
          if (c === null) {
            // No such command (404), or the route is gone (410): forget it,
            // for good.
            known.current.delete(id);
            gone.current.add(id);
            next.delete(id);
          } else if (c) next.set(id, c);
        }
        latest.current = next;
        return next;
      });
      if (open().length > 0) timer = setTimeout(read, src.pollMs ? Math.min(src.pollMs, COMMAND_POLL_MS) : COMMAND_POLL_MS);
    };
    void read();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [src, can, kick]);
  // New command ids join the known ones and start a read. This runs after the
  // reading effect above, so a new id is read once, not twice. An id the
  // service said it does not have (gone) is never taken up again.
  useEffect(() => {
    let added = false;
    for (const id of ids.split(',')) if (id && !known.current.has(id) && !gone.current.has(id)) {
      known.current.add(id);
      added = true;
    }
    if (added) setKick((k) => k + 1);
  }, [ids]);
  const stop = useCallback(
    async (id: string) => {
      const r = await src!.stopCommand!(id);
      setKick((k) => k + 1);
      return r;
    },
    [src]
  );
  return useMemo(() => {
    if (!can) return undefined;
    const all = [...byId.values()].sort((a, b) => a.created.localeCompare(b.created));
    return { all, ofSession: (s) => all.filter((c) => c.session === s), stop: src?.stopCommand ? stop : undefined };
  }, [can, byId, stop, src]);
}

// A command line on one line, cut to max characters, for a label; the whole
// line goes on hover.
export function shortLine(line: string, max = 72): string {
  const first = line.split('\n')[0];
  const cut = first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
  return cut !== line && !cut.endsWith('…') ? `${cut} …` : cut;
}

// A turn of the shell agent (a person's "!" line, run as a turn of the
// session) as the command view reads it: its line is the turn's prompt, and
// its output and exit code are on the turn. Its error shows only when it has
// no exit code (it did not start, or its runner was lost): a line that
// exited non-zero already says so.
export function turnCommand(t: Turn): ApiCommand {
  return {
    id: t.id,
    line: t.prompt,
    state: t.stopped ? 'canceled' : t.state,
    session: t.sessionId,
    turn: t.id,
    workspace: '',
    exit_code: t.exitCode,
    output: t.output,
    output_bytes: t.outputBytes,
    duration_ms: t.durationMs,
    error: t.state === 'failed' && !t.stopped && t.exitCode === undefined ? t.error : undefined,
    created: t.startedAt,
    ended: t.endedAt,
  };
}

// The line a message runs as a command: the text after a leading "!", or
// null for a message to the agent. A "!" with nothing after it has no line,
// so it is a message too.
export function bangLine(text: string): string | null {
  const t = text.trimStart();
  const line = t.startsWith('!') ? t.slice(1).trim() : '';
  return line === '' ? null : line;
}

// How a command ended, in a few words.
export function commandEnd(c: ApiCommand): string {
  if (c.state === 'completed') return 'exit 0';
  if (c.state === 'canceled') return STATE.canceled;
  if (c.timed_out || c.reason === 'timeout') return c.timeout_minutes ? `timed out after ${c.timeout_minutes} min` : 'timed out';
  if (c.reason === 'runner_lost') return 'its runner was lost';
  if (c.reason === 'runner_stopped') return 'its runner stopped';
  if (c.reason === 'setup') return 'did not start';
  return c.exit_code !== undefined ? `exit ${c.exit_code}` : 'failed';
}
