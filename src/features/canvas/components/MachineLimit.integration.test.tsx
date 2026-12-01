// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { change, key, mount, required } from '../../../../tests/helpers/reactDom'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { createHistory } from '@/common/utils/history'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useCanvasStore } from '../canvas.store'
import { captureDocumentSnapshot, restoreSnapshot } from '../hooks/useUndoRedo'
import { MachineLimit } from './MachineLimit'

vi.mock('@/common/i18n', () => ({
  /**
   * Expose translation keys as test labels.
   * @returns The translation stub used by editor assertions.
   */
  useTranslation: () => ({
    /**
     * Use the translation key as visible text.
     * @param key - Requested translation key.
     * @returns The key unchanged.
     */
    t: (key: string) => key,
  }),
}))

const original = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState() }
let view: ReturnType<typeof mount> | undefined
beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useCanvasStore.getState().addRecipeNode(
    'r',
    {
      recipe_id: 'r',
      machine_name: 'Fixed',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      duration_seconds: 1,
      inputs: [],
      outputs: [],
      metadata: {},
      mode: 'limit',
      manual_machines: 4,
    },
    { id: 'r', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} },
  )
})
afterEach(() => {
  view?.unmount()
  vi.restoreAllMocks()
  useCanvasStore.setState(original.canvas, true)
  useRecipeStore.setState(original.recipes, true)
})

/**
 * Mount the editor with a real document history transaction.
 * @returns The mounted editor and its document history.
 */
