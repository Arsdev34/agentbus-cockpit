import React, { useEffect, useState } from "react";
import { Button, Combo, Seg, Select } from "./Controls";
import { Dialog, DialogActions } from "./Dialog";
import { Loading, Notice } from "./Notice";
import { accessLabel, harnessName, MODE_NOTE, PRODUCT } from "../words";
import { agentMode, DEFAULT_AGENT_MODE } from "../data/agentMode";
import { AccessOption, AgentFields, Harness, ModelList, RunnerInfo, SavedAgent, WorkspaceMode } from "../types";
import { CardHead } from "./ConnectStep";
import { APIKey, KeysApi, OpenRouterKey, vendorKeys } from "./OpenRouterKey";
import { ineligibleWords, ownSignIn, usesOwnLogin } from "./SignInDot";

// The "+ Agent" form, and the same form to edit a saved agent: Name (filled
// from harness and model until the person types one) and Description first,
// then Where it runs (its mode, on a service that keeps one: data/agentMode.ts),
// then Harness, then Access (only what that harness offers), then Model (what
// that harness and access offer; any id for OpenRouter). Only what works is offered: a
// harness or an access the service marks not available is left out. The agents themselves
// are listed in the left column (AgentsColumn), which edits and removes them.

interface AgentsDialogProps {
  loadHarnesses: () => Promise<Harness[]>;
  createAgent: (f: AgentFields) => Promise<SavedAgent>;
  updateAgent: (id: string, f: AgentFields) => Promise<SavedAgent>;
  onClose: () => void;
  // The agent to edit; absent, the form makes a new one.
  edit?: SavedAgent;
  // Called after a save, so other screens can list the agents again.
  onChanged?: () => void;
  // The keys control keeps: the key row of an agent on OpenRouter or a
  // vendor's API key.
  subscriptions?: KeysApi;
  // The machines and what each reports of its CLIs' own sign-ins: an agent
  // on a plan uses its tool's own sign-in on the machine that runs the turn.
  machines?: RunnerInfo[];
  // The agent on edit was changed elsewhere since the form opened.
  stale?: boolean;
  // The models a harness's access can use now (GET /api/v0/harnesses/<h>/
  // models), offered beside the harness's own. Absent: only those.
  loadModels?: (harness: string, access: string, refresh?: boolean) => Promise<ModelList>;
  // The service keeps an agent's mode (data/agentMode.ts): the form shows
  // Where it runs and saves it as mode.
  takesMode?: boolean;
}

// A field's label in the agent form. A field the save accepts empty says
// "(optional)" after its name, muted; a required one carries no mark.
const FieldLabel: React.FC<{ name: string; optional?: boolean }> = ({ name, optional }) => (
  <span>
    {name}
    {optional && (
      <>
        {" "}
        <span className="dim field-optional">(optional)</span>
      </>
    )}
  </span>
);

// What a harness, an access and a model are called on screen.
// An access is named by accessLabel, the same for every harness; one the
// cockpit does not name (a provider, such as xai) shows as the API gives it;
// a missing one shows as nothing.
export const accessText = (a: { access?: string; key_env?: string }): string =>
  !a.access
    ? ""
    : a.access === "openrouter" && a.key_env && a.key_env !== "OPENROUTER_API_KEY"
      ? `${accessLabel(a.access)} · ${a.key_env}`
      : accessLabel(a.access);

export function agentLine(a: SavedAgent, harnesses?: Harness[]): string {
  const h = harnesses?.find((x) => x.name === a.harness);
  // A part with no value is left out, never shown as "undefined".
  return [harnessName(a.harness, h?.label), a.model || "default model", accessText(a)].filter((x) => !!x).join(" · ");
}

interface FormState {
  harness: string;
  access: string;
  model: string;
  keyEnv: string;
  name: string;
  // The person typed a name: it no longer follows harness and model.
  named: boolean;
  // What the agent is for, in a few words. Optional.
  description: string;
  // Where it runs: Direct, Copy or Sandbox. Copy for a new agent.
  mode: WorkspaceMode;
}

