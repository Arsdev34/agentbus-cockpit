import React, { useEffect, useState } from 'react';
import { Button, FoldButton, NewButton, Select } from './Controls';
import { SESSION, Sessions, SESSIONS } from '../words';
import { formatElapsed, liveStatus, LiveTurns } from '../data/liveStatus';
import { sessionAgents } from '../data/turns';
import { modeOf, SavedAgent, SessionSummary } from '../types';
import { useNow } from '../utils/useNow';
import { formatAgo, formatCost, formatTokens } from '../utils/format';
import { Cost } from './Cost';
import { CopyButton, MenuIcon, PencilIcon, SessionStatus } from './Icons';
import { StatusRow } from './StatusRow';
import { rowWho, stateLook } from '../data/statusRow';
import { sessionAgent } from '../data/sessionAgent';
import { turnAtWork } from '../data/turnState';
import { TitleEdit } from './TitleEdit';
import { askedBy } from '../data/askedRows';

interface SessionsColumnProps {
  sessions: SessionSummary[];
  // The sessions with something under way: their own turn queued or running,
  // or work they asked another agent for. Their row shows the running dot.
  active?: Set<string>;
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  // A session another session asked for shows an "asked by" link to its asker
  // (data/askedRows.ts). sessionOf finds the asker, to name it by its title,
  // also when this list does not show it; onOpenSession opens it. Without
  // onOpenSession the label is plain text.
  sessionOf?: (id: string) => SessionSummary | undefined;
  onOpenSession?: (sessionId: string) => void;
  // Given only when the source can start sessions.
  onNewSession?: () => void;
  // True when the service has no sessions at all.
  empty?: boolean;
  // No agent is saved yet, on a service that keeps them: New waits for one.
  noAgentYet?: boolean;
  // The latest turn of each session with its events, from the stream. A
  // card whose turn runs shows a status row under it (components/StatusRow.tsx).
  live?: LiveTurns;
  // How many sessions each session waits on while its own turn is done: its
  // card shows "waiting on N" in the same row.
  waitingOn?: Record<string, number>;
  // Stops a turn (POST /api/v0/turns/{id}/stop): the Stop of a status row.
  onStopTurn?: (turnId: string) => Promise<unknown>;
  // Given when the source can name sessions: a new title for one. Rejects
  // with the API's words.
  onRename?: (sessionId: string, title: string) => Promise<void>;
  // The saved agents, to name the agents that took part in each session.
  agents?: SavedAgent[];
  // Opens the Agents menu: on a narrow screen the Agents column is a menu
  // at the top of this one (styles/narrow.css shows the button there only).
  onAgents?: () => void;
  // Archive is a view: archived sessions are hidden unless showArchived.
  // onToggleArchived flips it, given only when there is something to show or
  // hide; archivedCount is how many are hidden, for the toggle's label.
  showArchived?: boolean;
  archivedCount?: number;
  onToggleArchived?: () => void;
  // The list cut to one agent's threads: listAgent is the saved agent shown,
  // null for every agent. onListAgent, given when agents are saved, offers
  // the choice at the head of the list.
  listAgent?: string | null;
  onListAgent?: (agent: string | null) => void;
}

// The value of "every agent" in the list's agent choice.
const ALL_AGENTS = '';

