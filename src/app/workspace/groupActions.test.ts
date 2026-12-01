import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import { createHistory } from '@/common/utils/history'
import {
  captureGroupCommand,
  commitGroupCommand,
  type GroupAction,
} from '@/features/canvas/groupCommands'
import { createEditorGuard } from './editorGuard'
import { createGroupActions } from './groupActions'

const initial = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState() }
beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useCanvasStore.getState().setNodes(
    ['a', 'b', 'c'].map(id => ({
      id,
      type: 'sourceNode',
      selected: id !== 'c',
      position: { x: 0, y: 0 },
      data: { ports: [] },
    })),
  )
  useCanvasStore.getState().setGroups([
    { id: 'first', name: 'First', nodeIds: ['a', 'b'] },
    { id: 'second', name: 'Second', nodeIds: ['c'] },
  ])
})
afterEach(() => {
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  vi.restoreAllMocks()
})

/** Exercise the actual draft guard and history around the shared canvas command.
 * @returns Protected group actions, document-session switch and observable history.
 */
function setup() {
  let identity = {}
  const guard = createEditorGuard()
  const history = createHistory({
    /**
     * Capture document inputs from the test store.
     * @returns Snapshot for later restoration.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore the captured test state.
     * @param snapshot - Fixture state to load or restore.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  const commit = vi.fn(history.commit),
    onRejected = vi.fn()
  const request = createGroupActions({
    request: guard.request,
    /**
     * Expose the current mocked document identity.
     * @returns Current identity token.
     */
    getDocumentIdentity: () => identity,
    commit,
    onRejected,
  })
  return {
    request,
    guard,
    history,
    commit,
    onRejected,
    /** Change the identity token to simulate document replacement. */
    switchDocument: () => {
      identity = {}
    },
  }
}

const actions: GroupAction[] = [
  { kind: 'create', name: 'Created' },
  { kind: 'rename', groupId: 'first', name: 'Renamed' },
  { kind: 'ungroup', groupId: 'first' },
  { kind: 'move', target: 'second' },
  { kind: 'move', target: null },
]

it.each(actions)(
  'guards $kind and commits exactly one reversible organization edit',
  async action => {
    const state = setup(),
      before = structuredClone(useCanvasStore.getState().groups),
      onApplied = vi.fn()
    state.guard.register({
      dirty: true,
      /**
       * Report a successful save to the guard.
       * @returns True to admit the pending action.
       */
      save: () => true,
      discard: vi.fn(),
    })
    state.request(action, { onApplied })
    expect(state.guard.getSnapshot().asking).toBe(true)
    expect(state.commit).not.toHaveBeenCalled()
    state.guard.cancel()
    expect(onApplied).not.toHaveBeenCalled()
    expect(useCanvasStore.getState().groups).toEqual(before)
    state.request(action, { onApplied })
    await state.guard.save()
    expect(state.commit).toHaveBeenCalledOnce()
    expect(onApplied).toHaveBeenCalledOnce()
    const after = structuredClone(useCanvasStore.getState().groups)
    expect(after).not.toEqual(before)
    state.history.undo()
    expect(useCanvasStore.getState().groups).toEqual(before)
    expect(state.history.canUndo()).toBe(false)
    state.history.redo()
    expect(useCanvasStore.getState().groups).toEqual(after)
  },
)

it('opens the menu name prompt only after draft resolution and leaves it unopened on cancel', () => {
  const state = setup(),
    /**
     * Simulate naming the new group through the menu.
     * @returns Group name submitted by the fixture.
     */
    resolveName = vi.fn(() => 'Menu name'),
    onApplied = vi.fn()
  state.guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard: vi.fn(),
  })
  state.request(
    { kind: 'rename', groupId: 'first', name: '' },
    { resolveName, selectionSensitive: true, onApplied },
  )
  expect(resolveName).not.toHaveBeenCalled()
  state.guard.cancel()
  expect(resolveName).not.toHaveBeenCalled()
  state.request(
    { kind: 'rename', groupId: 'first', name: '' },
    { resolveName, selectionSensitive: true, onApplied },
  )
  state.guard.discard()
  expect(resolveName).toHaveBeenCalledOnce()
  expect(fixtureValue(useCanvasStore.getState().groups[0]).name).toBe('Menu name')
})

