import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { EffectCallback } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { captureMachineLimitBatch } from '@/features/calculation/batchMachineLimits'
import { useWorkspacePreferences } from './workspacePreferences'
import { useWorkspace as renderWorkspaceHook, workspaceSelection } from './useWorkspace'
import { createEditorGuard } from './editorGuard'
import { commitMachineLimitBatch, readMachineLimitBatchInput } from './machineLimitActions'

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  stateRevision: 0,
  effects: [] as (() => void)[],
}))
const isUpdater = vi.hoisted(
  () =>
    (value: unknown): value is (...args: unknown[]) => unknown =>
      typeof value === 'function',
)
vi.mock('react', async original => {
  /**
   * Record a mock effect and its dependencies in the current hook slot.
   * @param callback - Effect callback registered by the hook.
   * @param dependencies - Dependencies used to decide whether the effect runs.
   */
  const effect = (callback: EffectCallback, dependencies: unknown[]) => {
    const index = hooks.cursor++,
      previous = hooks.slots[index] as
        | {
            dependencies: unknown[]
            /** Retain cleanup for the fixture's mocked effect lifecycle. */
            cleanup?: () => void
          }
        | undefined
    if (previous && dependencies.every((value, key) => value === previous.dependencies[key])) return
    previous?.cleanup?.()
    const slot = { dependencies, cleanup: undefined as (() => void) | undefined }
    hooks.slots[index] = slot
    hooks.effects.push(() => {
      slot.cleanup = callback() || undefined
    })
  }
  return {
    ...(await original<typeof import('react')>()),
    /**
     * Pass through the callback without React memoization.
     * @param callback - Function passed to the mocked hook.
     * @returns Original callback supplied by the fixture.
     */
    useCallback: (callback: unknown) => callback,
    /**
     * Evaluate derived data during the current mock render.
     * @param factory - Function that computes the derived value.
     * @returns The current derived value.
     */
    useMemo: (factory: () => unknown) => factory(),
    /**
     * Model React state in the controlled hook fixture.
     * @param initial - Initial value or factory for mocked state.
     * @returns Current state and a setter for the fixture.
     */
    useState: (initial: unknown) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = isUpdater(initial) ? initial() : initial
      return [
        hooks.slots[index],
        (value: unknown) => {
          const next = isUpdater(value) ? value(hooks.slots[index]) : value
          if (next !== hooks.slots[index]) hooks.stateRevision++
          hooks.slots[index] = next
        },
      ]
    },
    /**
     * Model a React ref in the hook fixture.
     * @param current - Initial value for the ref.
     * @returns Ref containing the fixture's current value.
     */
    useRef: (current: unknown) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = { current }
      return hooks.slots[index]
    },
    useEffect: effect,
    useLayoutEffect: effect,
  }
})
vi.mock('./workspacePreferences', async original => {
  const module = await original<typeof import('./workspacePreferences')>()
  return {
    ...module,
    useWorkspacePreferences: Object.assign(
      () => module.useWorkspacePreferences.getState(),
      module.useWorkspacePreferences,
    ),
  }
})
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
  return {
    ...module,
    useCanvasStore: Object.assign(
      (selector: (state: ReturnType<typeof module.useCanvasStore.getState>) => unknown) =>
        selector(module.useCanvasStore.getState()),
      module.useCanvasStore,
    ),
  }
})

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  preferences: useWorkspacePreferences.getState(),
}
const guard = createEditorGuard(),
  activate = vi.fn(),
  identity = {}
const flow = { current: null }
/** Flush the actual selection-coordination effects until the accepted selection settles.
 * @returns Current workspace actions and accepted property target.
 */
function render() {
  for (let pass = 0; pass < 8; pass++) {
    hooks.cursor = 0
    const revision = hooks.stateRevision
    const canvas = useCanvasStore.getState()
    const workspace = renderWorkspaceHook({
      nodes: canvas.nodes,
      edges: canvas.edges,
      flow,
      request: guard.request,
      activate,
    })
    hooks.effects.splice(0).forEach(effect => effect())
    if (
      revision === hooks.stateRevision &&
      canvas.nodes === useCanvasStore.getState().nodes &&
      canvas.edges === useCanvasStore.getState().edges
    )
      return workspace
  }
  throw new Error('Workspace selection did not settle')
}
beforeEach(() => {
  hooks.slots = []
  hooks.cursor = 0
  hooks.effects = []
  guard.reset()
  activate.mockReset()
  vi.stubGlobal('window', {
    /**
     * Return a media query result using the fixture's viewport state.
     * @returns Media query list with the configured match and mocked listeners.
     */
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  })
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  const canvas = useCanvasStore.getState()
  for (const id of ['a', 'b', 'c'])
    canvas.addRecipeNode(
      id,
      {
        recipe_type_id: 'custom_generic',
        recipe_type_parameters: {},
        recipe_id: id,
        machine_name: id,
        system: 'custom',
        mode: 'auto',
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
      },
      { id, type: 'recipeNode', selected: id !== 'c', position: { x: 0, y: 0 }, data: {} },
    )
  useWorkspacePreferences.getState().setPanels({ properties: true, objects: false })
})
afterEach(() => {
  hooks.slots.forEach(slot => {
    if (slot && typeof slot === 'object' && 'cleanup' in slot)
      (slot.cleanup as (() => void) | undefined)?.()
  })
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  useWorkspacePreferences.setState(initial.preferences, true)
  vi.unstubAllGlobals()
})