// holdsModel is whether an agent can be made on a harness: some access
// reaches a model. One whose every access is kind none (the shell, which
// runs a command line) is no agent, and the form does not offer it.
const holdsModel = (h: Harness) => !(h.access?.length && h.access.every((x) => x.kind === "none"));
const usable = (h: Harness) =>
  holdsModel(h) && !h.disabled && (h.access ?? []).some((x) => !x.disabled);
const accessesOf = (h?: Harness): AccessOption[] => h?.access ?? [];
const firstAccess = (h?: Harness) => accessesOf(h).find((x) => !x.disabled);

function autoName(f: FormState, harnesses: Harness[]): string {
  const label = harnessName(f.harness, harnesses.find((h) => h.name === f.harness)?.label);
  return f.model ? `${label} · ${f.model}` : label;
}

// startModel is a new agent's model on acc: none on a subscription, so the
// harness uses its own default (a fixed name can be one the account
// refuses, as gpt-5.5 on a ChatGPT sign-in); the first offered on
// OpenRouter or a provider such as xAI, which need one.
function startModel(acc: AccessOption | undefined): string {
  if (!acc || acc.kind === "subscription" || acc.kind === "api") return "";
  return acc.models[0] ?? "";
}

function freshForm(harnesses: Harness[]): FormState {
  const h = harnesses.find(usable);
  const acc = firstAccess(h);
  const f: FormState = {
    harness: h?.name ?? "",
    access: acc?.kind ?? "",
    model: startModel(acc),
    // No variable: the OpenRouter key is pasted in Settings only. Control
    // still reads the variable an agent saved before names.
    keyEnv: "",
    name: "",
    named: false,
    description: "",
    mode: DEFAULT_AGENT_MODE,
  };
  f.name = autoName(f, harnesses);
  return f;
}

function formOf(a: SavedAgent): FormState {
  return {
    harness: a.harness,
    access: a.access,
    model: a.model ?? "",
    keyEnv: a.key_env ?? "",
    name: a.name,
    named: true,
    description: a.description ?? "",
    mode: agentMode(a) ?? DEFAULT_AGENT_MODE,
  };
}

// The vendor whose list-models call a key's list comes from, by the key's
// name in Settings.
const vendorOf: Record<string, string> = { anthropic: "Anthropic's", openai: "OpenAI's", gemini: "the Gemini API's" };

// sourceText says where a list of models came from; keyName is the API key
// of access "api" (anthropic, openai, gemini), absent for OpenRouter.
function sourceText(source: string, label: string, keyName?: string): string {
  switch (source) {
    case "api":
      return keyName ? `${vendorOf[keyName] ?? "the vendor's"} list, read with your API key` : "OpenRouter's list";
    case "command":
      return `${label} itself, where its sign-in is`;
    case "runner":
      return `${label}'s own list, after its last turn`;
    case "fixed":
      return keyName ? `the models ${PRODUCT} suggests; any other id works too` : `${label}'s aliases, always the newest of each`;
  }
  return "the service";
}

// when is a time as the person's clock reads it, to the minute.
const when = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const today = d.toDateString() === new Date().toDateString();
  return today ? d.toLocaleTimeString(undefined, { timeStyle: "short" }) : d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
};

