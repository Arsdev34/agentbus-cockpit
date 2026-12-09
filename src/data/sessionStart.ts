// How a new session is opened (0.6.15, his call 2026-12-09 05:45: "mode and
// workspace, with no point of drift"). The person picks the agent only; the
// service picks the workspace from the agent's mode: a copy for a Copy or
// Sandbox agent, the folder itself for a Direct one. So POST /api/v0/sessions
// gets the agent and the folder, and no workspace.
//
// The new route takes one folder. So a session in several folders, and any
// session on an older service, names the workspace: POST /api/v0/workspaces
// first, with the agent's mode, then the session in it. Which of the two
// calls is made is decided here only (startsWithoutWorkspace), from the
// service's OpenAPI description and the folders.
//
// Every API name this uses is in SESSION_START_API, so a rename is one edit.
import { RunRequest } from '../types';
import { sessionAgentBody } from './sessionAgent';

export const SESSION_START_API = {
  // The body's schema in the OpenAPI description, and the field whose
  // presence says the service opens the workspace itself.
  schema: 'SessionRequest',
  field: 'folder',
  // The folder fields: one folder, typed or listed, and its machine. The
  // route has no field for several folders.
  folder: 'folder',
  folderRef: 'folder_ref',
  machine: 'machine',
} as const;

// Whether POST /api/v0/sessions takes the folder and picks the workspace.
export function opensOwnWorkspace(openapi: unknown): boolean {
  const schemas = (openapi as { components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> } })?.components?.schemas;
  return !!schemas?.[SESSION_START_API.schema]?.properties?.[SESSION_START_API.field];
}

// Whether a new session is made with no workspace named: the service picks
// it, and the session has one folder. Otherwise the workspace is made first.
export function startsWithoutWorkspace(serviceOpens: boolean, req: Pick<RunRequest, 'folders'>): boolean {
  return serviceOpens && !(req.folders && req.folders.length > 1);
}

// The body of POST /api/v0/sessions on a service that picks the workspace:
// the session's agent and its one folder (typed, or listed), with no
// workspace and no mode. The title and key are added by the caller.
export function sessionStartBody(req: Omit<RunRequest, 'prompt'>): Record<string, unknown> {
  const body: Record<string, unknown> = { ...sessionAgentBody(req.sessionAgent ?? req.agent) };
  if (req.folder_ref) body[SESSION_START_API.folderRef] = req.folder_ref;
  else if (req.folder) body[SESSION_START_API.folder] = req.folder;
  if (req.machine) body[SESSION_START_API.machine] = req.machine;
  return body;
}

