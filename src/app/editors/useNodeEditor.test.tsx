// @vitest-environment jsdom
import { act, useEffect, type ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, click, button, required } from '../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { fixtureValue } from '../../../fixtures/assertions'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { EndpointEditor } from '@/features/endpoint/components/EndpointEditor'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocumentSnapshot, useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useNodeEditor } from './useNodeEditor'
import { WorkspaceProperties } from '@/app/workspace/WorkspaceProperties'
import { EditorDraftContext, type EditorDraft } from '@/common/components/EditorDraftContext'
import { getLocale, setLocale, t } from '@/common/i18n'

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
const onError = vi.fn(),
  updateNodeInternals = vi.fn()
beforeEach(() => {
  const fixture = compilerFixture()
  useCanvasStore.setState({
    nodes: fixture.nodes,
    edges: fixture.edges,
    networkConfiguration: fixture.configuration,
    groups: [],
  })
  useRecipeStore.setState({ recipes: {} })
  useRecipeStore.getState().setRecipe('r', fixtureValue(fixture.recipes.r))
  onError.mockReset()
  updateNodeInternals.mockReset()
})
afterEach(() =>
  act(() => {
    useCanvasStore.setState(initial.canvas, true)
    useRecipeStore.setState(initial.recipes, true)
    useGlobalResourceTable.setState(initial.registry, true)
  }),
)

/** Exercise editor actions with the real document transaction and subscription lifecycle.
 * @param root0 - Controlled external write boundary.
 * @param root0.observe - Receive the editor actions from each committed render.
 * @param root0.writeNodes - Apply a canvas write or inject a storage failure.
 * @returns Editor controls and observable draft state.
 */
function Harness({
  observe,
  writeNodes = useCanvasStore.getState().setNodes,
}: {
  observe?: (editor: ReturnType<typeof useNodeEditor>) => void
  writeNodes?: ReturnType<typeof useCanvasStore.getState>['setNodes']
}) {
  const canvas = useCanvasStore()
  const history = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const editor = useNodeEditor({
    setNodes: writeNodes,
    commitEdit: history.commitEdit,
    onError,
    updateNodeInternals,
  })
  useEffect(() => observe?.(editor), [editor, observe])
  return (
    <>
      <button onClick={() => editor.handleEditNode('r')}>Open recipe</button>
      <button onClick={() => editor.handleEditNode('absent')}>Open missing</button>
      <button onClick={editor.handleCloseEditor}>Close recipe</button>
      <button
        onClick={() => {
          const draft = editor.editingNode
          if (draft)
            editor.handleSaveEditor('r', {
              ...draft.data,
              machine_name: `${draft.data.machine_name}!`,
            })
        }}
      >
        Save recipe
      </button>
      <button onClick={() => editor.handleEditEndpoint('s', 'source', { ports: [] })}>
        Open endpoint
      </button>
      <button onClick={() => editor.handleEditEndpoint('absent', 'source', { ports: [] })}>
        Open missing endpoint
      </button>
      <button onClick={editor.handleCloseEndpointEditor}>Close endpoint</button>
      <button
        onClick={() =>
          editor.handleSaveEndpoint('s', {
            ports: (editor.editingEndpoint?.data.ports ?? []).map(port => ({
              ...port,
              amount: port.amount + 1,
            })),
          })
        }
      >
        Save endpoint
      </button>
      <button onClick={history.undo} disabled={!history.canUndo}>
        Undo
      </button>
      <output data-editor="recipe">{JSON.stringify(editor.editingNode)}</output>
      <output data-editor="endpoint">{JSON.stringify(editor.editingEndpoint)}</output>
    </>
  )
}

/** Read the mounted editor's externally observable draft state.
 * @param kind - Editor target to inspect.
 * @returns Serialized draft state from the DOM.
 */
function state(kind: 'recipe' | 'endpoint'): unknown {
  return JSON.parse(required(`output[data-editor="${kind}"]`).textContent)
}

