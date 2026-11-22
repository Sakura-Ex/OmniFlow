// @vitest-environment jsdom
import { act, useLayoutEffect, useRef } from 'react'
import ReactFlow from 'reactflow'
import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest'
import { button, change, click, key, mount, required } from '../../../../../tests/helpers/reactDom'
import { t } from '@/common/i18n'
import type { GraphNodeOf } from '@/common/types/graphNode'
import { useNodeOperations } from '@/features/recipe/hooks/useNodeOperations'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { nodeTypes } from '../../canvas.flowConfig'
import { useCanvasStore } from '../../canvas.store'
import { NodeDataProvider } from '../../contexts/NodeDataContext'
import { useUndoRedo } from '../../hooks/useUndoRedo'

const id = 'splitter'
const resource = { category: 'item', id: 'ore', amount: 1 }
const initialAllocation = [
  ['left', 0.25],
  ['right', 0.75],
] as const
const splitter: GraphNodeOf<'splitterNode'> = {
  id,
  type: 'splitterNode',
  position: { x: 0, y: 0 },
  data: {
    input: { ...resource, portId: 'input' },
    outputs: initialAllocation.map(([portId, ratio]) => ({ ...resource, portId, ratio })),
    capacity: null,
  },
}
const originalCanvas = useCanvasStore.getState()
const originalRecipes = useRecipeStore.getState()
const originalRegistry = useGlobalResourceTable.getState()
const originalDisplay = useNodeDisplayStore.getState()
const originalSettings = useSettingsStore.getState()

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useCanvasStore.getState().addNode(splitter)
  // Supply the layout measurements React Flow needs in jsdom.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      private readonly notify: ResizeObserverCallback

      /** Retain the notification callback.
       * @param notify - Renderer observer callback.
       */
      constructor(notify: ResizeObserverCallback) {
        this.notify = notify
      }

      /** Deliver a synchronous measurement.
       * @param target - Canvas element being observed.
       */
      observe(target: Element) {
        this.notify([{ target } as ResizeObserverEntry], this)
      }
      /** Synchronous measurements leave no queued notifications. */
      unobserve() {}
      /** A synchronous measurement has no background subscription. */
      disconnect() {}
    },
  )
})

afterEach(() => {
  act(() => {
    useCanvasStore.setState(originalCanvas, true)
    useRecipeStore.setState(originalRecipes, true)
    useGlobalResourceTable.setState(originalRegistry, true)
    useNodeDisplayStore.setState(originalDisplay, true)
    useSettingsStore.setState(originalSettings, true)
  })
  vi.restoreAllMocks()
})

/** Render the production node registry with the same editing and history hooks as App.
 * @returns Controlled React Flow and a button invoking the mounted history owner.
 */
function Harness() {
  const canvas = useCanvasStore()
  const history = useUndoRedo(canvas)
  const nodesRef = useRef(canvas.nodes)
  const edgesRef = useRef(canvas.edges)
  useLayoutEffect(() => {
    nodesRef.current = canvas.nodes
    edgesRef.current = canvas.edges
  }, [canvas.nodes, canvas.edges])
  const { updateNodeData } = useNodeOperations({ ...canvas, ...history, nodesRef, edgesRef })
  return (
    <>
      <button type="button" onClick={history.undo} disabled={!history.canUndo}>
        Undo
      </button>
      <NodeDataProvider value={{ updateNodeData }}>
        <ReactFlow nodes={canvas.nodes} edges={canvas.edges} nodeTypes={nodeTypes} />
      </NodeDataProvider>
    </>
  )
}

/**
 * Build the accessible selector for one branch weight.
 * @param branch - One-based branch number used in the accessible label.
 * @returns A CSS selector identifying the branch's input.
 */
const fieldSelector = (branch: number) =>
  `input[aria-label="${t('canvas.branch_weight', { p0: branch })}"]`
/**
 * Locate the requested branch’s weight input.
 * @param branch - One-based number of the branch to edit.
 * @returns The branch's weight input.
 */
const weight = (branch: number) => required<HTMLInputElement>(fieldSelector(branch))
/**
 * Find the button that commits splitter edits.
 * @returns The save button for the splitter editor.
 */
const save = () => button(t('canvas.save'))
/**
 * Find the control that opens splitter settings.
 * @returns The button that opens splitter settings.
 */
const settings = () =>
  required<HTMLButtonElement>(`button[aria-label="${t('canvas.splitter_settings')}"]`)
/**
 * Read the rendered source handle identities for a splitter.
 * @returns Source handle IDs read from the rendered splitter.
 */
const handleIds = () =>
  Array.from(document.querySelectorAll(`.react-flow__handle.source[data-nodeid="${id}"]`), handle =>
    handle.getAttribute('data-handleid'),
  )
/**
 * Build the selector for the advanced settings region.
 * @returns A CSS selector for the advanced settings section.
 */
const advancedSelector = () => `section[aria-label="${t('canvas.advanced_splitter_settings')}"]`

/** Read the allocation and persistent port identities from the real document owner.
 * @returns Committed outputs in their saved order.
 */
function allocation() {
  const node = useCanvasStore.getState().nodes.find(node => node.id === id)
  if (node?.type !== 'splitterNode') throw new Error('Missing fixture splitter')
  return node.data.outputs.map(({ portId, ratio }) => [portId, ratio] as const)
}

