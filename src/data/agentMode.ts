// An agent's mode (0.6.15, DESIGN_authority item 2): Direct, Copy or Sandbox,
// saved on the agent. A turn is refused (409) when its session's workspace
// gives more room than the agent's mode allows.
//
// Every API name this uses is in AGENT_MODE_API, so a rename is one edit
// here. Every other file reads an agent's mode through the functions below.
import { SavedAgent, WorkspaceMode } from '../types';

export const AGENT_MODE_API = {
  // POST /api/v0/agents and PUT /api/v0/agents/{id}: the field, and the
  // body's schema in the OpenAPI description.
  field: 'mode',
  schema: 'AgentRequest',
  // The status a turn start is refused with when the session's mode gives
  // more room than its agent's.
  refused: 409,
} as const;

// A new agent's mode.
export const DEFAULT_AGENT_MODE: WorkspaceMode = 'copy';

// Whether the service keeps an agent's mode: its OpenAPI description lists
// the field. An older service refuses a field it does not know (400), so the
// dialog shows and sends the mode only when this says so.
export function takesAgentMode(openapi: unknown): boolean {
  const schemas = (openapi as { components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> } })?.components?.schemas;
  return !!schemas?.[AGENT_MODE_API.schema]?.properties?.[AGENT_MODE_API.field];
}

// The mode a saved agent names, if it names one.
export function agentMode(a: SavedAgent | undefined): WorkspaceMode | undefined {
  const m = (a as Record<string, unknown> | undefined)?.[AGENT_MODE_API.field];
  return m === 'direct' || m === 'copy' || m === 'sandbox' ? m : undefined;
}

// How much room each mode gives: Direct the most, Sandbox the least.
const ROOM: Record<WorkspaceMode, number> = { direct: 2, copy: 1, sandbox: 0 };

// Whether a refused send is the mode refusal: 409, and the session's mode
// gives more room than its agent's. The API's error carries no code, so the
// cockpit reads it from what it already knows. Any other refusal is not.
export function modeRefused(err: unknown, sessionMode: WorkspaceMode, agent: SavedAgent | undefined): boolean {
  const own = agentMode(agent);
  return (err as { status?: number })?.status === AGENT_MODE_API.refused && !!own && ROOM[sessionMode] > ROOM[own];
}