it('opens authoritative isolated drafts and refreshes the baseline across saves, close, reopen and undo', () => {
  mount(<Harness />)
  click(button('Open recipe'))
  expect(state('recipe')).toMatchObject({ id: 'r', sessionId: 1, data: { machine_name: 'test' } })
  click(button('Save recipe'))
  expect(state('recipe')).toMatchObject({ data: { machine_name: 'test!' } })
  expect(useCanvasStore.getState().nodes.find(node => node.id === 'r')?.data.label).toBe('test!')
  click(button('Save recipe'))
  expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('test!!')
  expect(updateNodeInternals.mock.calls).toEqual([['r'], ['r']])
  expect(onError).not.toHaveBeenCalled()
  click(button('Close recipe'))
  expect(state('recipe')).toBeNull()
  click(button('Undo'))
  expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('test!')
  click(button('Open recipe'))
  expect(state('recipe')).toMatchObject({ sessionId: 2, data: { machine_name: 'test!' } })
})

it('retains the open draft on a concurrent authority change or deletion and refuses missing opens', () => {
  mount(<Harness />)
  click(button('Open recipe'))
  const draft = state('recipe')
  act(() => useRecipeStore.getState().updateRecipe('r', { machine_name: 'External edit' }))
  expect(state('recipe')).toEqual(draft)
  click(button('Save recipe'))
  expect(onError).toHaveBeenLastCalledWith('conflict')
  expect(state('recipe')).toEqual(draft)
  expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('External edit')
  act(() => useRecipeStore.getState().removeRecipe('r'))
  click(button('Save recipe'))
  expect(onError).toHaveBeenLastCalledWith('missing')
  click(button('Open missing'))
  expect(state('recipe')).toEqual(draft)
  expect(updateNodeInternals).not.toHaveBeenCalled()
  expect(button('Undo').disabled).toBe(true)
})

it('opens endpoints from the current store and keeps repeated commits and sessions independent', () => {
  mount(<Harness />)
  click(button('Open endpoint'))
  expect(state('endpoint')).toMatchObject({
    id: 's',
    sessionId: 1,
    data: { ports: [{ id: 'ore', amount: 10 }] },
  })
  click(button('Save endpoint'))
  click(button('Save endpoint'))
  expect(state('endpoint')).toMatchObject({ data: { ports: [{ amount: 12 }] } })
  expect(updateNodeInternals.mock.calls).toEqual([['s'], ['s']])
  click(button('Undo'))
  const saved = fixtureValue(useCanvasStore.getState().nodes.find(node => node.id === 's'))
  expect(saved.type === 'sourceNode' && saved.data.ports?.[0]?.amount).toBe(11)
  click(button('Save endpoint'))
  expect(onError).toHaveBeenLastCalledWith('conflict')
  expect(state('endpoint')).toMatchObject({ data: { ports: [{ amount: 12 }] } })
  click(button('Close endpoint'))
  expect(state('endpoint')).toBeNull()
  click(button('Open missing endpoint'))
  expect(onError).toHaveBeenLastCalledWith('missing')
  expect(state('endpoint')).toBeNull()
  click(button('Open endpoint'))
  expect(state('endpoint')).toMatchObject({ sessionId: 2, data: { ports: [{ amount: 11 }] } })
})

it('opens the endpoint payload and baseline from the same captured target', () => {
  mount(<Harness />)
  const canvas = useCanvasStore.getState()
  const later = {
    ...canvas,
    nodes: canvas.nodes.map(node =>
      node.type === 'sourceNode'
        ? {
            ...node,
            data: { ports: [{ portId: 'later', category: 'item', id: 'other', amount: 99 }] },
          }
        : node,
    ),
  }
  const read = vi.spyOn(useCanvasStore, 'getState').mockReturnValue(later)
  read.mockReturnValueOnce(canvas)
  try {
    click(button('Open endpoint'))
  } finally {
    read.mockRestore()
  }
  expect(state('endpoint')).toMatchObject({ data: { ports: [{ id: 'ore', amount: 10 }] } })
  click(button('Save endpoint'))
  expect(onError).not.toHaveBeenCalled()
  expect(state('endpoint')).toMatchObject({ data: { ports: [{ amount: 11 }] } })
})

