import { createElement, Fragment } from 'react';
import type { Configuration, ModuleUpdates, RendererAdapter, ViewDefinition, ViewProps } from './contract';
import { immutable, safeKey, validateConfiguration } from './validation';

/** Only installed code can supply components, callbacks and readable paths. */
export function moduleCompiler(base: ViewDefinition, options: ModuleUpdates, adapter?: RendererAdapter) {
  if (base.renderer.id === 'native') {
    const parts = new Map(Object.entries(options.parts ?? {}));
    if (!parts.size || [...parts].some(([id, part]) => !safeKey(id) || !part)) throw Error('Invalid module parts');
    return (resource: unknown): ViewDefinition => {
      const keys = (resource as {parts?: unknown})?.parts;
      if (!Array.isArray(keys) || Object.keys(resource as object).length !== 1 || !keys.length || keys.length > 32 ||
          new Set(keys).size !== keys.length || keys.some(key => typeof key !== 'string' || !parts.has(key))) throw Error('Unknown module part');
      const components = keys.map(key => [key, parts.get(key)!] as const);
      function Composition(props: ViewProps) {
        return createElement(Fragment, null, components.map(([key, Part]) => createElement(Part, { ...props, key })));
      }
      return Object.freeze({ ...base, component: Composition });
    };
  }
  if (base.renderer.id !== 'openui' || !base.configuration || !adapter?.validateConfiguration) throw Error('Unsupported module renderer');
  const initial = base.configuration;
  return (resource: unknown): ViewDefinition => {
    const configuration = immutable(resource as Configuration);
    const next = Object.freeze({ ...base, configuration });
    if (!validateConfiguration(next) || configuration.source !== initial.source || !adapter.validateConfiguration!(configuration)) throw Error('Invalid module configuration');
    // A release may introduce a new registered field, but cannot weaken an
    // existing required field or turn a constrained select into free text.
    for (const local of initial.fields) {
      if (local.component === 'Text') continue;
      const field = configuration.fields.find(f => f.component !== 'Text' && f.field === local.field);
      if ((!field && (local.required || local.component === 'Select')) || (field && (field.component === 'Text' ||
          field.component !== local.component || (local.required && !field.required) ||
          (local.component === 'Select' && field.component === 'Select' && field.options !== local.options)))) throw Error('Changed input policy');
    }
    return next;
  };
}
