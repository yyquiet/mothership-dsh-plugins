import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const name = 'business-ui';
export const inject = ['skills'];

// Reuse upstream presentation guidance, but keep all renderer-specific rules
// (including the catalog description) local to this plugin.
function section(text, from, until) {
  const start = text.indexOf(from);
  const end = text.indexOf(until, start);
  if (start < 0 || end < 0) throw Error(`Missing OpenUI section: ${from}`);
  return text.slice(start, end).trim();
}

export function apply(ctx) {
  const upstream = readFileSync(new URL('./skills/openui-views/SKILL.md', import.meta.url), 'utf8');
  const reference = readFileSync(new URL('./docs/openui.md', import.meta.url), 'utf8');
  ctx.skills.register({
    name: 'business-ui-development', source: 'bundled',
    description: '开发、修改或排查工作台业务卡片插件时，默认优先加载本技能，再选方案或写代码。包括给工具结果或交付文件做可复用交互界面、开发工单管理插件、给审批卡加操作、接入业务查询表单或看板，无需点名 Business UI。仅查询或办理业务、在当前回答临时画图、开发独立网站时不适用。',
    resourceBase: { kind: 'directory', path: fileURLToPath(new URL('.', import.meta.url)) },
    content: readFileSync(new URL('./skills/business-ui-development/SKILL.md', import.meta.url), 'utf8'),
  });
  ctx.skills.register({
    name: 'suggested-replies', source: 'bundled',
    description: '回答后有具体的后续追问可供用户点选时，按需读取此技能来推荐下一句话。没有合适的下一步时省略。',
    content: readFileSync(new URL('./skills/suggested-replies/SKILL.md', import.meta.url), 'utf8'),
  });
  ctx.skills.register({
    name: 'openui-views', source: 'bundled',
    description: '在当前回答中生成交互图表、数据看板、图表联动筛选和可排序明细时使用。输出 `openui` 围栏前先读取此技能。开发可复用业务卡片插件时优先用 business-ui-development。',
    content: [
      section(upstream, '# OpenUI views', 'Never use an `openui` fence in a Slack reply.'),
      section(upstream, '## Decide first', '- A static diagram'),
      section(upstream, 'Write the conclusion in prose', 'Keep explanation in prose'),
      section(upstream, '## Design', ' or use `EmptyState`') + '.',
      section(upstream, '- **Name what is measured.**', '- **Copy.**'),
      section(reference, '### 会话组件', '## 正文接入与位置限制').replace(/^````(?:markdown)?\r?$/gm, ''),
    ].join('\n\n'),
  });
}
