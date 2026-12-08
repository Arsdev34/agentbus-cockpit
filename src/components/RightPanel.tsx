import React, { useState } from 'react';
import { turnAtWork } from '../data/turnState';
import { callFailed, callGroups, continuityLabel, turnNotes } from '../data/turns';
import { CockpitEvent, EventSelection, Level, SessionDetail, Turn, TurnDetail } from '../types';
import {
  formatCost,
  formatDuration,
  formatTime,
  formatWhen,
  formatTokens,
  stateLabel,
  toolStateClass,
  toolStateLabel,
  turnStateClass,
  toolInputSummary,
} from '../utils/format';
import { Markdown } from './Markdown';
import { Loading } from './Notice';
import { Session, STATE } from '../words';
import { Cost } from './Cost';
import { CallPanel, CallTab } from './CallPanel';
import { LoadContext } from './ContextTab';
import { ChevIcon, CopyButton, DownIcon } from './Icons';
import { PanelHead } from './PanelHead';
import { ToolsTab } from './ToolsTab';
import { formatElapsed, liveStatus } from '../data/liveStatus';
import { useNow } from '../utils/useNow';
import { SessionPanel } from './SessionPanel';
import { folderLabel, useFolders } from '../data/folders';
import { TurnChangesTab } from './Changes';
import { ContextView } from './ContextView';
import { SessionContext, TurnChangesPage, TurnContext, TurnDiff } from '../types';

interface RightPanelProps {
  turn: Turn | null;
  totalTurns: number;
  // The session has older turns than it holds; onLoadOlder reads a page more.
  older?: boolean;
  onLoadOlder?: () => Promise<void>;
  // The last click on an event; a new nonce is a new selection, even of the same id.
  selection?: EventSelection | null;
  onSelectEvent?: (eventId: string | null) => void;
  // Which level the panel shows. The turn level when left out.
  level?: Level;
  // The session level's data: the session on screen and its row's cost.
  session?: SessionDetail | null;
  sessionCostUsd?: number | null;
  sessionCostComplete?: boolean;
  agentName?: string;
  // The call level: the model.requested id of the call, in `turn`.
  callId?: string | null;
  onLevel?: (level: Level) => void;
  onSelectTurn?: (turn: Turn) => void;
  onSelectCall?: (turn: Turn, callId: string) => void;
  onOpenEvent?: (turn: Turn, eventId: string) => void;
  // Reads a call's stored request (the call level's Context tab).
  loadContext?: LoadContext;
  // Reads one turn's events, to split a call's replayed history by turn.
  loadTurn?: (sessionId: string, turnId: string) => Promise<TurnDetail | null>;
  // True for a source that streams: a running turn's strip and Tools tab
  // follow its events as they arrive. Recorded data shows turns as they are.
  live?: boolean;
  // Closes the panel (its ×).
  onClose?: () => void;
  // Esc collapses an open row first, and only the next Esc closes the
  // panel. The turn level puts a function here that collapses its open row
  // and says whether there was one; App calls it before closing the panel.
  escRef?: React.MutableRefObject<(() => boolean) | null>;
  // Given when the source keeps each turn's diff: the Changes tab reads it.
  loadDiff?: (sessionId: string, turnId: string) => Promise<TurnDiff>;
  loadChanges?: (sessionId: string, turnId: string, before?: number) => Promise<TurnChangesPage>;
  // Given when the source serves the context view: the Context tab reads a
  // turn's context size and parts, and the session's growth.
  loadTurnContext?: (sessionId: string, turnId: string) => Promise<TurnContext>;
  loadSessionContext?: (sessionId: string, before?: number) => Promise<SessionContext>;
  // Whether the right panel is open; the Context tab re-reads when it reopens.
  panelOpen?: boolean;
  // The shown turn's data revision: it bumps when the turn gets a streamed
  // event that changes what its fetching tabs (Changes, Context) would read
  // (the turn ended, its changes were recorded, an apply or a discard). Those
  // tabs re-read on a change, so they follow the turn's live events, no timer.
  rev?: number;
  // The session's apply preview said its copy is too big to track: a turn's
  // cut changes say so instead of a count.
  tooBig?: boolean;
  // The chosen tabs and open row, from usePanelTabs in the caller, so they
  // outlive this panel while the apply preview takes its place. Absent:
  // kept here.
  tabs?: PanelTabs;
}

