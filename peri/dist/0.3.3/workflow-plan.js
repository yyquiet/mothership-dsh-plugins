const MAX_STAGES = 6
// Stage labels are data, never JavaScript identifiers or file paths.
const STAGE_NAME = /^[\p{L}\p{N}_-]{1,80}$/u

/** Identify the pinned engine's terminal report for a completed run with blocked delivery. */
export function workflowDeliveryBlocked(task) {
  return task.kind === 'workflow' && task.status === 'failed' && typeof task.output_preview === 'string' &&
    task.output_preview.startsWith("Workflow 'dsh-ultracode' finished (engine completed; delivery blocked).")
}

const strings = { type: 'string', minLength: 1 }
const stage = {
  type: 'object', additionalProperties: false, required: ['id', 'prompt', 'dependsOn'],
  properties: {
    id: { ...strings, maxLength: 80, description: 'Unique stage label, e.g. intro, compare, summary. Letters, numbers, underscore or hyphen; use exactly the same label in dependsOn.' },
    prompt: { ...strings, maxLength: 8000 },
    dependsOn: { type: 'array', items: strings, uniqueItems: true, maxItems: MAX_STAGES - 1 },
  },
}

/** Arguments exposed to the model when planning a restricted native Workflow run. */
export const workflowPlanSchema = {
  type: 'object', additionalProperties: false, required: ['stages'],
  properties: { stages: { type: 'array', minItems: 1, maxItems: MAX_STAGES, items: stage } },
}

// The model's input is passed as data. Only this template executes in Peri's Node sidecar.
const SCRIPT = `export const meta = { name: "dsh-ultracode", description: "Read-only DSH workflow" };
const results = Object.create(null);
const pending = [...args.stages];
while (pending.length) {
  const ready = pending.filter(stage => stage.dependsOn.every(id => Object.hasOwn(results, id)));
  phase(ready.map(stage => stage.id).join(", "));
  const output = await parallel(ready.map(stage => () => {
    const dependencies = Object.fromEntries(stage.dependsOn.map(id => [id, results[id]]));
    return agent(
      stage.prompt + "\\n\\nReturn the complete stage deliverable as plain text, following the host's <workflow-result> handoff instructions if provided. Do not wrap the deliverable in JSON or replace it with a short summary.\\n\\nPrior stage results: " + JSON.stringify(dependencies),
      { agentType: "explorer", model: "inherit", label: stage.id, allowedTools: ["Read", "Glob", "Grep", "ReadContextArchive", "WebSearch"] }
    );
  }));
  for (let index = 0; index < ready.length; index++) {
    const stage = ready[index];
    if (typeof output[index] !== "string" || !output[index].trim()) throw new Error("Stage failed or returned no text: " + stage.id);
    results[stage.id] = output[index];
    pending.splice(pending.indexOf(stage), 1);
  }
}
return results;
`

/** Normalize data-only stages and sort a bounded DAG; never accept model-supplied code. */
export function normalizeWorkflowPlan(plan) {
  const fail = text => { throw new Error('Ultracode 参数错误：' + text) }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) fail('arguments 必须是包含 stages 的对象。')
  if (Object.keys(plan).some(key => key !== 'stages')) fail('arguments 只接受 stages，不接受 script、scriptPath 或其他字段。')
  if (!Array.isArray(plan.stages) || plan.stages.length < 1 || plan.stages.length > MAX_STAGES) fail('stages 必须包含 1 到 6 个阶段。')
  const ids = new Set()
  const stages = plan.stages.map((row, index) => {
    const label = 'stages[' + index + ']'
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail(label + ' 必须是对象。')
    if (Object.keys(row).some(key => !['id', 'prompt', 'dependsOn'].includes(key))) fail(label + ' 只接受 id、prompt、dependsOn。')
    if (typeof row.id !== 'string' || !STAGE_NAME.test(row.id)) fail(label + '.id 应为 1 到 80 个字母、数字、中文、下划线或连字符。')
    if (ids.has(row.id)) fail(label + '.id 重复。')
    ids.add(row.id)
    if (typeof row.prompt !== 'string' || !row.prompt.trim() || row.prompt.length > 8000) fail(label + '.prompt 必须是 1 到 8000 字符的非空文本。')
    const dependsOn = row.dependsOn === undefined ? [] : row.dependsOn
    if (!Array.isArray(dependsOn) || dependsOn.length > MAX_STAGES - 1 || dependsOn.some(id => typeof id !== 'string')) fail(label + '.dependsOn 必须是阶段 ID 字符串数组；独立阶段请使用 []。')
    if (new Set(dependsOn).size !== dependsOn.length) fail(label + '.dependsOn 有重复依赖。')
    return { id: row.id, prompt: row.prompt, dependsOn: [...dependsOn] }
  })
  for (let index = 0; index < stages.length; index++) {
    const row = stages[index]
    if (row.dependsOn.includes(row.id)) fail('stages[' + index + '] 不能依赖自己。')
    if (row.dependsOn.some(id => !ids.has(id))) fail('stages[' + index + '].dependsOn 引用了不存在的阶段。')
  }
  const pending = [...stages], sorted = [], done = new Set()
  while (pending.length) {
    const ready = pending.filter(row => row.dependsOn.every(id => done.has(id)))
    if (!ready.length) fail('阶段依赖存在循环，请删除循环依赖。')
    for (const row of ready) { sorted.push(row); done.add(row.id); pending.splice(pending.indexOf(row), 1) }
  }
  return { stages: sorted }
}

/** Validate a bounded DAG and pass its prompts as data to the pinned Peri engine. */
export function readOnlyWorkflow(plan) {
  const normalized = normalizeWorkflowPlan(plan)
  return {
    script: SCRIPT, args: normalized, maxConcurrency: 3, maxAgents: normalized.stages.length, maxElapsedMs: 360_000,
  }
}
