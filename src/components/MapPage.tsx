import React, { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { ColHead } from './PageFrame';
import { Button, KindPill } from './Controls';
import { Cost } from './Cost';
import { belowWord, doingLook, endedState, kindOf, TreeNode, WorkTree } from '../data/tree';
import { formatElapsed } from '../data/liveStatus';
import { formatAgo, formatCost } from '../utils/format';
import { useNow } from '../utils/useNow';
import { SESSIONS } from '../words';

// The map (/map): the one place the whole tree of asks is drawn (his rule,
// 2026-12-09 18:20). Every other view shows one level plus counts.
//
// An indented outline, top-down, as paperclip's Org page draws its org tree:
// each session one line (state colour, title, time, cost), the sessions it
// asked under it. Work under way always shows. Finished sessions under a
// node fold to a count ("3 finished") that opens on a click, and close again.
// It reads the same tree as the Sessions list (data/tree.ts), which the
// stream and the turn list keep current, so a new ask shows as it starts.
//
// One view: everything, folded by one rule at every level, the top included.
// Work under way shows open; idle sessions fold to one "N finished" line at
// the bottom of their level, which opens on a click. The page keeps the
// cockpit's Agents column on its left; its one title is the map's own.

interface MapPageProps {
  tree: WorkTree;
  // Archived sessions at the top show too (the list's Show archived).
  archived?: boolean;
  // Opens a session in the cockpit.
  onOpen: (id: string) => void;
  // Leaves the map: the X at the top right, or Escape.
  onClose: () => void;
}

// The fold key of the top level; a node's fold is its id.
const TOP = '';

export const MapPage: React.FC<MapPageProps> = ({ tree, archived, onOpen, onClose }) => {
  // Escape leaves the map, unless a dialog took the key first (Dialog.tsx
  // marks it on document, before this runs on window).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // The folds opened by a click.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const roots = tree.roots.filter((r) => archived || !r.row.archived);
  const now = useNow(roots.some((r) => r.live));

  // A node's line: its state as colour (the word on hover), its title, which
  // opens it, how long its work has run (or when it was last active), and
  // its cost.
  const line = (n: TreeNode) => {
    const look = doingLook(n);
    const time = n.live && n.sinceMs !== undefined ? formatElapsed(now - n.sinceMs) : formatAgo(n.row.last, now);
    // Every node has the one dot (data/tree.ts toneOf), finished ones too:
    // its colour and hover word say how its latest turn ended.
    return (
      <div className="map-line" data-look={look.cls} data-state={n.live ? n.doing : endedState(n)}>
        <i className={`live ${look.cls}`} role="img" title={look.word} aria-label={look.word} />
        <KindPill kind={kindOf(n.row)} />
        <Button kind="link" className="map-title" title={n.row.title} onClick={() => onOpen(n.id)}>
          {n.row.title || n.id}
        </Button>
        {n.running > 0 && <span className="map-below">{belowWord(n.running)}</span>}
        {time && <span className="map-time">{time}</span>}
        {formatCost(n.row.cost_usd) && <Cost className="map-cost" usd={n.row.cost_usd} complete={n.row.cost_complete} />}
      </div>
    );
  };

  // A level of the tree: work under way always, the finished nodes folded to
  // a count under key.
  const branch = (nodes: TreeNode[], key: string): React.ReactNode => {
    const live = nodes.filter((n) => n.live);
    const done = nodes.filter((n) => !n.live);
    const shown = open.has(key) ? [...live, ...done] : live;
    if (shown.length === 0 && done.length === 0) return null;
    return (
      <ul className="map-level">
        {shown.map((n) => (
          <li key={n.id} className="map-node" data-session={n.id} data-doing={n.doing}>
            {line(n)}
            {n.children.length > 0 && branch(n.children, n.id)}
          </li>
        ))}
        {done.length > 0 && (
          <li className="map-fold">
            <Button kind="link" small className="map-more" aria-expanded={open.has(key)} onClick={() => toggle(key)}>
              {open.has(key) ? 'Fold finished' : `${done.length} finished`}
            </Button>
          </li>
        )}
      </ul>
    );
  };

  // The top folds as every level does: roots with work under way open at the
  // top, idle ones in one count at the bottom.
  return (
    <main className="pg-main wide" aria-label="Map">
      <ColHead
        title="Map"
        action={
          <button type="button" className="icon-btn p-close map-close" onClick={onClose} aria-label="Close the map" title="Close (Esc)">
            <CloseIcon />
          </button>
        }
      />
      <div className="colbody pg-body map">{branch(roots, TOP) ?? <p className="empty">No {SESSIONS} yet.</p>}</div>
    </main>
  );
};
