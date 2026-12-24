import { spreadsheetPreviewCopy } from './spreadsheet-archive';

// One preview per worker: document changes and timeouts can interrupt ZIP work.
globalThis.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
  let copy: Uint8Array | null;
  try {
    copy = spreadsheetPreviewCopy(data);
  } catch {
    // Corrupt, unsupported or oversized ZIPs still go through DSH's native validation.
    copy = null;
  }
  globalThis.postMessage(copy, { transfer: copy ? [copy.buffer] : [] });
};
