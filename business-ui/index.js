import { readFileSync } from 'node:fs';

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
    name: 'suggested-replies', source: 'bundled',
    description: '回答后有具体的后续追问可供用户点选时，按需读取此技能来推荐下一句话。没有合适的下一步时省略。',
    content: readFileSync(new URL('./skills/suggested-replies/SKILL.md', import.meta.url), 'utf8'),
  });
  ctx.skills.register({
    name: 'openui-views', source: 'bundled',
    description: '在会话中生成交互图表、数据看板、图表联动筛选和可排序明细时使用。输出 `openui` 围栏前先读取此技能。',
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
