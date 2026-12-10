// A session's own agent (0.6.15, the framework's "a session row shows its own
// agent"). POST /api/v0/sessions takes the agent the chat was started with,
// and every session row names it: agent is its harness (shell for a command
// session), agent_id the saved agent.
//
// Every API name this uses is in SESSION_AGENT_API, so a rename is one edit
// here. Every other file reads a session's agent through sessionAgent().

export const SESSION_AGENT_API = {
  // POST /api/v0/sessions: the field that names the session's agent, and the
  // body's schema in the OpenAPI description.
  createField: 'agent',
  createSchema: 'SessionRequest',
  // A session row's fields: its agent's harness, and the saved agent.
  rowHarness: 'agent',
  rowAgentId: 'agent_id',
} as const;

// Whether the service takes the session's agent on POST /api/v0/sessions: its
// OpenAPI description lists the field. An older service refuses a field it
// does not know (400), so the cockpit sends it only when this says so.
export function takesSessionAgent(openapi: unknown): boolean {
  const schemas = (openapi as { components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> } })?.components?.schemas;
  return !!schemas?.[SESSION_AGENT_API.createSchema]?.properties?.[SESSION_AGENT_API.createField];
}

// The fields POST /api/v0/sessions gets for the agent: none when the service
// does not take it or there is no agent to name.
export function sessionAgentBody(agent: string | undefined): Record<string, string> {
  return agent ? { [SESSION_AGENT_API.createField]: agent } : {};
}

export interface SessionAgent {
  // The saved agent's id; '' when the session names none (a command session).
  id: string;
  // Its harness: shell for a command session; '' when unknown.
  harness: string;
}

// A turn as either shape the cockpit holds it in (Turn, or ApiTurn).
type TurnAgent = { agent?: string; agentId?: string; agent_id?: string };

// A session's own agent, read from its row.
//
// FALLBACK for an older service, whose row does not name the session's own
// agent: the saved agent it started on (first_agent_id, with first_agent), else
// the agent of its latest turn that is not a "!" line, with that turn's
// harness; shell when every turn was a "!" line (a command session). Its row
// never says shell: it passes over a turn with no model.
// Remove this branch once no older service is supported.
export function sessionAgent(row: object | undefined, turns?: readonly TurnAgent[]): SessionAgent {
  const r = (row ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
  const id = str(SESSION_AGENT_API.rowAgentId);
  const harness = str(SESSION_AGENT_API.rowHarness);
  if (id || harness === SHELL) return { id, harness };
  // Older service.
  let latest: TurnAgent | undefined;
  for (let i = (turns?.length ?? 0) - 1; i >= 0; i--) {
    const t = turns![i];
    if (t.agent === SHELL) continue;
    if (t.agentId || t.agent_id || t.agent) {
      latest = t;
      break;
    }
  }
  // The id and its harness always come from the same place.
  const first = str('first_agent_id');
  if (first) return { id: first, harness: str('first_agent') || harness };
  if (latest) return { id: latest.agentId || latest.agent_id || latest.agent || '', harness: latest.agent || harness };
  return { id: '', harness: harness || turns?.[turns.length - 1]?.agent || '' };
}

// The harness of the no-model agent that runs a command (data/tree.ts
// SHELL_HARNESS; kept here so this file imports nothing).
const SHELL = 'shell';
