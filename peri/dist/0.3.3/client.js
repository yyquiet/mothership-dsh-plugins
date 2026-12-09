window.__ModuleLoader__.load({
  id: "@mothership/dsh-peri",
  factory(require) {
const React = require('react')
const inject = ['commandUi', 'slots']

/** Preserve the native renderer except for Peri's args-redacted command echo. */
function installGoalDisplay(ctx) {
  const slots = ctx.get('slots')
  if (!slots) return
  slots.inject('conversation.chat.node', () => {
    const original = slots.entries('conversation.chat.node').find(entry =>
      entry.options?.key === 'command-input' && entry.locale === 'goal' && entry.component &&
      !entry.component.__periGoalInputWrapper)
    // Fail open if the pinned native Goal contribution is absent or has changed.
    if (!original) return
    function PeriGoalInput(props) {
      const preset = props.useSessions(state =>
        state.byId[props.sessionId]?.projectionValues?.agentPreset)
      // Native Goal always records args (including an empty string). The Peri
      // bridge omits args, yielding exactly '/goal' in this native projection.
      // A confirmed Peri preset is mandatory: never hide Standard's bare /goal.
      if (preset === 'peri' && props.node?.kind === 'command-input' &&
          props.node.data?.text === '/goal') return null
      return React.createElement(original.component, props)
    }
    PeriGoalInput.__periGoalInputWrapper = true
    return slots.register({
      name: 'conversation.chat.node', key: 'command-input', priority: -100,
      locale: original.locale,
    }, PeriGoalInput)
  })
}

/** Relabel only the Peri Goal row in the pinned DSH command menu. */
function apply(ctx) {
  installGoalDisplay(ctx)
  const commandUi = ctx.get('commandUi')
  const owner = commandUi && Object.getPrototypeOf(commandUi)
  const descriptor = owner && Object.getOwnPropertyDescriptor(owner, 'candidates')
  // rc.5 groups by command name and has no public section override.
  if (typeof descriptor?.value !== 'function' || !descriptor.configurable) return
  ctx.effect(() => {
    async function candidates(session, request) {
      const rows = await descriptor.value.call(this, session, request)
      if (request.query !== '') return rows
      const goal = rows.find(row => row.name === 'goal' && row.description?.includes('Peri'))
      const multitask = rows.find(row => row.name === 'multitask' && row.section)
      if (!goal || !multitask || goal.section === multitask.section) return rows
      return rows.filter(row => row !== goal).flatMap(row =>
        row === multitask ? [{ ...goal, section: multitask.section }, row] : [row])
    }
    Object.defineProperty(owner, 'candidates', { ...descriptor, value: candidates })
    return () => {
      if (owner.candidates === candidates) Object.defineProperty(owner, 'candidates', descriptor)
    }
  })
}

    return { inject, apply };
  },
});
