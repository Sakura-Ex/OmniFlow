// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, expect, it } from 'vitest'
import { button, click, mount, required } from '../../../tests/helpers/reactDom'
import { getLocale, setLocale, type Locale } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { GraphIssuesPanel } from '@/features/canvas/components/GraphIssuesPanel'
import { inspectNetworkTopology } from '@/features/calculation/networkTopology'
import { NetworkOverviewPanel } from './NetworkOverviewPanel'
import { NetworkTraceDialog } from './NetworkTraceDialog'
import { useNetworkInspection } from './useNetworkInspection'
import { readTraceInput } from './traceSelection'

const initialCanvas = useCanvasStore.getState()
const initialLocale = getLocale()
const edgeId = '连线-Missing input port'
const nodeId = '用户-target'
const portId = '端口-success'
const canonical = `Edge ${edgeId}: Missing input port: ${nodeId}/${portId}`
const chinese = `连线 ${edgeId}：缺少输入端口：${nodeId}/${portId}`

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

afterEach(() =>
  act(() => {
    useCanvasStore.setState(initialCanvas, true)
    setLocale(initialLocale)
  }),
)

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
    const input = readTraceInput()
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
          element.textContent?.includes(expected),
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
