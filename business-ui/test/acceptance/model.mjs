import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readMessage } from './streams.mjs';

// Local model transport only. DSH owns the real tool execution, history and UI.
let failedOnce = false;
export const dashboardSkill = { catalog: false, systemGuidance: false, loaded: false };
export const suggestionsSkill = { catalog: false, systemGuidance: false, loaded: false };
export const developmentPrompt = '给班次日报交付文件开发一个可展开的业务卡片插件';
export let conversationCalls = 0;
export let submittedReply;
const suggest = (body, ...labels) => [body, '', '```suggested-replies', JSON.stringify(labels), '```'].join('\n');
export const model = createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
    return res.writeHead(404).end();
  }
  try {
    const body = await readMessage(req);
    if (body === undefined) return res.writeHead(413).end();
    const {messages, model, tools = [], stream, system} = body;
    // Resumed sessions can append system-prompt and catalog deltas after user input.
    const last = messages.findLast(({role, content}) => role !== 'system' && (!Array.isArray(content) ||
      content.some(block => block.type === 'text' || block.type === 'tool_result')))?.content;
    const prompt = typeof last === 'string' ? last : last?.filter(b => b.type === 'text').map(b => b.text).join(' ') || '';
    const names = tools.map(tool => tool.name);
    const use = (name, input) => ({type:'tool_use', id:`toolu_${randomUUID()}`, name, input});
    const text = value => ({type:'text', text:value});
    const content = [];
    // Exclude background requests such as session titles, which have no agent tools.
    if (names.length) conversationCalls++;
    const results = Array.isArray(last) && last.some(block => block.type === 'tool_result');
    const previous = results && messages.findLast(m => m.role === 'assistant')?.content.find(b => b.type === 'tool_use');
    if (names.includes('skill') && prompt.includes(developmentPrompt)) {
      // Simulate selection from the published catalog. DSH performs the actual loads.
      const catalog = messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content)).join('\n');
      const choice = catalog.match(/`([\w-]+)`: [^`\n]*?业务卡片插件[^`\n]*?优先加载/);
      if (choice) content.push(use('skill',{name:choice[1]}));
      else content.push(text('Development skill unavailable'));
    } else if (previous?.name === 'skill' && previous.input.name === 'business-ui-development') {
      const result = last.find(b => b.type === 'tool_result' && !b.is_error)?.content;
      const instructions = typeof result === 'string' ? result : result?.map(b => b.text).join('\n');
      const root = instructions?.match(/Base directory for this skill: ([^\r\n]+)/)?.[1];
      const template = instructions?.match(/`(skills\/business-ui-development\/template\/)`/)?.[1];
      if (root && template && names.includes('read')) {
        for (const path of ['docs/integration.md', 'src/contract.ts', template + 'package.json']) {
          content.push(use('read',{file_path:join(root,path)}));
        }
      } else content.push(text('Skill resources unavailable'));
    } else if (previous?.name === 'read') {
      const reads = last.filter(b => b.type === 'tool_result' && !b.is_error).map(b => JSON.stringify(b.content));
      if (reads.length === 3 && ['业务包接入指南','interface EngineAPI','@local/shift-report'].every(term => reads.some(s => s.includes(term)))) {
        content.push(text('已读取接入指南、类型和日报卡模板。'));
      } else content.push(text('Skill resource read failed'));
    } else if (!results && names.includes('present') && prompt.includes('交付班次日报')) {
      content.push(use('present',{files:[{path:'shift-report.csv'}]}));
    } else if (previous?.name === 'present' && previous.input.files[0]?.path === 'shift-report.csv') {
      content.push(text(last.some(b => b.is_error) ? '交付失败。' : suggest('本班日报已交付。', '对比上个班次')));
    } else if (names.length && prompt.includes('demo-suggestions')) {
      const instructions = JSON.stringify([system, ...messages.filter(m => m.role === 'system')]);
      suggestionsSkill.systemGuidance = /suggested-replies|对比昨日数据/.test(instructions);
      suggestionsSkill.catalog = messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('`suggested-replies`'));
      if (suggestionsSkill.catalog && names.includes('skill')) content.push(use('skill', {name:'suggested-replies'}));
      else content.push(text('Suggested replies skill unavailable'));
    } else if (results && last.some(block => {
      if (block.type !== 'tool_result' || block.is_error) return false;
      const skill = JSON.stringify(block.content);
      return skill.includes('suggested-replies') && skill.includes('对比昨日数据');
    })) {
      suggestionsSkill.loaded = true;
      content.push(text(suggest('今日共生产 1,260 件，发现 12 件异常，主要集中在晚班焊接工序。',
        '分析异常原因', '对比昨日数据', '按班次列出各工序的异常数量并生成整改建议')));
    } else if (names.length && prompt.includes('对比昨日数据')) {
      submittedReply = typeof last === 'string' ? [text(last)] : last.map(({type, text}) => ({type, text}));
      content.push(text(suggest('昨日有 10 件异常，今天增加了 2 件。', '对比两天的异常率')));
    } else if (names.length && prompt.trim() === 'history-125') {
      content.push(text(suggest('Local fixture complete.', '查看上一轮记录')));
    } else if (names.includes('subagent') && prompt.trim() === 'demo-split') {
      content.push(use('subagent',{description:'核对会话分屏', name:'reader', prompt:'child-reply'}));
    } else if (names.length && prompt.includes('child-reply')) {
      content.push(text(suggest('```openui\nroot = Form("独立的子会话正文", [Checkbox("子会话选择")])\n```', '继续核对子会话')));
    } else if (names.length && prompt.trim() === '继续核对子会话') {
      content.push(text('子会话核对完成。'));
    } else if (names.length && prompt.includes('demo-question')) {
      // A terminal fence on a settled step while the turn still awaits user input.
      content.push(use('ask_user_question',{questions:[{id:'scope',question:'选择核对范围',options:[{label:'仅本批次'},{label:'全部批次'}]}]}));
      content.push(text(suggest('请先选择范围。', '不应代替回答')));
    } else if (names.length && prompt.includes('demo-approval')) {
      // Exercise the host's reject path only. Never grant permissions, even in the test workspace.
      // This fence precedes a tool call and must remain ordinary Markdown.
      content.push(text(suggest('请核对操作。', '不能替代审批')));
      content.push(use('write',{file_path:'declined.txt',content:'test',sandbox_permissions:'danger-full-access',justification:'仅用于拒绝流程验证'}));
    } else if (prompt.includes('demo-greeting') && names.length) {
      content.push(text('你好！有什么可以帮你的吗？\n\n我可以帮你整理资料、分析数据，也可以一起核对今天的工作安排。'));
    } else if (prompt.includes('plain-markdown') && names.length) {
      content.push(text('## 日常答复\n\n**普通内容**与 `code`\n\n- 第一项\n- 第二项\n\n| 项目 | 结果 |\n|---|---|\n| 交付 | 正常 |\n\n> 核对完成。'));
    } else if (prompt.includes('stream-stop') && names.length) {
      content.push(text('中途停止测试。\n\n' + '这是保留在会话里的流式正文。'.repeat(200)));
    } else if (names.includes('present') && prompt.includes('demo-files')) {
      for (const path of ['summary.xlsx', 'report.txt']) content.push(use('present', {files:[{path}]}));
    } else if (results && messages.findLast(m => m.role === 'assistant')?.content.some(
      block => block.type === 'tool_use' && block.name === 'present')) {
      content.push(text(suggest(['已整理交付明细。', '', '| 状态 | 件数 |', '|---|---|', '| 已完成 | 12 |', '| 待复核 | 3 |', '',
        '```openui', 'root = Metric("交付总数", 15, "neutral")', '```'].join('\n'), '查看待复核记录')));
    } else if (names.length && (prompt.includes('demo-dashboard') || prompt.includes('按班次和异常联动筛选'))) {
      const instructions = JSON.stringify([system, ...messages.filter(m => m.role === 'system')]);
      dashboardSkill.systemGuidance = /FilterTable\(|ui:business-ui|Business UI: Prefer/.test(instructions);
      dashboardSkill.catalog = messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('`openui-views`'));
      if (dashboardSkill.catalog && names.includes('skill')) content.push(use('skill', {name:'openui-views'}));
      else content.push(text('OpenUI skill unavailable'));
    } else if (Array.isArray(last) && last.some(b => b.type === 'tool_result' && JSON.stringify(b.content).includes('FilterTable('))) {
      dashboardSkill.loaded = true;
      content.push(text(['## 生产日报', '- 车间：一车间', '- 批次：`A17`', '',
        '```openui', 'root = Card("班次分析", [Metric("检验数", 1260, "neutral"), Status("需要复核", "warning"), details, trend, byShift])',
        'details = FilterTable("工序明细", ["工序", "班次", "状态", "件数"], [["冲压","早班","正常",16],["焊接","晚班","异常",12],["组装","晚班","正常",8]], "班次", "状态", "异常", "工序", "件数")',
        'trend = LineChart("五日异常", ["一","二","三","四","五"], [5,7,4,6,3])',
        'byShift = BarChart("班次产量", ["早班","晚班"], [16,20], "horizontal")', '```'].join('\n')));
    } else if (prompt.includes('demo-upload') && names.length) {
      content.push(text([
        '| 工单 | 状态 |', '|---|---|', '| https://example.org/abc | ~~作废~~ |', '',
        '| 计划人数 | 目录 |', '|---|---|', '| 3~5 人，6~8 人 | /home/team@example.org/files |',
      ].join('\n')));
    } else if (prompt.includes('demo-nested') && names.length) {
      content.push(text(['[前文][ref]', '', '10. 步骤', '    ```openui', '    root = Text("嵌套卡片")',
        '    ```', '    **继续操作**', '', '> [ref]: https://example.org/ref', '', '[后文][ref] 备注[^a]', '',
        '[^a]: 补充说明', '', '    ```openui', '    root = Text("脚注卡片")', '    ```'].join('\n')));
    } else if (prompt.includes('demo-dense') && names.length) {
      const counts = Array.from({length:40}, (_, i) => i + 1);
      const categories = counts.map(i => 'D' + i);
      const rows = [counts, counts.map(i => i + 4)];
      content.push(text(['```openui',
        `root = MultiLineChart("密集折线", ${JSON.stringify(categories)}, ["甲","乙"], ${JSON.stringify(rows)})`,
        '```'].join('\n')));
    } else if (prompt.includes('demo-charts') && names.length) {
      const categories = Array.from({length:80}, (_, i) => String(i + 1));
      const counts = categories.map(Number);
      content.push(text(['```openui', 'root = Card("图表核对", [pie, ring, lines, columns, stack, area])',
        'pie = PieChart("来源", ["自然","投放"], [70,30])',
        'ring = DonutChart("渠道", ["自然","投放"], [70,30])',
        'lines = MultiLineChart("累计", ["一月","二月"], ["华东","华南","华北"], [[1000000,1000001],[1000020,1000010],[1000002,1000003]])',
        `columns = ColumnChart("各站产量", ${JSON.stringify(categories)}, ${JSON.stringify(counts)})`,
        `stack = StackedBarChart("各站合计", ${JSON.stringify(categories)}, ["早班"], [${JSON.stringify(counts)}])`,
        'area = AreaChart("月度", ["一月","二月","三月"], [12,20,15])', '```'].join('\n')));
    } else if (prompt.includes('demo-ui') && names.length) {
      content.push(text('First\n\n```openui\nroot = Form("Isolated card", [Checkbox("Local toggle")])\n```\n\nSecond\n\n```openui\nroot = Form("Isolated card", [Checkbox("Local toggle")])\n```'));
    } else content.push(text('Local fixture complete.'));
    const message = {type:'message',model,id:`msg_${randomUUID()}`,role:'assistant',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:8,output_tokens:1}};
    const stop_reason = content.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn';
    if (!stream) return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...message,content,stop_reason}));
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const emit = (type, payload = {}) => res.write(`event: ${type}\ndata: ${JSON.stringify({type,...payload})}\n\n`);
    emit('message_start',{message});
    if (names.length && prompt.includes('demo-retry') && !failedOnce) {
      failedOnce = true;
      return res.end(); // Host classifies a missing message_stop as manually continuable STREAM_CLOSED.
    }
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
