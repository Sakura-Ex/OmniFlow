import { afterEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { Children, isValidElement, type ReactNode, type ReactElement } from 'react'
import { getRecipeSupplyTarget } from '@/features/recipe-library/recipeSupply'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { NetworkOverviewPanel } from './NetworkOverviewPanel'
import type { useNetworkInspection } from './useNetworkInspection'

vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Model a React ref in the hook fixture.
   * @returns Ref containing the fixture's current value.
   */
  useRef: () => ({ current: null }),
  /** Provide effect registration in the mocked hooks. */
  useEffect: () => {},
}))
vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @returns Deterministic text derived from the translation key.
     */
    t: (key: string) => key,
  }),
}))
vi.mock('@/features/recipe-library/recipeSupply', () => ({ getRecipeSupplyTarget: vi.fn() }))
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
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
    useRecipeStore: Object.assign(
      (select: (state: ReturnType<typeof module.useRecipeStore.getState>) => unknown) =>
        select(module.useRecipeStore.getState()),
      module.useRecipeStore,
    ),
  }
})
vi.mock('@/features/resource-registry/registry.store', async original => {
  const module = await original<typeof import('@/features/resource-registry/registry.store')>()
  return {
    ...module,
    useGlobalResourceTable: Object.assign(
      (select: (state: ReturnType<typeof module.useGlobalResourceTable.getState>) => unknown) =>
        select(module.useGlobalResourceTable.getState()),
      module.useGlobalResourceTable,
    ),
  }
})
/** Entry-button handlers and enabled state exposed by the inspector. */
type Props = {
  children?: ReactNode
  /** Expose the click handler on the test control. */
  onClick?: () => void
  disabled?: boolean
}
/** Inspect the panel's own actions without rendering nested policy editors.
 * @param node - Network inspector tree.
 * @returns Panel elements.
 */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
afterEach(() => vi.clearAllMocks())

it.each([
  { route: { routing: 'wired' }, label: 'network.wired' },
  {
    route: { routing: 'global', scopeId: 'factory', busId: 'steam' },
    label: 'canvas.global_bus · factory / steam',
  },
])('shows $label and delegates lookup only for eligible input members', ({ route, label }) => {
  /**
   * Build a network member for the fixture target node.
   * @param portId - Identifier of the fixture port.
   * @param direction - Port direction relative to the resource network.
   * @returns Network member with the supplied port identity and direction.
   */
  const member = (portId: string, direction: 'input' | 'output') => ({
    nodeId: 'target',
    portId,
    key: portId,
    direction,
    resourceId: 'item:dust',
    port: { category: 'item', id: 'dust', amount: 1, portId },
    policy: { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' } },
  })
  const eligible = member('in', 'input')
  vi.mocked(getRecipeSupplyTarget).mockImplementation(address => {
    if (address.portId !== 'in') throw new Error('Unavailable target')
    return eligible
  })
  const inspection = {
    network: {
      resourceId: 'item:dust',
      ...route,
      nodeIds: ['target'],
      edgeIds: [],
      members: [eligible, member('blocked', 'input'), member('out', 'output')],
      issues: [],
      limits: [],
      groups: [],
    },
    overview: null,
    environment: createBlankDocument().environment,
    address: 'in',
    close: vi.fn(),
  } as unknown as ReturnType<typeof useNetworkInspection>
  const onFindProducer = vi.fn(),
    before = useCanvasStore.getState()
  const controls = elements(
    NetworkOverviewPanel({
      inspection,
      onLocate: vi.fn(),
      onReturn: vi.fn(),
      canReturn: false,
      onFindProducer,
    }),
  )
  const buttons = controls.filter(
    control => control.type === 'button' && control.props.children === 'supply.find',
  )
  const paragraphs = controls
    .filter(control => control.type === 'p')
    .map(control =>
      Children.toArray(control.props.children)
        .filter(child => typeof child === 'string')
        .join(''),
    )
  expect(paragraphs).toContain(label)
  expect(buttons).toHaveLength(2)
  const available = fixtureValue(buttons[0]).props
  expect(available.disabled).toBe(false)
  expect(fixtureValue(buttons[1]).props.disabled).toBe(true)
  fixtureValue(available.onClick)()
  expect(onFindProducer).toHaveBeenCalledWith({ nodeId: 'target', portId: 'in' })
  expect(useCanvasStore.getState()).toBe(before)
})
