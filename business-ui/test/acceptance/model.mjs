import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';

// Local model transport only. DSH owns the real tool execution, history and UI.
export const model = createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
    return res.writeHead(404).end();
  }
  try {
    let raw = '';
    for await (const part of req) {
      if (raw.length + part.length > 2_000_000) return res.writeHead(413).end();
      raw += part;
    }
    const {messages, model, tools = [], stream} = JSON.parse(raw);
    // Resumed sessions can append tool catalog deltas after the user message.
    const last = messages.findLast(({content}) => !Array.isArray(content) ||
      content.some(block => block.type === 'text' || block.type === 'tool_result'))?.content;
    const prompt = typeof last === 'string' ? last : last?.filter(b => b.type === 'text').map(b => b.text).join(' ') || '';
    const names = tools.map(tool => tool.name);
    const use = (name, input) => ({type:'tool_use', id:`toolu_${randomUUID()}`, name, input});
    const text = value => ({type:'text', text:value});
    const content = [];
    if (names.includes('ticket_reference') && prompt.includes('demo-ticket')) {
      content.push(use('ticket_reference', {ticketId:'TKT-1001'}));
    } else if (names.includes('present') && prompt.includes('demo-files')) {
      content.push(use('present', {files:[{path:'work-steps.xlsx'}, {path:'work-steps2.xlsx'}]}));
    } else if (prompt.includes('demo-ui') && names.length) {
      content.push(text('First\n\n```openui\nroot = Form("Isolated card", [Checkbox("Local toggle")])\n```\n\nSecond\n\n```openui\nroot = Form("Isolated card", [Checkbox("Local toggle")])\n```'));
    } else content.push(text('Local fixture complete.'));
    const message = {type:'message',model,id:`msg_${randomUUID()}`,role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:8,output_tokens:1}};
    const stop_reason = content[0].type === 'tool_use' ? 'tool_use' : 'end_turn';
    if (!stream) return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...message,content,stop_reason}));
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const emit = (type, payload = {}) => res.write(`event: ${type}\ndata: ${JSON.stringify({type,...payload})}\n\n`);
    emit('message_start',{message});
    for (const [index, block] of content.entries()) {
      const isText = block.type === 'text';
      emit('content_block_start',{index, content_block:isText ? text('') : {...block, input:{}}});
      if (isText) {
        for (const chunk of block.text.match(/[\s\S]{1,60}/g)) {
          emit('content_block_delta',{index,delta:{type:'text_delta',text:chunk}});
          if (block.text.length > 60) await delay(130);
        }
      } else emit('content_block_delta',{index,delta:{type:'input_json_delta',partial_json:JSON.stringify(block.input)}});
      emit('content_block_stop',{index});
    }
    emit('message_delta',{delta:{stop_reason,stop_sequence:null},usage:{output_tokens:12}});
    emit('message_stop');
    res.end();
  } catch { res.writeHead(400).end(); }
});