type TabKey = 'result' | 'changes' | 'events' | 'model' | 'context' | 'tools' | 'prompt';

// The Changes tab of a Direct session's turn: its changes went into the folder
// as they were made, and AgentBus keeps no record of them.
export const DIRECT_CHANGES = 'Direct: this turn changed your folder itself. AgentBus keeps no record of its changes.';

// Follows the selected level: the session, one turn, or one model call. The
// turn and call tabs are kept here, so stepping down and back keeps them.
export function usePanelTabs() {
  // Each level opens on its first tab, as in the mockup: Result, and Sent.
  const [turnTab, setTurnTab] = useState<TabKey>('result');
  const [callTab, setCallTab] = useState<CallTab>('sent');
  // The turn panel's open row, for the turn it was opened in. Kept so a
  // visit to the session or a call does not lose it; another turn starts
  // with its default row.
  const [openRow, setOpenRow] = useState<OpenRow | null>(null);
  return { turnTab, setTurnTab, callTab, setCallTab, openRow, setOpenRow };
}
export type PanelTabs = ReturnType<typeof usePanelTabs>;

export const RightPanel: React.FC<RightPanelProps> = (props) => {
  const { level = 'turn', turn, session, callId } = props;
  const own = usePanelTabs();
  const { turnTab, setTurnTab, callTab, setCallTab, openRow, setOpenRow } = props.tabs ?? own;

  if (level === 'session' && session) {
    return (
      <SessionPanel
        session={session}
        costUsd={props.sessionCostUsd}
        costComplete={props.sessionCostComplete}
        agentName={props.agentName ?? session.agent}
        onSelectTurn={(t) => props.onSelectTurn?.(t)}
        totalTurns={props.totalTurns}
        older={props.older}
        onLoadOlder={props.onLoadOlder}
        onClose={props.onClose}
      />
    );
  }
  const call =
    level === 'call' && turn?.detail ? callGroups(turn.detail).groups.find((g) => g.pair.requested.id === callId) : undefined;
  if (call && turn) {
    return (
      <CallPanel
        turn={turn}
        call={call}
        tab={callTab}
        onTab={setCallTab}
        onLevel={props.onLevel}
        onOpenEvent={props.onOpenEvent}
        loadContext={props.loadContext}
        loadTurn={props.loadTurn}
        turns={session?.turnsList}
        onClose={props.onClose}
      />
    );
  }
  return <TurnPanel {...props} activeTab={turnTab} setActiveTab={setTurnTab} openRow={openRow} setOpenRow={setOpenRow} />;
};

// id null is a row the person collapsed.
interface OpenRow {
  turnId: string;
  id: string | null;
}

interface TurnPanelProps extends RightPanelProps {
  activeTab: TabKey;
  setActiveTab: React.Dispatch<React.SetStateAction<TabKey>>;
  openRow: OpenRow | null;
  setOpenRow: (row: OpenRow | null) => void;
}

// Whether the tab draws the row of eventId (Events draws every event).
function tabShows(tab: TabKey, turn: TurnDetail | undefined, eventId: string): boolean {
  if (!turn) return false;
  if (tab === 'model') {
    return turn.modelCalls.some((p) => p.requested.id === eventId || p.responded?.id === eventId);
  }
  if (tab === 'tools') {
    return turn.toolCalls.some((p) => p.requested.id === eventId || p.completed?.id === eventId);
  }
  return tab === 'events';
}

