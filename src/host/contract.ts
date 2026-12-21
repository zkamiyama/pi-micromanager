/** Operations supplied by the local Studio host. */
import type { HostRequest, HostResult } from "../security/host-execution.js";
import type { PiEventConnection } from "../runtime/session-bridge.js";

export type JsonValue = string | number | boolean | null | JsonObject | readonly JsonValue[];
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export interface WorkspaceSelection {
  readonly projectId: string;
  readonly workspaceId: string;
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly path: string;
}

export interface Workspace {
  readonly id: string;
  readonly projectId: string;
  readonly path: string;
  readonly isMain: boolean;
  readonly provider?: { readonly metadata?: JsonObject };
}

export interface WorkspaceAuthority {
  readonly project: Project;
  readonly workspace: Workspace;
}

export interface WorkspaceResolver {
  readonly resolve: (selection: WorkspaceSelection) => Promise<WorkspaceAuthority>;
}

export interface HostSessions {
  readonly create: (selection: WorkspaceSelection) => Promise<{ readonly sessionId: string }>;
}

export interface HostSessionEvents {
  readonly connect: (selection: WorkspaceSelection & { readonly sessionId: string }) => Promise<PiEventConnection>;
}

type Log = (message: string, details?: JsonObject) => void;

export interface HostContext {
  readonly packageRoot: string;
  readonly dataDirectory: string;
  readonly settings: JsonObject;
  readonly logger: { readonly warn: Log; readonly error: Log };
  readonly execFile: (request: HostRequest) => Promise<HostResult>;
  readonly lifetimeSignal: AbortSignal;
}

export interface ControlRequest extends WorkspaceAuthority {
  readonly operation: string;
  readonly input: JsonValue;
  readonly signal: AbortSignal;
}

export interface ControlPlane {
  request(context: ControlRequest): Promise<JsonValue>;
  watchActivity(context: WorkspaceAuthority & {
    readonly signal: AbortSignal;
    readonly send: (frame: JsonValue) => void;
  }): () => void;
  dispose(): Promise<void>;
}
