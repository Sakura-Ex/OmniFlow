import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComponentProps, ReactNode } from 'react'
import { Position } from 'reactflow'
import { useCanvasStore } from '../canvas.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useEdgeDisplayStore } from '@/features/settings/edgeDisplay.store'
import { CustomEdge } from './CustomEdge'

vi.mock('reactflow', async original => ({
  ...(await original<typeof import('reactflow')>()),
  /**
   * Render the label directly in the static fixture.
   * @param root0 - Props passed to the edge label renderer.
   * @param root0.children - Label content normally rendered by React Flow.
   * @returns The label content unchanged.
   */
  EdgeLabelRenderer: ({ children }: { children: ReactNode }) => children,
  /**
   * Render the computed edge path as SVG.
   * @param root0 - Props passed to the mock edge renderer.
   * @param root0.path - SVG path commands computed by the custom edge.
   * @returns An SVG path containing the supplied geometry.
   */
  BaseEdge: ({ path }: { path: string }) => <path d={path} />,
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
vi.mock('@/features/settings/edgeDisplay.store', async original => {
  const module = await original<typeof import('@/features/settings/edgeDisplay.store')>()
  return {
    ...module,
    useEdgeDisplayStore: Object.assign(
      (select: (state: ReturnType<typeof module.useEdgeDisplayStore.getState>) => unknown) =>
        select(module.useEdgeDisplayStore.getState()),
      module.useEdgeDisplayStore,
    ),
  }
})
const canvas = useCanvasStore.getState(),
  registry = useGlobalResourceTable.getState()
afterEach(() => {
  useCanvasStore.setState(canvas, true)
  useGlobalResourceTable.setState(registry, true)
  useEdgeDisplayStore.setState({ showLabels: true })
})

it('shows registered names with exact connection identity, hides labels only, and reports mismatched endpoints', () => {
  const port = { category: 'item', id: 'ore', amount: 1 }
  useCanvasStore.setState({
    nodes: [
      {
        id: 's',
        type: 'sourceNode' as const,
        position: { x: 0, y: 0 },
        data: { label: 'Mine', ports: [{ ...port, portId: 'out' }] },
      },
      {
        id: 't',
        type: 'targetNode' as const,
        position: { x: 300, y: 0 },
        data: { label: 'Delivery', ports: [{ ...port, portId: 'in' }] },
      },
    ],
    edges: [{ id: 'edge', source: 's', target: 't', sourceHandle: 'out', targetHandle: 'in' }],
  })
  useGlobalResourceTable.setState({
    entries: { ...registry.entries, 'item:ore': { fullId: 'item:ore', displayName: 'Iron ore' } },
  })
  const props: ComponentProps<typeof CustomEdge> = {
    id: 'edge',
    source: 's',
    target: 't',
    sourceX: 0,
    sourceY: 0,
    targetX: 300,
    targetY: 0,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    sourceHandleId: 'out',
    targetHandleId: 'in',
  }
  /**
   * Serialize the custom edge to static markup.
   * @returns Static markup for the current edge props.
   */
  const render = () => renderToStaticMarkup(<CustomEdge {...props} />)
  const visible = render()
  expect(visible).toContain('>Iron ore</div>')
  expect(visible).toContain('item:ore')
  expect(visible).toContain('s [out] → t [in]')
  expect(visible).toContain('Mine 输出 → Delivery 输入')
  useEdgeDisplayStore.setState({ showLabels: false })
  const hidden = render()
  expect(hidden).toContain('<path')
  expect(hidden).not.toContain('Iron ore')
  useEdgeDisplayStore.setState({ showLabels: true })
  useCanvasStore.setState({
    nodes: useCanvasStore
      .getState()
      .nodes.map(node =>
        node.type === 'targetNode' && node.id === 't'
          ? { ...node, data: { ...node.data, ports: [{ ...port, id: 'plate', portId: 'in' }] } }
          : node,
      ),
  })
  expect(render()).toContain('>资源未知</div>')
  expect(render()).toContain('两端资源身份不一致')
})
