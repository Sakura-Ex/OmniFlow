import { fixtureValue } from '../../../../fixtures/assertions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { useCanvasStore } from '../canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { CoreResultSummary } from './CoreResultSummary'
import { SystemHUD, type ResultListView } from './SystemHUD'
import { ResultResourceRow } from './ResultResourceRow'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Simulate hook slots across repeated renders.
   * @param initial - State to store on the first use of this hook slot.
   * @returns The current slot value and its setter.
   */
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [
      hooks.slots[index],
      (value: unknown) => {
        hooks.slots[index] = value
      },
    ]
  },
  /**
   * Evaluate the memo factory immediately.
   * @param callback - Memo factory supplied by the component.
   * @returns The factory result for this render.
   */
  useMemo: (callback: () => unknown) => callback(),
  /**
   * Supply a synthetic empty ref.
   * @returns A ref whose initial value is null.
   */
  useRef: () => ({ current: null }),
  /**
   * Retain the fixture callback identity.
   * @param callback - Callback supplied by the component.
   * @returns The same callback for direct invocation.
   */
  useCallback: (callback: unknown) => callback,
  /** Accept debug output in the simulated renderer. */
  useDebugValue: () => {},
  /**
   * Read the current external-store snapshot synchronously.
   * @param _subscribe - Subscription callback unused by the synchronous fixture.
   * @param getSnapshot - Reader for the latest store snapshot.
   * @returns The current snapshot.
   */
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))
vi.mock('@/common/i18n', () => ({
  /**
   * Expose English translation keys to the test.
   * @returns A translation stub fixed to English.
   */
  useTranslation: () => ({
    locale: 'en',
    /**
     * Use the translation key as visible text.
     * @param key - Requested translation key.
     * @returns The key unchanged.
     */
    t: (key: string) => key,
  }),
}))
vi.mock('../canvas.store', async original => {
  const module = await original<typeof import('../canvas.store')>()
  return {
    ...module,
    useCanvasStore: Object.assign(
      (select: (state: ReturnType<typeof module.useCanvasStore.getState>) => unknown) =>
        select(module.useCanvasStore.getState()),
      module.useCanvasStore,
    ),
  }
})
vi.mock('@/features/recipe/recipe.store', async original => {
  const module = await original<typeof import('@/features/recipe/recipe.store')>()
  return {
    ...module,
    /**
     * Evaluate a selector against the recipe store snapshot.
     * @param select - Selector for the recipe store snapshot.
     * @returns The selected recipe state.
     */
    useRecipeStore: (
      select: (state: ReturnType<typeof module.useRecipeStore.getState>) => unknown,
    ) => select(module.useRecipeStore.getState()),
  }
})
vi.mock('@/features/settings/settings.store', async original => {
  const module = await original<typeof import('@/features/settings/settings.store')>()
  return {
    ...module,
    useSettingsStore: Object.assign(
      (select: (state: ReturnType<typeof module.useSettingsStore.getState>) => unknown) =>
        select(module.useSettingsStore.getState()),
      module.useSettingsStore,
    ),
  }
})
vi.mock('@/features/resource-registry/registry.store', async original => {
  const module = await original<typeof import('@/features/resource-registry/registry.store')>()
  return {
    ...module,
    /**
     * Evaluate a selector against the global resource table.
     * @param select - Selector for the registry snapshot.
     * @returns The selected resource table state.
     */
    useGlobalResourceTable: (
      select: (state: ReturnType<typeof module.useGlobalResourceTable.getState>) => unknown,
    ) => select(module.useGlobalResourceTable.getState()),
  }
})

/** Inspect retained panel controls and their actual callbacks. */
type Props = {
  children?: ReactNode
  hidden?: boolean
  'aria-label'?: string
  onClick?: () => void
  onChange?: (event: { target: { value: string } }) => void
  value?: string
  view?: ResultListView
  onViewChange?: (view: ResultListView) => void
}
/**
 * Flatten the rendered element tree for control lookup.
 * @param node - React subtree to search.
 * @returns React elements in traversal order.
 */
const elements = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
/**
 * Reset the hook cursor and render the summary under test.
 * @param showDetails - Whether to show summary details in this render.
 * @returns The rendered elements available for queries.
 */
const render = (showDetails = true) => {
  hooks.cursor = 0
  return elements(CoreResultSummary({ showDetails }))
}
/**
 * Find the HUD element in the rendered summary.
 * @returns The summary's SystemHUD element.
 */
const hud = () => fixtureValue(render().find(item => item.type === SystemHUD))
/**
 * Find the expanded detail section.
 * @returns The section labeled as the summary details.
 */
const detailPanel = () =>
  fixtureValue(
    render().find(
      item => item.type === 'section' && item.props['aria-label'] === 'summary.details',
    ),
  )
/**
 * Locate the summary’s disclosure button.
 * @returns The button that expands or collapses summary details.
 */
