// @vitest-environment jsdom
import React, { useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { ResourceDefinitionRow } from './ResourceDefinitionRow'
import { ResourceDefinitionList } from './ResourceDefinitionList'
import { RECIPE_INPUT_COLUMNS } from './ResourceDefinitionRow.config'
import { button, change, click, key, mount, required } from '../../../../tests/helpers/reactDom'
import { t } from '@/common/i18n'
import { ResourceRegistryPanel } from './ResourceRegistryPanel'
import { useGlobalResourceTable } from '../registry.store'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'

const initialRegistry = useGlobalResourceTable.getState()
afterEach(() => useGlobalResourceTable.setState(initialRegistry, true))

it.each(['item:custom', 'item'])(
  'renders editable category text %s without throwing during draft preview',
  category => {
    const item = { category, id: 'custom:ore', amount: 1 }
    const html = renderToStaticMarkup(
      React.createElement(ResourceDefinitionRow, {
        item,
        index: 0,
        columns: RECIPE_INPUT_COLUMNS,
        onUpdate: vi.fn(),
        onRemove: vi.fn(),
      }),
    )
    expect(html).toContain(category)
    expect(html).toContain('custom:ore')
    expect(item.category).toBe(category)
  },
)

it('renders labels and suffixes from each resource while edits retain current row indices', () => {
  const items = [
    { _uid: 'ore', id: 'ore', category: 'item', amount: 1, label: 'Ore supply', suffix: 'kg' },
    {
      _uid: 'water',
      id: 'water',
      category: 'fluid',
      amount: 2,
      label: 'Cooling water',
      suffix: 'L',
    },
  ]
  const onUpdate = vi.fn(),
    onRemove = vi.fn(),
    onRouting = vi.fn(),
    onIoToggle = vi.fn()
  /**
   * Render keyed resource rows with controls for testing field values and actions.
   * @param resources - Resource records to render.
   * @returns A resource list fixture.
   */
  const list = (resources: typeof items) => (
    <ResourceDefinitionList
      items={resources}
      columns={[
        { id: 'label' },
        { id: 'amount' },
        { id: 'routing' },
        { id: 'io_toggle' },
        { id: 'delete' },
      ]}
      getRowLabel={item => item.label}
      getUnitSuffix={item => item.suffix}
      onUpdateItem={onUpdate}
      onRemoveItem={onRemove}
      onToggleRoutingItem={onRouting}
      onIoTToggleItem={onIoToggle}
      onAddItem={() => {}}
    />
  )
  const view = mount(list(items))
  /**
   * Assert that the displayed row labels and values follow the supplied resource order.
   * @param resources - Expected resource records in render order.
   */
  const checkRows = (resources: typeof items) => {
    const rows = Array.from(document.querySelectorAll('[data-column="label"]')).map(
      cell => cell.parentElement,
    )
    expect(rows.map(row => row?.querySelector('[data-column="label"]')?.textContent)).toEqual(
      resources.map(item => item.label),
    )
    expect(rows.map(row => row?.querySelector('[data-column="amount"]')?.textContent)).toEqual(
      resources.map(item => item.suffix),
    )
  }
  checkRows(items)
  const reversed = [...items].reverse()
  view.render(list(reversed))
  checkRows(reversed)
  const first = required<HTMLElement>('[data-column="label"]').parentElement
  if (!first) throw new Error('Missing resource row')
  /**
   * Find the editable control for a column in the first resource row.
   * @param column - Column ID used in the DOM.
   * @returns The corresponding input or button.
   * @throws Error if the control is missing.
   */
  const control = (column: string) => {
    const element = first.querySelector<HTMLElement>(
      `[data-column="${column}"] input, [data-column="${column}"] button`,
    )
    if (!element) throw new Error(`Missing ${column} control`)
    return element
  }
  click(control('routing'))
  click(control('io_toggle'))
  click(control('delete'))
  change(required<HTMLInputElement>('[data-column="amount"] input'), '3')
  expect(onUpdate).toHaveBeenCalledWith(0, { amount: 3 })
  expect(onRouting).toHaveBeenCalledWith(0)
  expect(onIoToggle).toHaveBeenCalledWith(0, reversed[0])
  expect(onRemove).toHaveBeenCalledWith(0)
})

it.each([
  ['fluid:fluid', 'fluid', 'fluid'],
  ['item:item', 'item', 'item'],
  ['item:custom:ore', 'item', 'custom:ore'],
  ['ore', 'item', 'ore'],
])('selects %s without confusing equal category and resource names', (suggestion, category, id) => {
  /**
   * Host one resource row whose item state updates through the production callbacks.
   * @returns Interactive row bound to local item state.
   */
  function Editor() {
    const [item, setItem] = useState({ category: 'fluid', id: 'water', amount: 1 })
    return (
      <ResourceDefinitionRow
        item={item}
        index={0}
        columns={RECIPE_INPUT_COLUMNS}
        suggestions={[suggestion]}
        onUpdate={(_index, patch) => setItem(current => ({ ...current, ...patch }))}
        onRemove={() => {}}
      />
    )
  }
  mount(<Editor />)
  const resource = required<HTMLInputElement>(`input[aria-label="${t('editor.resourceId')}"]`)
  click(resource)
  key(resource, 'ArrowDown')
  key(resource, 'Enter')
  expect(resource.value).toBe(id)
  expect(required<HTMLInputElement>(`input[aria-label="${t('editor.category')}"]`).value).toBe(
    category,
  )
})

it('switches between input and display unit controls in the resource row', () => {
  const update = vi.fn()
  mount(
    <ResourceDefinitionRow
      item={{ category: 'item', id: 'ore', amount: 2 }}
      index={2}
      columns={RECIPE_INPUT_COLUMNS}
      onUpdate={update}
      onRemove={() => {}}
    />,
  )
  click(required<HTMLButtonElement>(`button[aria-label="${t('editor.editUnit')}"]`))

  const input = button(t('editor.inputUnit'))
  const display = button(t('editor.displayUnit'))
  expect(input.getAttribute('aria-pressed')).toBe('true')
  expect(display.getAttribute('aria-pressed')).toBe('false')
  expect(button(t('editor.applyInputUnit')).disabled).toBe(false)

  click(display)
  expect(input.getAttribute('aria-pressed')).toBe('false')
  expect(display.getAttribute('aria-pressed')).toBe('true')
  expect(button(t('editor.applyDisplayUnit')).disabled).toBe(false)
  click(button(t('editor.applyDisplayUnit')))
  expect(update).toHaveBeenCalledExactlyOnceWith(2, {
    displayUnit: [
      { baseUnitId: 'item', exponent: 1 },
      { baseUnitId: 's', exponent: -1 },
    ],
  })
})

it.each(['overrides', 'usedResources'] as const)(
  'shows the real category for equal-name registry %s',
  tab => {
    useGlobalResourceTable.setState({
      categories: {
        ...initialRegistry.categories,
        fluid: {
          id: 'fluid',
          displayName: 'Process fluids',
          base_unit: 'mB',
          themeColor: '#4ddcff',
          preferred_time_base: 'per_cycle',
        },
      },
      overrides: { 'fluid:fluid': { unit_override: 'mB' } },
      entries: { 'fluid:fluid': { fullId: 'fluid:fluid' } },
    })
    mount(
      <DocumentEditProvider value={action => action()}>
        <ResourceRegistryPanel onClose={() => {}} embedded />
      </DocumentEditProvider>,
    )
    click(button(t(`editor.${tab}`)))
    if (tab === 'overrides')
      expect(
        required<HTMLInputElement>(`input[aria-label="${t('editor.overrideCategory')}"]`).value,
      ).toBe('fluid')
    else expect(document.body.textContent).toContain('Process fluids')
  },
)
