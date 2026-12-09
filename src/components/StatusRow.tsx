import React, { useState } from 'react';
import { Button } from './Controls';
import { Notice } from './Notice';
import { RowWho, StateLook } from '../data/statusRow';

// One status row, the same in Waiting on, its child rows and the session
// list (data/statusRow.ts): kind · title · who runs it · state · time · Stop.
// Colour carries the state; no icons. Stop is always the last slot, held
// empty on a row that cannot be stopped, so it sits in the same place on
// every row.
export const StatusRow: React.FC<{
  who: RowWho;
  look: StateLook;
  // The title: text, or a link that opens the row's session. titleText is the
  // whole title, for the tooltip.
  title?: React.ReactNode;
  titleText?: string;
  // The time the state has lasted, already worded ("4m 2s").
  time?: string;
  // A control between the line and Stop (a fold of the row's turns).
  extra?: React.ReactNode;
  onStop?: () => Promise<unknown>;
  // What Stop stops (a turn or command id): a new one starts Stop afresh, so
  // a row that now shows another turn never keeps "Stopping…".
  stopKey?: string;
  // A child row: indented under its parent.
  child?: boolean;
  className?: string;
  data?: Record<string, string | undefined>;
  onClick?: (e: React.MouseEvent) => void;
}> = ({ who, look, title, titleText, time, extra, onStop, stopKey, child, className, data, onClick }) => {
  const parts: React.ReactNode[] = [];
  if (title) {
    parts.push(
      <span key="t" className="asked-title row-title" title={titleText}>
        {title}
      </span>
    );
  }
  if (who.who) parts.push(<span key="w" className="asked-agent row-who">{who.who}</span>);
  parts.push(<span key="s" className="row-state">{look.word}</span>);
  if (time) parts.push(<span key="e" className="row-time">{time}</span>);
  const dataAttrs = Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]));
  return (
    <div className={`wait-row status-row${child ? ' child' : ''}${className ? ` ${className}` : ''}`} data-kind={who.kind} data-look={look.cls} {...dataAttrs}>
      <span className="chip wait-type">{who.kind}</span>
      <div className="m-live wait-text" role="status" onClick={onClick}>
        <span className={`live-line ${look.cls}`}>
          <span className="live-text">
            {parts.map((p, i) => (
              <React.Fragment key={i}>
                {i > 0 && <span className="sep"> · </span>}
                {p}
              </React.Fragment>
            ))}
          </span>
        </span>
      </div>
      {extra}
      <span className="row-stop">{onStop && <RowStop key={stopKey} onStop={onStop} />}</span>
    </div>
  );
};

// Stop on a row: asks once, says Stopping… until the row goes, and shows a
// refusal in the API's words.
const RowStop: React.FC<{ onStop: () => Promise<unknown> }> = ({ onStop }) => {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const stop = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onStop();
    } catch (e) {
      setBusy(false);
      setErr((e as Error).message);
    }
  };
  return (
    <>
      <Button kind="link" className="wait-stop" disabled={busy} onClick={stop}>
        {busy ? 'Stopping…' : 'Stop'}
      </Button>
      {err && (
        <Notice kind="error" inline>
          {err}
        </Notice>
      )}
    </>
  );
};
