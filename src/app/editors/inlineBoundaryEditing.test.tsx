// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react'
import { ReactFlowProvider } from 'reactflow'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { change, click, key, mount, required } from '../../../tests/helpers/reactDom'
import { portKey } from '@/common/utils/portAddress'
import * as historyModule from '@/common/utils/history'
import { t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { EndpointNode } from '@/features/canvas/components/nodes/EndpointNode'
import { EndpointEditorProvider } from '@/features/canvas/contexts/EndpointEditorContext'
import { captureDocumentSnapshot, useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useCalculation } from '@/features/calculation/hooks/useCalculation'
import {
  BoundaryCommitProvider,
  BoundaryBatchCommitProvider,
} from '@/features/calculation/contexts/PlanningEditorContext'
import { emptyNetworkConfiguration } from '@/features/calculation/networkConfig'
import { useNodeEditor } from './useNodeEditor'

const original = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState() }
const onError = vi.fn(),
  updateNodeInternals = vi.fn()
let current: { editor: ReturnType<typeof useNodeEditor>; history: ReturnType<typeof useUndoRedo> }
beforeEach(() => {
  useRecipeStore.setState({ recipes: {} })
  useCanvasStore.setState({
    nodes: [
      {
        id: 's',
        type: 'sourceNode',
        selected: true,
        position: { x: 12, y: 34 },
        data: {
          ports: ['ore', 'dust'].map((id, index) => ({
            portId: id,
            category: 'item',
            id,
            amount: index ? 70 : 20,
          })),
          actual_amounts: { ore: 1, dust: 3 },
        },
      },
    ],
    edges: [],
    groups: [{ id: 'g', name: 'Materials', nodeIds: ['s'] }],
    viewport: { x: 10, y: 20, zoom: 0.8 },
    networkConfiguration: {
      ...emptyNetworkConfiguration(),
      ports: Object.fromEntries(
        ['ore', 'dust'].map((id, index) => [
          portKey('s', id),
          {
            scopeId: 'scope',
            busId: 'bus',
            semantics: { kind: 'flow' },
            boundary: {
              kind: 'source',
              capacity: index ? 7 : 2,
              cost: { priority: 1, weight: 2, scale: 3 },
            },
          },
        ]),
      ),
    },
    isDirty: false,
    calculationStatus: 'success',
    documentRevision: 10,
  })
  onError.mockReset()
  updateNodeInternals.mockReset()
})
afterEach(() => {
  vi.restoreAllMocks()
  act(() => {
    useCanvasStore.setState(original.canvas, true)
    useRecipeStore.setState(original.recipes, true)
  })
})

/** Mount the production node, contexts, editor and calculation observer on real history.
 * @param props - Endpoint selection for the test card.
 * @param props.endpointId - Persisted endpoint to display; defaults to the source fixture.
 * @returns The actual endpoint card with application-owned editing capabilities.
 */
function Harness({ endpointId = 's' }: { endpointId?: string }) {
  const canvas = useCanvasStore()
  const history = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const editor = useNodeEditor({
    setNodes: canvas.setNodes,
    commitEdit: history.commitEdit,
    updateNodeInternals,
    onError,
  })
  useCalculation()
  useLayoutEffect(() => {
    current = { editor, history }
  })
  const node = canvas.nodes.find(node => node.id === endpointId)
  return (
    <ReactFlowProvider>
      <BoundaryCommitProvider value={editor.commitBoundary}>
        <BoundaryBatchCommitProvider value={editor.commitBoundaries}>
          <EndpointEditorProvider value={{ onEdit: editor.handleEditEndpoint }}>
            {(node?.type === 'sourceNode' || node?.type === 'targetNode') && (
              <EndpointNode
                id={node.id}
                data={node.data}
                role={node.type === 'sourceNode' ? 'source' : 'target'}
              />
            )}
          </EndpointEditorProvider>
        </BoundaryBatchCommitProvider>
      </BoundaryCommitProvider>
    </ReactFlowProvider>
  )
}
/**
 * Read current network configuration from the canvas store.
 * @returns Live canvas network configuration.
 */
