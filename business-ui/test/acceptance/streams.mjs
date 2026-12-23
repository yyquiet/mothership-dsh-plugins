import { createInterface } from 'node:readline';

// Keep the transport limit in bytes and decode only complete UTF-8 sequences.
export async function readMessage(stream) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > 2_000_000) return undefined;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
}

export function workbenchUrl(child, app) {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const timeout = setTimeout(() => fail(Error('DSH did not start')), 30000);
    const exit = code => fail(Error(`DSH exited: ${code}`));
    function cleanup() {
      clearTimeout(timeout);
      child.off('exit', exit);
      child.off('error', fail);
      lines.close();
      child.stdout.resume(); // Drain subsequent logs without buffering them.
    }
    function fail(error) { cleanup(); reject(error); }
    child.once('exit', exit);
    child.once('error', fail);
    lines.on('line', line => {
      const url = line.match(/dsh web: (https:\/\/workbench\.bui\.test:\d+\S*)/)?.[1];
      if (url && URL.canParse(url) && new URL(url).origin === app) {
        cleanup();
        resolve(url);
      }
    });
  });
}