it.each(['selection', 'membership', 'target', 'document'] as const)(
  'rejects a delayed request after its %s changes',
  change => {
    const state = setup(),
      before = structuredClone(useCanvasStore.getState().groups),
      onApplied = vi.fn()
    state.guard.register({
      dirty: true,
      /**
       * Report a successful save to the guard.
       * @returns True to admit the pending action.
       */
      save: () => true,
      discard: vi.fn(),
    })
    state.request({ kind: 'move', target: 'second' }, { onApplied })
    const canvas = useCanvasStore.getState()
    if (change === 'selection')
      canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: node.id === 'c' })))
    const firstGroup = fixtureValue(before[0])
    if (change === 'membership')
      canvas.setGroups([
        { ...firstGroup, nodeIds: ['a'] },
        { ...fixtureValue(before[1]), nodeIds: ['c', 'b'] },
      ])
    if (change === 'target') canvas.setGroups([firstGroup])
    if (change === 'document') state.switchDocument()
    const current = structuredClone(useCanvasStore.getState().groups)
    state.guard.discard()
    expect(state.commit).not.toHaveBeenCalled()
    expect(onApplied).not.toHaveBeenCalled()
    expect(state.onRejected).toHaveBeenCalledOnce()
    expect(useCanvasStore.getState().groups).toEqual(current)
    expect(state.history.canUndo()).toBe(false)
  },
)

it('rejects a changed selected group before opening its delayed menu prompt', () => {
  const state = setup(),
    /**
     * Simulate renaming the existing group through the menu.
     * @returns New group name submitted by the fixture.
     */
    resolveName = vi.fn(() => 'Menu name')
  state.guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard: vi.fn(),
  })
  state.request(
    { kind: 'rename', groupId: 'first', name: '' },
    { selectionSensitive: true, resolveName },
  )
  useCanvasStore.getState().setGroups([{ id: 'first', name: 'Updated', nodeIds: ['a', 'b'] }])
  state.guard.discard()
  expect(resolveName).not.toHaveBeenCalled()
  expect(state.commit).not.toHaveBeenCalled()
})

it.each(['selection', 'membership', 'target', 'document'] as const)(
  'rechecks the latest %s after the name prompt returns',
  change => {
    const state = setup(),
      onApplied = vi.fn()
    let promptedGroups = useCanvasStore.getState().groups
    /**
     * Change the live workspace while the naming prompt is open.
     * @returns Name entered after the workspace change.
     */
    const resolveName = vi.fn(() => {
      const canvas = useCanvasStore.getState()
      if (change === 'selection')
        canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: node.id === 'c' })))
      if (change === 'membership')
        canvas.setGroups(
          canvas.groups.map(group => ({
            ...group,
            nodeIds: group.nodeIds.filter(id => id !== 'a'),
          })),
        )
      if (change === 'target') canvas.setGroups([])
      if (change === 'document') state.switchDocument()
      promptedGroups = useCanvasStore.getState().groups
      return 'Prompted name'
    })
    state.request(
      { kind: 'rename', groupId: 'first', name: '' },
      { selectionSensitive: true, resolveName, onApplied },
    )
    expect(resolveName).toHaveBeenCalledOnce()
    expect(state.onRejected).toHaveBeenCalledWith(change === 'target' ? 'missing' : 'conflict')
    expect(state.commit).not.toHaveBeenCalled()
    expect(onApplied).not.toHaveBeenCalled()
    expect(useCanvasStore.getState().groups).toEqual(promptedGroups)
    expect(state.history.canUndo()).toBe(false)
  },
)

it('applies a prompted name to the latest groups and preserves unrelated graph edits through undo', () => {
  const state = setup()
  state.request(
    { kind: 'rename', groupId: 'first', name: '' },
    {
      /**
       * Supply a group name when the prompted action is admitted.
       * @returns Name selected for the fixture group.
       */
      resolveName: () => {
        const canvas = useCanvasStore.getState()
        canvas.updateNodeData('c', { label: 'Prompt-time endpoint edit' })
        canvas.setGroups([...canvas.groups, { id: 'unrelated', name: 'Added', nodeIds: [] }])
        return 'Prompted name'
      },
    },
  )
  expect(state.onRejected).not.toHaveBeenCalled()
  expect(state.commit).toHaveBeenCalledOnce()
  expect(useCanvasStore.getState().groups).toEqual([
    { id: 'first', name: 'Prompted name', nodeIds: ['a', 'b'] },
    { id: 'second', name: 'Second', nodeIds: ['c'] },
    { id: 'unrelated', name: 'Added', nodeIds: [] },
  ])
  state.history.undo()
  const canvas = useCanvasStore.getState()
  expect(canvas.groups.find(group => group.id === 'first')?.name).toBe('First')
  expect(canvas.groups.some(group => group.id === 'unrelated')).toBe(true)
  expect(canvas.nodes.find(node => node.id === 'c')?.data.label).toBe('Prompt-time endpoint edit')
  expect(state.history.canUndo()).toBe(false)
})

