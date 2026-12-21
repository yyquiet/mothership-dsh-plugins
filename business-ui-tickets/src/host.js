import { defineTool } from '@deepseek-ai/dsh-tools';
import { TOOL_NAME, TOOL_HINT, publicReference } from './reference.js';

export const name = 'business-ui-tickets';
export const inject = ['tools'];
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: TOOL_NAME,
    description: 'Create a ticket card for a public ticket number (e.g. TKT-1001). Returns only a public reference, never details. Users must sign in and query in the card themselves. Never send a sensitive locator or credentials.',
    parameters: { ticketId: { type: 'string', required: true, description: 'Public ticket number only (TKT- followed by 4–12 digits).' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        ticketId: { type: 'string', required: true },
        kind: { type: 'string', required: true, enum: ['ticket.reference'] },
        schemaVersion: { type: 'string', required: true, enum: ['1.0'] },
      } },
      render: (_args, ref) => [{ type: 'text', text: `${ref.ticketId}: ${TOOL_HINT}` }],
      presentationMeta: (_args, ref) => ref,
    },
    async execute(args) { return publicReference(args); },
  }));
}
