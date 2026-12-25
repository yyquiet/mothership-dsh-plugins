// Trusted, test-only receiver. The renderer gets a fresh reply port, not a
// window message listener, a tool dispatcher, a fetch proxy or a view context.
const container = document.querySelector('main');
const fallback = document.querySelector('[role=status]');

function mount(scenario, initialCount) {
  const frame = document.createElement('iframe');
  frame.title = '待处理工单';
  frame.hidden = true;
  frame.sandbox = 'allow-scripts';
  frame.referrerPolicy = 'no-referrer';
  frame.src = `${RENDERER_URL}#${scenario}`;
  fallback.hidden = true;

  const { port1: receiver, port2: guest } = new MessageChannel();
  let serial = 0;
  let closed = false;
  let pending;

  function finish(result) {
    if (closed) return;
    if (result === 'rendered') {
      frame.hidden = false;
    } else {
      closed = true;
      receiver.close();
      guest.close();
      frame.remove();
      fallback.hidden = result === 'destroyed';
    }
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve(result);
      pending = undefined;
    }
  }

  // One outstanding command, one exact, bounded acknowledgement. Reject
  // unsolicited replies, replay, additional fields and transferred capabilities.
  receiver.onmessage = ({ data, ports }) => {
    if (!pending || ports.length || typeof data !== 'string' || data.length > 32) {
      finish('rejected');
    } else if (data === `failed:${serial}`) {
      finish('failed');
    } else if (data === `${pending.expected}:${serial}`) {
      finish(pending.expected);
    } else {
      finish('rejected');
    }
  };
  receiver.onmessageerror = () => finish('rejected');

  function request(operation, count) {
    if (closed || pending) return 'unavailable';
    if (!Number.isSafeInteger(count) || count < 0 || count > 9999) return 'invalid';
    const command = [operation, ++serial, count];
    return new Promise(resolve => {
      pending = {
        expected: operation === 'destroy' ? 'destroyed' : 'rendered', resolve,
        timer: setTimeout(() => finish('timeout'), operation === 'mount' ? 4000 : 1000),
      };
      if (operation !== 'mount') {
        receiver.postMessage(command);
        return;
      }
      frame.onload = () => {
        // An opaque origin requires '*'. Address only this frame, once, and
        // transfer no secrets. Never reconnect after a navigation.
        frame.onload = () => finish('navigation');
        frame.contentWindow.postMessage(command, '*', [guest]);
      };
      container.append(frame);
    });
  }

  return {
    ready: request('mount', initialCount),
    update: count => request('update', count),
    destroy: () => request('destroy', 0),
  };
}

window.mount = mount;