it('commits 2:3 on Enter as 40% and 60% while keeping the entered weights visible', () => {
  mount(<Harness />)
  expect([weight(1).value, weight(2).value]).toEqual(['25', '75'])
  expect(allocation()).toEqual(initialAllocation)
  change(weight(1), '2')
  change(weight(2), '3')
  expect(allocation()).toEqual(initialAllocation)
  key(weight(2), 'Enter')
  expect(allocation()).toEqual([
    ['left', 0.4],
    ['right', 0.6],
  ])
  expect([weight(1).value, weight(2).value]).toEqual(['2', '3'])
  click(required(`button[aria-label="${t('canvas.nodeDetails')}"]`))
  const details = required<HTMLDialogElement>('dialog[open]')
  expect(details.textContent).toContain('40%')
  expect(details.textContent).toContain('60%')
  expect(button('Undo').disabled).toBe(false)
})

it('commits a zero branch and keeps its connection port', () => {
  mount(<Harness />)
  change(weight(1), '0')
  expect(weight(1).hasAttribute('aria-invalid')).toBe(false)
  click(save())
  expect(weight(1).value).toBe('0')
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(allocation()).toEqual([
    ['left', 0],
    ['right', 1],
  ])
  expect(handleIds()).toEqual(['left', 'right'])
})

it.each([
  { name: 'all-zero', first: '0', second: '0', error: 'canvas.weights_zero', invalid: false },
  { name: 'negative', first: '-1', second: '75', error: 'canvas.weights_invalid', invalid: true },
  { name: 'blank', first: '', second: '75', error: 'canvas.weights_invalid', invalid: true },
] as const)(
  'keeps the $name draft and original document after rejecting Enter',
  ({ first, second, error, invalid }) => {
    mount(<Harness />)
    change(weight(1), first)
    change(weight(2), second)
    key(weight(1), 'Enter')
    expect(required('[role="alert"]').textContent).toBe(t(error))
    expect([weight(1).value, weight(2).value]).toEqual([first, second])
    expect(weight(1).getAttribute('aria-invalid')).toBe(invalid ? 'true' : null)
    expect(weight(2).hasAttribute('aria-invalid')).toBe(false)
    expect(allocation()).toEqual(initialAllocation)
    expect(button('Undo').disabled).toBe(true)
  },
)

it('clears rejected weights and closes advanced editing on Escape without committing', () => {
  mount(<Harness />)
  click(settings())
  expect(document.querySelector(advancedSelector())).not.toBeNull()
  change(weight(1), '20')
  change(weight(2), '-1')
  key(weight(2), 'Enter')
  expect(required('[role="alert"]').textContent).toBe(t('canvas.weights_invalid'))
  key(weight(2), 'Escape')
  expect(settings().getAttribute('aria-expanded')).toBe('false')
  expect(document.querySelector(advancedSelector())).toBeNull()
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(weight(2).hasAttribute('aria-invalid')).toBe(false)
  expect([weight(1).value, weight(2).value]).toEqual(['25', '75'])
  expect(allocation()).toEqual(initialAllocation)
  expect(button('Undo').disabled).toBe(true)
})

it('exposes the added branch as a connection source only after saving the draft', () => {
  mount(<Harness />)
  click(settings())
  const addBranch = [...required(advancedSelector()).querySelectorAll('button')].find(
    control => control.textContent.trim() === t('canvas.branch'),
  )
  if (!addBranch) throw new Error('Missing add branch button')
  click(addBranch)
  expect(weight(3).value).toBe('0')
  expect(handleIds()).toEqual(['left', 'right'])
  expect(allocation()).toEqual(initialAllocation)
  expect(button('Undo').disabled).toBe(true)
  change(weight(3), '25')
  click(save())
  expect(weight(3).value).toBe('25')
  const portId = allocation()[2]?.[0]
  assert.isOk(portId, 'Expected a persistent ID for the saved branch')
  expect(allocation()).toEqual([
    ['left', 0.2],
    ['right', 0.6],
    [portId, 0.2],
  ])
  expect(handleIds()).toEqual(['left', 'right', portId])
  const handle = required<HTMLElement>(
    `.react-flow__handle.source[data-nodeid="${id}"][data-handleid="${portId}"]`,
  )
  click(handle)
  expect(handle.classList.contains('connecting')).toBe(true)
})

it('lists resource identity, actual flow and branch ports in the details dialog', () => {
  mount(<Harness />)
  click(required(`button[aria-label="${t('canvas.nodeDetails')}"]`))
  const details = required<HTMLDialogElement>('dialog[open]')
  expect(details.textContent).toContain('ore · item / ore')
  expect(details.textContent).toContain(t('canvas.actual_flow'))
  expect(details.textContent).toContain('left')
  expect(details.textContent).toContain('right')
  expect(allocation()).toEqual(initialAllocation)
})

it('retains the dirty draft when toggling advanced editing off and back on', () => {
  mount(<Harness />)
  click(settings())
  change(weight(1), '30')
  click(settings())
  expect(settings().getAttribute('aria-expanded')).toBe('false')
  expect(document.querySelector(advancedSelector())).toBeNull()
  expect(weight(1).value).toBe('30')
  click(settings())
  expect(document.querySelector(advancedSelector())).not.toBeNull()
  expect(weight(1).value).toBe('30')
  expect(allocation()).toEqual(initialAllocation)
})

it('normalizes the surviving branch on save and restores both allocations with one undo', () => {
  mount(<Harness />)
  click(settings())
  click(required(`button[aria-label="${t('canvas.delete_branch', { p0: 1 })}"]`))
  expect(weight(1).value).toBe('75')
  expect(document.querySelector(fieldSelector(2))).toBeNull()
  expect(allocation()).toEqual(initialAllocation)
  expect(button('Undo').disabled).toBe(true)
  click(save())
  expect(allocation()).toEqual([['right', 1]])
  expect(handleIds()).toEqual(['right'])
  click(button('Undo'))
  expect(allocation()).toEqual(initialAllocation)
  expect(handleIds()).toEqual(['left', 'right'])
  expect([weight(1).value, weight(2).value]).toEqual(['25', '75'])
  expect(button('Undo').disabled).toBe(true)
})