const configuration = () => useCanvasStore.getState().networkConfiguration
/**
 * Read the boundary for the named port on the source fixture.
 * @param id - Identifier to resolve in the test fixture.
 * @returns Boundary configured for the given port, when present.
 */
const boundary = (id = 'ore') => configuration().ports[portKey('s', id)]?.boundary
/**
 * Find the decimal quantity editor.
 * @returns Decimal input used by the inline editor.
 */
const quantity = () => required<HTMLInputElement>('input[inputmode="decimal"]')
/**
 * Focus, change, and commit the quantity input.
 * @param value - Value chosen for this test case.
 */
const commitQuantity = (value: string) => {
  const input = quantity()
  act(() => input.focus())
  change(input, value)
  key(input, 'Enter')
}
/**
 * Open the boundary mode selector and choose an option by label.
 * @param label - Visible or accessible label to match.
 */
const choose = (label: string) => {
  click(required<HTMLButtonElement>('[role="combobox"]'))
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    option => option.textContent === label,
  )
  if (!option) throw new Error(`Missing mode: ${label}`)
  click(option)
}
/**
 * Read the detail value following its term label inside a dialog section.
 * @param section - Port section rendered by the node detail dialog.
 * @param label - Localized term text to resolve.
 * @returns Text content of the matching value, when present.
 */
const detailValue = (section: Element, label: string) =>
  [...section.querySelectorAll('dt')].find(term => term.textContent === label)?.nextElementSibling
    ?.textContent
/** Open the node details dialog and return its rendered port sections.
 * @returns Sections rendered by the endpoint card's detail dialog.
 */
const detailSections = () => {
  click(required<HTMLButtonElement>(`button[aria-label="${t('canvas.nodeDetails')}"]`))
  const dialog = required<HTMLDialogElement>('dialog')
  expect(dialog.open).toBe(true)
  return [...dialog.querySelectorAll('section')]
}
/** Return one rendered port section by position, failing when absent.
 * @param sections - Port sections rendered by the node detail dialog.
 * @param index - Zero-based position of the section.
 * @returns The section at the requested position.
 */
const sectionAt = (sections: HTMLElement[], index: number): HTMLElement => {
  const section = sections[index]
  if (section === undefined) throw new Error(`Missing detail section ${index}`)
  return section
}

it.each([
  ['source', 'output', 'source', 'M25 8 A 13 13 0 0 0 12 -5'],
  ['target', 'input', 'target', 'M-1 8 A 13 13 0 0 1 12 -5'],
] as const)(
  'exposes persistent global identities on the real %s endpoint',
  (role, direction, type, path) => {
    const ports = ['a', 'b', 'wired'].map(suffix => ({
      portId: `port-${suffix}`,
      category: 'item',
      id: 'ore',
      amount: 1,
      routing_mode: suffix === 'wired' ? ('wired' as const) : ('global' as const),
    }))
    mount(
      <ReactFlowProvider>
        <EndpointEditorProvider value={{ onEdit: vi.fn() }}>
          <EndpointNode id="endpoint" data={{ ports }} role={role} />
        </EndpointEditorProvider>
      </ReactFlowProvider>,
    )
    expect(document.querySelectorAll('svg[data-port-id]')).toHaveLength(2)
    for (const id of ['port-a', 'port-b']) {
      const icon = required<SVGSVGElement>(`svg[data-port-id="${id}"]`)
      expect(icon.getAttribute('data-port-direction')).toBe(direction)
      expect(icon.querySelector('path')?.getAttribute('d')).toBe(path)
      expect(icon.parentElement?.hasAttribute('data-mode')).toBe(true)
      expect(document.querySelector(`[data-handleid="${id}"]`)).toBeNull()
    }
    const handle = required('[data-handleid="port-wired"]')
    expect(handle.classList.contains(type)).toBe(true)
    expect(document.querySelectorAll('.react-flow__handle')).toHaveLength(1)
    expect(document.querySelector('svg[data-port-id="port-wired"]')).toBeNull()
  },
)

