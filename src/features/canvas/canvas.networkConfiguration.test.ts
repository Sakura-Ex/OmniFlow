import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { GraphNode } from '@/common/types/graphNode'
import {
  emptyNetworkConfiguration,
  type NetworkConfiguration,
} from '@/common/schemas/network.schema'
import { useCanvasStore } from './canvas.store'

// Build persisted keys independently of the address codec under test.
const removedId = '节点:"\\🧪'
const retainedId = '节点:"\\🧪:retained'
const removedKey = JSON.stringify([removedId, '出:口'])
const secondRemovedKey = JSON.stringify([removedId, '端口\n"\\'])
const retainedKey = JSON.stringify([retainedId, '出:口'])
const policy = {
  scopeId: 'document',
  busId: 'default',
  semantics: { kind: 'flow' as const },
  boundary: { kind: 'source' as const, capacity: 7 },
}
const configuration: NetworkConfiguration = {
  version: 1,
  ports: { [removedKey]: policy, [secondRemovedKey]: policy, [retainedKey]: policy },
  machines: {
    [removedId]: { installed: 2, operatingUpper: 1 },
    [retainedId]: { installed: 3, operatingUpper: null },
  },
  minimizeMachines: { priority: 1, weight: 2, scale: 3 },
}
const nodes: GraphNode[] = [removedId, retainedId].map(id => ({
  id,
  type: 'sourceNode',
  position: { x: 0, y: 0 },
  data: {
    ports: [
      { portId: '出:口', category: 'item', id: 'ore', amount: 1 },
      { portId: '端口\n"\\', category: 'item', id: 'water', amount: 2 },
    ],
  },
}))

beforeEach(() => useCanvasStore.getState().resetCanvas())

it.each(['setNodes', 'deleteSelected'] as const)(
  '%s removes only policies owned by removed nodes after loading persisted configuration',
  action => {
    const canvas = useCanvasStore.getState()
    canvas.loadFromDB('canvas', 'project', nodes, [], { x: 0, y: 0, zoom: 1 }, {}, configuration)
    canvas.setGroups([{ id: 'group', name: 'Group', nodeIds: [removedId, retainedId] }])
    canvas.setNodes(nodes.map(node => ({ ...node, selected: node.id === removedId })))
    const notify = vi.fn()
    onTestFinished(useCanvasStore.subscribe(notify))
    if (action === 'setNodes') {
      canvas.setNodes(nodes.filter(node => node.id === retainedId))
    } else {
      canvas.deleteSelected('nodes')
    }
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0]?.[0]).toBe(useCanvasStore.getState())
    expect(useCanvasStore.getState().groups).toEqual([
      { id: 'group', name: 'Group', nodeIds: [retainedId] },
    ])
    expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual([retainedId])
    expect(useCanvasStore.getState().networkConfiguration).toEqual({
      ...configuration,
      ports: { [retainedKey]: policy },
      machines: { [retainedId]: configuration.machines[retainedId] },
    })
  },
)

it('retains configuration on selection, movement, reordering, node addition and edge-only deletion', () => {
  const canvas = useCanvasStore.getState()
  canvas.setNodes(nodes)
  canvas.setNetworkConfiguration(configuration)
  canvas.setNodes(nodes.map(node => ({ ...node, selected: node.id === removedId })))
  expect(useCanvasStore.getState().networkConfiguration).toEqual(configuration)
  canvas.setNodes([...nodes].reverse().map(node => ({ ...node, position: { x: 12, y: 34 } })))
  expect(useCanvasStore.getState().networkConfiguration).toEqual(configuration)
  canvas.setNodes([
    ...nodes,
    { id: 'new', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } },
  ])
  canvas.setEdges([{ id: 'edge', source: removedId, target: retainedId, selected: true }])
  canvas.deleteSelected()
  expect(useCanvasStore.getState().edges).toEqual([])
  expect(useCanvasStore.getState().networkConfiguration).toEqual(configuration)
})

it.each(['setNetworkConfiguration', 'loadFromDB'] as const)(
  '%s rejects invalid external address keys',
  action => {
    const canvas = useCanvasStore.getState()
    const invalid = { ...emptyNetworkConfiguration(), ports: { 'not JSON': policy } }
    expect(() => {
      if (action === 'setNetworkConfiguration') canvas.setNetworkConfiguration(invalid)
      else canvas.loadFromDB('canvas', 'project', nodes, [], { x: 0, y: 0, zoom: 1 }, {}, invalid)
    }).toThrow()
    expect(useCanvasStore.getState().networkConfiguration).toEqual(emptyNetworkConfiguration())
  },
)
