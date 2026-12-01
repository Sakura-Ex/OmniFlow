// @vitest-environment jsdom
import { captureNetworkInput } from '@/features/canvas/networkInput'
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { button, click, key, modal, mount, required } from '../../../tests/helpers/reactDom'
import { getLocale, setLocale, t, type Locale } from '@/common/i18n'
import { portKey } from '@/common/utils/portAddress'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { GraphIssuesPanel } from '@/features/canvas/components/panels/GraphIssuesPanel'
import { NodeDetails } from '@/features/canvas/components/nodes/NodePresentation'
import { InspectNetworkButton } from '@/features/calculation/components/InspectNetworkButton'
import { NetworkInspectorProvider } from '@/features/calculation/contexts/NetworkInspectorContext'
import { inspectNetworkTopology } from '@/features/calculation/networkTopology'
import { NetworkOverviewPanel } from './NetworkOverviewPanel'
import { NetworkTraceDialog } from './NetworkTraceDialog'
import { useNetworkInspection } from './useNetworkInspection'
import { createEditorGuard } from './editorGuard'

const initialCanvas = useCanvasStore.getState()
const initialLocale = getLocale()
const edgeId = '连线-Missing input port'
const nodeId = '用户-target'
const portId = '端口-success'
const canonical = `Edge ${edgeId}: Missing input port: ${nodeId}/${portId}`
const chinese = `连线 ${edgeId}：缺少输入端口：${nodeId}/${portId}`