it('lists configured port policies and header entry points in the node dialog', () => {
  mount(<Harness />)
  expect(
    required<HTMLButtonElement>(`button[aria-label="${t('canvas.edit_resources')}"]`),
  ).toBeInstanceOf(HTMLButtonElement)
  expect(
    required<HTMLButtonElement>(`button[aria-label="${t('canvas.supply_settings')}"]`),
  ).toBeInstanceOf(HTMLButtonElement)
  const sections = detailSections()
  expect(sections.map(section => section.querySelector('h3')?.textContent)).toEqual(['ore', 'dust'])
  expect(detailValue(sectionAt(sections, 0), t('canvas.resource_id'))).toBe('item / ore')
  expect(detailValue(sectionAt(sections, 0), t('canvas.actualPrefix'))).toContain('1')
  expect(detailValue(sectionAt(sections, 0), t('canvas.portIdentity'))).toBe('ore')
  expect(detailValue(sectionAt(sections, 0), t('canvas.routingIdentity'))).toBe('wired')
  expect(detailValue(sectionAt(sections, 0), t('canvas.boundaryPolicy'))).not.toBe('')
})

it('renders unconfigured and global-routing ports in the node dialog', () => {
  const ports = [
    { portId: 'wired', category: 'item', id: 'ore', amount: 2 },
    { portId: 'bus', category: 'item', id: 'plate', amount: 3, routing_mode: 'global' as const },
  ]
  mount(
    <ReactFlowProvider>
      <EndpointEditorProvider value={{ onEdit: vi.fn() }}>
        <EndpointNode id="s" data={{ ports, actual_amounts: { wired: 1 } }} role="source" />
      </EndpointEditorProvider>
    </ReactFlowProvider>,
  )
  const sections = detailSections()
  expect(sections.map(section => section.querySelector('h3')?.textContent)).toEqual([
    'ore',
    'plate',
  ])
  expect(detailValue(sectionAt(sections, 0), t('canvas.actualPrefix'))).toContain('1')
  expect(detailValue(sectionAt(sections, 0), t('canvas.routingIdentity'))).toBe('wired')
  expect(detailValue(sectionAt(sections, 1), t('canvas.actualPrefix'))).toContain('—')
  expect(detailValue(sectionAt(sections, 1), t('canvas.portIdentity'))).toBe('bus')
  expect(detailValue(sectionAt(sections, 1), t('canvas.routingIdentity'))).toBe(
    'global · document / default',
  )
})

it('commits real numeric fields independently, retaining policy, graph, selection, viewport and result data', () => {
  mount(<Harness />)
  const before = useCanvasStore.getState()
  commitQuantity('3')
  commitQuantity('4')
  expect(boundary()).toMatchObject({ kind: 'source', capacity: 4, cost: { weight: 2 } })
  expect(useCanvasStore.getState()).toMatchObject({ isDirty: true, calculationStatus: 'stale' })
  expect(useCanvasStore.getState().documentRevision).toBeGreaterThan(before.documentRevision)
  for (const field of ['nodes', 'edges', 'groups', 'viewport', 'lastCalculationResult'] as const)
    expect(useCanvasStore.getState()[field]).toBe(before[field])
  expect(configuration().ports[portKey('s', 'ore')]).toMatchObject({
    scopeId: 'scope',
    busId: 'bus',
  })
  expect(boundary('dust')).toMatchObject({ capacity: 7 })
  act(() => current.history.undo())
  expect(boundary()).toMatchObject({ capacity: 3 })
  act(() => current.history.undo())
  expect(boundary()).toMatchObject({ capacity: 2 })
  expect(current.history.canUndo).toBe(false)
  act(() => current.history.redo())
  expect(boundary()).toMatchObject({ capacity: 3 })
  expect(onError).not.toHaveBeenCalled()
  expect(updateNodeInternals).not.toHaveBeenCalled()
})

