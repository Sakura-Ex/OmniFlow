import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useProblemLocation } from './useProblemLocation'

const state = vi.hoisted<{ value: unknown }>(() => ({ value: null }))
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
  return {
    ...module,
    useCanvasStore: Object.assign(
      (selector: (value: ReturnType<typeof module.useCanvasStore.getState>) => unknown) =>
        selector(module.useCanvasStore.getState()),
      module.useCanvasStore,
    ),
  }
})
vi.mock('@/features/recipe/recipe.store', async original => {
  const module = await original<typeof import('@/features/recipe/recipe.store')>()
  return {
    ...module,
    useRecipeStore: Object.assign(
      (selector: (value: ReturnType<typeof module.useRecipeStore.getState>) => unknown) =>
        selector(module.useRecipeStore.getState()),
      module.useRecipeStore,
    ),
  }
})
vi.mock('@/features/settings/settings.store', async original => {
  const module = await original<typeof import('@/features/settings/settings.store')>()
  return {
    ...module,
    useSettingsStore: Object.assign(
      (selector: (value: ReturnType<typeof module.useSettingsStore.getState>) => unknown) =>
        selector(module.useSettingsStore.getState()),
      module.useSettingsStore,
    ),
  }
})
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Evaluate the memo factory during the fixture render.
   * @param factory - Value factory for the mock calculation.
   * @returns Computed fixture value.
   */
  useMemo: (factory: () => unknown) => factory(),
  /**
   * Pass through the callback without React memoization.
   * @param callback - Function passed to the mocked hook.
   * @returns Original callback supplied by the fixture.
   */
  useCallback: (callback: unknown) => callback,
  /**
   * Model React state in the controlled hook fixture.
   * @returns Current state and a setter for the fixture.
   */
  useState: () => [
    state.value,
    (value: unknown) => {
      state.value = value
    },
  ],
  /**
   * Read the snapshot immediately in the hook fixture.
   * @param _subscribe - Subscription callback ignored by the synchronous fixture.
   * @param getSnapshot - Getter for the current state.
   * @returns Value supplied by the external store getter.
   */
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))

const initial = useCanvasStore.getState()
const nodes = [
  { id: 'a', type: 'sourceNode' as const, position: { x: 0, y: 0 }, data: { ports: [] } },
]
beforeEach(() => useCanvasStore.setState({ nodes }))
const recipes = useRecipeStore.getState()
const settings = useSettingsStore.getState()
afterEach(() => {
  state.value = null
  useCanvasStore.setState(initial, true)
  useRecipeStore.setState(recipes, true)
  useSettingsStore.setState(settings, true)
})

it('does not mutate stores or selection and keeps highlights through view-only changes', () => {
  const node = fixtureValue(nodes[0])
  const canvas = useCanvasStore.getState()
  useProblemLocation().locate({ nodeIds: [node.id] })
  expect(useCanvasStore.getState()).toBe(canvas)
  expect(useRecipeStore.getState()).toBe(recipes)
  useCanvasStore.setState({
    nodes: canvas.nodes.map(item => ({
      ...item,
      selected: item.id !== node.id,
      position: { x: 100, y: 200 },
    })),
  })
  expect(useProblemLocation().nodeIds.has(node.id)).toBe(true)
  useProblemLocation().clear()
  expect(useProblemLocation().location).toBeNull()
})

it('invalidates evidence on document revision even if undo restores identical inputs', () => {
  const node = fixtureValue(nodes[0])
  useProblemLocation().locate({ nodeIds: [node.id] })
  useCanvasStore.getState().invalidateCalculation()
  expect(useProblemLocation().location).toBeNull()
  useCanvasStore.setState({ nodes: nodes, edges: initial.edges })
  expect(useProblemLocation().location).toBeNull()
})

it('rejects changed calculation inputs even before revision invalidation', () => {
  useProblemLocation().locate({ nodeIds: [fixtureValue(nodes[0]).id] })
  useCanvasStore.setState({ nodes: nodes.slice(1) })
  expect(useProblemLocation().location).toBeNull()
})
