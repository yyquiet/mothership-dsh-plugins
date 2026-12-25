// Local synthetic renderer, bundled with its own React. Scenarios below exercise
// the receiver from *inside* the untrusted realm, not by calling its validators.
import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';

const scenario = location.hash.slice(1);
let port;
let serial = 0;
let destroying = false;

function reply(status) {
  port.postMessage(`${status}:${serial}`);
}

function TicketCount({ count, revision }) {
  useLayoutEffect(() => () => {
    if (destroying) reply('destroyed');
  }, []);
  useLayoutEffect(() => reply('rendered'), [revision]);
  if (scenario === 'crash' || (scenario === 'update-crash' && revision > 1)) {
    throw new Error('synthetic private error');
  }
  return <dl><dt>待处理工单</dt><dd>{count} 件</dd></dl>;
}

const root = createRoot(document.querySelector('main'), {
  onUncaughtError: () => reply('failed'),
});

function receive(command) {
  if (!Array.isArray(command) || command.length !== 3) return;
  const [op, revision, count] = command;
  if (revision !== serial + 1 || !Number.isSafeInteger(count) || count < 0 || count > 9999) return;
  if (serial === 0 ? op !== 'mount' : op !== 'update' && op !== 'destroy') return;
  serial = revision;
  if (op === 'destroy') {
    destroying = true;
    root.unmount();
    return;
  }
  if (op === 'update') {
    switch (scenario) {
      case 'tool': return port.postMessage({ tool: 'closeTicket', id: 17 });
      case 'extra': return port.postMessage(`rendered:${serial}:closeTicket`);
      case 'oversized': return port.postMessage('x'.repeat(4096));
      case 'transfer': return port.postMessage(`rendered:${serial}`, [new MessageChannel().port1]);
      case 'replay': return port.postMessage(`rendered:${serial - 1}`);
      case 'wrong-phase': return reply('destroyed');
      case 'ambient': return parent.postMessage(`rendered:${serial}`, WORKBENCH_ORIGIN);
    }
  }
  root.render(<TicketCount count={count} revision={revision} />);
}

function connect(event) {
  if (event.source !== parent || event.origin !== WORKBENCH_ORIGIN || event.ports.length !== 1) return;
  removeEventListener('message', connect);
  port = event.ports[0];
  port.onmessage = ({ data, ports }) => { if (!ports.length) receive(data); };
  receive(event.data);
}
addEventListener('message', connect);