const toggle = () =>
  fixtureValue(
    fixtureValue(
      render().find(
        item => item.type === 'button' && item.props['aria-label'] === 'summary.details',
      ),
    ).props.onClick,
  )()
const initial = useCanvasStore.getState()
beforeEach(() => {
  hooks.slots = []
  hooks.cursor = 0
  useCanvasStore.setState({
    lastCalculationResult: {
      status: 'success',
      node_results: { machine: { planned_installed: 5 } },
      system_outputs: { 'item:iron': 2 },
    },
    calculationStatus: 'success',
    resultEvidence: {
      environment: useSettingsStore.getState().units,
      resources: { 'item:iron': { name: 'Captured iron', global: false } },
      recipes: { machine: { machine_name: 'Captured machine', system: 'factory' } },
      targets: [{ resourceId: 'item:iron' }],
      netKinds: {},
    },
  })
})
afterEach(() => {
  useCanvasStore.setState(initial, true)
})

it('retains controlled filters and the detail subtree across close, menu hiding and replacement calculations', () => {
  expect(detailPanel().props.hidden).toBe(true)
  toggle()
  expect(detailPanel().props.hidden).toBe(false)
  const view: ResultListView = {
    resourceQuery: 'iron',
    categoryId: 'item',
    resourceSort: 'quantity',
    machineQuery: 'machine',
    machineSort: 'planned',
  }
  fixtureValue(hud().props.onViewChange)(view)
  const before = useCanvasStore.getState()
  toggle()
  expect(detailPanel().props.hidden).toBe(true)
  expect(hud().props.view).toEqual(view)
  toggle()
  expect(
    fixtureValue(
      render(false).find(
        item => item.type === 'section' && item.props['aria-label'] === 'summary.details',
      ),
    ).props.hidden,
  ).toBe(true)
  expect(hud().props.view).toEqual(view)
  expect(useCanvasStore.getState()).toBe(before)
  useCanvasStore.setState({
    lastCalculationResult: { status: 'success', system_outputs: { 'item:copper': 7 } },
  })
  expect(hud().props.view).toEqual(view)
  expect(hud().props).toHaveProperty('result', useCanvasStore.getState().lastCalculationResult)
})

it('keeps list controls absent when no result exists without discarding their state', () => {
  const view: ResultListView = {
    resourceQuery: 'iron',
    categoryId: 'item',
    resourceSort: 'quantity',
    machineQuery: '',
    machineSort: 'name',
  }
  fixtureValue(hud().props.onViewChange)(view)
  const result = useCanvasStore.getState().lastCalculationResult
  useCanvasStore.setState({ lastCalculationResult: null })
  expect(render().some(item => item.type === SystemHUD)).toBe(false)
  useCanvasStore.setState({ lastCalculationResult: result })
  expect(hud().props.view).toEqual(view)
})

it('applies independent list controls and clears filters without resetting sort, summary or model', () => {
  const before = useCanvasStore.getState()
  const preview = fixtureValue(render().find(item => item.type === ResultResourceRow)).props
  /**
   * Render the HUD’s controls from its current props.
   * @returns HUD elements available for control lookup.
   */
  const controls = () => elements(SystemHUD(hud().props as ComponentProps<typeof SystemHUD>))
  /**
   * Invoke the labeled control with a synthetic input value.
   * @param label - Accessible name identifying the control.
   * @param value - Value carried by the synthetic change event.
   * @returns {void} Applies the change to the control's handler.
   */
  const change = (label: string, value: string) =>
    fixtureValue(
      fixtureValue(controls().find(item => item.props['aria-label'] === label)).props.onChange,
    )({
      target: { value },
    })
  change('summary.resourceSearch', 'iron')
  change('summary.category', 'item')
  change('summary.resourceSort', 'quantity')
  change('summary.machineSearch', 'missing')
  change('summary.machineSort', 'planned')
  expect(hud().props.view).toEqual({
    resourceQuery: 'iron',
    categoryId: 'item',
    resourceSort: 'quantity',
    machineQuery: 'missing',
    machineSort: 'planned',
  })
  const resourceClear = fixtureValue(controls().filter(item => item.type === 'button')[0])
  fixtureValue(resourceClear.props.onClick)()
  expect(hud().props.view).toEqual({
    resourceQuery: '',
    categoryId: '',
    resourceSort: 'quantity',
    machineQuery: 'missing',
    machineSort: 'planned',
  })
  fixtureValue(fixtureValue(controls().filter(item => item.type === 'button')[1]).props.onClick)()
  expect(hud().props.view?.machineQuery).toBe('')
  expect(hud().props.view?.machineSort).toBe('planned')
  expect(fixtureValue(render().find(item => item.type === ResultResourceRow)).props).toEqual(
    preview,
  )
  expect(useCanvasStore.getState()).toBe(before)
})
