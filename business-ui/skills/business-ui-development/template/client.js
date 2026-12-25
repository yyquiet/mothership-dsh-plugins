window.__ModuleLoader__.load({
  id: '@local/shift-report',
  factory(require) {
    const h = require('react').createElement;
    const pkg = '@local/shift-report';
    const shell = '0.1.0';
    const updateFeed = null;
    const filename = 'shift-report.csv';
    const coordinate = n => Number.isSafeInteger(n) && n >= 0;

    function sourceOf({ file, sessionId }) {
      const { seq, index, path } = file;
      return {
        kind: 'deliverable', id: `${seq}:${index}`,
        context: { sessionId }, writable: false,
        reference: { seq, index, name: path.split(/[\\/]/).pop() }
      };
    }

    function valid(source) {
      const ref = source.reference;
      return source.kind === 'deliverable' && source.writable === false &&
        typeof source.context?.sessionId === 'string' && !!source.context.sessionId &&
        ref?.name === filename && coordinate(ref.seq) && coordinate(ref.index) &&
        source.id === `${ref.seq}:${ref.index}`;
    }

    const view = {
      packageId: pkg, viewId: 'shift.delivery', contractVersion: '1.0',
      title: '班次日报', sourceKinds: ['deliverable'],
      renderer: { id: 'native', version: '1.0' },
      validateSource: valid, presentationOnly: true,
      async load({ source }) {
        return { data: { name: source.reference.name } };
      },
      validateSnapshot: snapshot => snapshot.data?.name === filename,
      component({ source, snapshot, state, setState, controls }) {
        if (!snapshot || !controls) return null;
        return h('div', null, snapshot.data.name, ' ',
          h(controls.Button, {
            type: 'button', 'aria-expanded': !!state.expanded,
            onClick: () => setState({ expanded: !state.expanded })
          }, state.expanded ? '收起坐标' : '查看坐标'),
          state.expanded && h('p', null, `交付坐标：${source.id}`));
      }
    };

    function apply(ctx) {
      ctx.effect(() => ctx.slots.inject('business-ui.registry.v2', () => {
        const entry = ctx.slots.entries('shell.overlay')
          .find(e => e.options.id === 'business-ui.engine.v2');
        const api = entry?.component?.businessUI;
        if (api?.version !== '2.0' || api.controls?.version !== '1.0') return () => {};
        const updates = updateFeed && api.supportsModuleUpdates && {
          ...updateFeed,
          appId: 'shift-report', channel: 'stable', shell, capabilities: ['summary'],
          // Public demo only. Private apps must subscribe to their identity provider.
          scope: () => ({
            workbench: location.origin, installation: `${pkg}@${shell}`,
            tenant: 'public', account: 'public'
          }),
          // This public scope has no login transitions.
          subscribe: () => () => {},
          parts: {
            details: view.component,
            summary: () => h('strong', null, '班次日报摘要')
          }
        };
        const handle = api.registerView(updates ? { ...view, updates } : view);
        if (!handle) return () => {};
        let off;
        try {
          off = api.registerContent({
            id: pkg, kind: 'deliverable',
            match: input => !!input.FileCard && typeof input.file?.path === 'string' && valid(sourceOf(input)),
            component(input) {
              const source = sourceOf(input);
              return h('div', null,
                h(input.FileCard, { path: input.file.path, openFile: input.openFile }),
                h(handle.Card, { source, key: source.id, fresh: input.fresh }));
            },
            // The engine owns the outer reply card and process summary.
            layout: ({ children }) => h('section', {
              style: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }
            }, h('h2', { style: { margin: 0, fontSize: 16, fontWeight: 600 } }, '日报交付'), children)
          });
        } finally {
          if (!off) handle.dispose();
        }
        return () => { try { off(); } finally { handle.dispose(); } };
      }));
    }
    return { name: 'shift-report', inject: ['slots'], apply };
  }
});