function setup() {
  const history = createHistory({
    /**
     * Capture the editable document before the transaction.
     * @returns The pre-edit canvas document snapshot.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore the document and republish its graph.
     * @param snapshot - Document snapshot to install and publish to the canvas.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  view = mount(
    <DocumentEditProvider value={history.commit}>
      <MachineLimit id="r" />
    </DocumentEditProvider>,
  )
  const input = required<HTMLInputElement>('input')
  act(() => input.focus())
  return { history, input, action: useCanvasStore.getState().setMachineOperatingUpper }
}

it('commits an inline bound with inherited installation and restores it in one undo/redo', () => {
  const { input, history } = setup()
  change(input, '2')
  key(input, 'Enter')
  expect(useCanvasStore.getState().networkConfiguration.machines.r).toEqual({
    installed: 4,
    operatingUpper: 2,
  })
  expect(useCanvasStore.getState().isDirty).toBe(true)
  act(() => history.undo())
  expect(useCanvasStore.getState().networkConfiguration.machines).toEqual({})
  expect(input.value).toBe('')
  expect(history.canUndo()).toBe(false)
  act(() => history.redo())
  expect(input.value).toBe('2')
  expect(history.canRedo()).toBe(false)
})

it('retains invalid drafts, cancels on Escape and keeps unlimited and same-value edits unchanged', () => {
  const { input, history, action } = setup()
  const before = useCanvasStore.getState().networkConfiguration
  for (const value of ['-1', 'Infinity', 'text']) {
    act(() => input.focus())
    change(input, value)
    act(() => input.blur())
    expect(input.value).toBe(value)
    expect(input.getAttribute('aria-invalid')).toBe('true')
  }
  act(() => input.focus())
  key(input, 'Escape')
  expect(input.value).toBe('')
  act(() => input.focus())
  change(input, '   ')
  act(() => input.blur())
  act(() => history.commit(() => action('r', null)))
  expect(input.value).toBe('')
  expect(useCanvasStore.getState().networkConfiguration).toBe(before)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo()).toBe(false)
  act(() => action('r', 0))
  const zero = useCanvasStore.getState().networkConfiguration
  act(() => useCanvasStore.setState({ isDirty: false }))
  act(() => input.focus())
  change(input, '0')
  act(() => input.blur())
  act(() => history.commit(() => action('r', 0)))
  expect(useCanvasStore.getState().networkConfiguration).toBe(zero)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo()).toBe(false)
})

it('reads fresh recipe and configuration owners before React can publish the next render', () => {
  const { input, action } = setup()
  change(input, '2')
  act(() => {
    useRecipeStore.getState().updateRecipe('r', { manual_machines: 8 })
    useCanvasStore.getState().setNetworkConfiguration({
      version: 1,
      ports: {},
      machines: { other: { installed: 10, operatingUpper: 7 } },
    })
    input.blur()
  })
  expect(useCanvasStore.getState().networkConfiguration.machines).toEqual({
    r: { installed: 8, operatingUpper: 2 },
    other: { installed: 10, operatingUpper: 7 },
  })
  act(() => input.focus())
  change(input, '3')
  act(() => {
    const current = useCanvasStore.getState()
    current.setNetworkConfiguration({
      ...current.networkConfiguration,
      machines: {
        ...current.networkConfiguration.machines,
        r: { installed: null, existing: 0, operatingUpper: 9 },
      },
    })
    input.blur()
  })
  expect(useCanvasStore.getState().networkConfiguration.machines.r).toEqual({
    installed: null,
    existing: 0,
    operatingUpper: 3,
  })
  expect(useCanvasStore.getState().networkConfiguration.machines.other?.operatingUpper).toBe(7)
  expect(useCanvasStore.getState().setMachineOperatingUpper).toBe(action)
})

it('retains the render-value guard even when live policy changes before blur', () => {
  useCanvasStore.getState().setMachineOperatingUpper('r', 2)
  const { input, history } = setup()
  change(input, '2')
  act(() => {
    useCanvasStore.getState().setMachineOperatingUpper('r', 9)
    input.blur()
  })
  expect(input.value).toBe('9')
  expect(history.canUndo()).toBe(false)
})

it.each(['removed node', 'changed type', 'missing recipe'] as const)(
  'skips a %s using a retained action without writes or history',
  changeOwner => {
    const { input, action, history } = setup()
    change(input, '2')
    act(() => {
      if (changeOwner === 'removed node') useCanvasStore.getState().setNodes([])
      if (changeOwner === 'changed type')
        useCanvasStore
          .getState()
          .setNodes([
            { id: 'r', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } },
          ])
      if (changeOwner === 'missing recipe') useRecipeStore.getState().removeRecipe('r')
      const before = useCanvasStore.getState()
      if (changeOwner === 'missing recipe') action('r', 2)
      else input.blur()
      expect(useCanvasStore.getState()).toBe(before)
    })
    expect(history.canUndo()).toBe(false)
  },
)

it('retains synchronous subscriber changes after the policy setter publishes', () => {
  const { input, history } = setup()
  let notified = false
  const unsubscribe = useCanvasStore.subscribe(state => {
    if (notified || state.networkConfiguration.machines.r?.operatingUpper !== 2) return
    notified = true
    state.setNodes([
      ...state.nodes,
      { id: 'late', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } },
    ])
    useCanvasStore.getState().setMachineOperatingUpper('r', 6)
  })
  try {
    change(input, '2')
    act(() => input.blur())
    expect(input.value).toBe('6')
    expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['r', 'late'])
    act(() => history.undo())
    expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['r'])
    expect(useCanvasStore.getState().networkConfiguration.machines).toEqual({})
    expect(history.canUndo()).toBe(false)
  } finally {
    unsubscribe()
  }
})

it('uses existing numeric, full-configuration and inherited-installation validation without writes', () => {
  const { action } = setup()
  for (const value of [-1, NaN, Infinity]) {
    const before = useCanvasStore.getState()
    expect(() => action('r', value)).toThrow()
    expect(useCanvasStore.getState()).toBe(before)
  }
  const canvas = useCanvasStore.getState()
  act(() =>
    useCanvasStore.setState({
      networkConfiguration: {
        ...canvas.networkConfiguration,
        machines: { other: { installed: null, operatingUpper: -1 } },
      },
    }),
  )
  const invalid = useCanvasStore.getState()
  expect(() => action('r', null)).toThrow()
  expect(useCanvasStore.getState()).toBe(invalid)
  act(() => useCanvasStore.setState({ networkConfiguration: canvas.networkConfiguration }))
  useRecipeStore.getState().updateRecipe('r', { manual_machines: undefined })
  expect(() => action('r', 2)).toThrow('Fixed installation count required')
  expect(useCanvasStore.getState().networkConfiguration).toBe(canvas.networkConfiguration)
})

it('propagates a patched setter failure, rolls back real history and retains the input draft for retry', () => {
  const { input, history, action } = setup()
  const before = useCanvasStore.getState().networkConfiguration
  const setter = useCanvasStore.getState().setNetworkConfiguration
  vi.spyOn(useCanvasStore.getState(), 'setNetworkConfiguration').mockImplementationOnce(
    configuration => {
      setter(configuration)
      throw new Error('Write failed')
    },
  )
  expect(() => act(() => history.commit(() => action('r', 2)))).toThrow('Write failed')
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
  expect(history.canUndo()).toBe(false)
  const failures: string[] = []
  /**
   * Record and consume the expected browser error.
   * @param event - Browser error event emitted by the failed edit.
   */
  const onError = (event: ErrorEvent) => {
    failures.push(event.message)
    event.preventDefault()
  }
  window.addEventListener('error', onError)
  vi.spyOn(useCanvasStore.getState(), 'setNetworkConfiguration').mockImplementationOnce(() => {
    throw new Error('UI write failed')
  })
  try {
    change(input, '2')
    act(() => input.blur())
    expect(failures).toEqual(['UI write failed'])
    expect(input.value).toBe('2')
    expect(history.canUndo()).toBe(false)
    act(() => input.focus())
    key(input, 'Enter')
    expect(useCanvasStore.getState().networkConfiguration.machines.r?.operatingUpper).toBe(2)
    expect(history.canUndo()).toBe(true)
  } finally {
    window.removeEventListener('error', onError)
  }
})
