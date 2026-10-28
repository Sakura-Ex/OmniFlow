import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ResourceDefinitionRow } from './ResourceDefinitionRow'
import { RECIPE_INPUT_COLUMNS } from './ResourceDefinitionRow.config'

it.each(['item:custom', 'item'])('renders editable category text %s without throwing during draft preview', category => {
  const item = { category, id: 'custom:ore', amount: 1 }
  const html = renderToStaticMarkup(React.createElement(ResourceDefinitionRow, { item, index: 0, columns: RECIPE_INPUT_COLUMNS, onUpdate: vi.fn(), onRemove: vi.fn() }))
  expect(html).toContain(category)
  expect(html).toContain('custom:ore')
  expect(item.category).toBe(category)
})