it.each(['recipe', 'endpoint'] as const)(
  'keeps the next %s session saveable when an old save races with opening it',
  kind => {
    const canvas = useCanvasStore.getState()
    const a = kind === 'recipe' ? 'r' : 's'
    const original = fixtureValue(canvas.nodes.find(node => node.id === a))
    canvas.setNodes([...canvas.nodes, { ...original, id: 'next' }])
    if (kind === 'recipe') {
      const recipes = useRecipeStore.getState()
      recipes.setRecipe('next', {
        ...fixtureValue(recipes.recipes.r),
        machine_name: 'Next',
      })
    }
    let current: ReturnType<typeof useNodeEditor> | undefined
    const open = (id: string) => {
      const actions = fixtureValue(current)
      if (kind === 'recipe') actions.handleEditNode(id)
      else actions.handleEditEndpoint(id, 'source', { ports: [] })
    }
    const save = (actions: ReturnType<typeof useNodeEditor>, id: string, amount: number) => {
      if (kind === 'recipe')
        return actions.handleSaveEditor(id, {
          ...fixtureValue(actions.editingNode?.data),
          machine_name: String(amount),
        })
      return actions.handleSaveEndpoint(id, {
        ports: fixtureValue(actions.editingEndpoint?.data.ports).map(port => ({ ...port, amount })),
      })
    }
    let openDuringWrite = false
    const writeFailure = new Error('write failed after switching sessions')
    let failAfterOpeningNext = false
    mount(
      <Harness
        observe={editor => {
          current = editor
        }}
        writeNodes={nodes => {
          if (failAfterOpeningNext) {
            failAfterOpeningNext = false
            open('next')
            throw writeFailure
          }
          canvas.setNodes(nodes)
          if (openDuringWrite) {
            openDuringWrite = false
            open(a)
          }
        }}
      />,
    )
    act(() => open(a))
    const old = fixtureValue(current)
    const outcomes: ReturnType<typeof save>[] = []
    act(() => {
      open('next')
      outcomes.push(save(old, a, 11))
    })
    expect(state(kind)).toMatchObject({ id: 'next', sessionId: 2 })
    const next = fixtureValue(current)
    act(() => {
      outcomes.push(save(old, a, 12), save(next, 'next', 13))
    })
    expect(state(kind)).toMatchObject(
      kind === 'recipe' ? { data: { machine_name: '13' } } : { data: { ports: [{ amount: 13 }] } },
    )
    expect(outcomes).toEqual([
      { ok: false, reason: 'conflict' },
      { ok: false, reason: 'conflict' },
      { ok: true },
    ])
    expect(onError).not.toHaveBeenCalled()
    openDuringWrite = true
    act(() => expect(save(fixtureValue(current), 'next', 14)).toEqual({ ok: true }))
    expect(state(kind)).toMatchObject({ id: a, sessionId: 3 })
    act(() => expect(save(fixtureValue(current), a, 15)).toEqual({ ok: true }))
    expect(updateNodeInternals.mock.calls).toEqual([['next'], ['next'], [a]])

    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      failAfterOpeningNext = true
      act(() =>
        expect(save(fixtureValue(current), a, 16)).toEqual({
          ok: false,
          reason: 'internal',
          cause: writeFailure,
        }),
      )
      expect(diagnostic).toHaveBeenCalled()
    } finally {
      diagnostic.mockRestore()
    }
    expect(state(kind)).toMatchObject({ id: 'next', sessionId: 4 })
    expect(onError).not.toHaveBeenCalled()
    act(() => expect(save(fixtureValue(current), 'next', 17)).toEqual({ ok: true }))
    expect(onError).not.toHaveBeenCalled()

    click(button('Undo'))
    act(() =>
      expect(save(fixtureValue(current), 'next', 18)).toEqual({
        ok: false,
        reason: 'conflict',
      }),
    )
    expect(onError).toHaveBeenCalledExactlyOnceWith('conflict')
  },
)

it('preserves the endpoint draft after an external edit and refreshes both values after reopening', () => {
  mount(<Harness />)
  click(button('Open endpoint'))
  const draft = state('endpoint')
  act(() => {
    const canvas = useCanvasStore.getState()
    canvas.setNodes(
      canvas.nodes.map(node =>
        node.type === 'sourceNode'
          ? {
              ...node,
              data: { ...node.data, ports: node.data.ports?.map(p => ({ ...p, amount: 20 })) },
            }
          : node,
      ),
    )
  })
  click(button('Save endpoint'))
  expect(onError).toHaveBeenLastCalledWith('conflict')
  expect(state('endpoint')).toEqual(draft)
  expect(updateNodeInternals).not.toHaveBeenCalled()
  click(button('Open endpoint'))
  click(button('Save endpoint'))
  click(button('Save endpoint'))
  expect(state('endpoint')).toMatchObject({ data: { ports: [{ amount: 22 }] } })
  expect(onError).toHaveBeenCalledTimes(1)
})

