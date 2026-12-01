// @vitest-environment jsdom
import { act } from 'react'
import { ReactFlowProvider } from 'reactflow'
import { afterEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { change, click, key, mount, required } from '../../../tests/helpers/reactDom'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { t } from '@/common/i18n'
import { portKey } from '@/common/utils/portAddress'
import type { GraphNodeOf } from '@/common/types/graphNode'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import type { ActiveModifier } from '@/common/types/recipe'
import { PlanningEditorProvider } from '@/features/calculation/contexts/PlanningEditorContext'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { RecipeNode } from '@/features/canvas/components/nodes/RecipeNode'
import { RecipeEditorProvider } from '@/features/recipe/contexts/RecipeEditorContext'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useSettingsStore } from '@/features/settings/settings.store'

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  registry: useGlobalResourceTable.getState(),
  mode: useNodeDisplayStore.getState().mode,
}

afterEach(() =>
  act(() => {
    useCanvasStore.setState(initial.canvas, true)
    useRecipeStore.setState(initial.recipes, true)
    useGlobalResourceTable.getState().restore(initial.registry)
    useNodeDisplayStore.getState().restoreMode(initial.mode)
  }),
)

/** Mount the card with distinct installation, operation and throughput results.
 * @param mode - Document display mode before mounting.
 * @param modifiers - Configured modifier instances in pipeline order.
 * @param data - Verified machine and port results shown on the card.
 * @returns The authoritative recipe installed by the store.
 */
function mountRecipe(
  mode: NodeDisplayMode,
  modifiers: ActiveModifier[] = [],
  data: GraphNodeOf<'recipeNode'>['data'] = {
    planned_installed: 4,
    operating_equivalent: 2.5,
    utilization: 0.625,
    port_throughputs: { in: 6 },
  },
) {
  const recipe = fixtureValue(compilerFixture().recipes.r)
  const saved = useRecipeStore.getState().setRecipe('r', {
    ...recipe,
    duration_seconds: 2,
    inputs: [
      ...recipe.inputs,
      { portId: 'bus', category: 'item', id: 'catalyst', amount: 1, routing_mode: 'global' },
    ],
    outputs: [{ ...fixtureValue(recipe.outputs[0]), amount: 8, probability: 0.375 }],
    active_modifiers: modifiers,
  })
  useNodeDisplayStore.getState().restoreMode(mode)
  mount(
    <ReactFlowProvider>
      <DocumentEditProvider value={action => action()}>
        <PlanningEditorProvider value={vi.fn()}>
          <RecipeEditorProvider value={{ onEdit: vi.fn(), onAutoFill: vi.fn() }}>
            <RecipeNode
              id="r"
              data={data}
              selected={false}
              isConnectable={true}
              xPos={0}
              yPos={0}
              zIndex={0}
              dragging={false}
              type="recipeNode"
            />
          </RecipeEditorProvider>
        </PlanningEditorProvider>
      </DocumentEditProvider>
    </ReactFlowProvider>,
  )
  return saved
}

/**
 * Build a selector for a button with the given accessible label.
 * @param label - Visible or accessible label to match.
 * @returns CSS selector for a button with the given accessible label.
 */
const buttonLabel = (label: string) => `button[aria-label="${label}"]`
/**
 * Build a selector for the plate port detail button.
 * @returns CSS selector for the plate port details button.
 */
const portDetails = () => buttonLabel(`plate · ${t('canvas.nodeDetails')}`)
/**
 * Build a selector for the fixture's actual input rate.
 * @returns CSS selector matching the expected actual input rate.
 */
const inputRate = () => `[aria-label^="${t('canvas.actualPrefix')} 6 "]`

/**
 * Find the list item containing the specified React Flow handle.
 * @param id - Identifier to resolve in the test fixture.
 * @returns List item for the given handle identifier.
 */
const portRow = (id: string) => required(`li:has(> [data-handleid="${id}"])`)

it('shows installation and resource identities in compact mode', () => {
  mountRecipe('compact')
  const overview = required('article[data-display-mode="compact"] section[data-density]')
  expect(overview.textContent).toContain(t('recipeDisplay.installed'))
  expect(overview.querySelector('strong')?.textContent).toBe('4')
  expect(overview.textContent).not.toContain(`${t('canvas.running')} 2.5`)
  expect(portRow('in').textContent).toContain('ore')
  expect(portRow('out').textContent).toContain('plate')
  expect(portRow('in').hasAttribute('data-actual')).toBe(false)
  expect(portRow('in').querySelector(inputRate())).toBeNull()
  expect(document.querySelector(portDetails())).toBeNull()
  expect(required<HTMLInputElement>(`input[aria-label="${t('recipeDisplay.upper')}"]`).value).toBe(
    '',
  )
})