export const AgentsDialog: React.FC<AgentsDialogProps> = ({
  loadHarnesses,
  createAgent,
  updateAgent,
  onClose,
  edit,
  onChanged,
  subscriptions,
  machines,
  stale,
  loadModels,
  takesMode,
}) => {
  const [harnesses, setHarnesses] = useState<Harness[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The form, once the harnesses are known.
  const [form, setForm] = useState<FormState | null>(null);
  const editing = edit?.id ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadHarnesses().then(
      (hs) => {
        if (!active) return;
        setHarnesses(hs);
        setForm(edit ? formOf(edit) : freshForm(hs));
      },
      (err: Error) => active && setLoadError(err.message),
    );
    return () => {
      active = false;
    };
    // The form is made once, for the agent the dialog opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadHarnesses]);

  // The list of models for the form's harness and access, read when either
  // changes; a typed name is still taken, and none is the tool's default.
  const [models, setModels] = useState<ModelList | null>(null);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const modelsFor = form ? `${form.harness} ${form.access}` : "";
  const readModels = (refresh: boolean) => {
    if (!loadModels || !form?.harness || !form.access) return () => undefined;
    let active = true;
    const [h, a] = [form.harness, form.access];
    setModelsBusy(true);
    setModelsError(null);
    loadModels(h, a, refresh)
      .then(
        (l) => active && setModels(l),
        (err: Error) => active && setModelsError(err.message),
      )
      .finally(() => active && setModelsBusy(false));
    return () => {
      active = false;
    };
  };
  useEffect(() => {
    setModels(null);
    return readModels(false);
    // The list follows the harness and access only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelsFor, loadModels]);

  const hs = harnesses ?? [];
  const harness = form ? hs.find((h) => h.name === form.harness) : undefined;
  // Its name on screen: the service's label, else the product name.
  const hName = form ? harnessName(form.harness, harness?.label) : "";
  const access = form
    ? accessesOf(harness).find((x) => x.kind === form.access)
    : undefined;

  // Each change keeps the form valid: an access the harness lacks moves to
  // its first, a model the access lacks moves to its first, and the name
  // follows until the person types one.
  const update = (patch: Partial<FormState>) =>
    setForm((cur) => {
      if (!cur) return cur;
      const f = { ...cur, ...patch };
      const h = hs.find((x) => x.name === f.harness);
      let acc = accessesOf(h).find((x) => x.kind === f.access && !x.disabled);
      if (!acc) {
        acc = firstAccess(h);
        f.access = acc?.kind ?? "";
      }
      if ("harness" in patch || "access" in patch) {
        // A model typed for OpenRouter stays when only the harness changes.
        const keep =
          acc?.any_model && cur.access === f.access && f.model !== "";
        if (acc && !keep && !acc.models.includes(f.model))
          f.model = startModel(acc);
      }
      if (!f.named) f.name = autoName(f, hs);
      return f;
    });

  const fields = (f: FormState): AgentFields => {
    const out: AgentFields = {
      name: f.name.trim(),
      harness: f.harness,
      access: f.access,
    };
    if (f.model.trim()) out.model = f.model.trim();
    // On an edit an empty description is sent, so it clears a stored one;
    // a new agent sends one only when given.
    const description = f.description.trim();
    if (description || editing) out.description = description;
    // Only to a service that keeps it: an older one refuses the field.
    if (takesMode) out.mode = f.mode;
    // An agent saved before keys were pasted in Settings keeps the variable
    // it names; the form has no field for one.
    if (f.access === "openrouter" && f.keyEnv.trim())
      out.key_env = f.keyEnv.trim();
    return out;
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || busy) return;
    if (!form.name.trim()) {
      setError("Give the agent a name.");
      return;
    }
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      if (editing) await updateAgent(editing, fields(form));
      else await createAgent(fields(form));
      saved = true;
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
    if (saved) {
      onChanged?.();
      onClose();
    }
  };

  // What the Model field offers: the harness's own, then the list read now.
  const listed = models && models.harness === form?.harness && models.access === form?.access ? models : null;
  const offered = [...(access?.models ?? [])];
  const modelLabels: Record<string, string> = {};
  for (const m of listed?.models ?? []) {
    if (!offered.includes(m.id)) offered.push(m.id);
    if (m.label) modelLabels[m.id] = m.label;
  }
  const openRouter = form?.access === "openrouter";
  // A key set in Settings that the access uses: the vendor's (access "api")
  // or a provider's, such as xAI's (access "xai"). The service names it.
  const apiKey = form?.access === "api" || (!openRouter && !!access?.key_name);

  // While a save is in flight nothing closes: its answer would land on
  // whatever came next.
  return (
    <Dialog
      title={editing ? `Edit ${edit?.name}` : "New agent"}
      label={editing ? "Edit agent" : "New agent"}
      className="agents-dialog"
      onClose={onClose}
      busy={busy}
    >
        {loadError && <Notice kind="error">{loadError}</Notice>}
        {!form && !loadError && <Loading />}
        {!form && loadError && <DialogActions />}
        {form && (
          <form className="agent-form" onSubmit={save}>
            {/* While a save is in flight nothing in the form changes: the
                answer closes the form with what was sent. */}
            <fieldset className="ad-set" disabled={busy}>
              <label>
                <FieldLabel name="Name" />
                <input
                  name="name"
                  type="text"
                  value={form.name}
                  onChange={(e) =>
                    update({ name: e.target.value, named: true })
                  }
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
              <label>
                <FieldLabel name="Description" optional />
                <input
                  name="description"
                  type="text"
                  value={form.description}
                  onChange={(e) => update({ description: e.target.value })}
                  maxLength={500}
                  autoComplete="off"
                />
                <span className="nd-note">What the agent is for, in a few words.</span>
              </label>
              {takesMode && (
                <div className="nd-field">
                  <FieldLabel name="Where it runs" />
                  <Seg
                    label="Where the agent runs"
                    dataKey="mode"
                    value={form.mode}
                    options={[
                      { value: "direct", label: "Direct" },
                      { value: "copy", label: "Copy" },
                      { value: "sandbox", label: "Sandbox" },
                    ]}
                    onChange={(v) => update({ mode: v as WorkspaceMode })}
                  />
                  <span className="nd-note">{MODE_NOTE[form.mode]}</span>
                </div>
              )}
              <div className="nd-field">
                <FieldLabel name="Harness" />
                <Seg
                  label="Harness"
                  dataKey="harness"
                  value={form.harness}
                  options={hs
                    .filter((h) => holdsModel(h) && (!h.disabled || h.name === form.harness))
                    .map((h) => ({
                      value: h.name,
                      label: harnessName(h.name, h.label),
                      disabled: !usable(h),
                      title: !h.found ? `Not installed where ${PRODUCT} runs` : undefined,
                    }))}
                  onChange={(v) => update({ harness: v })}
                />
                <span className="nd-note">
                  {harness && !harness.found
                    ? `Not installed where ${PRODUCT} runs.`
                    : "The agent's loop and tools."}
                </span>
              </div>
              <div className="nd-field">
                <FieldLabel name="Access" />
                <Seg
                  label="Access"
                  dataKey="access"
                  value={form.access}
                  options={accessesOf(harness)
                    .filter((x) => !x.disabled || x.kind === form.access)
                    .map((x) => ({
                      value: x.kind,
                      // One label per access kind, the same for every harness.
                      label: accessLabel(x.kind, x.label),
                      disabled: !!x.disabled,
                    }))}
                  onChange={(v) => update({ access: v })}
                />
                <span className="nd-note">
                  {openRouter
                    ? `${PRODUCT} adds your OpenRouter key to each call.`
                    : apiKey
                      ? `${PRODUCT} adds your ${vendorKeys[access?.key_name ?? ""]?.label ?? access?.label ?? "API key"} to each call.`
                      : `Uses ${hName}'s own sign-in on the machine that runs the turn.`}
                </span>
              </div>
              {usesOwnLogin(access) && form.harness && (
                <OwnSignInCard
                  harness={form.harness}
                  name={hName}
                  machines={machines}
                  keysOffered={accessesOf(harness).some((x) => x.kind !== "subscription" && !x.disabled)}
                />
              )}
              {subscriptions && openRouter && <OpenRouterKey api={subscriptions} />}
              {subscriptions && apiKey && access?.key_name && (
                <APIKey key={access.key_name} api={subscriptions} name={access.key_name} onChange={() => readModels(true)} />
              )}
              <label>
                <FieldLabel name="Model" optional />
                {access?.any_model ? (
                  <Combo
                    name="model"
                    label="Model"
                    value={form.model}
                    onChange={(v) => update({ model: v })}
                    placeholder={
                      access.kind === "openrouter"
                        ? "an OpenRouter model id"
                        : access.kind !== "api" && access.key_name
                          ? "a model id"
                          : `empty: ${hName}'s default`
                    }
                    suggestions={offered}
                    labels={modelLabels}
                  />
                ) : (
                  <Select
                    name="model"
                    label="Model"
                    value={form.model}
                    onChange={(v) => update({ model: v })}
                    options={[
                      ...(access?.models ?? []).map((m) => ({ value: m, label: m })),
                      ...(form.model && !(access?.models ?? []).includes(form.model)
                        ? [{ value: form.model, label: form.model }]
                        : []),
                      { value: "", label: "Harness default" },
                    ]}
                  />
                )}
                {loadModels && access?.any_model && (
                  <span className="nd-note ad-models" data-source={listed?.source ?? ""} title={listed ? `From ${sourceText(listed.source, hName, apiKey ? access?.key_name : undefined)}` : undefined}>
                    {modelsBusy
                      ? "Loading…"
                      : modelsError
                        ? modelsError
                        : listed && listed.models.length === 0 && listed.source !== "fixed"
                          ? access.kind === "openrouter" || (access.kind !== "api" && access.key_name)
                            ? `No list of ${hName}'s models yet. Type a model id above.`
                            : // The note below says an empty model is the tool's default.
                              `No list of ${hName}'s models yet.`
                          : listed?.error
                          ? listed.error
                          : listed
                            ? `${listed.models.length} ${listed.models.length === 1 ? "model" : "models"}${listed.fetched_at ? ` · updated ${when(listed.fetched_at)}` : ""}`
                            : ""}{" "}
                    {listed && listed.source !== "fixed" && (
                      <Button kind="secondary" small className="ad-models-refresh" onClick={() => readModels(true)} disabled={modelsBusy}>
                        Refresh
                      </Button>
                    )}
                  </span>
                )}
                <span className="nd-note">
                  {access?.kind !== "openrouter" && access?.any_model ? (
                    <>Empty uses {hName}&apos;s default.</>
                  ) : (
                    <>
                      What {hName} offers here
                      {access?.any_model ? ", or any OpenRouter model id" : ""}.
                    </>
                  )}
                </span>
              </label>
              {stale && !busy && (
                <Notice kind="warn" className="ad-stale" role="status">
                  Changed elsewhere since you opened it. Saving writes what this form holds.
                </Notice>
              )}
              {error && <Notice kind="error">{error}</Notice>}
              <DialogActions>
                <Button kind="primary" type="submit" className="ad-save" disabled={busy || !form.harness || !form.access}>
                  {busy ? "Saving…" : editing ? "Save" : "Create agent"}
                </Button>
              </DialogActions>
            </fieldset>
          </form>
        )}
    </Dialog>
  );
};

// OwnSignInCard is an agent on a plan's sign-in, as the machines report it:
// its tool's own sign-in on each machine that runs turns. Nothing to connect
// here: the person signs in to the tool on that machine. Where no machine
// reports a sign-in and the harness offers a key, the line says so.
const OwnSignInCard: React.FC<{
  harness: string;
  name: string;
  machines?: RunnerInfo[];
  keysOffered: boolean;
}> = ({ harness, name, machines, keysOffered }) => {
  const own = ownSignIn(harness, machines);
  if (!own) return null;
  const ok = own.yes.length > 0;
  // Signed in, with an account the vendor says cannot use the tool (agy):
  // its own words, on the machines that report it.
  const ineligible = !ok && own.no.length === 0 && own.ineligible.length > 0;
  // A machine that has not reported the tool yet: checking. Else no machine
  // reports the tool's sign-in: it has no status command the runner reads,
  // so the cockpit can't check it.
  const checking = !ok && own.no.length === 0 && !ineligible && own.checking.length > 0;
  const state = ok ? "signed in" : own.no.length > 0 ? "not signed in" : checking ? "checking" : "can't check";
  const on = ok ? own.yes : own.no;
  // Advice only once a machine has said the tool is not signed in, or not
  // eligible: before that nothing is known to be wrong.
  const advise = own.no.length > 0 || ineligible;
  return (
    <div className="connect-step own-signin" data-harness={harness} data-phase={ok ? "signed-in" : checking ? "checking" : "not-signed-in"}>
      <CardHead
        name={name}
        ok={ok}
        state={ineligible ? ineligibleWords(harness) : state}
        detail={(ineligible ? own.ineligible : on).length > 0 ? `on ${(ineligible ? own.ineligible : on).join(", ")}` : undefined}
      />
      {!ok && advise && (
        <span className="nd-note">
          Sign in to {name}{ineligible ? " with an eligible account" : ""} on the machine that runs the turn{keysOffered ? ", or pick a key under Access" : ""}.
        </span>
      )}
    </div>
  );
};
