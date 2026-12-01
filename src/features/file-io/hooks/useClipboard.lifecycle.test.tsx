// @vitest-environment jsdom
import { act, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, click, button } from '../../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../../fixtures/compiler/cases'
import { fixtureValue } from '../../../../fixtures/assertions'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useCanvasGraphRefs } from '@/features/canvas/hooks/useCanvasState'
import { portKey } from '@/common/utils/portAddress'
import { useClipboard } from './useClipboard'
import { readCanvasDocument } from '../canvasDocument'
import type {
  AuthorizedDocumentOperation,
  DocumentOperationResult,
} from '@/common/types/documentOperation'
import { captureDocument } from '../captureDocument'

/** Exercise preparation with an immediate authorized commit; application arbitration has its own real integration suite.
 * @param operation - Feature preparation at the injected application boundary.
 * @returns The synchronous commit result.
 */
async function runDocumentOperation<T>(
  operation: AuthorizedDocumentOperation<T>,
): Promise<DocumentOperationResult<T>> {
  let value!: T
  await operation.prepare(commit => {
    operation.verify()
    value = commit()
  })
  return { status: 'committed', value }
}

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
const identity = {}
const writeText = vi.fn<(text: string) => Promise<void>>()
// Observe the real handlers' completion, including commands that intentionally make no edit.
const commands = vi.fn<(operation: Promise<unknown>) => void>()
beforeEach(() => {
  const fixture = compilerFixture()
  useCanvasStore.setState({
    nodes: fixture.nodes.map(node => ({ ...node, selected: true })),
    edges: fixture.edges,
    networkConfiguration: fixture.configuration,
    groups: [],
  })
  useRecipeStore.setState({ recipes: {} })
  useRecipeStore
    .getState()
    .setRecipe('r', { ...fixtureValue(fixture.recipes.r), machine_name: 'Authoritative recipe' })
  commands.mockClear()
  writeText.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  vi.stubGlobal('alert', vi.fn())
})
afterEach(() =>
  act(() => {
    useCanvasStore.setState(initial.canvas, true)
    useRecipeStore.setState(initial.recipes, true)
    useGlobalResourceTable.setState(initial.registry, true)
  }),
)

/** Mount clipboard commands with actual store subscriptions and undo transactions.
 * @param root0 - Document session properties.
 * @param root0.documentIdentity - Identity retained across ordinary rerenders.
 * @param root0.requestDocumentEdit - Application draft decision boundary.
 * @returns Clipboard and undo controls.
 */
function Harness({
  documentIdentity = identity,
  requestDocumentEdit = action => action(),
}: {
  documentIdentity?: object
  requestDocumentEdit?: (action: () => void) => void
}) {
  const canvas = useCanvasStore()
  const graphRefs = useCanvasGraphRefs()
  const currentIdentity = useRef(documentIdentity)
  useLayoutEffect(() => {
    currentIdentity.current = documentIdentity
  }, [documentIdentity])
  const history = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const clipboard = useClipboard({
    ...graphRefs,
    setNodes: canvas.setNodes,
    setEdges: canvas.setEdges,
    commitEdit: history.commitEdit,
    /**
     * Delete the selected graph in one undoable history edit.
     * @returns {void} Applies the edit through the fixture history.
     */
    onDeleteSelected: () => history.commitEdit(() => useCanvasStore.getState().deleteSelected()),
    /**
     * Read the active fixture document identity at the time of the clipboard operation.
     * @returns The current fixture document identity.
     */
    getDocumentIdentity: () => currentIdentity.current,
    requestDocumentEdit,
    runDocumentOperation,
  })
  return (
    <>
      <button onClick={() => commands(clipboard.handleCopy())}>Copy</button>
      <button onClick={() => commands(clipboard.handleCut())}>Cut</button>
      <button onClick={() => commands(clipboard.handlePaste())}>Paste</button>
      <button onClick={clipboard.handleDuplicate}>Duplicate</button>
      <button onClick={history.undo} disabled={!history.canUndo}>
        Undo
      </button>
    </>
  )
}