it.each(['recipe', 'endpoint'] as const)(
  'retains the %s draft after a failed write, reports its cause only to diagnostics, and permits retry',
  kind => {
    const cause = new Error('write failed: private storage path')
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail = true
    try {
      mount(
        <Harness
          writeNodes={nodes => {
            if (fail) throw cause
            useCanvasStore.getState().setNodes(nodes)
          }}
        />,
      )
      click(button(`Open ${kind}`))
      const draft = state(kind)
      const snapshot = captureDocumentSnapshot(useCanvasStore.getState())
      const recipes = structuredClone(useRecipeStore.getState().dumpAll())
      click(button(`Save ${kind}`))
      expect(state(kind)).toEqual(draft)
      expect(captureDocumentSnapshot(useCanvasStore.getState())).toEqual(snapshot)
      expect(useRecipeStore.getState().dumpAll()).toEqual(recipes)
      expect(button('Undo').disabled).toBe(true)
      expect(updateNodeInternals).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledExactlyOnceWith('internal')
      expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Node editor commit failed', {
        kind,
        nodeId: kind === 'recipe' ? 'r' : 's',
        cause,
      })
      expect(document.body.textContent).not.toContain('private storage path')
      fail = false
      click(button(`Save ${kind}`))
      expect(state(kind)).not.toEqual(draft)
      expect(button('Undo').disabled).toBe(false)
      expect(onError).toHaveBeenCalledTimes(1)
    } finally {
      diagnostic.mockRestore()
    }
  },
)

it.each([
  { outcome: 'success', result: { ok: true } },
  { outcome: 'no status', result: undefined },
])('retains the rejected endpoint draft and retries with $outcome', ({ result }) => {
  const save = vi.fn<ComponentProps<typeof EndpointEditor>['onSave']>()
  const register = vi.fn<(draft: EditorDraft | null) => void>()
  save.mockReturnValueOnce({ ok: false }).mockReturnValue(result)
  mount(
    <EditorDraftContext.Provider value={register}>
      <EndpointEditor
        node={{
          id: 's',
          role: 'source',
          data: { ports: [{ id: 'ore', category: 'item', amount: 1, portId: 'port' }] },
        }}
        onClose={() => {}}
        onSave={save}
      />
    </EditorDraftContext.Provider>,
  )

  const routing = required<HTMLInputElement>(`[aria-label="ore: ${t('editor.global')}"]`)
  const saveButton = button(t('canvas.save'))
  click(routing)
  click(saveButton)
  expect(save).toHaveBeenCalledExactlyOnceWith('s', {
    ports: [expect.objectContaining({ id: 'ore', routing_mode: 'global' })],
  })
  expect(routing.checked).toBe(true)
  expect(register.mock.lastCall?.[0]?.dirty).toBe(true)

  click(saveButton)
  expect(save).toHaveBeenCalledTimes(2)
  expect(register.mock.lastCall?.[0]?.dirty).toBe(false)

  click(routing)
  const draft = register.mock.lastCall?.[0]
  if (!draft) throw new Error('Expected the endpoint to register its draft')
  act(() => draft.discard())
  expect(routing.checked).toBe(true)
  expect(register.mock.lastCall?.[0]?.dirty).toBe(false)
})

it('renders safe internal-failure guidance in both UI languages', () => {
  const previousLocale = getLocale()
  const noop = vi.fn()
  try {
    setLocale('en')
    mount(
      <WorkspaceProperties
        workspace={{
          properties: true,
          expanded: false,
          recipeWindow: false,
          target: { id: null, section: 'recipe', selection: '[[],[]]' },
          setRecipeWindow: noop,
          setExpanded: noop,
          closeProperties: noop,
          openProperties: noop,
          locate: noop,
        }}
        nodes={[]}
        edges={[]}
        recipe={null}
        endpoint={null}
        onSaveRecipe={noop}
        onSaveEndpoint={noop}
        registerDraft={noop}
        error="internal"
        getDocumentIdentity={() => 'document'}
        requestEdit={noop}
      />,
    )
    expect(required('[role="alert"]').textContent).toContain(
      'An internal error prevented saving. Your draft has been retained.',
    )
    expect(required('[role="alert"]').textContent).not.toContain('Check the input')
    act(() => setLocale('zh-CN'))
    expect(required('[role="alert"]').textContent).toContain('保存时发生内部错误，草稿已保留。')
    expect(required('[role="alert"]').textContent).not.toContain('请检查输入')
  } finally {
    act(() => setLocale(previousLocale))
  }
})
