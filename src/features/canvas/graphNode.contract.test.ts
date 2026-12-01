import { afterEach, describe, expect, it } from 'vitest'
import { GraphNodeSchema } from '@/common/schemas/graphNode.schema'
import type { GraphNode } from '@/common/types/graphNode'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { applyGraphNodeChanges } from './flowNodeAdapter'
import { useCanvasStore } from './canvas.store'

const source: GraphNode = {
  id: 's',
  type: 'sourceNode',
  position: { x: 1, y: 2 },
  data: { mode: 'infinite', ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }] },
}
const originalCanvas = useCanvasStore.getState()
const originalRecipes = useRecipeStore.getState()
afterEach(() => {
  useCanvasStore.setState(originalCanvas, true)
  useRecipeStore.setState(originalRecipes, true)
})

describe('graph kind and payload boundaries', () => {
  it('normalizes tolerated splitter ratios once while preserving renderer fields', () => {
    const port = { category: 'item', id: 'ore', amount: 1 }
    const raw = {
      id: 'split',
      type: 'splitterNode',
      position: { x: 1, y: 2 },
      selected: true,
      width: 240,
      data: {
        input: { ...port, portId: 'in' },
        outputs: [
          { ...port, portId: 'a', ratio: 0.5 },
          { ...port, portId: 'b', ratio: 0.500000001 },
        ],
        capacity: null,
      },
    }
    const parsed = GraphNodeSchema.safeParse(raw)
    expect(parsed.success).toBe(true)
    if (!parsed.success || parsed.data.type !== 'splitterNode')
      throw new Error('Expected valid splitter')
    expect(parsed.data).toMatchObject({ selected: true, width: 240, position: raw.position })
    expect(parsed.data.data.outputs.map(output => output.ratio)).toEqual([
      0.5 / 1.000000001,
      0.500000001 / 1.000000001,
    ])
    expect(applyGraphNodeChanges([{ type: 'add', item: raw }], [])).toEqual([parsed.data])
    expect(GraphNodeSchema.safeParse({ ...raw, data: { ...raw.data, capacity: -1 } }).success).toBe(
      false,
    )
  })

  it.each([
    { type: 'recipeNode', data: { label: 'Recipe' } },
    { type: 'sourceNode', data: { mode: 'infinite', ports: [] } },
    { type: 'targetNode', data: { mode: 'demand', ports: [] } },
  ])('retains valid $type data and renderer metadata', node => {
    const raw = { ...source, ...node, selected: true, width: 240 }
    expect(GraphNodeSchema.parse(raw)).toEqual(raw)
    expect(applyGraphNodeChanges([{ type: 'add', item: raw }], [])).toEqual([raw])
  })

  it.each([
    { type: 'sourceNode', data: { mode: 'demand', ports: [] } },
    { type: 'targetNode', data: { mode: 'infinite', ports: [] } },
    { type: 'recipeNode', data: { ports: [] } },
    { type: 'splitterNode', data: { ports: [] } },
    { type: 'futureNode', data: {} },
    { type: 'sourceNode', data: { ports: [{ id: 'ore', category: 'item', amount: '1' }] } },
  ])('rejects invalid external $type payloads', invalid => {
    const raw = { ...source, ...invalid }
    expect(GraphNodeSchema.safeParse(raw).success).toBe(false)
    expect(() => applyGraphNodeChanges([{ type: 'add', item: raw }], [])).toThrow()
  })

  it('retains node kind, data identity and calculation results for renderer layout changes', () => {
    const measured = { ...source, data: { ...source.data, actual_amounts: { ore: 3 } } }
    const untouched = { ...source, id: 'other' }
    const [changed, retained] = applyGraphNodeChanges(
      [
        { type: 'position', id: 's', position: { x: 20, y: 30 } },
        { type: 'select', id: 's', selected: true },
      ],
      [measured, untouched],
    )
    if (!changed) throw new Error('Expected renderer to retain the source node')
    expect(changed).toMatchObject({
      type: 'sourceNode',
      position: { x: 20, y: 30 },
      selected: true,
    })
    expect(changed.data).toBe(measured.data)
    expect(changed.data.actual_amounts).toEqual({ ore: 3 })
    expect(retained).toBe(untouched)
    expect(applyGraphNodeChanges([{ type: 'remove', id: 's' }], [measured])).toEqual([])
  })

  it.each([
    { ports: [{ id: 'ore', category: 'item', amount: 'bad' }] },
    { mode: 'demand' },
    { inputs: [] },
  ])('rejects invalid patches atomically', patch => {
    useCanvasStore.setState({ nodes: [source] })
    const before = useCanvasStore.getState()
    expect(() => before.updateNodeData('s', patch)).toThrow()
    expect(useCanvasStore.getState()).toBe(before)
  })

  it('applies valid endpoint patches through the same store entry', () => {
    useCanvasStore.setState({ nodes: [source] })
    useCanvasStore
      .getState()
      .updateNodeData('s', { ports: [{ portId: 'p', id: 'ore', category: 'item', amount: 7 }] })
    expect(useCanvasStore.getState().nodes[0]).toMatchObject({
      type: 'sourceNode',
      data: { ports: [{ portId: 'p', amount: 7 }] },
    })
  })
})