it('changes all real card resources in one transaction and retains the open editor session and DOM', () => {
  mount(<Harness />)
  act(() => current.editor.handleEditEndpoint('s', 'source', { ports: [] }))
  const draft = current.editor.editingEndpoint
  const card = required('[role="combobox"]')
  choose(t('canvas.unlimited_supply'))
  expect(boundary()).toMatchObject({ capacity: null })
  expect(boundary('dust')).toMatchObject({ capacity: null })
  expect(required('[role="combobox"]')).toBe(card)
  expect(current.editor.editingEndpoint).toBe(draft)
  act(() => current.history.undo())
  expect(boundary()).toMatchObject({ capacity: 2 })
  expect(boundary('dust')).toMatchObject({ capacity: 7 })
  expect(current.history.canUndo).toBe(false)
  act(() => current.history.redo())
  choose(t('canvas.supplyCap'))
  expect(boundary()).toMatchObject({ capacity: 20 })
  expect(boundary('dust')).toMatchObject({ capacity: 70 })
})

it('keeps callbacks stable and reads current configuration for sequential calls and deleted targets', () => {
  const view = mount(<Harness />)
  const { commitBoundary, commitBoundaries } = current.editor
  view.render(<Harness />)
  expect(current.editor.commitBoundary).toBe(commitBoundary)
  expect(current.editor.commitBoundaries).toBe(commitBoundaries)
  act(() => {
    useCanvasStore.getState().setNetworkConfiguration({
      ...configuration(),
      machines: {
        other: { installed: 9, operatingUpper: 8 },
      },
    })
    commitBoundary('s', 'ore', { kind: 'source', capacity: 4 })
    commitBoundaries('s', { dust: { kind: 'source', capacity: 11 } })
  })
  expect(boundary()).toMatchObject({ capacity: 4 })
  expect(boundary('dust')).toMatchObject({ capacity: 11 })
  expect(configuration().machines.other).toEqual({ installed: 9, operatingUpper: 8 })
  act(() => current.history.undo())
  expect(boundary()).toMatchObject({ capacity: 4 })
  expect(boundary('dust')).toMatchObject({ capacity: 7 })
  act(() => current.history.undo())
  expect(current.history.canUndo).toBe(false)
  act(() => useCanvasStore.getState().setNodes([]))
  const before = useCanvasStore.getState()
  act(() => {
    commitBoundary('s', 'ore', { kind: 'source', capacity: 99 })
    commitBoundaries('missing', { dust: { kind: 'source', capacity: 99 } })
  })
  expect(useCanvasStore.getState()).toBe(before)
  expect(current.history.canUndo).toBe(false)
  expect(current.history.canRedo).toBe(true)
})

it('leaves history, redo, dirty and calculation revision unchanged for semantic no-ops', () => {
  mount(<Harness />)
  commitQuantity('3')
  act(() => current.history.undo())
  act(() => useCanvasStore.setState({ isDirty: false, calculationStatus: 'success' }))
  const before = useCanvasStore.getState()
  commitQuantity('2')
  choose(t('canvas.supplyCap'))
  expect(useCanvasStore.getState()).toBe(before)
  expect(current.history.canUndo).toBe(false)
  expect(current.history.canRedo).toBe(true)
  act(() => current.history.redo())
  expect(boundary()).toMatchObject({ capacity: 3 })
})

it('shows mixed modes and disables the quick selector for non-flow or empty endpoints', () => {
  mount(<Harness />)
  const selector = required<HTMLInputElement>('[role="combobox"]')
  const address = portKey('s', 'ore')
  const config = configuration()
  act(() =>
    useCanvasStore.getState().setNetworkConfiguration({
      ...config,
      ports: {
        [address]: {
          scopeId: 'scope',
          busId: 'bus',
          semantics: { kind: 'flow' },
          boundary: { kind: 'source', capacity: 2 },
        },
      },
    }),
  )
  expect(selector.value).toBe(t('canvas.mixed'))
  expect(selector.disabled).toBe(false)
  act(() =>
    useCanvasStore.getState().setNetworkConfiguration({
      ...config,
      ports: {
        [address]: {
          scopeId: 'scope',
          busId: 'bus',
          semantics: { kind: 'capacity', available: 3 },
        },
      },
    }),
  )
  expect(selector.value).toBe(t('canvas.advanced_settings'))
  expect(selector.disabled).toBe(true)
  const nodes = useCanvasStore.getState().nodes
  act(() =>
    useCanvasStore
      .getState()
      .setNodes(
        nodes.map(node =>
          node.type === 'sourceNode' ? { ...node, data: { ...node.data, ports: [] } } : node,
        ),
      ),
  )
  expect(selector.value).toBe(t('canvas.select'))
  expect(selector.disabled).toBe(true)
})