it.each([
  [
    { planned_installed: 0, operating_equivalent: 0, utilization: 0 },
    'recipeDisplay.installed',
    '0',
    '0',
    '0 %',
  ],
  [{ planned_installed: 3 }, 'recipeDisplay.installed', '3', '—', '—'],
  [{ operating_equivalent: 1.25 }, 'canvas.running', '1.25', '1.25', '—'],
  [{}, 'recipeDisplay.installed', '—', '—', '—'],
] as const)(
  'displays available machine results for %j',
  (data, label, primary, operating, utilization) => {
    mountRecipe('detailed', [], data)
    const summary = required('section[data-density="detailed"]')
    expect(summary.querySelector('span')?.textContent).toBe(t(label))
    expect(Array.from(summary.querySelectorAll('strong'), item => item.textContent)).toEqual([
      primary,
      operating,
    ])
    expect(summary.textContent).toContain(`${t('canvas.utilization')} ${utilization}`)
  },
)

it('adds operating count and verified throughput in standard mode', () => {
  mountRecipe('standard')
  const overview = required('article[data-display-mode="standard"] section[data-density]')
  expect(overview.textContent).toContain(`${t('canvas.running')} 2.5`)
  expect(overview.textContent).not.toContain(t('canvas.utilization'))
  expect(portRow('in').querySelector(inputRate())?.textContent).toContain('6')
  expect(portRow('out').querySelector(`[aria-label="${t('shell.idle')}"]`)?.textContent).toContain(
    '—',
  )
  expect(document.querySelector(portDetails())).toBeNull()
})

it('adds utilization and opens the resource coefficient and chance details in detailed mode', () => {
  mountRecipe('detailed')
  const overview = required('article[data-display-mode="detailed"] section[data-density]')
  expect(overview.textContent).toContain(`${t('canvas.utilization')} 62.5 %`)
  const item = fixtureValue(
    useSettingsStore.getState().units.definitions.find(unit => unit.id === 'item'),
  )
  const chance = t('recipeDisplay.probability', { value: '37.5 %' })
  const details = `${t('canvas.perMachine')} x3 ${item.symbol} · ${chance}`
  expect(portRow('out').querySelector(`[title="${details}"]`)?.textContent).toBe(details)
  click(required<HTMLButtonElement>(portDetails()))
  const dialog = required<HTMLDialogElement>('dialog[open]')
  expect(dialog.querySelector('header strong')?.textContent).toBe('plate')
  expect(Array.from(dialog.querySelectorAll('p'), paragraph => paragraph.textContent)).toEqual([
    details,
    t('shell.idle'),
  ])
})

it('shows the same port policy and units in card rows and equipment coefficients', () => {
  useCanvasStore.setState({
    networkConfiguration: {
      ...initial.canvas.networkConfiguration,
      ports: {
        [portKey('r', 'in')]: {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
          boundary: { kind: 'source', capacity: 3 },
        },
        [portKey('r', 'bus')]: {
          scopeId: 'site',
          busId: 'steam',
          semantics: { kind: 'state', actual: 4 },
        },
      },
    },
  })
  mountRecipe('detailed', [], { port_throughputs: { in: 2, bus: 0 } })
  const item = fixtureValue(
    useSettingsStore.getState().units.definitions.find(unit => unit.id === 'item'),
  )
  const supply = t('recipeDisplay.supply', { value: `3 ${item.symbol}/s` })
  const state = t('recipeDisplay.state', { value: `4 ${item.symbol}` })
  expect(portRow('in').textContent).toContain(supply)
  expect(required('svg[data-port-id="bus"]').closest('li')?.textContent).toContain(state)
  click(required<HTMLButtonElement>(buttonLabel(t('canvas.nodeDetails'))))
  const rows = Array.from(required('dialog[open]').querySelectorAll('ul > li'))
  const input = fixtureValue(rows.find(row => row.firstElementChild?.textContent.startsWith('ore')))
  const global = fixtureValue(
    rows.find(row => row.firstElementChild?.textContent.startsWith('catalyst')),
  )
  expect(input.textContent).toContain(supply)
  expect(input.textContent).toContain(`${t('canvas.actualPrefix')} 2 ${item.symbol}/s`)
  expect(global.textContent).toContain(state)
  expect(global.textContent).toContain(`${t('canvas.global_bus')}: site / steam`)
  expect(global.textContent).toContain(`${t('canvas.actualPrefix')} 0 ${item.symbol}`)
})

