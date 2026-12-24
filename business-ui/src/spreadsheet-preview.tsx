import React from 'react';

declare const __BUI_SPREADSHEET_WORKER__: string;
const SLOT = 'sidebar.right.tab.document';
const EXCEL = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/excel';
const maxSourceBytes = 16 * 1024 * 1024;

type Dispose = () => void;
type ExcelProps = {
  resourceAddress: string;
  content: { kind: 'bytes'; data: Uint8Array } | { kind: 'text' | 'renderer' };
  limits: { maxBytes: number; timeoutMs: number };
  t(key: 'loading'): string;
};
type ExcelEntry = {
  options: { key?: string; priority?: number };
  component: React.ComponentType<ExcelProps>;
  locale?: string;
  inject?: (sessionId: string) => Record<string, unknown>;
};
interface Slots {
  entries?(name: string): readonly ExcelEntry[];
  entriesOfSlot?(name: string): readonly ExcelEntry[];
  subscribe?(name: string, listener: () => void): Dispose;
  inject(name: string, effect: () => Dispose): Dispose;
  register(options: { name: string; key: string; priority: number; locale?: string; inject?: ExcelEntry['inject'] }, component: ExcelEntry['component']): Dispose;
}

function prepare(bytes: Uint8Array, timeoutMs: number, done: (copy: Uint8Array | null) => void): Dispose {
  let url: string | undefined;
  let worker: Worker | undefined;
  let timer: number | undefined;
  const cancel = () => {
    clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
    if (url) URL.revokeObjectURL(url);
    url = undefined;
  };
  const finish = (copy: Uint8Array | null) => {
    if (!worker) return;
    cancel();
    done(copy);
  };
  try {
    url = URL.createObjectURL(new Blob([__BUI_SPREADSHEET_WORKER__], { type: 'text/javascript' }));
    worker = new Worker(url, { name: 'business-ui-xlsx' });
    worker.onmessage = event => finish(event.data);
    worker.onerror = worker.onmessageerror = () => finish(null);
    timer = window.setTimeout(() => finish(null), Math.min(timeoutMs, 3000));
    // Do not transfer the host's retained buffer: reload and download still use it.
    worker.postMessage(bytes);
  } catch {
    // Blob workers may be disabled by the browser or the deployment's CSP.
    cancel();
    done(null);
  }
  return cancel;
}

function wrapExcel(Native: ExcelEntry['component']) {
  return function SpreadsheetPreview(props: ExcelProps) {
    const { resourceAddress, content, limits } = props;
    const bytes = content.kind === 'bytes' && /\.xlsx(?:[?#]|$)/i.test(resourceAddress)
      && content.data.length <= Math.min(maxSourceBytes, limits.maxBytes)
      && content.data[0] === 0x50 && content.data[1] === 0x4b ? content.data : undefined;
    const [result, setResult] = React.useState<{ source: Uint8Array; copy: Uint8Array | null }>();
    React.useEffect(() => {
      if (!bytes) return;
      return prepare(bytes, limits.timeoutMs, copy => setResult({ source: bytes, copy }));
    }, [bytes, limits.timeoutMs]);
    if (!bytes) return <Native {...props}/>;
    if (result?.source !== bytes) return <p role="status">{props.t('loading')}</p>;
    const data = result.copy;
    return data && data.length <= limits.maxBytes ? <Native {...props} content={{ kind: 'bytes', data }}/> : <Native {...props}/>;
  };
}

/** Keep the native viewer, its locale, parser limits and toolbar. No extra preview definition. */
export function installSpreadsheetPreview(slots: Slots): Dispose {
  if (!slots.entries || !slots.subscribe) return () => {};
  return slots.inject(SLOT, () => {
    let current: ExcelEntry | undefined;
    let wrapper: ExcelEntry['component'] | undefined;
    let dispose: Dispose | undefined;
    const update = () => {
      const entries = slots.entries!(SLOT);
      const winners = slots.entriesOfSlot?.(SLOT) ?? entries;
      const overridden = winners.some(({ options, component }) => options.key === EXCEL &&
        (options.priority ?? 0) < 0 && component !== wrapper);
      const native = overridden ? undefined : entries.find(({ options, inject, locale }) =>
        options.key === EXCEL && (options.priority ?? 0) === 0 && inject && locale === 'sidebarExcel');
      if (native === current) return;
      // Both removal and registration can synchronously notify this subscriber.
      current = native;
      dispose?.();
      dispose = undefined;
      wrapper = undefined;
      if (!native) return;
      wrapper = wrapExcel(native.component);
      dispose = slots.register({ name: SLOT, key: EXCEL, priority: -1, locale: native.locale, inject: native.inject }, wrapper);
    };
    const unsubscribe = slots.subscribe!(SLOT, update);
    update();
    return () => { unsubscribe(); dispose?.(); };
  });
}