it('discards a focused valid quantity on Escape and keeps the committed limit', () => {
  mount(<Harness />)
  const input = quantity()
  const { documentRevision } = useCanvasStore.getState()
  act(() => input.focus())
  change(input, '4')
  key(input, 'ArrowLeft')
  expect(input.value).toBe('4')
  expect(document.activeElement).toBe(input)
  expect(boundary()).toMatchObject({ capacity: 2 })

  key(input, 'Escape')

  expect(input.value).toBe('2')
  expect(document.activeElement).not.toBe(input)
  expect(boundary()).toMatchObject({ capacity: 2 })
  expect(useCanvasStore.getState()).toMatchObject({
    documentRevision,
    isDirty: false,
    calculationStatus: 'success',
  })
  expect(current.history.canUndo).toBe(false)
})

it('links the rejected quantity to its error and clears both on Escape', () => {
  mount(<Harness />)
  commitQuantity('-1')
  const input = quantity()
  const alert = required('[role="alert"]')
  expect(input.value).toBe('-1')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(input.getAttribute('aria-describedby')).toBe(alert.id)
  expect(alert.textContent).toBe(t('canvas.invalidQuantity'))
  expect(boundary()).toMatchObject({ capacity: 2 })

  act(() => input.focus())
  key(input, 'Escape')

  expect(input.value).toBe('2')
  expect(input.hasAttribute('aria-invalid')).toBe(false)
  expect(input.hasAttribute('aria-describedby')).toBe(false)
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(boundary()).toMatchObject({ capacity: 2 })
})

it('keeps target throughput visible as verification becomes stale and spill hides the minimum', () => {
  const address = portKey('t', 'product')
  useCanvasStore.setState({
    nodes: [
      {
        id: 't',
        type: 'targetNode',
        position: { x: 0, y: 0 },
        data: { ports: [{ portId: 'product', category: 'item', id: 'plate', amount: 5 }] },
      },
    ],
    groups: [],
    networkConfiguration: {
      ...emptyNetworkConfiguration(),
      ports: {
        [address]: {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
          boundary: { kind: 'delivery', mode: 'at_least', amount: 5, capacity: null },
        },
      },
    },
  })
  const projected = {
    status: 'limit_reached' as const,
    has_verified_solution: true,
    node_results: { t: { actual_amounts: { product: 6 } } },
  }
  useCanvasStore.getState().setCalculationResult(projected)
  mount(<Harness endpointId="t" />)
  const actual = required('[data-outcome="met"]')
  const actualLabel = t('canvas.actual', { p0: 6, p1: '' }).trimEnd()
  expect(actual.textContent).toBe('6')
  expect(actual.getAttribute('aria-label')).toContain(actualLabel)
  expect(actual.getAttribute('aria-label')).toContain(t('canvas.targetMet'))
  expect(quantity().value).toBe('5')
  expect(quantity().getAttribute('aria-label')).toContain(t('canvas.demand_minimum'))
  expect(useCanvasStore.getState().calculationStatus).toBe('feasible')

  commitQuantity('7')

  expect(quantity().value).toBe('7')
  expect(actual.textContent).toBe('6')
  expect(actual.getAttribute('data-outcome')).toBe('unverified')
  expect(actual.getAttribute('aria-label')).toContain(t('canvas.targetUnverified'))
  expect(configuration().ports[address]?.boundary).toMatchObject({ mode: 'at_least', amount: 7 })
  expect(useCanvasStore.getState()).toMatchObject({ calculationStatus: 'stale' })
  expect(useCanvasStore.getState().lastCalculationResult).toBe(projected)

  choose(t('canvas.overflow_disposal'))

  expect(document.querySelector('input[inputmode="decimal"]')).toBeNull()
  const spillActual = required(`span[aria-label*="${actualLabel}"]`)
  expect(spillActual.textContent).toBe('6')
  expect(spillActual.hasAttribute('data-outcome')).toBe(false)
  expect(configuration().ports[address]?.boundary).toEqual({ kind: 'spill', capacity: null })
})