it('preserves port identities, recipe authority and the inline limit draft across mode switches', () => {
  useCanvasStore.setState({ nodes: compilerFixture().nodes })
  const saved = mountRecipe('compact')
  const selector = `input[aria-label="${t('recipeDisplay.upper')}"]`
  const limit = required<HTMLInputElement>(selector)
  const configuration = useCanvasStore.getState().networkConfiguration
  act(() => limit.focus())
  change(limit, '3.50')
  const input = required('[data-handleid="in"].target')
  const output = required('[data-handleid="out"].source')
  const global = required('svg[data-port-id="bus"][data-port-direction="input"]')
  for (const mode of ['standard', 'detailed', 'compact'] as const) {
    act(() => useNodeDisplayStore.getState().restoreMode(mode))
    expect(required('article').getAttribute('data-display-mode')).toBe(mode)
    expect(required(selector)).toBe(limit)
    expect(limit.value).toBe('3.50')
    expect(useCanvasStore.getState().networkConfiguration).toBe(configuration)
    expect(required('[data-handleid="in"].target')).toBe(input)
    expect(required('[data-handleid="out"].source')).toBe(output)
    expect(required('svg[data-port-id="bus"][data-port-direction="input"]')).toBe(global)
    expect(document.querySelector('[data-handleid="bus"]')).toBeNull()
    expect(useRecipeStore.getState().recipes.r).toBe(saved)
  }
  key(limit, 'Enter')
  expect(useCanvasStore.getState().networkConfiguration.machines.r?.operatingUpper).toBe(3.5)
  expect(limit.value).toBe('3.5')
})

/**
 * Build distinct time modifiers for the requested badge count.
 * @param count - Expected number of modifiers.
 * @returns Time multiplier fixtures with distinct identifiers.
 */
const timeModifiers = (count: number): ActiveModifier[] =>
  Array.from({ length: count }, (_, index) => ({
    instance_id: `time-${index + 1}`,
    definition_id: 'time_multiplier',
    uiState: { multiplier: index + 1 },
  }))

/**
 * Read the modifier badge elements for the expected modifier count.
 * @param count - Expected number of modifiers.
 * @returns Modifier badge elements in render order.
 */
const titleBadges = (count: number) =>
  Array.from(
    required(
      `h2 + ol[aria-label="${t('recipeDisplay.modifiers', { count })}"]`,
    ).querySelectorAll<HTMLButtonElement>(':scope > li > button'),
  )

/**
 * Build the expected accessible label for a time modifier badge.
 * @param position - One-based modifier position.
 * @returns Localized label expected on the modifier badge.
 */
const badgeLabel = (position: number) =>
  t('canvas.modifierPosition', { position, name: t('editor.timeMultiplier') })

it.each([
  [{}, ['—', t('canvas.unconfirmed'), t('canvas.unconfirmed')]],
  [{ recommended_installed: 4, existing_installed: 0, additional_installed: 4 }, ['4', '0', '4']],
] as const)('shows verified and unconfirmed equipment in node details', (result, expected) => {
  mountRecipe('compact', [], result)
  click(required<HTMLButtonElement>(buttonLabel(t('canvas.nodeDetails'))))
  const dialog = required<HTMLDialogElement>('dialog[open]')
  expect(Array.from(dialog.querySelectorAll('dl > div > dd'), el => el.textContent)).toEqual(
    expected,
  )
})

it('shows four ordered modifier badges directly beside the recipe title', () => {
  mountRecipe('compact', timeModifiers(4))
  expect(titleBadges(4).map(button => button.getAttribute('aria-label'))).toEqual(
    [1, 2, 3, 4].map(badgeLabel),
  )
  click(required<HTMLButtonElement>(buttonLabel(badgeLabel(4))))
  expect(required('[role="tooltip"]:not([hidden])').textContent).toContain(
    `${t('editor.timeMultiplier')}: 4`,
  )
})

it('opens and closes the +2 overflow dialog with all five ordered configurations', () => {
  mountRecipe('compact', timeModifiers(5))
  const overflowLabel = t('canvas.moreModifiers', { count: 5 })
  expect(titleBadges(5).map(button => button.getAttribute('aria-label'))).toEqual([
    ...[1, 2, 3].map(badgeLabel),
    overflowLabel,
  ])
  const overflow = required<HTMLButtonElement>(buttonLabel(overflowLabel))
  expect(overflow.textContent).toBe('+2')
  expect(document.querySelector('dialog[open]')).toBeNull()
  click(overflow)
  const dialog = required<HTMLDialogElement>('dialog[open]')
  expect(dialog.querySelector('header strong')?.textContent).toBe(
    t('recipeDisplay.modifiers', { count: 5 }),
  )
  expect(Array.from(dialog.querySelectorAll('ol > li dd'), value => value.textContent)).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5',
  ])
  click(required<HTMLButtonElement>(`dialog[open] ${buttonLabel(t('canvas.close'))}`))
  expect(dialog.open).toBe(false)
})
