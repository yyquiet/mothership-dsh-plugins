import type { ComponentProps, ComponentType, KeyboardEventHandler, ReactElement, ReactNode } from 'react';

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
export interface SelectProps {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  onValueChange(value: string): void;
}
export interface DataTableProps {
  title?: string;
  columns: string[];
  rows: JSONValue[][];
  compactLayout?: 'auto' | 'table' | 'list';
  path: string;
  state: Data;
  setState(patch: Data): void;
  position?: 'inline' | 'sidebar' | 'fullscreen';
  disabled?: boolean;
}
export interface SheetProps {
  label: string;
  onClose(): void;
  children: ReactNode;
}
export interface BusinessControls {
  readonly version: '1.0';
  Button: ComponentType<ComponentProps<'button'>>;
  Input: ComponentType<ComponentProps<'input'>>;
  Label: ComponentType<ComponentProps<'label'>>;
  Textarea: ComponentType<ComponentProps<'textarea'>>;
  Select: ComponentType<SelectProps>;
  Checkbox: ComponentType<{ checked: boolean; onCheckedChange(value: boolean): void; disabled?: boolean; className?: string; children: ReactNode }>;
  Popover: ComponentType<{ trigger: ReactElement; label: string; children: ReactNode; presentation?: 'auto' | 'hint' | 'panel' }>;
  BottomSheet?: ComponentType<SheetProps>;
  DataTable?: ComponentType<DataTableProps>;
  Collapsible: ComponentType<{ trigger: ReactNode; className?: string; children: ReactNode }>;
  Dialog: ComponentType<{ label: string; className?: string; onClose(): void; closeOnBackdrop?: boolean; presentation?: 'auto' | 'confirm' | 'form';
    onKeyDown?: KeyboardEventHandler<HTMLDialogElement>; children: ReactNode }>;
}
/** Trusted OpenUI layout for leading, resolved Text bindings. Inputs and actions stay engine-owned. */
export type FieldLayout = ComponentType<{ values: Readonly<Record<string, string>>; readOnly: boolean; children: ReactNode }>;
export interface ViewProps {
  controls?: BusinessControls;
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
  /** Registered input scope; the configuration cannot expand it. */
  actionFields?(id: string): readonly string[];
  configuration?: Configuration;
  fieldLayout?: FieldLayout;
}
export interface RendererAdapter {
  id: string;
  version: '1.0';
  component: ComponentType<ViewProps>;
  /** Optional additional validation for adapter-specific configuration. */
  validateConfiguration?(configuration: Configuration): boolean;
}
/** Stable, non-secret isolation IDs supplied by the installed shell. */
export interface ModuleScope { workbench: string; installation: string; tenant: string; account: string }
export interface ModuleUpdates {
  appId: string;
  channel: string;
  shell: string;
  manifest: string;
  publicKey: string;
  capabilities: string[];
  /** Return null on logout/revocation. Notify synchronously when the scope changes. */
  scope(): ModuleScope | null;
  subscribe(listener: () => void): () => void;
  intervalMs?: number;
  fetch?(url: string, init: RequestInit): Promise<Response>;
  /** Native module resources select only these locally installed, trusted parts. */
  parts?: Record<string, ComponentType<ViewProps>>;
}
export interface ModuleStatus {
  shell: string;
  version: string | null;
  revision: number;
  state: 'bundled' | 'active' | 'paused' | 'excluded' | 'incompatible' | 'unavailable' | 'rejected' | 'revoked' | 'rollback';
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
  accessPanel?: ComponentType<Pick<ViewProps, 'source' | 'status' | 'refresh' | 'controls'> & { authorized: boolean }>;
  /** Native views with a dedicated initial load/retry button. */
  ownLoadControl?: boolean;
  /** Native local presentation only, with no registered actions or business query chrome. */
  presentationOnly?: boolean;
  component?: ComponentType<ViewProps>;
  configuration?: Configuration;
  fieldLayout?: FieldLayout;
  readablePaths?: string[];
  actions?: Record<string, ActionDefinition>;
  updates?: ModuleUpdates;
}
export interface CardProps { source: Source; fallback?: ReactNode; fresh?: boolean }
export interface ViewHandle {
  moduleStatus?(): ModuleStatus;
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
/** fresh is set only for live results, never for replayed history. Forward it to Card. */
export type ContentInput = { sessionId: string; cwd?: string; fresh?: boolean } & (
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
  readonly controls?: BusinessControls;
  readonly version: '2.0';
  readonly supportsAccessPanel?: boolean;
  readonly supportsModuleUpdates?: boolean;
  registerContent<K extends ContentInput['kind']>(definition: ContentDefinition<Extract<ContentInput, {kind: K}>> & {kind: K}): (() => void) | null;
  registerView(definition: ViewDefinition): ViewHandle | null;
  registerRenderer(adapter: RendererAdapter): (() => void) | null;
}
