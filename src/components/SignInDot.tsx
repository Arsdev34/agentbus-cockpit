import React from 'react';
import { RunnerInfo, RunnerHarness, SavedAgent, SubscriptionList } from '../types';
import { harnessName } from '../words';

// A saved agent's sign-in, as one dot: green when it can run, yellow when
// it cannot yet. Nothing is blocked by it; a turn that cannot sign in is
// refused when it starts.
//
// An agent on a plan uses its tool's own sign-in on the machine that runs
// the turn, so its dot reads what each machine reports of that tool (GET
// /api/v0/runners, login). An agent on a key reads the keys control keeps
// (GET /api/v0/subscriptions): api_keys, and the environment variables
// agents name in key_env (env_keys).
export interface SignIn {
  ok: boolean;
  title: string;
}

// The key an agent on access "api" uses, by its harness: the label a person
// reads, and the api_keys name it is stored under on subscriptions.
const apiKeyLabel: Record<string, string> = { claude: 'Anthropic API key', codex: 'OpenAI API key', agy: 'Gemini API key' };
const apiKeyName: Record<string, string> = { claude: 'anthropic', codex: 'openai', agy: 'gemini' };

// loginOf is a CLI's own sign-in on its machine as one word: yes, no,
// ineligible or unknown, from login, or from signed_in on a service before
// 0.6.11.
export function loginOf(h: RunnerHarness): string {
  if (h.login) return h.login;
  if (h.signed_in === true) return 'yes';
  if (h.signed_in === false) return 'no';
  return 'unknown';
}

// ineligibleWords is a login of ineligible in plain words: signed in, with
// an account the vendor says cannot use the tool (agy and Google today).
export function ineligibleWords(harness: string): string {
  return `not eligible: verify this ${harness === 'agy' ? 'Google ' : ''}account`;
}

// cantCheck is whether a login is unknown because the tool has no status
// command: nothing can check it, which is not the same as not signed in.
export function cantCheck(h: RunnerHarness): boolean {
  return loginOf(h) === 'unknown' && h.reason === 'no_status_command';
}

// notReported is whether a machine has not yet reported a CLI: the runner
// probes its CLIs a few seconds after it starts, and until control holds
// that report nothing is known, which is not the same as not signed in. The
// one place this is decided: the API says it as reason not_reported on the
// CLI's row, and a machine with no report yet has no rows and no report
// time.
export function notReported(r: RunnerInfo, h: RunnerHarness | undefined): boolean {
  if (h) return loginOf(h) === 'unknown' && h.reason === 'not_reported';
  return !r.reported_at && !(r.harnesses?.length);
}

// usesOwnLogin is whether an access signs in with the tool's own login on
// the machine (an agent on a plan), rather than a key or nothing at all. An
// access the service marks not available is no login an agent can use.
export function usesOwnLogin(access: { kind: string; disabled?: boolean } | undefined): boolean {
  return access?.kind === 'subscription' && !access.disabled;
}

// OwnSignIn is what the machines report of one tool's own sign-in: online
// machines where it is signed in, installed but not, or ineligible; offline
// machines that have it; online machines still checking; and online machines
// whose sign-in cannot be checked.
export interface OwnSignIn {
  yes: string[];
  no: string[];
  ineligible: string[];
  checking: string[];
  unknown: string[];
  offline: string[];
}

// ownSignIn reads it from the machines' reports. Undefined while nothing is
// read, or when the service lists no machines.
export function ownSignIn(harness: string, machines: RunnerInfo[] | null | undefined): OwnSignIn | undefined {
  if (!machines) return undefined;
  const out: OwnSignIn = { yes: [], no: [], ineligible: [], checking: [], unknown: [], offline: [] };
  for (const r of machines) {
    if (r.role === 'connector') continue;
    const h = r.harnesses?.find((x) => x.name === harness);
    if (!r.online) {
      if (h?.found) out.offline.push(r.name);
      continue;
    }
    if (notReported(r, h)) {
      out.checking.push(r.name);
      continue;
    }
    if (!h || (!h.found && !h.login)) continue;
    const l = loginOf(h);
    if (l === 'yes') out.yes.push(r.name);
    else if (l === 'no') out.no.push(r.name);
    else if (l === 'ineligible') out.ineligible.push(r.name);
    else if (h.found) out.unknown.push(r.name);
  }
  return out;
}

// signInOf is the dot for agent, or undefined when nothing can say yet: the
// machines or the keys are not read (or the service keeps none), or the
// agent's access is none of subscription, openrouter or api.
export function signInOf(
  agent: SavedAgent,
  subs: SubscriptionList | null | undefined,
  machines?: RunnerInfo[] | null,
): SignIn | undefined {
  if (agent.access === 'subscription') {
    const own = ownSignIn(agent.harness, machines);
    if (!own) return undefined;
    const h = harnessName(agent.harness);
    if (own.yes.length > 0) return { ok: true, title: `${h} is signed in on ${own.yes.join(', ')}` };
    if (own.no.length > 0) return { ok: false, title: `${h} is not signed in on ${own.no.join(', ')}` };
    if (own.ineligible.length > 0) return { ok: false, title: `${h} on ${own.ineligible.join(', ')}: ${ineligibleWords(agent.harness)}` };
    if (own.checking.length > 0 || own.unknown.length > 0) return undefined;
    if (own.offline.length > 0) return { ok: false, title: `${h} has no online signed-in machine; ${own.offline.join(', ')} ${own.offline.length === 1 ? 'is' : 'are'} offline` };
    // No machine says either way: nothing to say.
    return undefined;
  }
  if (!subs) return undefined; // the one source; nothing to say until it is read
  if (agent.access === 'openrouter') {
    // A key set in Settings, or the environment variable the agent names.
    const inSettings = subs.api_keys?.openrouter?.set;
    const inEnv = agent.key_env ? subs.env_keys?.[agent.key_env] : undefined;
    if (inSettings || inEnv) return { ok: true, title: 'OpenRouter key is set' };
    return { ok: false, title: 'OpenRouter key is not set — open Settings to add it' };
  }
  if (agent.access === 'api') {
    // The vendor's key set in Settings, by the name it is stored under.
    const key = apiKeyLabel[agent.harness] ?? `${harnessName(agent.harness)}'s API key`;
    return subs.api_keys?.[apiKeyName[agent.harness]]?.set
      ? { ok: true, title: `${key} is set` }
      : { ok: false, title: `${key} is not set — open Settings to add it` };
  }
  return undefined;
}

// SignInDot is the dot itself, in the Machines page's dot style. With onOpen
// a click opens where to fix it: Machines for a plan, Settings → Keys for a
// key. It is a span with a button's role, as it sits inside an agent row that is itself a
// button.
export const SignInDot: React.FC<{ signIn: SignIn | undefined; onOpen?: () => void }> = ({ signIn, onOpen }) => {
  if (!signIn) return null;
  const cls = `rn-dot signin-dot${signIn.ok ? '' : ' pending'}${onOpen ? ' opens' : ''}`;
  if (!onOpen) return <span className={cls} data-signin={signIn.ok ? 'ok' : 'no'} title={signIn.title} aria-label={signIn.title} role="img" />;
  const open = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onOpen();
  };
  return (
    <span
      className={cls}
      data-signin={signIn.ok ? 'ok' : 'no'}
      title={signIn.title}
      aria-label={signIn.title}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') open(e);
      }}
    />
  );
};
