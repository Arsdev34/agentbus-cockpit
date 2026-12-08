import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderInfo, isAgentBusCopy, lastMachine, lastMode, RECENT_KEEP, recentFolders, rememberMode, shortPaths } from '../data/folders';
import { Harness, RunnerInfo, SavedAgent, SessionSetup, WorkspaceMode } from '../types';
import { agentLine } from './AgentsDialog';
import { Button, Seg, Select } from './Controls';
import { Dialog, DialogActions } from './Dialog';
import { CloseIcon, PlusIcon } from './Icons';
import { Notice, WithCode } from './Notice';
import { LOADING, PRODUCT, SESSION } from '../words';

interface NewSessionDialogProps {
  // The folders sessions were started in, from the record, newest first:
  // only the given machine's, or all with none. null: the record cannot say
  // (machines are listed, but no session's machine is known), and the
  // folders started from this browser are offered instead.
  recentFolders?: (machine?: string) => string[] | null;
  // The saved agents (GET /api/v0/agents).
  loadAgents: () => Promise<SavedAgent[]>;
  // The harnesses, to say which agents cannot start here. Optional.
  loadHarnesses?: () => Promise<Harness[]>;
  // Sets the session up (folder, mode, agent, name) and opens its empty
  // conversation, where the first message is sent like every other. Rejects
  // with the API's message when the folder or agent is refused.
  onStart: (req: SessionSetup, title?: string) => Promise<void>;
  onClose: () => void;
  initialAgent?: string;
  // Opens the agents dialog, to add one.
  onAddAgent?: () => void;
  // The folders the service lists (GET /api/v0/folders), by reference, each
  // with its machine.
  folders?: FolderInfo[];
  // The path of each listed folder, by reference. The list carries only the
  // last part of a path; the workspaces (and sessions) know the whole, so two
  // folders called the same can be told apart, and AgentBus's own copies left
  // out. A folder with no known path shows by its name.
  folderPaths?: ReadonlyMap<string, string>;
  // The machines, one runner each (GET /api/v0/runners). A session runs on
  // the machine picked, in a folder on it. Empty or absent: a service that
  // names no machine, where the folder is a path on the one AgentBus runs on.
  machines?: RunnerInfo[];
}

// What each mode does, under the choice.
const MODE_NOTE: Record<WorkspaceMode, string> = {
  direct: 'Works in your folder as it is, with no copy to apply.',
  copy: 'Works in a copy. Your folder changes only when you apply.',
  sandbox: 'Works in a copy, under your Sandbox rules.',
};

// A refused typed folder, in plain words. The service's own text is written
// for programs (it names fields and endpoints), so the dialog says what the
// person can do instead. Any other refusal shows the service's words.
export function folderRefusal(message: string): string | null {
  if (/not an existing directory|absolute path|no such file|does not exist/i.test(message)) return 'That folder does not exist.';
  if (/machine is offline|machine .* is offline|no machine is online/i.test(message))
    return 'That machine is offline. Run `agentbus runner` on it, or pick another machine.';
  if (/has no folders of its own|folder_ref|connector is not connected|machines are online/i.test(message))
    return 'This service cannot use that folder. Pick one of the folders listed under the field.';
  return null;
}

// The folder a new session starts in: a listed folder by its reference, or
// a path typed for the machine picked.
type Where = { ref: string; machine?: string } | { path: string };

// One folder offered under the field: how it is sent (where), its last part,
// and its whole path when that is known.
interface FolderPick {
  key: string;
  where: Where;
  name: string;
  path?: string;
  ref?: string;
}

// cleanPath is a typed path as the service cleans it: no repeated, trailing or
// "." parts, and ".." taken back. Two paths that clean the same are one folder.
export function cleanPath(p: string): string {
  const t = p.trim();
  const abs = t.startsWith('/');
  const out: string[] = [];
  for (const part of t.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else if (part !== '..' || !abs) out.push(part);
  }
  return (abs ? '/' : '') + out.join('/');
}

// A session works in at most this many folders (the service's limit).
const MAX_FOLDERS = 8;