it('cuts the moved positions and latest connections when the command starts in the same event', async () => {
  mount(<Harness />)
  const { applyNodeChanges, setEdges } = useCanvasStore.getState()
  const position = { x: 321, y: 123 }
  await act(async () => {
    applyNodeChanges([{ type: 'position', id: 'r', position, dragging: true }])
    applyNodeChanges([{ type: 'position', id: 'r', dragging: false }])
    setEdges([])
    button('Cut').click()
    await fixtureValue(commands.mock.lastCall)[0]
  })
  const text = fixtureValue(writeText.mock.calls[0])[0]
  const copied = readCanvasDocument(JSON.parse(text)).document
  expect(copied.ui.nodes.find(node => node.id === 'r')?.position).toEqual(position)
  expect(copied.ui.edges).toEqual([])
  expect(useCanvasStore.getState().nodes).toEqual([])
  click(button('Undo'))
  expect(useCanvasStore.getState().nodes.find(node => node.id === 'r')?.position).toEqual(position)
})

it('cuts pasted nodes when only the dirty flag changes during the clipboard write', async () => {
  mount(<Harness />)
  const original = useCanvasStore.getState().nodes
  click(button('Copy'))
  await act(() => fixtureValue(commands.mock.lastCall)[0])
  click(button('Paste'))
  await act(() => fixtureValue(commands.mock.lastCall)[0])

  const pasted = useCanvasStore.getState().nodes
  expect(pasted).toHaveLength(original.length * 2)
  expect(pasted.filter(node => node.selected)).toHaveLength(original.length)
  let finish: (() => void) | undefined
  writeText.mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        finish = resolve
      }),
  )
  click(button('Cut'))
  expect(writeText).toHaveBeenCalledTimes(2)
  act(() => {
    const { setDirty, isDirty } = useCanvasStore.getState()
    setDirty(!isDirty)
  })
  expect(useCanvasStore.getState().nodes).toBe(pasted)
  await act(async () => {
    fixtureValue(finish)()
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(
    original.map(node => node.id),
  )
})

it.each(['rejected', 'unavailable'] as const)(
  'preserves nodes when clipboard writing is %s even when reading old data succeeds',
  async failure => {
    mount(<Harness />)
    click(button('Copy'))
    await act(async () => {
      await fixtureValue(commands.mock.lastCall)[0]
    })
    const oldText = fixtureValue(writeText.mock.calls[0])[0]
    const original = useCanvasStore.getState().nodes
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    if (failure === 'rejected') writeText.mockRejectedValue(new Error('denied'))
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: failure === 'rejected' ? writeText : undefined,
        /**
         * Return clipboard text captured before the latest internal copy.
         * @returns A promise resolving to the older clipboard text.
         */
        readText: () => Promise.resolve(oldText),
      },
    })
    click(button('Cut'))
    await act(async () => {
      await fixtureValue(commands.mock.lastCall)[0]
    })
    expect(useCanvasStore.getState().nodes).toBe(original)
    expect(button('Undo').disabled).toBe(true)
  },
)

it('waits for successful writing, cuts once, and restores the complete graph with undo', async () => {
  let finish!: () => void
  writeText.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  mount(<Harness />)
  click(button('Cut'))
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
  expect(button('Undo').disabled).toBe(true)
  await act(async () => {
    finish()
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(0)
  expect(useCanvasStore.getState().edges).toHaveLength(0)
  click(button('Undo'))
  expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['r', 's', 't'])
  expect(useCanvasStore.getState().edges).toHaveLength(2)
  expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe(
    'Authoritative recipe',
  )
  expect(button('Undo').disabled).toBe(true)
})

it.each(['selection', 'replacement', 'recipe', 'unmount'] as const)(
  'retains original objects if %s changes while writing',
  async change => {
    let finish!: () => void
    writeText.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve
        }),
    )
    const view = mount(<Harness />)
    click(button('Cut'))
    if (change === 'selection')
      act(() =>
        useCanvasStore
          .getState()
          .setNodes(
            useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 's' })),
          ),
      )
    if (change === 'replacement') view.render(<Harness documentIdentity={{}} />)
    if (change === 'recipe')
      act(() => {
        useRecipeStore.getState().setRecipe('r', {
          ...fixtureValue(useRecipeStore.getState().recipes.r),
          machine_name: 'Edited during write',
        })
      })
    if (change === 'unmount') view.unmount()
    const original = useCanvasStore.getState().nodes
    await act(async () => {
      finish()
      await fixtureValue(commands.mock.lastCall)[0]
    })
    expect(useCanvasStore.getState().nodes).toBe(original)
    expect(original).toHaveLength(3)
  },
)

