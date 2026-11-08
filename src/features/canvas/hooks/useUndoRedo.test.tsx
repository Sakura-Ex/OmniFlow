// @vitest-environment jsdom
import { act } from 'react'
import { expect, it } from 'vitest'
import { mount } from '../../../../tests/helpers/reactDom'
import { emptyNetworkConfiguration } from '@/common/schemas/network.schema'
import { useCanvasStore } from '../canvas.store'
import { useUndoRedo } from './useUndoRedo'

it('captures complete documents in the real hook and retains current selection through undo, redo and rollback', () => {
  const original = useCanvasStore.getState()
  let history: ReturnType<typeof useUndoRedo> | undefined
  /** Mount the real history owner with the document's Canvas setters. */
  function Harness() {
    history = useUndoRedo({ setNodes: original.setNodes, setEdges: original.setEdges })
    return null
  }
  const nodes = ['s', 't'].map(id => ({
    id,
    type: 'sourceNode' as const,
    position: { x: 0, y: 0 },
    data: { ports: [] },
    selected: id === 's',
  }))
  useCanvasStore.setState({
    nodes,
    edges: [{ id: 'e', source: 's', target: 't', selected: true }],
    groups: [{ id: 'g', name: 'Before', nodeIds: ['s', 't'] }],
    networkConfiguration: emptyNetworkConfiguration(),
  })
  const mounted = mount(<Harness />)
  try {
    if (!history) throw new Error('History hook did not mount')
    const controller = history
    const change = (name: string, x: number, installed: number) => {
      useCanvasStore.setState({
        nodes: nodes.map(node => ({ ...node, position: { x, y: 0 } })),
        groups: [{ id: 'g', name, nodeIds: ['s', 't'] }],
        networkConfiguration: {
          ...emptyNetworkConfiguration(),
          machines: { s: { installed, operatingUpper: null } },
        },
      })
    }
    act(() => controller.commitEdit(() => change('After', 20, 3)))
    useCanvasStore.setState({
      nodes: useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 't' })),
      edges: useCanvasStore.getState().edges.map(edge => ({ ...edge, selected: false })),
    })
    act(() => controller.undo())
    expect(useCanvasStore.getState().groups[0]?.name).toBe('Before')
    expect(useCanvasStore.getState().networkConfiguration.machines).toEqual({})
    expect(useCanvasStore.getState().nodes[0]?.position.x).toBe(0)
    expect(
      useCanvasStore
        .getState()
        .nodes.filter(node => node.selected)
        .map(node => node.id),
    ).toEqual(['t'])
    expect(useCanvasStore.getState().edges[0]?.selected).toBe(false)
    act(() => controller.redo())
    expect(useCanvasStore.getState().groups[0]?.name).toBe('After')
    expect(useCanvasStore.getState().networkConfiguration.machines.s?.installed).toBe(3)
    expect(useCanvasStore.getState().nodes[0]?.position.x).toBe(20)
    expect(
      useCanvasStore
        .getState()
        .nodes.filter(node => node.selected)
        .map(node => node.id),
    ).toEqual(['t'])
    expect(() =>
      act(() =>
        controller.commitEdit(() => {
          change('Failed', 90, 99)
          throw new Error('application failed')
        }),
      ),
    ).toThrow('application failed')
    expect(useCanvasStore.getState().groups[0]?.name).toBe('After')
    expect(useCanvasStore.getState().networkConfiguration.machines.s?.installed).toBe(3)
    expect(useCanvasStore.getState().nodes[0]?.position.x).toBe(20)
    // Rollback retains the selection present when the failed action throws.
    expect(
      useCanvasStore
        .getState()
        .nodes.filter(node => node.selected)
        .map(node => node.id),
    ).toEqual(['s'])
    expect(useCanvasStore.getState().edges[0]?.selected).toBe(false)
    act(() => controller.undo())
    expect(useCanvasStore.getState().groups[0]?.name).toBe('Before')
    expect(history.canUndo).toBe(false)
  } finally {
    mounted.unmount()
    useCanvasStore.setState(original, true)
  }
})