it('keeps trace endpoint and member order and drops a missing seed after refresh', () => {
  const port = { category: 'item', id: 'ore', amount: 1 }
  const setSelection = vi.fn(initialCanvas.setSelection)
  useCanvasStore.setState({
    nodes: [
      {
        id: 'z-source',
        type: 'sourceNode',
        selected: true,
        position: { x: 0, y: 0 },
        data: { label: 'Mine', ports: [{ ...port, portId: 'out' }] },
      },
      {
        id: 'a-target',
        type: 'targetNode',
        selected: true,
        position: { x: 100, y: 0 },
        data: { ports: [{ ...port, portId: 'in' }] },
      },
    ],
    edges: [
      {
        id: 'route',
        source: 'z-source',
        target: 'a-target',
        sourceHandle: 'out',
        targetHandle: 'in',
      },
    ],
    setSelection,
  })
  const onClose = vi.fn()
  const { host } = mount(
    <NetworkTraceDialog
      mode="between"
      includeGlobalBus={false}
      viewport={{ x: 0, y: 0, zoom: 1 }}
      request={action => action()}
      onClose={onClose}
    />,
  )
  const start = required<HTMLSelectElement>('dialog label:first-child > select')
  const end = required<HTMLSelectElement>('dialog label:nth-child(2) > select')
  const labels = ['Mine · z-source', 'ore · a-target']
  for (const select of [start, end]) {
    expect(
      Array.from(select.options)
        .slice(1)
        .map(option => option.text),
    ).toEqual(labels)
  }
  act(() => {
    start.value = 'z-source'
    start.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(end.options[1]?.disabled).toBe(true)
  act(() => {
    end.value = 'a-target'
    end.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(start.options[2]?.disabled).toBe(true)
  expect(Array.from(host.querySelectorAll('details li'), item => item.textContent)).toEqual(labels)

  act(() => useCanvasStore.setState(state => ({ nodes: state.nodes.slice(0, 1), edges: [] })))
  click(button(t('trace.apply')))
  expect(required('dialog [role=status]').textContent).toBe(t('trace.changed'))
  for (const select of [start, end]) {
    expect(Array.from(select.options).map(option => option.value)).toEqual(['', 'z-source'])
  }
  expect(button(t('trace.apply')).disabled).toBe(true)
  expect(setSelection).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

it('waits for draft authorization, refreshes a stale trace and closes only after a live selection commit', async () => {
  useCanvasStore.setState({
    nodes: [
      {
        id: 'seed',
        type: 'sourceNode',
        selected: true,
        position: { x: 0, y: 0 },
        data: { ports: [] },
      },
    ],
    edges: [],
  })
  const setSelection = vi.fn(useCanvasStore.getState().setSelection)
  useCanvasStore.setState({ setSelection })
  const guard = createEditorGuard()
  let finishSave!: () => void
  const pendingSave = new Promise<void>(resolve => {
    finishSave = resolve
  })
  guard.register({
    dirty: true,
    /** Provide a discard callback for a draft with no cleanup effects. */
    discard: () => {},
    /**
     * Exercise the configured draft-save outcome in the guard.
     * @returns Promise for the configured draft-save result.
     */
    save: async () => {
      await pendingSave
      return true
    },
  })
  /** Assert that the diagnostic node is selected when the panel closes. */
  const onClose = vi.fn(() => {
    expect(useCanvasStore.getState().nodes[0]?.selected).toBe(true)
  })
  mount(
    <NetworkTraceDialog
      mode="downstream"
      includeGlobalBus={false}
      viewport={{ x: 0, y: 0, zoom: 1 }}
      request={guard.request}
      onClose={onClose}
    />,
  )
  click(button(t('trace.apply')))
  expect(guard.getSnapshot().asking).toBe(true)
  act(() => guard.cancel())
  expect(setSelection).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()

  click(button(t('trace.apply')))
  const saving = guard.save()
  act(() =>
    useCanvasStore.setState(state => ({
      nodes: state.nodes.map(node =>
        node.type === 'sourceNode'
          ? { ...node, selected: false, data: { ...node.data, label: 'changed while saving' } }
          : node,
      ),
    })),
  )
  expect(setSelection).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  await act(async () => {
    finishSave()
    await saving
  })
  expect(required('[role=status]').textContent).toBe(t('trace.changed'))
  expect(required('dialog').textContent).toContain('changed while saving')
  expect(useCanvasStore.getState().nodes[0]?.selected).toBe(false)
  expect(setSelection).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()

  // The selector supplies a replacement action after React observes the store change.
  const nextSelection = vi.fn(initialCanvas.setSelection)
  act(() => useCanvasStore.setState({ setSelection: nextSelection }))
  click(button(t('trace.apply')))
  act(() => guard.discard())
  expect(setSelection).not.toHaveBeenCalled()
  expect(nextSelection).toHaveBeenCalledExactlyOnceWith({
    type: 'explicit',
    nodeIds: ['seed'],
    edgeIds: [],
  })
  expect(onClose).toHaveBeenCalledOnce()
  expect(modal.show).toHaveBeenCalledOnce()
})

it('retains a stale preview for review, keeps its seed and uses the latest close callback', () => {
  useCanvasStore.setState({
    nodes: [
      {
        id: 'seed',
        type: 'sourceNode',
        selected: true,
        position: { x: 0, y: 0 },
        data: { ports: [] },
      },
    ],
    edges: [],
    networkConfiguration: { version: 1, ports: {}, machines: {} },
  })
  /**
   * Run the supplied mutation immediately in the test.
   * @param action - Action issued by the component through the injected callback.
   * @returns {void}
   */
  const request = vi.fn((action: () => void) => action())
  const oldClose = vi.fn(),
    nextClose = vi.fn()
  /**
   * Build a downstream network trace dialog with the given dismissal callback.
   * @param onClose - Dialog dismissal callback.
   * @returns Downstream network trace dialog element.
   */
  const render = (onClose: () => void) => (
    <NetworkTraceDialog
      mode="downstream"
      includeGlobalBus={false}
      viewport={{ x: 10, y: 20, zoom: 2 }}
      request={request}
      onClose={onClose}
    />
  )
  const root = mount(render(oldClose))
  const dialog = required<HTMLDialogElement>('dialog')
  act(() =>
    useCanvasStore.setState({
      nodes: [
        {
          ...fixtureValue(useCanvasStore.getState().nodes[0]),
          type: 'sourceNode',
          selected: false,
          data: { ports: [], label: 'updated seed' },
        },
      ],
    }),
  )
  click(button(t('trace.apply')))
  expect(required('[role=status]').textContent).toBe(t('trace.changed'))
  expect(dialog.textContent).toContain('updated seed')
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).selected).toBe(false)
  expect(oldClose).not.toHaveBeenCalled()
  root.render(render(nextClose))
  expect(required('dialog')).toBe(dialog)
  expect(modal.show).toHaveBeenCalledOnce()
  const event = new Event('cancel', { cancelable: true })
  act(() => {
    dialog.dispatchEvent(event)
  })
  expect(event.defaultPrevented).toBe(true)
  expect(nextClose).toHaveBeenCalledOnce()
  expect(dialog.open).toBe(true)
  click(button(t('trace.apply')))
  expect(request).toHaveBeenCalledTimes(2)
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).selected).toBe(true)
  expect(nextClose).toHaveBeenCalledTimes(2)
  required<HTMLButtonElement>('dialog button').focus()
  root.unmount()
  expect(modal.close).toHaveBeenCalledOnce()
  expect(nextClose).toHaveBeenCalledTimes(2)
})

/** Open the inspector through its real state owner, as the workspace does.
 * @returns The workspace's conditional inspector and its open action.
 */
function Overview() {
  const inspection = useNetworkInspection()
  return (
    <>
      <button onClick={() => inspection.open('source', 'out')}>Inspect</button>
      {inspection.address && (
        <NetworkOverviewPanel
          inspection={inspection}
          onLocate={() => {}}
          onReturn={() => {}}
          canReturn={false}
          onFindProducer={() => {}}
        />
      )}
    </>
  )
}

it('reopens node details after queued native close with a live inspector and after dismissal', () => {
  useCanvasStore.setState({
    nodes: [
      {
        id: 'source',
        type: 'sourceNode',
        selected: true,
        position: { x: 0, y: 0 },
        data: { ports: [{ portId: 'out', category: 'item', id: 'ore', amount: 1 }] },
      },
    ],
    edges: [],
    groups: [],
    networkConfiguration: { version: 1, ports: {}, machines: {} },
  })
  const before = useCanvasStore.getState()
  const opened: string[] = []
  /**
   * Render the network inspector alongside controls and observable membership.
   * @returns Rendered fixture controls and inspection output.
   */
  const Inspection = () => {
    const inspection = useNetworkInspection()
    return (
      <>
        <output data-inspection-address>{inspection.address}</output>
        {inspection.address && (
          <NetworkOverviewPanel
            inspection={inspection}
            onLocate={() => {}}
            onReturn={() => {}}
            canReturn={false}
            onFindProducer={() => {}}
          />
        )}
        <NetworkInspectorProvider
          value={(nodeId, portId) => {
            const dialog = required<HTMLDialogElement>('dialog')
            expect(dialog.open).toBe(false)
            expect(modal.close).toHaveBeenLastCalledWith(dialog)
            opened.push(portKey(nodeId, portId))
            inspection.open(nodeId, portId)
          }}
        >
          <NodeDetails title="Source details" label="Source details">
            <InspectNetworkButton nodeId="source" portId="out" />
          </NodeDetails>
        </NetworkInspectorProvider>
      </>
    )
  }
  const view = mount(<Inspection />)
  const trigger = required<HTMLButtonElement>('button[aria-label="Source details"]')
  const dialog = required<HTMLDialogElement>('dialog')
  const inspect = required<HTMLButtonElement>('dialog .nodrag')
  trigger.focus()
  const triggerFocus = vi.spyOn(trigger, 'focus')
  click(trigger)
  click(inspect)
  const panel = required('[data-network-inspector]')
  const panelClose = required<HTMLButtonElement>('[data-network-inspector] header button')
  expect(panel.textContent).toContain('ore')
  expect(required('[data-inspection-address]').textContent).toBe(portKey('source', 'out'))
  expect(document.activeElement).toBe(panelClose)
  expect(triggerFocus).not.toHaveBeenCalled()
  // Model the native close event as a later task, after the panel's real focus effect.
  void act(() => dialog.dispatchEvent(new Event('close')))
  expect(triggerFocus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
  expect(document.activeElement).toBe(trigger)

  panelClose.focus()
  const panelFocus = vi.spyOn(panelClose, 'focus')
  click(trigger)
  expect(dialog.open).toBe(true)
  click(inspect)
  expect(required('[data-network-inspector]')).toBe(panel)
  void act(() => dialog.dispatchEvent(new Event('close')))
  expect(document.activeElement).toBe(trigger)
  expect(triggerFocus).toHaveBeenCalledTimes(2)
  expect(panelFocus).not.toHaveBeenCalled()

  click(panelClose)
  expect(document.querySelector('[data-network-inspector]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  click(trigger)
  expect(required('dialog')).toBe(dialog)
  expect(dialog.open).toBe(true)
  click(inspect)
  const reopenedPanel = required('[data-network-inspector]')
  expect(reopenedPanel).not.toBe(panel)
  expect(document.activeElement).toBe(required('[data-network-inspector] header button'))
  void act(() => dialog.dispatchEvent(new Event('close')))
  key(required<HTMLButtonElement>('[data-network-inspector] header button'), 'Escape')
  expect(document.querySelector('[data-network-inspector]')).toBeNull()
  expect(opened).toEqual(Array<string>(3).fill(portKey('source', 'out')))
  expect(modal.show).toHaveBeenCalledTimes(3)
  expect(modal.close).toHaveBeenCalledTimes(3)
  expect(useCanvasStore.getState()).toBe(before)
  view.unmount()
})

afterEach(() => {
  vi.restoreAllMocks()
  act(() => {
    useCanvasStore.setState(initialCanvas, true)
    setLocale(initialLocale)
  })
})

it.each(['zh-CN', 'en'] as const)(
  'keeps missing-port diagnostics consistent through locale switches starting in %s',
  initialLanguage => {
    useCanvasStore.setState({
      nodes: [
        {
          id: 'source',
          type: 'sourceNode',
          selected: true,
          position: { x: 0, y: 0 },
          data: { ports: [{ portId: 'out', category: 'item', id: 'ore', amount: 1 }] },
        },
        { id: nodeId, type: 'targetNode', position: { x: 100, y: 0 }, data: { ports: [] } },
      ],
      edges: [
        { id: edgeId, source: 'source', sourceHandle: 'out', target: nodeId, targetHandle: portId },
      ],
      groups: [],
      networkConfiguration: { version: 1, ports: {}, machines: {} },
    })
    setLocale(initialLanguage)
    const input = captureNetworkInput().input
    const topology = inspectNetworkTopology(input)
    const originalIssues = structuredClone(topology.issues)
    expect(originalIssues).toEqual([{ kind: 'edge', edgeId, message: canonical }])
    const before = useCanvasStore.getState()
    mount(
      <>
        <Overview />
        <NetworkTraceDialog
          mode="downstream"
          includeGlobalBus={false}
          viewport={{ x: 0, y: 0, zoom: 1 }}
          request={action => action()}
          onClose={() => {}}
        />
        <section data-graph-issues>
          <GraphIssuesPanel issues={topology.issues} onLocate={() => {}} />
        </section>
      </>,
    )
    click(button('Inspect'))
    const languages: Locale[] = [
      initialLanguage,
      initialLanguage === 'en' ? 'zh-CN' : 'en',
      initialLanguage,
    ]
    for (const language of languages) {
      act(() => setLocale(language))
      const expected = language === 'en' ? canonical : chinese
      for (const selector of ['[data-network-inspector]', 'dialog', '[data-graph-issues]']) {
        const entry = Array.from(required(selector).querySelectorAll('li, button')).find(element =>
          element.textContent.includes(expected),
        )
        expect.soft(entry, `${selector} in ${language}`).toBeDefined()
        expect.soft(entry?.textContent).toContain(edgeId)
        expect.soft(entry?.textContent).toContain(`${nodeId}/${portId}`)
      }
      expect(topology.issues).toEqual(originalIssues)
      expect(inspectNetworkTopology(input).issues).toEqual(originalIssues)
      expect(useCanvasStore.getState()).toBe(before)
    }
  },
)