it('retains invalid and failed numeric drafts, preserves redo after failed writes, and retries one real edit', () => {
  mount(<Harness />)
  commitQuantity('3')
  act(() => current.history.undo())
  commitQuantity('-1')
  expect(quantity().value).toBe('-1')
  expect(quantity().getAttribute('aria-invalid')).toBe('true')
  const write = useCanvasStore.getState().setNetworkConfiguration
  act(() =>
    useCanvasStore.setState({
      /** Inject a failure into the network configuration write. */
      setNetworkConfiguration: () => {
        throw new Error('write failed')
      },
    }),
  )
  const before = captureDocumentSnapshot(useCanvasStore.getState())
  commitQuantity('4')
  expect(quantity().value).toBe('4')
  expect(quantity().getAttribute('aria-invalid')).toBe('true')
  expect(captureDocumentSnapshot(useCanvasStore.getState())).toEqual(before)
  expect(current.history.canUndo).toBe(false)
  expect(current.history.canRedo).toBe(true)
  act(() => useCanvasStore.setState({ setNetworkConfiguration: write }))
  commitQuantity('4')
  expect(boundary()).toMatchObject({ capacity: 4 })
  expect(current.history.canRedo).toBe(false)
  act(() => current.history.undo())
  expect(boundary()).toMatchObject({ capacity: 2 })
  expect(current.history.canUndo).toBe(false)
})

it('rejects an invalid batch before writing and rolls back partial writer failure without recording it', () => {
  mount(<Harness />)
  const before = captureDocumentSnapshot(useCanvasStore.getState())
  expect(() =>
    current.editor.commitBoundaries('s', {
      ore: { kind: 'source', capacity: 4 },
      dust: { kind: 'source', capacity: -1 },
    }),
  ).toThrow()
  expect(captureDocumentSnapshot(useCanvasStore.getState())).toEqual(before)
  const write = useCanvasStore.getState().setNetworkConfiguration
  let fail = true
  act(() =>
    useCanvasStore.setState({
      /**
       * Inject a failure into the network configuration write.
       * @param next - Configuration to write.
       */
      setNetworkConfiguration: next => {
        write(next)
        if (fail) {
          fail = false
          throw new Error('after write')
        }
      },
    }),
  )
  const revision = useCanvasStore.getState().documentRevision
  expect(() =>
    act(() =>
      current.editor.commitBoundaries('s', {
        ore: { kind: 'source', capacity: 4 },
        dust: { kind: 'source', capacity: 11 },
      }),
    ),
  ).toThrow('after write')
  expect(captureDocumentSnapshot(useCanvasStore.getState())).toEqual(before)
  expect(current.history.canUndo).toBe(false)
  expect(useCanvasStore.getState().calculationStatus).toBe('stale')
  expect(useCanvasStore.getState().documentRevision).toBeGreaterThan(revision)
})

it('records after the boundary write so synchronous history observers retain their unrelated configuration', () => {
  const factory = vi.spyOn(historyModule, 'createHistory')
  mount(<Harness />)
  const created = factory.mock.results[0]
  if (created?.type !== 'return') throw new Error('Real history did not mount')
  let notified = false
  const stop = created.value.subscribe(() => {
    if (notified) return
    notified = true
    useCanvasStore.getState().setNetworkConfiguration({
      ...configuration(),
      machines: {
        observed: { installed: 6, operatingUpper: 5 },
      },
    })
  })
  try {
    commitQuantity('4')
    expect(notified).toBe(true)
    expect(boundary()).toMatchObject({ capacity: 4 })
    expect(configuration().machines.observed).toEqual({ installed: 6, operatingUpper: 5 })
  } finally {
    stop()
    factory.mockRestore()
  }
})
