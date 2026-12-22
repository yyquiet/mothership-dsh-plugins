export const TOOL_NAME = 'ticket_reference';
export const TOOL_HINT = 'Public ticket reference only. Open the ticket card and sign in to query authorized details; no existence or permission is implied.';
export const isTicketId = (value) => typeof value === 'string' && /^TKT-[0-9]{4,12}$/.test(value);

export function publicReference(args) {
  if (!args || Object.keys(args).length !== 1 || !isTicketId(args.ticketId)) {
    throw new Error('Use a public ticket number, e.g. TKT-1001.');
  }
  return { ticketId: args.ticketId, kind: 'ticket.reference', schemaVersion: '1.0' };
}

export function readReference(props) {
  if (props.kind !== 'tool' || props.toolName !== TOOL_NAME || props.phase !== 'result') return null;
  const b = props.block;
  if (b?.kind !== 'tool-result' || b.isError !== false || b.name !== TOOL_NAME || b.callId !== props.callId || b.call?.name !== TOOL_NAME || typeof b.call.argsRaw !== 'string' || b.call.argsRaw.length > 256) return null;
  try {
    const ref = publicReference(JSON.parse(b.call.argsRaw));
    const meta = b.meta;
    if (!meta || Object.keys(meta).length !== 3 || meta.kind !== ref.kind || meta.schemaVersion !== ref.schemaVersion || meta.ticketId !== ref.ticketId) return null;
    return ref;
  } catch { return null; }
}
