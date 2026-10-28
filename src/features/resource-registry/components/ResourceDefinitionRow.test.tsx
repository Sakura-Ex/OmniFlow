// @vitest-environment jsdom
import React, { useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { ResourceDefinitionRow } from './ResourceDefinitionRow'
import { RECIPE_INPUT_COLUMNS } from './ResourceDefinitionRow.config'
import { button, click, key, mount, required } from '../../../../tests/helpers/reactDom'
import { t } from '@/common/i18n'
import { ResourceRegistryPanel } from './ResourceRegistryPanel'
import { useGlobalResourceTable } from '../registry.store'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'

const initialRegistry = useGlobalResourceTable.getState()
afterEach(() => useGlobalResourceTable.setState(initialRegistry, true))

it.each(['item:custom', 'item'])('renders editable category text %s without throwing during draft preview', category => {
  const item = { category, id: 'custom:ore', amount: 1 }
  const html = renderToStaticMarkup(React.createElement(ResourceDefinitionRow, { item, index: 0, columns: RECIPE_INPUT_COLUMNS, onUpdate: vi.fn(), onRemove: vi.fn() }))
  expect(html).toContain(category)
  expect(html).toContain('custom:ore')
  expect(item.category).toBe(category)
})

it.each([
  ['fluid:fluid', 'fluid', 'fluid'],
  ['item:item', 'item', 'item'],
  ['item:custom:ore', 'item', 'custom:ore'],
  ['ore', 'item', 'ore'],
])('selects %s without confusing equal category and resource names', (suggestion, category, id) => {
  function Editor() {
    const [item, setItem] = useState({ category: 'fluid', id: 'water', amount: 1 })
    return <ResourceDefinitionRow item={item} index={0} columns={RECIPE_INPUT_COLUMNS}
      suggestions={[suggestion]} onUpdate={(_index, patch) => setItem(current => ({ ...current, ...patch }))} onRemove={() => {}} />
  }
  mount(<Editor />)
  const resource = required<HTMLInputElement>(`input[aria-label="${t('editor.resourceId')}"]`)
  click(resource)
  key(resource, 'ArrowDown')
  key(resource, 'Enter')
  expect(resource.value).toBe(id)
  expect(required<HTMLInputElement>(`input[aria-label="${t('editor.category')}"]`).value).toBe(category)
})

it.each(['overrides', 'usedResources'] as const)('shows the real category for equal-name registry %s', tab => {
  useGlobalResourceTable.setState({
    categories: { ...initialRegistry.categories, fluid: { ...initialRegistry.categories.fluid!, displayName: 'Process fluids' } },
    overrides: { 'fluid:fluid': { unit_override: 'mB' } },
    entries: { 'fluid:fluid': { fullId: 'fluid:fluid' } },
  })
  mount(<DocumentEditProvider value={action => action()}><ResourceRegistryPanel onClose={() => {}} embedded /></DocumentEditProvider>)
  click(button(t(`editor.${tab}`)))
  if (tab === 'overrides') expect(required<HTMLInputElement>(`input[aria-label="${t('editor.overrideCategory')}"]`).value).toBe('fluid')
  else expect(document.body.textContent).toContain('Process fluids')
})