it.each(['save', 'discard', 'cancel'] as const)(
  'protects a multi-machine draft through a ReactFlow single-selection transition: %s',
  async decision => {
    const accepted = render().target.selection
    const preview = captureMachineLimitBatch(readMachineLimitBatchInput())
    /**
     * Run the supplied mutation immediately in the test.
     * @param action - Action issued by the component through the injected callback.
     * @returns {void}
     */
    const commit = vi.fn((action: () => void) => action()),
      discard = vi.fn()
    guard.register({
      dirty: true,
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () =>
        commitMachineLimitBatch(preview, 4, {
          identity,
          /**
           * Expose the current mocked document identity.
           * @returns Current identity token.
           */
          getDocumentIdentity: () => identity,
          commit,
        }).ok,
      discard,
    })
    useCanvasStore
      .getState()
      .setNodes(
        useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'c' })),
      )
    expect(render().target.selection).toBe(accepted)
    expect(workspaceSelection(useCanvasStore.getState().nodes, [])).toBe(accepted)
    expect(guard.getSnapshot().asking).toBe(true)
    if (decision === 'save') await guard.save()
    else guard[decision]()
    const next = render()
    expect(next.target.selection).toBe(
      decision === 'cancel' ? accepted : JSON.stringify([['c'], []]),
    )
    expect(commit).toHaveBeenCalledTimes(decision === 'save' ? 1 : 0)
    expect(discard).toHaveBeenCalledTimes(decision === 'discard' ? 1 : 0)
  },
)

it('keeps the first pending selection when later single and empty events arrive', async () => {
  const accepted = render().target.selection,
    preview = captureMachineLimitBatch(readMachineLimitBatchInput())
  /**
   * Run the supplied mutation immediately in the test.
   * @param action - Action issued by the component through the injected callback.
   * @returns {void}
   */
  const commit = vi.fn((action: () => void) => action())
  guard.register({
    dirty: true,
    /**
     * Exercise the configured draft-save outcome in the guard.
     * @returns Whether the fixture accepts the draft save.
     */
    save: () =>
      commitMachineLimitBatch(preview, 0, {
        identity,
        /**
         * Expose the current mocked document identity.
         * @returns Current identity token.
         */
        getDocumentIdentity: () => identity,
        commit,
      }).ok,
    discard: vi.fn(),
  })
  useCanvasStore
    .getState()
    .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'c' })))
  render()
  useCanvasStore
    .getState()
    .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: false })))
  expect(render().target.selection).toBe(accepted)
  expect(workspaceSelection(useCanvasStore.getState().nodes, [])).toBe(accepted)
  await guard.save()
  expect(render().target.selection).toBe(JSON.stringify([['c'], []]))
  expect(commit).toHaveBeenCalledOnce()
})

it('does not navigate to an empty selection when saving the old batch fails', async () => {
  const accepted = render().target.selection
  /**
   * Reject the draft save so the guarded operation cannot proceed.
   * @returns False to report the failed save.
   */
  const save = vi.fn(() => false)
  guard.register({ dirty: true, save, discard: vi.fn() })
  useCanvasStore
    .getState()
    .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: false })))
  render()
  await guard.save()
  expect(render().target.selection).toBe(accepted)
  expect(workspaceSelection(useCanvasStore.getState().nodes, [])).toBe(accepted)
  expect(guard.getSnapshot().failed).toBe(true)
})

it.each(['save', 'discard', 'cancel', 'failed-save'] as const)(
  'restores and accepts complete node/edge selection snapshots: %s',
  async decision => {
    useCanvasStore.getState().setEdges([{ id: 'ab', source: 'a', target: 'b', selected: true }])
    const accepted = render().target.selection
    guard.register({
      dirty: true,
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => decision !== 'failed-save',
      discard: vi.fn(),
    })
    useCanvasStore.getState().setSelection({ type: 'explicit', nodeIds: ['c'], edgeIds: [] })
    const requested = workspaceSelection(useCanvasStore.getState().nodes, [])
    const snapshots: string[] = []
    const unsubscribe = useCanvasStore.subscribe(state => {
      snapshots.push(workspaceSelection(state.nodes, state.edges))
    })
    try {
      expect(render().target.selection).toBe(accepted)
      expect(snapshots).toEqual([accepted])
      if (decision === 'save' || decision === 'failed-save') await guard.save()
      else guard[decision]()
      const proceeds = decision === 'save' || decision === 'discard'
      expect(render().target.selection).toBe(proceeds ? requested : accepted)
      expect(snapshots).toEqual(proceeds ? [accepted, requested] : [accepted])
      expect(
        workspaceSelection(useCanvasStore.getState().nodes, useCanvasStore.getState().edges),
      ).toBe(proceeds ? requested : accepted)
    } finally {
      unsubscribe()
    }
  },
)
