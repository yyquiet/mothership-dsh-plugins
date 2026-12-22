import type { ComponentType, ReactNode } from 'react';

// Types only: no cross-bundle runtime import is needed.
export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
export type JSON = JSONValue;
export type Data = Record<string, JSONValue>;
export interface ContextIdentity {
  sessionId: string;
  workspaceId?: string;
  agentId?: string;
  workbenchId?: string;
  accountId?: string;
  customerId?: string;
}
export interface Source {
  kind: string;
  id: string;
  context: ContextIdentity;
  reference: JSONValue;
  writable?: boolean;
}
export interface Identity { accountId: string; customerId: string; sessionId?: string }
export interface Snapshot {
  data: Data;
  identity?: Identity;
  target?: string;
  version?: string | number;
  allowedActions?: string[];
  /** Unix epoch milliseconds. Required for writes, capped at 60s by engine. */
  expiresAt?: number;
}
export interface LoadRequest { source: Source; signal: AbortSignal; state: Data }
export interface Confirmation {
  source: Source;
  identity: Identity;
  target: string;
  version: string | number;
  actionId: string;
  fields: Data;
  idempotencyKey: string;
}
export interface ConfirmationRef {
  sourceId: string;
  identity: Identity;
  target: string;
  actionId: string;
  idempotencyKey: string;
}
export type ActionResult = { status: 'success' | 'rejected' | 'conflict' | 'unknown' | 'unauthorized'; message?: string };
export interface ActionDefinition {
  fields: string[];
  validate(fields: Data, snapshot: Snapshot): boolean;
  describe(confirmation: Readonly<Confirmation>, snapshot: Snapshot): { title: string; lines: string[] };
  submit(confirmation: Readonly<Confirmation>, signal: AbortSignal): Promise<ActionResult>;
  recover?(reference: Readonly<ConfirmationRef>, signal: AbortSignal): Promise<ActionResult>;
}
export type ConfigurationField =
  | { component: 'Text'; bind: string; label?: string }
  | { component: 'Select'; field: string; options: string; required?: boolean; label?: string }
  | { component: 'Input' | 'Textarea'; field: string; required?: boolean; label?: string };
export interface Configuration {
  schemaVersion: '1.0';
  view: string;
  renderer: string;
  source: string;
  fields: ConfigurationField[];
  actions: { action: string; label: string }[];
}
export type Status = 'idle' | 'loading' | 'ready' | 'error' | 'confirming' | 'submitting' | 'unknown' | 'success' | 'rejected' | 'conflict' | 'unauthorized';
export interface ViewProps {
  position?: 'inline' | 'sidebar' | 'fullscreen';
  /** Open a host surface only from this live view; collapse on success without taking focus back. */
  handoffToHost?(open: () => boolean | Promise<boolean>): Promise<boolean>;
  source: Source;
  snapshot: Snapshot | null;
  draft: Data;
  state: Data;
  status: Status;
  message: string;
  setField(name: string, value: JSONValue): void;
  setState(patch: Data): void;
  refresh(): void;
  requestAction(id: string): void;
  configuration?: Configuration;
}
export interface RendererAdapter {
  id: string;
  version: '1.0';
  component: ComponentType<ViewProps>;
  /** Optional additional validation for adapter-specific configuration. */
  validateConfiguration?(configuration: Configuration): boolean;
}
export interface ViewDefinition {
  packageId: string;
  viewId: string;
  contractVersion: '1.0';
  title: string;
  sourceKinds: string[];
  renderer: { id: string; version: '1.0' };
  validateSource(source: Source): boolean;
  load(request: LoadRequest): Promise<Snapshot>;
  validateSnapshot(snapshot: Snapshot): boolean;
  autoLoad?: boolean;
  /** Trusted package UI for sign-in, account actions and explicit retrieval. */
  accessPanel?: ComponentType<Pick<ViewProps, 'source' | 'status' | 'refresh'> & { authorized: boolean }>;
  /** Native views with a dedicated initial load/retry button. */
  ownLoadControl?: boolean;
  /** Native local presentation only, with no registered actions or business query chrome. */
  presentationOnly?: boolean;
  component?: ComponentType<ViewProps>;
  configuration?: Configuration;
  readablePaths?: string[];
  actions?: Record<string, ActionDefinition>;
}
export interface CardProps { source: Source; fallback?: ReactNode }
export interface ViewHandle {
  Card: ComponentType<CardProps>;
  dispose(): void;
  invalidate(preservePending?: boolean): void;
  release(source: Source): void;
}
export interface PresentedFile { seq: number; index: number; path: string }
export interface ToolResult {
  kind: 'tool-result'; callId: string; name: string; call: {name: string; argsRaw: string} | null;
  isError: boolean; seq: number; content: readonly unknown[]; meta?: unknown; parentCallId?: string;
}
export type ContentInput = { sessionId: string; cwd?: string } & (
  | { kind: 'deliverable'; file: PresentedFile; openFile(path: string): void; FileCard: ComponentType<{path: string; openFile(path: string): void}> }
  | { kind: 'tool'; toolName: string; callId: string; phase: 'result'; block: ToolResult; inspect?: () => void }
);
export interface ContentDefinition<T extends ContentInput = ContentInput> {
  id: string;
  kind: T['kind'];
  toolName?: string;
  match(input: T): boolean;
  component: ComponentType<T>;
  layout?: ComponentType<{ children: ReactNode }>;
}
export interface EngineAPI {
  readonly version: '2.0';
  readonly supportsAccessPanel?: boolean;
  registerContent<K extends ContentInput['kind']>(definition: ContentDefinition<Extract<ContentInput, {kind: K}>> & {kind: K}): (() => void) | null;
  registerView(definition: ViewDefinition): ViewHandle | null;
  registerRenderer(adapter: RendererAdapter): (() => void) | null;
}
