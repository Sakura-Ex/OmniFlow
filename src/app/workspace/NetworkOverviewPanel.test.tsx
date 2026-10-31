import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactNode, type ReactElement } from 'react'
import { getRecipeSupplyTarget } from '@/features/recipe-library/recipeSupply'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { NetworkOverviewPanel } from './NetworkOverviewPanel'
import type { useNetworkInspection } from './useNetworkInspection'

vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useRef: () => ({ current: null }),
  useEffect: () => {},
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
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
type Props = { children?: ReactNode; onClick?: () => void; disabled?: boolean }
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

it('offers lookup only on input members and delegates eligible addresses without mutating the document', () => {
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
      routing: 'wired',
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
  expect(buttons).toHaveLength(2)
  expect(buttons[0].props.disabled).toBe(false)
  expect(buttons[1].props.disabled).toBe(true)
  buttons[0].props.onClick!()
  expect(onFindProducer).toHaveBeenCalledWith({ nodeId: 'target', portId: 'in' })
  expect(useCanvasStore.getState()).toBe(before)
})
