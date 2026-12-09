/** Map DSH decisions to the one-time options advertised by this exact request. */
export function approvalResult(options, decision) {
  const kind = decision === 'allowed-once' ? 'allow_once' : decision === 'rejected' ? 'reject_once' : null
  const matches = kind && Array.isArray(options) ? options.filter(row => row?.kind === kind) : []
  const id = matches.length === 1 ? matches[0].optionId : undefined
  return { outcome: typeof id === 'string' && id ? { outcome: 'selected', optionId: id } : { outcome: 'cancelled' } }
}

/** Interpret the validated part of ACP form elicitation that DSH can faithfully render. */
export function formQuestions({ mode, requestedSchema: schema }) {
  if (mode !== 'form' || schema?.type !== 'object' || !schema.properties || typeof schema.properties !== 'object') return null
  const rows = Object.entries(schema.properties)
  if (rows.length < 1 || rows.length > 4) return null
  const questions = []
  for (const [id, prop] of rows) {
    if (prop?.type !== 'string' || !id || id.length > 100) return null
    const choices = prop.oneOf ?? (Array.isArray(prop.enum) && prop.enum.map(value => ({ const: value })))
    if (!Array.isArray(choices) || choices.length < 2 || choices.length > 6) return null
    const options = choices.map(choice => ({
      label: choice?.const,
      description: String(choice?.description ?? choice?.title ?? choice?.const ?? '').slice(0, 300),
    }))
    if (options.some(opt => typeof opt.label !== 'string' || !opt.label || opt.label.length > 150)) return null
    if (new Set(options.map(opt => opt.label)).size !== options.length) return null
    questions.push({
      id, header: String(prop.title ?? id).slice(0, 80), question: String(prop.description ?? prop.title ?? id).slice(0, 500),
      options, multiSelect: false,
    })
  }
  return questions
}

/** Accept one offered value per question. Custom text and skipped answers decline the form. */
export function formAnswer(questions, answers) {
  if (!Array.isArray(answers) || answers.length !== questions.length) return { action: 'decline' }
  const entries = []
  for (const question of questions) {
    const answer = answers.find(row => row.id === question.id)
    if (answer?.custom || answer?.selected?.length !== 1 ||
        !question.options.some(option => option.label === answer.selected[0])) return { action: 'decline' }
    entries.push([question.id, answer.selected[0]])
  }
  return { action: 'accept', content: Object.fromEntries(entries) }
}