export const SessionsColumn: React.FC<SessionsColumnProps> = ({
  noAgentYet,
  sessions,
  active,
  selectedSessionId,
  onSelectSession,
  sessionOf,
  waitingOn,
  onStopTurn,
  onOpenSession,
  onNewSession,
  empty,
  live,
  onRename,
  agents,
  onAgents,
  showArchived,
  archivedCount = 0,
  onToggleArchived,
  listAgent = null,
  onListAgent,
}) => {
  // The session whose name is being edited, if any.
  const [editing, setEditing] = useState<string | null>(null);
  // Folded to a thin strip by the button at the head of the column.
  const [folded, setFolded] = useState(false);
  // "3 min ago" moves on with the clock, not only when an event arrives.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), AGO_TICK_MS);
    return () => clearInterval(id);
  }, []);
  // The status of each session whose latest turn runs. The elapsed times tick
  // each second only while one does.
  const anyRunning = !!live && sessions.some((s) => live[s.id] && liveStatus(live[s.id].events, Date.now()).running);
  const liveNow = useNow(anyRunning);
  const statuses = new Map<string, ReturnType<typeof liveStatus>>();
  if (live) {
    for (const s of sessions) {
      const t = live[s.id];
      if (!t) continue;
      const st = liveStatus(t.events, liveNow, s.agent);
      if (st.running) statuses.set(s.id, st);
    }
  }
  return (
    <section id="sessions" className={folded ? 'folded' : undefined}>
      <header className="colhead">
        <FoldButton folded={folded} name="sessions" onToggle={() => setFolded((f) => !f)} />
        {onAgents && (
          <Button kind="quiet" className="agents-menu" onClick={onAgents} aria-label="Agents" title="Agents">
            <MenuIcon />
          </Button>
        )}
        {/* No cost total here, as in the mockup: each card and the panel carry the cost. */}
        <div className="colhead-title">{Sessions}</div>
        {onNewSession && (
          <NewButton className="new-session" label={`New ${SESSION}`} onClick={onNewSession} />
        )}
      </header>
      <div className="colbody">
        {onListAgent && (
          <Select
            name="list_agent"
            className="list-agent"
            variant="quiet"
            label="Agent"
            title={`Show one agent's ${SESSIONS}`}
            value={listAgent ?? ALL_AGENTS}
            options={[{ value: ALL_AGENTS, label: 'All agents' }, ...(agents ?? []).map((a) => ({ value: a.id, label: a.name }))]}
            onChange={(v) => onListAgent(v === ALL_AGENTS ? null : v)}
          />
        )}
        {/* The line names the New button only when it is there. With no agent
            saved it is not: the first step is an agent. */}
        {empty && (
          <p className="empty">
            {onNewSession
              ? `No ${SESSIONS} yet. Press New and pick a folder to start one.`
              : noAgentYet
                ? `No ${SESSIONS} yet. Add an agent first.`
                : `No ${SESSIONS} yet.`}
          </p>
        )}
        {/* One agent picked and none of its sessions shown: say so. */}
        {!empty && listAgent !== null && sessions.length === 0 && (
          <p className="empty no-agent-sessions">No {SESSIONS} of {agents?.find((a) => a.id === listAgent)?.name ?? 'this agent'}.</p>
        )}
        {sessions.map((s) => {
          const isSelected = selectedSessionId === s.id;
          const ago = formatAgo(s.last, now);
          const status = statuses.get(s.id);
          // One quiet line: the cost (tokens when no cost is known) and when it
          // was last active.
          const metaTitle = `${s.turns} ${s.turns === 1 ? 'turn' : 'turns'}${s.last ? ` · last active ${new Date(s.last).toLocaleString()}` : ''}`;
          const meta = (
            <span className="s-m" title={metaTitle}>
              {formatCost(s.cost_usd) ? <Cost usd={s.cost_usd} complete={s.cost_complete} /> : `${formatTokens(s.usage)} tokens`}
              {ago ? ` · ${ago}` : ''}
            </span>
          );
          // A turn at work, or a turn done while sessions it asked for are not:
          // one status row under the card, as in Waiting on.
          const waits = status ? 0 : waitingOn?.[s.id] ?? 0;
          // Who runs it: the session's own agent, from its row.
          const own = sessionAgent(s);
          const statusRow =
            status || waits > 0 ? (
              <StatusRow
                className="s-status"
                who={rowWho({ agent: own.id, harness: own.harness }, agents)}
                look={stateLook(status ? (turnAtWork(s.state) ? s.state : 'working') : undefined, waits)}
                time={status ? formatElapsed(liveNow - status.startedMs) : undefined}
                onStop={status && onStopTurn && live?.[s.id] ? () => onStopTurn(live[s.id].turn) : undefined}
                stopKey={live?.[s.id]?.turn}
                data={{ 'status-of': s.id }}
              />
            ) : null;
          // The agents that took part, from the session's first and latest turns.
          const who = sessionAgents(s, agents);
          const ran = who.length > 0 ? <span className="s-ag">{who.join(', ')}</span> : null;
          const isEditing = editing === s.id && !!onRename;
          // Asked by another session: a small line under the card links to the asker.
          const asker = askedBy(s, (id) => sessionOf?.(id));
          const askedLine = asker ? (
            <div className="s-from">
              asked by{' '}
              {onOpenSession ? (
                <Button kind="link" className="s-asker" title={asker.label} onClick={() => onOpenSession(asker.id)}>
                  {asker.label}
                </Button>
              ) : (
                <span className="s-asker">{asker.label}</span>
              )}
            </div>
          ) : null;
          // While its turn runs, the cost moves to the title line (as in the sketch).
          // The selected card's name starts a rename when clicked.
          {/* One slot of status marks after the name: running dot, Sandbox
              shield, archived lock. It goes inside the title span so it
              flows right after the last word when the name wraps to two lines. */}
          const statusIcons = (
            <SessionStatus
              running={!!s.open || !!active?.has(s.id)}
              mode={modeOf(s)}
              lock={s.archived ? 'Archived' : null}
              state={s.state}
            />
          );
          const title = (
            <span className="s-t">
              {isEditing ? (
                <TitleEdit title={s.title} onSave={(t) => onRename!(s.id, t)} onDone={() => setEditing(null)} />
              ) : isSelected && onRename ? (
                <>
                  <span className="s-tt s-tt-edit" title={`${s.title} · Rename`} onClick={() => setEditing(s.id)}>
                    {s.title}
                  </span>
                  {statusIcons}
                </>
              ) : (
                <>
                  <span className="s-tt" title={s.title}>
                    {s.title}
                  </span>
                  {statusIcons}
                </>
              )}
              {/* A new session's row says $0 before its first reply is priced; show nothing until one is. */}
              {status && formatCost(s.cost_usd) && !(s.cost_usd === 0 && status.costUsd === null) ? (
                <Cost className="s-cost" usd={s.cost_usd} complete={s.cost_complete} />
              ) : null}
            </span>
          );
          // A pencil, always shown, starts a rename. It sits beside the card, not
          // in it, since a button cannot hold another.
          const pencil =
            onRename && !isEditing ? (
              <button type="button" className="s-rename" aria-label="Rename" title="Rename" onClick={() => setEditing(s.id)}>
                <PencilIcon />
              </button>
            ) : null;
          // The selected card is the session's header: it adds the session id
          // with a copy button. It is not a button, so the copy button can sit
          // in it. A card being renamed is not a button either, so its box can.
          if (isSelected || isEditing) {
            return (
              <div key={s.id} className="sess-row">
                <div className={`sess pick${isSelected ? ' on' : ''}`} data-session={s.id}>
                  {title}
                  {ran}
                  {meta}
                  {isSelected && (
                    <span className="s-id">
                      <code>{s.id}</code>
                      <CopyButton text={s.id} />
                    </span>
                  )}
                </div>
                {pencil}
                {askedLine}
                {statusRow}
              </div>
            );
          }
          return (
            <div key={s.id} className="sess-row">
              <button className="sess pick" data-session={s.id} onClick={() => onSelectSession(s.id)}>
                {title}
                {ran}
                {meta}
              </button>
              {pencil}
              {askedLine}
              {statusRow}
            </div>
          );
        })}
        {onToggleArchived && (
          <Button kind="quiet" small className="show-archived" onClick={onToggleArchived}>
            {showArchived ? 'Hide archived' : `Show archived${archivedCount ? ` (${archivedCount})` : ''}`}
          </Button>
        )}
      </div>
    </section>
  );
};


// How often the last-active times are read again.
export const AGO_TICK_MS = 30_000;
