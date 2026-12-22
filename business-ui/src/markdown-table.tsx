import * as React from 'react'
import type { ViewDefinition, ViewProps } from './contract'
import type { TableData } from './message-classifier'
import { Table } from './data-cards'
import { updateTableState } from './openui-view'

function MarkdownTable({ source, position, state, setState }: ViewProps) {
  const { columns, rows } = source.reference as TableData
  return <Table title="" path="table" columns={columns} rows={rows} local={{
    position, disabled: false, values: state,
    update: (key, value) => setState(updateTableState(state, key, value)),
  }} />
}

// Share the data view, not the OpenUI language or its model-controlled source.
export const markdownTableView: ViewDefinition = {
  packageId: '@local/business-ui', viewId: 'markdown.table', contractVersion: '1.0', title: '数据表',
  sourceKinds: ['markdown.table'], renderer: { id: 'native', version: '1.0' },
  presentationOnly: true, component: MarkdownTable,
  validateSource({ reference, writable }) {
    if (writable !== false || !reference || typeof reference !== 'object' || Array.isArray(reference)) return false
    const { columns, rows } = reference
    return Array.isArray(columns) && columns.length > 0 && columns.length <= 24 && columns.every(c => typeof c === 'string' && c.length) &&
      Array.isArray(rows) && rows.length > 0 && rows.length <= 500 && rows.every(row =>
        Array.isArray(row) && row.length === columns.length && row.every(c => typeof c === 'string'))
  },
  load: async () => ({ data: {} }),
  validateSnapshot: snapshot => !snapshot.allowedActions?.length && !snapshot.identity && Object.keys(snapshot.data).length === 0,
}
