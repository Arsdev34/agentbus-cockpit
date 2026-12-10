import { RunnerInfo, SavedAgent, SubscriptionList } from '../types';
import { ownSignIn, signInOf } from '../components/SignInDot';

// The first run's one next step: add an agent, sign it in, start a session.
// An agent on a plan signs in with its tool's own sign-in on a machine; one
// on a key needs the key set. The step waits for what it reads (the keys,
// and the machines for an agent on a plan) rather than flip from start to
// sign in.

export type NextStep =
  | { kind: 'add-agent' }
  | { kind: 'sign-in'; agent: SavedAgent }
  | { kind: 'machine-offline'; agent: SavedAgent; machines: string[] }
  | { kind: 'start'; agent?: SavedAgent };

export function nextStep(
  agents: SavedAgent[] | undefined,
  subs: SubscriptionList | null | undefined,
  sessionCount: number,
  machines?: RunnerInfo[] | null,
): NextStep | null {
  if (sessionCount > 0 || agents === undefined) return null;
  if (agents.length === 0) return { kind: 'add-agent' };
  if (subs === undefined) return null;
  if (machines === undefined && agents.some((a) => a.access === 'subscription')) return null;
  const ready = agents.find((a) => signInOf(a, subs, machines)?.ok !== false);
  if (ready) return { kind: 'start', agent: ready };
  if (agents[0].access === 'subscription') {
    const own = ownSignIn(agents[0].harness, machines);
    if (own && own.no.length === 0 && own.ineligible.length === 0 && own.checking.length === 0 && own.unknown.length === 0 && own.offline.length > 0)
      return { kind: 'machine-offline', agent: agents[0], machines: own.offline };
  }
  return { kind: 'sign-in', agent: agents[0] };
}