it.each([null, '   '])('leaves document and history intact for prompt value %s', name => {
  const state = setup(),
    before = structuredClone(useCanvasStore.getState().groups),
    onApplied = vi.fn()
  state.request(
    { kind: 'create', name: '' },
    {
      /**
       * Supply a group name when the prompted action is admitted.
       * @returns Name selected for the fixture group.
       */
      resolveName: () => name,
      onApplied,
    },
  )
  expect(state.commit).not.toHaveBeenCalled()
  expect(onApplied).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().groups).toEqual(before)
  expect(state.history.canUndo()).toBe(false)
})

it('validates an independently committed command against its latest target', () => {
  const command = captureGroupCommand({ kind: 'rename', groupId: 'first', name: 'Reviewed' })
  const canvas = useCanvasStore.getState()
  canvas.setGroups(canvas.groups.map(group => ({ ...group, name: 'Changed after capture' })))
  const current = useCanvasStore.getState().groups,
    commit = vi.fn()
  expect(commitGroupCommand(command, commit)).toEqual({ ok: false, reason: 'conflict' })
  expect(commit).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().groups).toEqual(current)
})

it('permits draft saves and unrelated group changes while preserving the reviewed selected targets', async () => {
  const state = setup()
  state.guard.register({
    dirty: true,
    /**
     * Exercise the configured draft-save outcome in the guard.
     * @returns Whether the fixture accepts the draft save.
     */
    save: () => {
      const canvas = useCanvasStore.getState()
      canvas.updateNodeData('a', { label: 'Saved endpoint draft' })
      canvas.setGroups([
        ...canvas.groups,
        { id: 'unrelated', name: 'New empty group', nodeIds: [] },
      ])
      return true
    },
    discard: vi.fn(),
  })
  state.request({ kind: 'create', name: 'New selected area' })
  await state.guard.save()
  expect(state.onRejected).not.toHaveBeenCalled()
  expect(
    useCanvasStore.getState().groups.find(group => group.name === 'New selected area')?.nodeIds,
  ).toEqual(['a', 'b'])
  expect(useCanvasStore.getState().groups.some(group => group.id === 'unrelated')).toBe(true)
})

it('keeps an explicit sidebar group target independent from unrelated selected nodes', () => {
  const state = setup()
  const canvas = useCanvasStore.getState()
  canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: node.id === 'c' })))
  state.guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard: vi.fn(),
  })
  state.request({ kind: 'rename', groupId: 'first', name: 'Explicit target' })
  canvas.setNodes(useCanvasStore.getState().nodes.filter(node => node.id !== 'c'))
  state.guard.discard()
  expect(state.onRejected).not.toHaveBeenCalled()
  expect(fixtureValue(useCanvasStore.getState().groups[0]).name).toBe('Explicit target')
})

it('keeps grouping and undo out of calculation identity and rolls back a failed group write', () => {
  const state = setup(),
    before = structuredClone(useCanvasStore.getState().groups)
  /**
   * Compute the key representing the current graph and calculation input.
   * @returns Key for the current calculation document.
   */
  const key = () => {
    const canvas = useCanvasStore.getState()
    return calculationDocumentKey(
      canvas.nodes,
      canvas.edges,
      useRecipeStore.getState().recipes,
      canvas.networkConfiguration,
      useSettingsStore.getState().units,
    )
  }
  const expected = key(),
    observed: string[] = []
  const stop = useCanvasStore.subscribe(() => observed.push(key()))
  try {
    state.request({ kind: 'move', target: 'second' })
    state.history.undo()
    expect(observed.every(value => value === expected)).toBe(true)
    const failed = setup()
    vi.spyOn(useCanvasStore.getState(), 'setGroups').mockImplementationOnce(groups => {
      useCanvasStore.setState({ groups })
      throw new Error('Failed group write')
    })
    const onApplied = vi.fn()
    expect(() => failed.request({ kind: 'ungroup', groupId: 'first' }, { onApplied })).toThrow(
      'Failed group write',
    )
    expect(useCanvasStore.getState().groups).toEqual(before)
    expect(failed.history.canUndo()).toBe(false)
    expect(onApplied).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})