// A new session is a saved agent and a folder, with an optional name and an
// optional first message. The service isolates it: the session works on its own copy of the folder,
// and nothing reaches the folder until a turn's changes are applied.
export const NewSessionDialog: React.FC<NewSessionDialogProps> = ({
  recentFolders: fromRecord,
  folderPaths,
  loadAgents,
  loadHarnesses,
  onStart,
  onClose,
  initialAgent,
  onAddAgent,
  folders: allFolders = [],
  machines = [],
}) => {
  const [agents, setAgents] = useState<SavedAgent[] | null>(null);
  const [harnesses, setHarnesses] = useState<Harness[] | undefined>(undefined);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [agent, setAgent] = useState(initialAgent ?? '');
  // The machines a session can start on: each runner that reports its
  // machine. A connector from before 0.5 takes no work.
  const usable = machines.filter((m) => m.role !== 'connector' && !!m.machine);
  const byMachine = usable.length > 0;
  // The machine: the one used last while it is online, else the first online
  // one. Picked once, when the list first has one, unless the person chose.
  const firstMachine = (list: RunnerInfo[]) => {
    const on = list.filter((m) => m.online);
    const last = lastMachine();
    return (on.find((m) => m.machine === last) ?? on[0])?.machine ?? '';
  };
  const [machine, setMachine] = useState(() => firstMachine(usable));
  const [machineTouched, setMachineTouched] = useState(false);
  useEffect(() => {
    if (machineTouched || machine !== '') return;
    const m = firstMachine(usable);
    if (m) setMachine(m);
    // usable is derived from machines each render.
  }, [machines, machineTouched, machine]);
  const picked = usable.find((m) => m.machine === machine);
  // The listed folders and the recent paths of the machine picked; all of
  // them on a service that names no machine. At most ten recent paths,
  // newest first, from the record; from this browser only when the record
  // cannot say.
  // A folder its machine reports missing is never offered, nor a recent path
  // that is one.
  const onMachine = byMachine ? allFolders.filter((f) => f.machine === machine) : allFolders;
  const folders = onMachine.filter((f) => !f.missing);
  const recent = useMemo(
    () => fromRecord?.(byMachine ? machine : undefined) ?? recentFolders(byMachine ? machine : undefined),
    [fromRecord, byMachine, machine]
  );
  // No folder is picked for the person: the session runs where they say,
  // so Start waits for a listed folder, a recent one or a typed path. A
  // listed folder that leaves the list is dropped.
  // A session at Copy may work in several folders on one machine, side by
  // side in one copy: one row each, + Add folder for the next. The picks sit
  // under the row last focused (the active row) and fill that row. Tab goes
  // from a row's field to its picks, then on to the next row, which takes
  // the picks with it.
  const [wheres, setWheres] = useState<(Where | null)[]>([null]);
  const [active, setActive] = useState(0);
  const folderKey = folders.map((f) => f.ref).join(',');
  useEffect(() => {
    setWheres((ws) => ws.map((cur) => (cur && 'ref' in cur && !folders.some((f) => f.ref === cur.ref) ? null : cur)));
    // folders is derived from allFolders and machine each render.
  }, [folderKey]);
  const setRow = (i: number, w: Where | null) => setWheres((ws) => ws.map((x, j) => (j === i ? w : x)));
  const pick = (w: Where) => {
    const at = Math.min(active, wheres.length - 1);
    setTypedRow(null);
    setRow(at, w);
    // The folder just picked may leave the list (a typed match under the
    // fold goes back under it), taking the focused button with it: the field
    // has the focus.
    rowRefs.current[at]?.focus();
  };
  // Adding or removing a row takes the button that did it away (remove goes
  // with its row; + Add folder at the last row), so focus moves to a row's
  // field, never to the page behind the dialog.
  const rowRefs = useRef<(HTMLInputElement | null)[]>([]);
  const focusRow = useRef<number | null>(null);
  useEffect(() => {
    if (focusRow.current !== null) {
      rowRefs.current[focusRow.current]?.focus();
      focusRow.current = null;
    }
  }, [wheres.length]);
  const addFolder = () => {
    focusRow.current = wheres.length;
    setActive(wheres.length);
    setWheres((ws) => [...ws, null]);
  };
  const removeFolder = (i: number) => {
    const next = Math.max(0, i - 1);
    focusRow.current = next;
    setActive(next);
    setWheres((ws) => ws.filter((_, j) => j !== i));
  };
  // Another machine holds other folders: the folders are picked again.
  const pickMachine = (m: string) => {
    setMachineTouched(true);
    if (m !== machine) {
      setWheres([null]);
      setActive(0);
    }
    setMachine(m);
  };
  const several = wheres.length > 1;
  // A row shows its folder as the picks show it: a listed folder by its name,
  // a path as typed. One row or several, the same way.
  const rowText = (w: Where | null) => (!w ? '' : 'path' in w ? w.path : (folders.find((f) => f.ref === w.ref)?.name ?? w.ref));
  // The picks. Each folder shows once: a recent path twice in two spellings is
  // one, and a recent path that is a listed folder is that folder (its
  // reference is sent). AgentBus's own copies are never offered.
  //   - The recent folders lead, newest first (up to RECENT_KEEP). With no
  //     recent folder yet, the newest listed ones do.
  //   - Every other listed folder is under one "All folders" fold.
  //   - While a path is being typed, every folder that matches it shows instead.
  const pathOf = (f: FolderInfo) => folderPaths?.get(f.ref);
  const listed = folders.filter((f) => {
    const p = pathOf(f);
    return !p || !isAgentBusCopy(p);
  });
  // A recent path is the listed folder with that exact path, and no other: a
  // name alone does not make two folders one (/work/app is not /other/app). A
  // listed folder whose path is not known stays its own choice, and the recent
  // path stays a path.
  const listedFor = (path: string): FolderInfo | undefined => {
    const c = cleanPath(path);
    return listed.find((f) => pathOf(f) !== undefined && cleanPath(pathOf(f)!) === c);
  };
  const listedPick = (f: FolderInfo): FolderPick => ({ key: `ref:${f.ref}`, where: { ref: f.ref, machine: f.machine }, name: f.name || f.ref, path: pathOf(f), ref: f.ref });
  const recentEntries: FolderPick[] = [];
  const seenPicks = new Set<string>();
  const missingPaths = new Set(onMachine.flatMap((f) => (f.missing && pathOf(f) ? [cleanPath(pathOf(f)!)] : [])));
  for (const p of recent.filter((x) => !isAgentBusCopy(x) && !missingPaths.has(cleanPath(x)))) {
    const f = listedFor(p);
    const e: FolderPick = f ? listedPick(f) : { key: `path:${cleanPath(p)}`, where: { path: p }, name: cleanPath(p).split('/').pop() || p, path: p };
    if (!seenPicks.has(e.key)) {
      seenPicks.add(e.key);
      recentEntries.push(e);
    }
  }
  const restEntries = listed.filter((f) => !seenPicks.has(`ref:${f.ref}`)).map(listedPick);
  const leadPicks = recentEntries.length > 0 ? recentEntries : restEntries.slice(0, RECENT_KEEP);
  // Each shown by its last part, or enough of its path to tell it from
  // another with the same last part. Worked out over every folder, so a label
  // does not change when the fold opens. A listed folder whose path is not
  // known and whose name another has too gets the end of its reference.
  const everyPick = [...recentEntries, ...restEntries];
  const shortOf = shortPaths([...new Set(everyPick.flatMap((e) => (e.path ? [e.path] : [])))]);
  const pickLabel = (e: FolderPick) =>
    e.path ? (shortOf.get(e.path) ?? e.name) : everyPick.filter((x) => x.name === e.name).length > 1 && e.ref ? `${e.name} · ${e.ref.slice(-4)}` : e.name;
  // The row being typed in, and what it holds. Picking a folder is not typing.
  const [typedRow, setTypedRow] = useState<number | null>(null);
  const [name, setName] = useState('');
  // The session's mode, remembered per viewer: direct (the agent works in the
  // folder as it is), copy (the default: a copy behind a wall, whose changes
  // you apply) or sandbox (a copy under the permission rules).
  const [mode, setMode] = useState<WorkspaceMode>(lastMode);
  const [starting, setStarting] = useState(false);
  // The machine is checking a typed folder (the service answered 202).
  const [checking, setChecking] = useState(false);
  // Start was pressed with something missing: the missing field says so.
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // An agent whose harness the service does not find cannot start here. With
  // no harness list, every agent can be picked; the service says why not.
  const found = (a: SavedAgent) => !harnesses || harnesses.some((h) => h.name === a.harness && h.found);

  useEffect(() => {
    let active = true;
    Promise.all([loadAgents(), loadHarnesses ? loadHarnesses().catch(() => undefined) : Promise.resolve(undefined)]).then(
      ([list, hs]) => {
        if (!active) return;
        setAgents(list);
        setHarnesses(hs);
        const ok = (a: SavedAgent) => !hs || hs.some((h) => h.name === a.harness && h.found);
        setAgent((cur) => (list.some((a) => a.id === cur && ok(a)) ? cur : (list.find(ok)?.id ?? '')));
      },
      (err: Error) => active && setAgentsError(err.message)
    );
    return () => {
      active = false;
    };
  }, [loadAgents, loadHarnesses]);

  const chosen = agents?.find((a) => a.id === agent);
  const filled = (w: Where | null) => !!w && ('ref' in w || w.path.trim() !== '');
  const hasWhere = wheres.every(filled);
  // Several folders are one per row, on one machine: the service refuses the
  // same folder twice, and folders of two machines.
  const keyOf = (w: Where | null) => (!w ? '' : 'ref' in w ? `ref:${w.ref}` : `path:${cleanPath(w.path)}`);
  // A row whose folder an earlier row already has is refused in place.
  const isDup = (i: number) => filled(wheres[i]) && wheres.slice(0, i).some((x) => keyOf(x) === keyOf(wheres[i]));
  const twice = several && wheres.some((_, i) => isDup(i));
  const rowMachines = new Set(wheres.flatMap((w) => (w && 'ref' in w && w.machine ? [w.machine] : [])));
  const mixed = several && rowMachines.size > 1;
  const rowsOk = !twice && !mixed;
  const machineOk = !byMachine || (!!picked && picked.online);
  const ready = agent !== '' && hasWhere && rowsOk && machineOk && !starting;

  // A path being typed in a row (not one picked): the picks narrow to the
  // folders whose name or path holds what is typed. When none does, the
  // recent folders and the fold show as before.
  const typing = (i: number, w: Where | null) => typedRow === i && !!w && 'path' in w && w.path.trim() !== '';
  const matches = (e: FolderPick, text: string) => `${e.name} ${e.path ?? ''}`.toLowerCase().includes(text.trim().toLowerCase());
  // One folder under the field: its short label, its whole path (or reference)
  // on hover.
  const pickButton = (e: FolderPick, w: Where | null) => (
    <button
      type="button"
      key={e.key}
      className={`pick${keyOf(w) === e.key ? ' on' : ''}`}
      title={e.path ?? e.ref ?? e.name}
      onClick={() => pick(e.where)}
    >
      <code>{pickLabel(e)}</code>
    </button>
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) {
      setTried(true);
      return;
    }
    setStarting(true);
    setChecking(false);
    setError(null);
    try {
      const one = wheres[0]!;
      const at = several
        ? {
            folders: wheres.map((w) => ('ref' in w! ? { folder_ref: w.ref } : { folder: w!.path.trim() })),
            ...(byMachine ? { machine } : [...rowMachines].length > 0 ? { machine: [...rowMachines][0] } : {}),
          }
        : 'ref' in one
          ? { folder_ref: one.ref, machine: one.machine }
          : { folder: one.path.trim(), ...(byMachine ? { machine: machine } : {}) };
      rememberMode(mode);
      await onStart({ agent, ...at, mode, onChecking: () => setChecking(true) }, name.trim() || undefined);
    } catch (err) {
      setChecking(false);
      const msg = (err as Error).message;
      setError((wheres.some((w) => w && 'path' in w) && folderRefusal(msg)) || msg);
      setStarting(false);
    }
  };

  return (
    <Dialog title={`New ${SESSION}`} onClose={onClose} busy={starting} onSubmit={submit} className="session-dialog">
        <label>
          <span>Agent</span>
          <Select
            name="agent"
            label="Agent"
            value={agent}
            disabled={!agents}
            placeholder={agents ? 'No agents' : agentsError ? '' : LOADING}
            options={(agents ?? []).map((a) => ({
              value: a.id,
              label: a.name,
              hint: found(a) ? undefined : 'not installed',
              disabled: !found(a),
            }))}
            onChange={setAgent}
          />
        </label>
        {chosen && <div className="nd-note">{agentLine(chosen, harnesses)}</div>}
        {agentsError && <Notice kind="error">{agentsError}</Notice>}
        {agents && agents.length === 0 && (
          <div className="nd-note">
            No agents yet.{' '}
            {onAddAgent && (
              <Button kind="link" className="nd-link" onClick={onAddAgent}>
                Add one
              </Button>
            )}
          </div>
        )}
        {byMachine && (
          <label>
            <span>Machine</span>
            <Select
              name="machine"
              label="Machine"
              value={picked ? machine : ''}
              placeholder="Pick a machine"
              options={usable.map((m) => ({
                value: m.machine!,
                label: m.name,
                hint: m.online ? undefined : 'offline',
                disabled: !m.online,
              }))}
              onChange={pickMachine}
            />
          </label>
        )}
        {byMachine && !usable.some((m) => m.online) && (
          <div className="nd-note">
            No machine is online. Run <code>agentbus runner</code> on one.
          </div>
        )}
        <div className="nd-folders" role="group" aria-labelledby="nd-folders-label">
          <span id="nd-folders-label">{several ? 'Folders' : 'Folder'}</span>
          {wheres.map((w, i) => {
            const dup = isDup(i);
            const bad = dup || (tried && !filled(w));
            const atRow = i === Math.min(active, wheres.length - 1);
            return (
              <React.Fragment key={i}>
                <div className="nd-frow">
                  <input
                    name={i === 0 ? 'folder' : `folder-${i + 1}`}
                    ref={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    type="text"
                    aria-label={several ? `Folder ${i + 1}` : 'Folder'}
                    aria-invalid={bad ? true : undefined}
                    className={bad ? 'invalid' : undefined}
                    value={rowText(w)}
                    onFocus={() => setActive(i)}
                    onChange={(e) => {
                      setTypedRow(i);
                      setRow(i, { path: e.target.value });
                    }}
                    placeholder={everyPick.length > 0 ? 'Pick one below, or type a path' : 'Path to a folder'}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  {several && (
                    <button
                      type="button"
                      className="icon-btn nd-remove"
                      aria-label={`Remove folder ${i + 1}`}
                      title="Remove folder"
                      onClick={() => removeFolder(i)}
                    >
                      <CloseIcon />
                    </button>
                  )}
                </div>
                {dup && (
                  <Notice kind="error" className="nd-dup">
                    This folder is already in the list.
                  </Notice>
                )}
                {atRow && everyPick.length > 0 && (
                  <div className="nd-recent">
                    {typing(i, w) && everyPick.some((e) => matches(e, (w as { path: string }).path))
                      ? everyPick.filter((e) => matches(e, (w as { path: string }).path)).map((e) => pickButton(e, w))
                      : leadPicks.map((e) => pickButton(e, w))}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
        {hasWhere && !twice && mixed && tried && (
          <Notice kind="error" className="nd-missing">
            All folders of a session are on one machine.
          </Notice>
        )}
        {!hasWhere && tried && (
          <Notice kind="error" className="nd-missing">
            {several ? 'Pick a folder for each row, or remove it.' : 'Pick a folder to start.'}
          </Notice>
        )}
        {mode !== 'direct' && wheres.length < MAX_FOLDERS && (
          <div className="nd-add">
            <Button kind="quiet" small className="nd-add-folder" onClick={addFolder}>
              <PlusIcon />
              Add folder
            </Button>
            {!several && <span className="nd-note">Work in several folders in one copy.</span>}
          </div>
        )}
        <div className="nd-note">
          {byMachine ? `A folder on ${picked?.name ?? 'the machine picked'}.` : `A folder on the machine ${PRODUCT} runs on.`}
        </div>
        <div className="nd-field nd-sandbox">
          <span>Where it runs</span>
          <Seg
            label="Where the session runs"
            dataKey="mode"
            value={mode}
            options={[
              {
                value: 'direct',
                label: 'Direct',
                disabled: several,
                title: several ? 'Direct works in one folder' : undefined,
              },
              { value: 'copy', label: 'Copy' },
              { value: 'sandbox', label: 'Sandbox', title: 'A copy that also runs under your permission rules' },
            ]}
            onChange={(v) => setMode(v as WorkspaceMode)}
          />
          <div className="nd-note">{MODE_NOTE[mode]}</div>
        </div>
        <label>
          <span>Name (optional)</span>
          <input
            name="name"
            type="text"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            placeholder="From the first message"
            autoComplete="off"
          />
        </label>
        {checking && !error && <div className="nd-note nd-checking">The machine is checking the folder…</div>}
        {error && (
          <Notice kind="error">
            <WithCode text={error} />
          </Notice>
        )}
        <DialogActions>
          <Button kind="primary" type="submit" className="nd-start" disabled={starting || !agents || !machineOk}>
            {checking ? 'Checking…' : starting ? 'Starting…' : 'Start'}
          </Button>
        </DialogActions>
    </Dialog>
  );
};
