import { captureNetworkInput } from '@/features/canvas/networkInput'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { useSettingsStore } from '@/features/settings/settings.store'
import { applyTraceSelection, traceInputKey, traceSelectionScope } from './traceSelection'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { createEditorGuard } from './editorGuard'

const initial = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState() }
afterEach(() => {
  useCanvasStore.setState(initial.canvas)
  useRecipeStore.setState(initial.recipes)
})

describe('trace preview boundaries', () => {
  it('preserves selection on draft cancellation and rejects a preview invalidated by saving', async () => {
    const input = compilerFixture()
    useCanvasStore.setState({
      nodes: input.nodes,
      edges: input.edges,
      networkConfiguration: fixtureValue(input.configuration),
    })
    useRecipeStore.setState({ recipes: input.recipes })
    const baseline = traceInputKey(captureNetworkInput().input),
      guard = createEditorGuard()
    const setSelection = vi.fn(useCanvasStore.getState().setSelection)
    let outcome: string | undefined
    guard.register({
      dirty: true,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => {
        useRecipeStore.setState({
          recipes: {
            ...input.recipes,
            r: { ...fixtureValue(input.recipes.r), duration_seconds: 2 },
          },
        })
        return true
      },
    })
    /** Apply the fixture trace after the test guard authorizes it. */
    const apply = () => {
      outcome = applyTraceSelection(
        baseline,
        { nodeIds: ['r'], edgeIds: [], hasPath: true },
        setSelection,
      )
    }
    guard.request(apply)
    expect(guard.getSnapshot().asking).toBe(true)
    expect(outcome).toBeUndefined()
    guard.cancel()
    expect(setSelection).not.toHaveBeenCalled()
    expect(useCanvasStore.getState().nodes).toBe(input.nodes)
    guard.request(apply)
    await guard.save()
    expect(outcome).toBe('stale')
    expect(setSelection).not.toHaveBeenCalled()
    expect(useCanvasStore.getState().nodes).toBe(input.nodes)
  })
  it('replaces nodes and edges atomically without changing persisted fields or calculation status', () => {
    const input = compilerFixture()
    useCanvasStore.setState({
      nodes: input.nodes,
      edges: input.edges,
      networkConfiguration: fixtureValue(input.configuration),
      isDirty: false,
      calculationStatus: 'success',
    })
    useRecipeStore.setState({ recipes: input.recipes })
    const baseline = traceInputKey(captureNetworkInput().input)
    const setSelection = vi.fn(useCanvasStore.getState().setSelection)
    expect(
      applyTraceSelection(baseline, { nodeIds: [], edgeIds: [], hasPath: false }, setSelection),
    ).toBe('empty')
    expect(useCanvasStore.getState().nodes).toBe(input.nodes)
    expect(setSelection).not.toHaveBeenCalled()
    expect(
      applyTraceSelection(
        baseline,
        { nodeIds: ['r', 't'], edgeIds: ['b'], hasPath: true },
        setSelection,
      ),
    ).toBe('applied')
    const canvas = useCanvasStore.getState()
    expect(canvas.nodes.filter(node => node.selected).map(node => node.id)).toEqual(['r', 't'])
    expect(canvas.edges.filter(edge => edge.selected).map(edge => edge.id)).toEqual(['b'])
    expect(traceInputKey(captureNetworkInput().input)).toBe(baseline)
    expect(canvas.isDirty).toBe(false)
    expect(canvas.calculationStatus).toBe('success')
  })
  it('ignores selection changes but invalidates changed recipes and connections', () => {
    const fixture = compilerFixture()
    const input = {
      ...fixture,
      configuration: fixtureValue(fixture.configuration),
      environment: useSettingsStore.getState().units,
    }
    const before = traceInputKey(input)
    const node = fixtureValue(input.nodes[0])
    const edge = fixtureValue(input.edges[0])
    const recipe = fixtureValue(input.recipes.r)
    node.selected = true
    edge.selected = true
    expect(traceInputKey(input)).toBe(before)
    recipe.duration_seconds = 2
    expect(traceInputKey(input)).not.toBe(before)
    recipe.duration_seconds = 1
    edge.targetHandle = 'missing'
    expect(traceInputKey(input)).not.toBe(before)
  })
  it('keeps a trace applicable after revision and solver projection changes', () => {
    const input = compilerFixture()
    useCanvasStore.setState({
      nodes: input.nodes,
      edges: input.edges,
      networkConfiguration: fixtureValue(input.configuration),
    })
    useRecipeStore.setState({ recipes: input.recipes })
    const baseline = traceInputKey(captureNetworkInput().input)
    useCanvasStore.setState(state => ({
      documentRevision: state.documentRevision + 1,
      nodes: state.nodes.map(node =>
        node.type === 'recipeNode'
          ? { ...node, selected: true, data: { ...node.data, operating_equivalent: 2 } }
          : { ...node, selected: true },
      ),
    }))
    expect(traceInputKey(captureNetworkInput().input)).toBe(baseline)
    expect(
      applyTraceSelection(
        baseline,
        { nodeIds: ['r'], edgeIds: [], hasPath: true },
        useCanvasStore.getState().setSelection,
      ),
    ).toBe('applied')
    expect(
      useCanvasStore
        .getState()
        .nodes.filter(node => node.selected)
        .map(node => node.id),
    ).toEqual(['r'])
    expect(useCanvasStore.getState().nodes.find(node => node.id === 'r')?.data).toMatchObject({
      operating_equivalent: 2,
    })
  })
  it('separates hidden, partially visible and unmeasured objects at the current zoom', () => {
    const base = { data: {}, position: { x: 10, y: 10 }, width: 20, height: 20 }
    const nodes = [
      { ...base, id: 'inside' },
      { ...base, id: 'partial', position: { x: 40, y: 10 } },
      { ...base, id: 'hidden', hidden: true },
      { ...base, id: 'unknown', width: undefined },
    ]
    expect(
      traceSelectionScope(nodes, { x: 0, y: 0, zoom: 2 }, { width: 100, height: 100 }),
    ).toEqual({ hidden: 1, outside: 1, unknown: 1 })
  })
})