const TurnPanel: React.FC<TurnPanelProps> = ({
  turn,
  totalTurns,
  selection,
  onSelectEvent,
  onLevel,
  onSelectCall,
  onClose,
  escRef,
  session,
  activeTab,
  setActiveTab,
  openRow,
  setOpenRow,
  live,
  loadDiff,
  loadChanges,
  loadTurnContext,
  loadSessionContext,
  panelOpen,
  tooBig,
  rev,
}) => {
  // A running turn's status from its events, read each second while it runs.
  const running = !!live && !!turn && turnAtWork(turn.state) && !!turn.detail;
  const now = useNow(running);
  const status = running ? liveStatus(turn!.detail!.events, now, turn!.agent) : undefined;
  // The open row: what was opened or collapsed in this turn. Rows start
  // collapsed; a click opens one.
  const expandedEventId = turn && openRow?.turnId === turn.id ? openRow.id : null;
  const setExpandedEventId = (id: string | null) => {
    if (turn) setOpenRow({ turnId: turn.id, id });
  };

  // A new selection opens its row. A cleared selection changes nothing, so a
  // row the user collapsed stays collapsed.
  React.useEffect(() => {
    const selectedEventId = selection?.id;
    if (!selectedEventId) return;
    setExpandedEventId(selectedEventId);
    // Keep the tab when it already shows this row (a row opened in Model calls
    // or Tool calls). A selection from elsewhere opens it in Events.
    setActiveTab((tab) => (tabShows(tab, turn?.detail, selectedEventId) ? tab : 'events'));
  }, [selection?.nonce]);

  // Esc collapses the open row before the panel closes (see escRef).
  // Only a row the shown tab draws counts: one opened in Events and left
  // there while Result is shown is not on screen, so Esc closes the panel.
  const openRef = React.useRef<string | null>(null);
  openRef.current =
    expandedEventId !== null && tabShows(activeTab, turn?.detail, expandedEventId)
      ? expandedEventId
      : null;
  const collapseRef = React.useRef<() => void>(() => {});
  collapseRef.current = () => {
    setExpandedEventId(null);
    onSelectEvent?.(null);
  };
  const folders = useFolders();
  React.useEffect(() => {
    if (!escRef) return;
    const collapse = () => {
      if (openRef.current === null) return false;
      collapseRef.current();
      return true;
    };
    escRef.current = collapse;
    return () => {
      if (escRef.current === collapse) escRef.current = null;
    };
  }, [escRef]);

  if (!turn) {
    return (
      <section id="right">
        <PanelHead up={[]} onClose={onClose}>
          No turn selected
        </PanelHead>
        <div id="d-body">
          <p className="dim">Pick a turn in the {Session.toLowerCase()} to see its events.</p>
        </div>
      </section>
    );
  }

  // The turn's own folder, from its turn.started. The session's folder is
  // its latest run's, so it is not offered for an earlier turn.
  // The name shown: the folder's, when the service lists its reference.
  // Tool paths are shortened by the path the turn ran in (turn.folder).
  const folder = folderLabel(turn.folder, turn.folderRef, folders);

  // How the turn continued, from its turn.started: the chat no longer shows it.
  const continued = continuedLine(turn.detail, session?.turnsList ?? []);

  const hasContext = !!loadTurnContext && !!loadSessionContext;
  let baseTabs = loadDiff ? TURN_TABS : TURN_TABS.filter(([k]) => k !== 'changes');
  if (!hasContext) baseTabs = baseTabs.filter(([k]) => k !== 'context');
  const tabs = baseTabs;
  const tab: TabKey =
    (activeTab === 'changes' && !loadDiff) || (activeTab === 'context' && !hasContext) ? 'result' : activeTab;

  // The head reads the turn's own facts, so it shows while the events load.
  const head = (
    <>
      <PanelHead up={[{ level: 'session', label: Session }]} onLevel={onLevel} onClose={onClose}>
        <span className="ph-n">
          Turn {turn.turnNumber} of {totalTurns}
        </span>
        <span className="ch-sub ph-t">
          {turn.prompt.length > 50 || turn.promptTruncated ? `${turn.prompt.slice(0, 50)}…` : turn.prompt}
        </span>
      </PanelHead>

      <div id="d-head">
        <div className="strip first">
          <div>
            <span>Cost</span>
            <b className="cost-live">
              {status ? (
                <>
                  <Cost usd={status.costUsd} complete={status.costComplete} />
                  {/* The last call's cost, once per call; it fades in 1.5 s. */}
                  {status.lastDeltaId && formatCost(status.lastDeltaUsd) ? (
                    <span key={status.lastDeltaId} className="plus">
                      +{formatCost(status.lastDeltaUsd)}
                    </span>
                  ) : null}
                </>
              ) : (
                <Cost usd={turn.costUsd} complete={turn.costComplete} />
              )}
            </b>
          </div>
          <div>
            <span>Tokens</span>
            <b>{formatTokens(turn.usage)}</b>
          </div>
          <div>
            <span>Time</span>
            <b>{status ? formatElapsed(status.elapsedMs) : turn.durationMs === undefined ? '—' : formatDuration(turn.durationMs)}</b>
          </div>

          <div>
            <span>Turn</span>
            <b>
              {turn.id}
              <CopyButton text={turn.id} />
            </b>
          </div>
          {/* The folder the turn ran in, cut with an ellipsis; the full path is its tooltip. */}
          {folder && (
            <div className="fold">
              <span>Folder</span>
              <b title={folder}>{folder}</b>
            </div>
          )}
        </div>
        {continued && <div className="turn-cont">{continued}</div>}
      </div>

    </>
  );

  const detail = turn.detail;
  if (!detail) {
    return (
      <section id="right">
        {head}
        <div id="d-body">
          <Loading />
        </div>
      </section>
    );
  }

  // `isOpen` is the row's own computed state: a ledger row can be open through
  // its request or through its reply or result.
  const toggleEventDetail = (eventId: string, isOpen = expandedEventId === eventId) => {
    const next = isOpen ? null : eventId;
    setExpandedEventId(next);
    onSelectEvent?.(next);
  };

  const renderEventSummary = (e: CockpitEvent) => {
    switch (e.kind) {
      case 'turn.started':
        return <span>{STATE.starting}</span>;
      case 'model.requested':
        return (
          <span>
            {e.model || 'model'} · tools offered: {e.tools_offered?.length || 0}
          </span>
        );
      case 'model.responded':
        return (
          <span>
            {callFailed(e) && <span className="bad">{STATE.failed} · </span>}
            <code>{e.stop_reason || 'stop'}</code>
            {e.usage?.output_tokens ? ` · ${e.usage.output_tokens} out` : ''}
          </span>
        );
      case 'tool.requested':
        return (
          <span>
            <code>{e.tool_name}</code> {toolInputSummary(e.tool_input).slice(0, 80)}
          </span>
        );
      case 'tool.completed':
        return (
          <span>
            <span className={toolStateClass(e)}>{toolStateLabel(e)}</span>
            {' · '}
            {(e.tool_output || '').slice(0, 80).replace(/\n/g, ' ')}
          </span>
        );
      case 'turn.completed':
        return (
          <span className="ok">{e.outcome || STATE.completed}</span>
        );
      default:
        return <span>{e.kind}</span>;
    }
  };

  const renderEventDuration = (e: CockpitEvent) => {
    if (e.kind === 'model.responded' && e.latency_ms) {
      return formatDuration(e.latency_ms);
    }
    return '';
  };

  // With merge (the Events tab, one row per event), a request shows its paired
  // reply's figures and a reply its request's. Without it (the Model and Tool
  // calls tabs, which show Request and Reply blocks together), each event shows
  // only its own fields, so nothing appears twice.
  const renderEventExpandedDetail = (e: CockpitEvent, merge = true) => {
    // Look up paired events if available
    let modelName = e.model;
    let stopReason = e.stop_reason;
    let usage = e.usage;
    let latency = e.latency_ms;
    let responseText = e.text;
    let toolName = e.tool_name;
    let toolId = e.tool_id;
    let toolInput = e.tool_input;
    let toolOutput = e.tool_output;
    let toolsOffered = e.tools_offered;
    let cost = e.cost_usd;
    let costComplete = e.cost_complete === true;
    // A reply's error shows whatever its status; a request shows its reply's.
    let reply: CockpitEvent | undefined = e.kind === 'model.responded' ? e : undefined;

    if (!merge) {
      // Each event's own fields only.
    } else if (e.kind === 'model.requested' || e.kind === 'model.responded') {
      const pair = detail.modelCalls.find((p) => p.requested === e || p.responded === e);
      if (e.kind === 'model.requested' && pair?.responded) {
        stopReason = pair.responded.stop_reason;
        usage = pair.responded.usage;
        latency = pair.responded.latency_ms;
        responseText = pair.responded.text;
        cost = pair.responded.cost_usd;
        costComplete = pair.responded.cost_complete === true;
        reply = pair.responded;
      } else if (e.kind === 'model.responded' && pair) {
        modelName = pair.requested.model;
        toolsOffered = pair.requested.tools_offered;
      }
    } else if (e.kind === 'tool.requested' || e.kind === 'tool.completed') {
      // A result is matched to its call by tool_id (in the turn's tool calls).
      const pair = detail.toolCalls.find((p) => p.requested === e || p.completed === e);
      if (e.kind === 'tool.requested' && pair?.completed) {
        toolOutput = pair.completed.tool_output;
      } else if (e.kind === 'tool.completed' && pair) {
        toolName = pair.requested.tool_name;
        toolInput = pair.requested.tool_input;
      }
    }

    return (
      <div className="det">
        <div className="kvs">
          <span>Event id</span>
          <span><code>{e.id}</code></span>

          <span>Time</span>
          <span><code>{e.time}</code></span>

          {modelName ? (
            <>
              <span>Model</span>
              <span><code>{modelName}</code></span>
            </>
          ) : null}

          {callFailed(reply) ? (
            <>
              <span>Status</span>
              <span className="bad">
                {STATE.failed}{reply!.status !== undefined ? ` · ${reply!.status}` : ''}
              </span>
              {reply!.error ? (
                <>
                  <span>Error</span>
                  <span className="bad">{typeof reply!.error === 'string' ? reply!.error : JSON.stringify(reply!.error)}</span>
                </>
              ) : null}
            </>
          ) : null}

          {stopReason ? (
            <>
              <span>Stop reason</span>
              <span><code>{stopReason}</code></span>
            </>
          ) : null}

          {usage ? (
            <>
              <span>Tokens</span>
              <span>
                {usage.input_tokens} in / {usage.output_tokens} out
                {usage.cache_read_tokens ? ` · ${usage.cache_read_tokens} cache read` : ''}
                {usage.cache_write_tokens ? ` · ${usage.cache_write_tokens} cache write` : ''}
              </span>
            </>
          ) : null}

          {latency ? (
            <>
              <span>Latency</span>
              <span>{formatDuration(latency)}</span>
            </>
          ) : null}

          {formatCost(cost) ? (
            <>
              <span>Cost</span>
              <span>
                <Cost usd={cost} complete={costComplete} />
              </span>
            </>
          ) : null}

          {toolName ? (
            <>
              <span>Tool</span>
              <span><code>{toolName}</code></span>
            </>
          ) : null}

          {toolId ? (
            <>
              <span>Tool id</span>
              <span><code>{toolId}</code></span>
            </>
          ) : null}

          {toolsOffered ? (
            <>
              <span>Tools offered</span>
              <span>{toolsOffered.join(', ')}</span>
            </>
          ) : null}
        </div>

        {toolInput !== undefined && (
          <div className="det-block">
            <div className="sub-h">Tool input</div>
            <pre className="term">
              {typeof toolInput === 'string'
                ? toolInput
                : JSON.stringify(toolInput, null, 2)}
            </pre>
          </div>
        )}

        {toolOutput !== undefined && (
          <div className="det-block">
            <div className="sub-h">Tool output</div>
            <pre className="term">{toolOutput}</pre>
          </div>
        )}

        {responseText !== undefined && responseText !== '' && (
          <div className="det-block">
            <div className="sub-h">{e.kind === 'turn.started' ? 'Prompt' : 'Reply'}</div>
            <pre className="term">{responseText}</pre>
          </div>
        )}
      </div>
    );
  };

  return (
    <section id="right">
      {head}

      <div id="d-tabs">
        {tabs.map(([key, label]) => (
          <button key={key} className={`tab ${tab === key ? 'on' : ''}`} onClick={() => setActiveTab(key)}>
            {label}
          </button>
        ))}
      </div>

      <div id="d-body">
        {tab !== 'changes' && tab !== 'context' && <TabSum tab={tab} turn={turn} detail={detail} />}

        {/* A Direct session works in the folder itself, and AgentBus keeps no
            record of what its turns change (0.6.5), so the tab says so plainly
            in place of a file list. */}
        {tab === 'changes' && loadDiff && session?.sandbox === false && (
          <div className="turn-changes">
            <div className="tab-sum">{DIRECT_CHANGES}</div>
          </div>
        )}
        {tab === 'changes' && loadDiff && session?.sandbox !== false && (
          <TurnChangesTab
            turnId={turn.id}
            rev={rev}
            loadDiff={() => loadDiff(turn.sessionId, turn.id)}
            loadChanges={loadChanges ? (before?: number) => loadChanges(turn.sessionId, turn.id, before) : undefined}
            tooBig={tooBig}
          />
        )}

        {tab === 'result' && (
          <div>
            {/* turn.reply is the one source of the turn's text: App fills it
                from the single turn (its whole reply) first, then the events.
                Prefer it so a turn's whole reply is not replaced by the events'
                partial text. */}
            {/* Each earlier answer first, oldest first, as the chat shows them. */}
            {(turn.answers ?? detail.answers ?? []).slice(0, -1).map((a, i) => (
              <React.Fragment key={i}>
                <div className="m-agent md-reply result-md earlier">
                  <Markdown text={a.text} files={{ session: turn.sessionId, folder: turn.folder }} />
                </div>
                <div className="tb-foot">
                  <span className="tb-stat">
                    <time dateTime={a.time} title={new Date(a.time).toLocaleString()}>
                      {formatWhen(a.time)}
                    </time>
                  </span>
                </div>
              </React.Fragment>
            ))}
            {(turn.reply ?? detail.agentResponse) ? (
              // Formatted as the chat shows it.
              <div className="m-agent md-reply result-md">
                <Markdown text={turn.reply ?? detail.agentResponse ?? ''} files={{ session: turn.sessionId, folder: turn.folder }} />
              </div>
            ) : (
              <p className="dim">No reply yet.</p>
            )}
          </div>
        )}

        {tab === 'events' && (
          <div className="grid-scroll">
          <table className="grid events">
            <thead>
              <tr>
                <th className="c"></th>
                <th>Time</th>
                <th>Event</th>
                <th>Detail</th>
                <th className="r">Took</th>
              </tr>
            </thead>
            <tbody>
              {detail.events.map((e) => {
                const isOpen = expandedEventId === e.id;
                const isDenied = e.tool_error;
                return (
                  <React.Fragment key={e.id}>
                    <tr
                      className={`ev ${isOpen ? 'sel' : ''} ${isDenied ? 'denied' : ''}`}
                      onClick={() => toggleEventDetail(e.id)}
                    >
                      <td className="c">{isOpen ? <DownIcon /> : <ChevIcon />}</td>
                      <td className="t">{formatTime(e.time)}</td>
                      <td>
                        <code className="ty">{e.kind}</code>
                      </td>
                      <td className="sm">{renderEventSummary(e)}</td>
                      <td className="r">{renderEventDuration(e)}</td>
                    </tr>
                    {isOpen && (
                      <tr className="ev-open">
                        <td></td>
                        <td colSpan={4}>
                          <div className="ev-in">{renderEventExpandedDetail(e)}</div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        )}

        {tab === 'model' && (
          <div>
            <div className="grid-scroll">
            <table className="grid events">
              <thead>
                <tr>
                  <th className="c"></th>
                  <th>#</th>
                  <th className="r">In</th>
                  <th className="r">Cache</th>
                  <th className="r">Out</th>
                  <th>Stop reason</th>
                  <th className="r">Latency</th>
                  <th className="r">Cost</th>
                </tr>
              </thead>
              <tbody>
                {detail.modelCalls.map((pair, idx) => {
                  const req = pair.requested;
                  const res = pair.responded;
                  const isOpen = expandedEventId === req.id || expandedEventId === res?.id;
                  return (
                    <React.Fragment key={req.id}>
                      <tr
                        className={`ev ${isOpen ? 'sel' : ''}`}
                        onClick={() => toggleEventDetail(req.id, isOpen)}
                      >
                        <td className="c">{isOpen ? <DownIcon /> : <ChevIcon />}</td>
                        <td>{idx + 1}</td>
                        <td className="r">{res?.usage?.input_tokens ?? 0}</td>
                        <td className="r">{res?.usage?.cache_read_tokens ?? 0}</td>
                        <td className="r">{res?.usage?.output_tokens ?? 0}</td>
                        <td>
                          {callFailed(res) && <span className="bad">{STATE.failed} </span>}
                          <code>{res?.stop_reason || (callFailed(res) ? '' : '—')}</code>
                        </td>
                        <td className="r">{res?.latency_ms ? formatDuration(res.latency_ms) : '—'}</td>
                        <td className="r">
                          <Cost usd={res?.cost_usd} complete={res?.cost_complete === true} />
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="ev-open">
                          <td></td>
                          <td colSpan={7}>
                            <div className="ev-in">
                            {onSelectCall && (
                              <button className="open-call" onClick={() => onSelectCall(turn, req.id)}>
                                Open call {idx + 1}
                              </button>
                            )}
                            <div className="sub-h">Request</div>
                            {renderEventExpandedDetail(req, false)}
                            {res && (
                              <>
                                <div className="sub-h det-block next">Reply</div>
                                {renderEventExpandedDetail(res, false)}
                              </>
                            )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        )}

        {/* Not rendered while the panel is closed: the panel stays mounted
            when closed (CSS-hidden), so unmounting the tab is what makes a
            reopen read fresh — the wanted "loads when opened" — without a
            wasted read while hidden. */}
        {tab === 'context' && loadTurnContext && loadSessionContext && panelOpen !== false && (
          <ContextView
            key={turn.id}
            session={turn.sessionId}
            turn={turn.id}
            loadTurn={loadTurnContext}
            loadSession={loadSessionContext}
            // rev bumps when the turn's data changes (its end, among others),
            // so a settled turn is current without a Refresh.
            rev={rev}
          />
        )}

        {tab === 'tools' && (
          <ToolsTab
            detail={detail}
            folder={turn.folder}
            now={now}
            running={!!live && turnAtWork(turn.state)}
            openId={expandedEventId}
            onToggle={(id, isOpen) => toggleEventDetail(id, isOpen)}
            renderDetail={(e) => renderEventExpandedDetail(e, false)}
          />
        )}

        {tab === 'prompt' && (
          <div>
            <textarea className="prompt prompt-box" readOnly rows={6} value={detail.prompt ?? turn.prompt} />

            {detail.rawPrompt !== undefined && detail.rawPrompt !== detail.prompt && (
              <>
                <div className="sub-h">Raw prompt, with what AgentBus added</div>
                <pre className="term raw-prompt">
                  {detail.rawPrompt}
                </pre>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

// The distinct models the turn's calls asked for (model.requested `model`), in
// first-use order.
export function turnModels(turn: TurnDetail): string[] {
  const seen: string[] = [];
  for (const p of turn.modelCalls) {
    const m = p.requested.model;
    if (typeof m === 'string' && m && !seen.includes(m)) seen.push(m);
  }
  return seen;
}

// How a turn continued, as one line for the turn panel: "Continued from
// turn 1 (replay)", "Resumed (vendor resume)", or "Continued after turn 1 was
// interrupted (reason)". null for a turn that started fresh.
export function continuedLine(detail: TurnDetail | undefined, turns: { id: string; turnNumber: number }[]): string | null {
  if (!detail) return null;
  const notes = turnNotes(detail);
  const label = continuityLabel(notes, turns);
  if (!label) return null;
  if (notes.recovered) return label.charAt(0).toUpperCase() + label.slice(1);
  if (notes.continuity === 'resume') return 'Resumed (vendor resume)';
  return `${label.charAt(0).toUpperCase() + label.slice(1)} (replay)`;
}

// The turn tabs, in the mockup's order. Reasoning is not here: the API has
// no data for it yet.
const TURN_TABS: [TabKey, string][] = [
  ['result', 'Result'],
  ['changes', 'Changes'],
  ['prompt', 'Prompt'],
  ['events', 'Events'],
  ['model', 'Model calls'],
  ['context', 'Context'],
  ['tools', 'Tools'],
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A turn tab opens with one summary line in one style, only for totals the
// tab's own list does not show: a count or a state in bold, then plain
// facts. No line explains how to use the tab.
export const TabSum: React.FC<{ tab: TabKey; turn: Turn; detail: TurnDetail }> = ({ tab, turn, detail }) => {
  const facts: React.ReactNode[] = [];
  let head: React.ReactNode;
  switch (tab) {
    case 'result': {
      head = <span className={turnStateClass(turn)}>{stateLabel(turn)}</span>;
      facts.push(plural(detail.modelCalls.length, 'model call'), plural(detail.toolCalls.length, 'tool call'));
      break;
    }
    case 'prompt': {
      const text = (detail.prompt ?? turn.prompt).trim();
      head = plural(text === '' ? 0 : text.split(/\s+/).length, 'word');
      break;
    }
    case 'events':
      head = plural(detail.events.length, 'event');
      break;
    case 'model': {
      head = plural(detail.modelCalls.length, 'call');
      // The table has no model column: the distinct models are said here.
      const models = turnModels(detail);
      if (models.length) facts.push(models.join(', '));
      if (formatCost(turn.costUsd)) facts.push(<Cost usd={turn.costUsd} complete={turn.costComplete} />);
      const failed = detail.modelCalls.filter((p) => callFailed(p.responded)).length;
      if (failed) facts.push(<span className="bad">{failed} failed</span>);
      break;
    }
    case 'tools': {
      head = plural(detail.toolCalls.length, 'tool call');
      const failed = detail.toolCalls.filter((p) => p.completed?.tool_error).length;
      if (failed) facts.push(<span className="bad">{failed} failed</span>);
      break;
    }
    case 'changes':
      return null;
  }
  return (
    <div className="tab-sum">
      <b>{head}</b>
      {facts.map((f, i) => (
        <React.Fragment key={i}>
          <span className="sep"> · </span>
          {f}
        </React.Fragment>
      ))}
    </div>
  );
};
