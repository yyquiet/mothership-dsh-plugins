export const inject = ['commandUi']

/** Relabel only the Peri Goal row in the pinned DSH command menu. */
export function apply(ctx) {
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