it('rechecks object identity after a newly opened draft delays cut approval', async () => {
  let accept!: () => void
  mount(
    <Harness
      requestDocumentEdit={action => {
        accept = action
      }}
    />,
  )
  click(button('Cut'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
  act(() =>
    useCanvasStore.getState().setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node }))),
  )
  const original = useCanvasStore.getState().nodes
  act(() => accept())
  expect(useCanvasStore.getState().nodes).toBe(original)
  expect(button('Undo').disabled).toBe(true)
})

it('lets duplicate supersede a cut whose system write is still pending', async () => {
  let finish!: () => void
  writeText.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  mount(<Harness />)
  click(button('Cut'))
  const cut = fixtureValue(commands.mock.lastCall)[0]

  click(button('Duplicate'))
  expect(useCanvasStore.getState().nodes).toHaveLength(6)

  await act(async () => {
    finish()
    await cut
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
  click(button('Undo'))
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
})

it.each([false, true])(
  'pastes a successfully cut graph into another document when system reading fails: %s',
  async readFails => {
    const view = mount(<Harness />)
    click(button('Cut'))
    await act(async () => {
      await fixtureValue(commands.mock.lastCall)[0]
    })
    const text = fixtureValue(writeText.mock.calls[0])[0]
    expect(useCanvasStore.getState().nodes).toHaveLength(0)
    view.render(<Harness documentIdentity={{}} />)
    vi.stubGlobal('navigator', {
      clipboard: {
        /**
         * Supply fixture clipboard text or simulate a denied browser read.
         * @returns A promise that resolves to fixture text or rejects when read access is denied.
         */
        readText: () => (readFails ? Promise.reject(new Error('denied')) : Promise.resolve(text)),
      },
    })
    click(button('Paste'))
    await act(async () => {
      await fixtureValue(commands.mock.lastCall)[0]
    })
    expect(useCanvasStore.getState().nodes).toHaveLength(3)
    const recipe = fixtureValue(
      useCanvasStore.getState().nodes.find(node => node.type === 'recipeNode'),
    )
    expect(recipe.id).not.toBe('r')
    expect(fixtureValue(useRecipeStore.getState().recipes[recipe.id]).machine_name).toBe(
      'Authoritative recipe',
    )
    expect(useCanvasStore.getState().edges).toHaveLength(2)
  },
)

it('serializes an earlier copy before a later cut so neither system nor fallback can revive the older graph', async () => {
  const finishes: Array<() => void> = []
  let systemText = ''
  writeText.mockImplementation(
    text =>
      new Promise(resolve => {
        finishes.push(() => {
          systemText = text
          resolve()
        })
      }),
  )
  mount(<Harness />)
  click(button('Copy'))
  act(() => {
    useRecipeStore.getState().setRecipe('r', {
      ...fixtureValue(useRecipeStore.getState().recipes.r),
      machine_name: 'Newer cut',
    })
  })
  click(button('Cut'))
  expect(writeText).toHaveBeenCalledTimes(1)
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
  await act(async () => {
    fixtureValue(finishes[0])()
    await fixtureValue(commands.mock.calls[0])[0]
  })
  expect(writeText).toHaveBeenCalledTimes(2)
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
  await act(async () => {
    fixtureValue(finishes[1])()
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(0)
  expect(
    fixtureValue(readCanvasDocument(JSON.parse(systemText)).document.domain.recipes.r).machine_name,
  ).toBe('Newer cut')
  vi.stubGlobal('navigator', {
    clipboard: {
      /**
       * Simulate a browser read denial to exercise clipboard fallback.
       * @returns A rejected promise that represents denied access.
       */
      readText: () => Promise.reject(new Error('denied')),
    },
  })
  click(button('Paste'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  const recipe = fixtureValue(
    useCanvasStore.getState().nodes.find(node => node.type === 'recipeNode'),
  )
  expect(fixtureValue(useRecipeStore.getState().recipes[recipe.id]).machine_name).toBe('Newer cut')
})

it('invalidates a pending paste on unmount before it can write the shared stores', async () => {
  const view = mount(<Harness />)
  click(button('Copy'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  const text = fixtureValue(writeText.mock.calls[0])[0]
  let finish!: (value: string) => void
  vi.stubGlobal('navigator', {
    clipboard: {
      /**
       * Pause the clipboard read until the test explicitly releases it.
       * @returns A promise that resolves when the test supplies clipboard text.
       */
      readText: () =>
        new Promise<string>(resolve => {
          finish = resolve
        }),
    },
  })
  click(button('Paste'))
  view.unmount()
  const original = useCanvasStore.getState().nodes
  await act(async () => {
    finish(text)
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toBe(original)
})

it.each([false, true])(
  'keeps write ordering across remount even if the older write fails: %s',
  async fails => {
    const finishes: Array<() => void> = []
    let systemText = ''
    writeText.mockImplementation(
      text =>
        new Promise((resolve, reject) => {
          const index = finishes.length
          finishes.push(() => {
            if (index === 0 && fails) {
              reject(new Error('denied'))
              return
            }
            systemText = text
            resolve()
          })
        }),
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const view = mount(<Harness />)
    click(button('Copy'))
    view.unmount()
    act(() => {
      useRecipeStore.getState().setRecipe('r', {
        ...fixtureValue(useRecipeStore.getState().recipes.r),
        machine_name: 'New mount cut',
      })
    })
    mount(<Harness documentIdentity={{}} />)
    click(button('Cut'))
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(useCanvasStore.getState().nodes).toHaveLength(3)
    await act(async () => {
      fixtureValue(finishes[0])()
      await fixtureValue(commands.mock.calls[0])[0]
    })
    expect(writeText).toHaveBeenCalledTimes(2)
    await act(async () => {
      fixtureValue(finishes[1])()
      await fixtureValue(commands.mock.lastCall)[0]
    })
    expect(useCanvasStore.getState().nodes).toHaveLength(0)
    expect(
      fixtureValue(readCanvasDocument(JSON.parse(systemText)).document.domain.recipes.r)
        .machine_name,
    ).toBe('New mount cut')
  },
)

it('preserves ordinary copy fallback when the system clipboard is unavailable', async () => {
  vi.stubGlobal('navigator', {})
  mount(<Harness />)
  click(button('Copy'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  click(button('Paste'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
})

it.each(['fallback paste', 'duplicate'] as const)(
  'cleans optional undefined styles and isolates %s from its source',
  async operation => {
    const canvas = useCanvasStore.getState()
    const nodes = canvas.nodes.map(node => ({
      ...node,
      style: { color: '#123456', backgroundColor: undefined },
    }))
    const edges = canvas.edges.map(edge => ({
      ...edge,
      style: { stroke: '#654321', strokeWidth: undefined },
    }))
    const before = structuredClone({ nodes, edges })
    useCanvasStore.setState({ nodes, edges })
    // These optional React Flow style fields can be present with undefined values.
    // Use the in-memory payload so a system JSON write cannot hide lost cleaning.
    vi.stubGlobal('navigator', {})
    mount(<Harness />)
    if (operation === 'fallback paste') {
      click(button('Copy'))
      await act(async () => {
        await fixtureValue(commands.mock.lastCall)[0]
      })
      click(button('Paste'))
      await act(async () => {
        await fixtureValue(commands.mock.lastCall)[0]
      })
    } else click(button('Duplicate'))

    const copiedNodes = useCanvasStore.getState().nodes.slice(nodes.length)
    const copiedEdges = useCanvasStore.getState().edges.slice(edges.length)
    expect(copiedNodes).toHaveLength(nodes.length)
    expect(copiedEdges).toHaveLength(edges.length)
    for (const node of copiedNodes) expect(node.style).toStrictEqual({ color: '#123456' })
    for (const edge of copiedEdges) expect(edge.style).toStrictEqual({ stroke: '#654321' })
    const nodeStyle = fixtureValue(fixtureValue(copiedNodes[0]).style)
    const edgeStyle = fixtureValue(fixtureValue(copiedEdges[0]).style)
    expect(nodeStyle).not.toBe(fixtureValue(nodes[0]).style)
    expect(edgeStyle).not.toBe(fixtureValue(edges[0]).style)
    nodeStyle.color = '#abcdef'
    edgeStyle.stroke = '#fedcba'
    expect({ nodes, edges }).toStrictEqual(before)
    expect(alert).not.toHaveBeenCalled()
  },
)

it('duplicates authoritative recipes, edges and boundary addresses as one reversible edit through real renders', () => {
  mount(<Harness />)
  click(button('Duplicate'))
  const canvas = useCanvasStore.getState()
  expect(canvas.nodes).toHaveLength(6)
  expect(canvas.edges).toHaveLength(4)
  const recipe = fixtureValue(canvas.nodes.slice(3).find(node => node.type === 'recipeNode'))
  const source = fixtureValue(canvas.nodes.slice(3).find(node => node.type === 'sourceNode'))
  expect(fixtureValue(useRecipeStore.getState().recipes[recipe.id]).machine_name).toBe(
    'Authoritative recipe',
  )
  expect(recipe.position).toEqual({ x: 20, y: 20 })
  expect(source.type).toBe('sourceNode')
  const sourcePort = fixtureValue(source.data.ports?.[0])
  expect(sourcePort.portId).not.toBe('s')
  expect(
    canvas.networkConfiguration.ports[portKey(source.id, fixtureValue(sourcePort.portId))],
  ).toEqual(initialPolicy())
  expect(
    canvas.edges
      .slice(2)
      .some(
        edge =>
          edge.source === source.id &&
          edge.target === recipe.id &&
          edge.sourceHandle === sourcePort.portId,
      ),
  ).toBe(true)
  expect(canvas.nodes.slice(0, 3).every(node => node.selected === false)).toBe(true)
  click(button('Undo'))
  expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['r', 's', 't'])
  expect(useCanvasStore.getState().edges).toHaveLength(2)
  expect(useRecipeStore.getState().recipes[recipe.id]).toBeUndefined()
  expect(
    useCanvasStore.getState().networkConfiguration.ports[
      portKey(source.id, fixtureValue(sourcePort.portId))
    ],
  ).toBeUndefined()
  expect(button('Undo').disabled).toBe(true)
  expect(alert).not.toHaveBeenCalled()
})

/** Independently identify the source boundary that must survive duplication.
 * @returns The fixture's source boundary.
 */
function initialPolicy() {
  return fixtureValue(compilerFixture().configuration).ports[portKey('s', 's')]
}

it('retains a copied payload and paste offsets across rerenders but clears the buffer on remount', async () => {
  const view = mount(<Harness />)
  click(button('Copy'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  const copied = readCanvasDocument(JSON.parse(fixtureValue(writeText.mock.calls[0])[0])).document
  expect(fixtureValue(copied.domain.recipes.r).machine_name).toBe('Authoritative recipe')
  view.render(<Harness />)
  click(button('Paste'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
  click(button('Paste'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(9)
  expect(
    useCanvasStore
      .getState()
      .nodes.slice(3, 6)
      .map(node => node.position),
  ).toEqual(Array(3).fill({ x: 30, y: 30 }))
  expect(
    useCanvasStore
      .getState()
      .nodes.slice(6)
      .map(node => node.position),
  ).toEqual(Array(3).fill({ x: 60, y: 60 }))
  view.unmount()
  mount(<Harness />)
  click(button('Paste'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(9)
  expect(button('Undo').disabled).toBe(true)
})

it('rejects a missing recipe authority before copying or duplicating a stale canvas view', async () => {
  mount(<Harness />)
  act(() => useRecipeStore.getState().removeRecipe('r'))
  click(button('Copy'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(alert).toHaveBeenLastCalledWith('Missing recipe: r')
  expect(writeText).not.toHaveBeenCalled()
  click(button('Duplicate'))
  expect(alert).toHaveBeenCalledTimes(2)
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
  expect(useRecipeStore.getState().recipes.r).toBeUndefined()
  expect(button('Undo').disabled).toBe(true)
})

it('supersedes pending reads across rerenders and rejects a read after document replacement', async () => {
  const view = mount(<Harness />)
  click(button('Copy'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  const text = fixtureValue(writeText.mock.calls[0])[0]
  const reads: Array<(value: string) => void> = []
  vi.stubGlobal('navigator', {
    clipboard: {
      /**
       * Queue a clipboard read so the test controls when it resolves.
       * @returns A pending clipboard read whose resolver is queued by the fixture.
       */
      readText: () => new Promise<string>(resolve => reads.push(resolve)),
    },
  })
  click(button('Paste'))
  const olderPaste = fixtureValue(commands.mock.lastCall)[0]
  view.render(<Harness />)
  click(button('Paste'))
  await act(async () => {
    fixtureValue(reads[1])(text)
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
  await act(async () => {
    fixtureValue(reads[0])(text)
    await olderPaste
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
  click(button('Paste'))
  view.render(<Harness documentIdentity={{}} />)
  await act(async () => {
    fixtureValue(reads[2])(text)
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
  click(button('Undo'))
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
  expect(button('Undo').disabled).toBe(true)
})

it('keeps the newer cut pending when the older serialized write succeeds first', async () => {
  const finishes: Array<() => void> = []
  writeText.mockImplementation(
    () =>
      new Promise<void>(resolve => {
        finishes.push(resolve)
      }),
  )
  mount(<Harness />)
  const original = captureDocument()
  click(button('Cut'))
  const olderCut = fixtureValue(commands.mock.lastCall)[0]
  click(button('Cut'))
  const newerCut = fixtureValue(commands.mock.lastCall)[0]
  expect(writeText).toHaveBeenCalledTimes(1)

  await act(async () => {
    fixtureValue(finishes[0])()
    await olderCut
  })
  expect(writeText).toHaveBeenCalledTimes(2)
  expect(captureDocument()).toEqual(original)
  expect(button('Undo').disabled).toBe(true)

  await act(async () => {
    fixtureValue(finishes[1])()
    await newerCut
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(0)
  expect(useCanvasStore.getState().edges).toHaveLength(0)
  click(button('Undo'))
  expect(captureDocument()).toEqual(original)
  expect(button('Undo').disabled).toBe(true)
  expect(alert).not.toHaveBeenCalled()
})

it('ignores an older read that returns first without consuming the newer paste or its offset', async () => {
  mount(<Harness />)
  click(button('Copy'))
  await act(async () => {
    await fixtureValue(commands.mock.lastCall)[0]
  })
  const text = fixtureValue(writeText.mock.calls[0])[0]
  const original = captureDocument()
  const reads: Array<(value: string) => void> = []
  vi.stubGlobal('navigator', {
    clipboard: {
      /**
       * Queue individual browser reads so the test can resolve them in a chosen order.
       * @returns A promise tied to this invocation's queued resolver.
       */
      readText: () =>
        new Promise<string>(resolve => {
          reads.push(resolve)
        }),
    },
  })
  click(button('Paste'))
  const olderPaste = fixtureValue(commands.mock.lastCall)[0]
  click(button('Paste'))
  const newerPaste = fixtureValue(commands.mock.lastCall)[0]

  await act(async () => {
    fixtureValue(reads[0])(text)
    await olderPaste
  })
  expect(captureDocument()).toEqual(original)
  expect(button('Undo').disabled).toBe(true)

  await act(async () => {
    fixtureValue(reads[1])(text)
    await newerPaste
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
  expect(
    useCanvasStore
      .getState()
      .nodes.slice(3)
      .map(node => node.position),
  ).toEqual(Array(3).fill({ x: 30, y: 30 }))
  expect(useCanvasStore.getState().edges).toHaveLength(4)
  const afterFirstPaste = captureDocument()

  click(button('Paste'))
  await act(async () => {
    fixtureValue(reads[2])(text)
    await fixtureValue(commands.mock.lastCall)[0]
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(9)
  expect(
    useCanvasStore
      .getState()
      .nodes.slice(6)
      .map(node => node.position),
  ).toEqual(Array(3).fill({ x: 60, y: 60 }))
  expect(useCanvasStore.getState().edges).toHaveLength(6)
  click(button('Undo'))
  expect(captureDocument()).toEqual(afterFirstPaste)
  click(button('Undo'))
  expect(captureDocument()).toEqual(original)
  expect(button('Undo').disabled).toBe(true)
  expect(alert).not.toHaveBeenCalled()
})
