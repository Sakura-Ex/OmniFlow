// @vitest-environment jsdom
import { act } from 'react'
import { expect, it } from 'vitest'
import { mount } from '../../../../tests/helpers/reactDom'
import { emptyNetworkConfiguration } from '@/common/schemas/network.schema'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useCanvasStore } from '../canvas.store'
import { useUndoRedo } from './useUndoRedo'

it('restores complete documents and keeps current selection through undo, redo and rollback', () => {
  const original = useCanvasStore.getState()
  const settings = useSettingsStore.getState()
  let history: ReturnType<typeof useUndoRedo> | undefined
  /** Mount the history owner with the real Canvas setters.
   * @returns No rendered output.
   */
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
  const graphSizesAtUnitChange: number[][] = []
  const stop = useSettingsStore.subscribe(() => {
    const { nodes, edges } = useCanvasStore.getState()
    graphSizesAtUnitChange.push([nodes.length, edges.length])
  })
  try {
    if (!history) throw new Error('History hook did not mount')
    const controller = history
    /**
     * Move the fixture nodes to the supplied horizontal position.
     * @param name - Group name stored by the edit.
     * @param x - New horizontal canvas position.
     * @param installed - Installed machine count applied by the edit.
     */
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

    expect(graphSizesAtUnitChange.length).toBeGreaterThan(0)
    expect(graphSizesAtUnitChange.every(([nodes, edges]) => nodes === 2 && edges === 1)).toBe(true)
    graphSizesAtUnitChange.length = 0
    const environment = {
      ...settings.units,
      definitions: [...settings.units.definitions, { id: 'test-minute', symbol: 'test-min' }],
    }
    act(() =>
      controller.commitEdit(() => {
        change('Different units', 30, 4)
        settings.setEnvironment(environment)
        useCanvasStore.getState().setSelection({ type: 'explicit', nodeIds: ['s'], edgeIds: ['e'] })
      }),
    )
    const result = { status: 'success' as const, system_outputs: { 'item:plate': 3 } }
    act(() => useCanvasStore.getState().setCalculationResult(result))
    const evidence = useCanvasStore.getState().resultEvidence
    expect(evidence).toBeTruthy()
    act(() => controller.undo())
    expect(useSettingsStore.getState().units).toEqual(settings.units)
    expect(useCanvasStore.getState().groups[0]?.nodeIds).toEqual(['s', 't'])
    expect(useCanvasStore.getState().nodes[0]?.selected).toBe(true)
    expect(useCanvasStore.getState().edges[0]?.selected).toBe(true)
    expect(useCanvasStore.getState().calculationStatus).toBe('stale')
    expect(useCanvasStore.getState().lastCalculationResult).toBe(result)
    expect(useCanvasStore.getState().resultEvidence).toBe(evidence)
    act(() => controller.redo())
    expect(useSettingsStore.getState().units).toEqual(environment)
    expect(useCanvasStore.getState().groups[0]).toEqual({
      id: 'g',
      name: 'Different units',
      nodeIds: ['s', 't'],
    })
    expect(useCanvasStore.getState().networkConfiguration.machines.s?.installed).toBe(4)
    expect(graphSizesAtUnitChange).toEqual([
      [2, 1],
      [0, 0],
      [0, 0],
    ])
  } finally {
    stop()
    mounted.unmount()
    useSettingsStore.setState(settings, true)
    useCanvasStore.setState(original, true)
  }
})
