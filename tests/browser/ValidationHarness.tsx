import { benchmarkBrowser, benchmarkDisplayModes, recordDisplayCommit } from './browser-benchmark'
import { Profiler, useRef, useState } from 'react'
import App from '../../src/App'
import { readCanvasDocument } from '../../src/features/file-io/canvasDocument'
import { useCanvasStore } from '../../src/features/canvas/canvas.store'
import { useRecipeStore } from '../../src/features/recipe/recipe.store'
import { captureDocument } from '../../src/features/file-io/captureDocument'
import GeometryObservationPanel from './GeometryObservationPanel'
import GeometryComparisonPanel from './GeometryComparisonPanel'
import { geometrySource, geometryBaseline, type GeometryBaseline } from './geometry-input'
import { reportSha256 } from './report-sha256'
import { replaceDocument } from '../../src/features/file-io/replaceDocument'
import { createHistory } from '../../src/common/utils/history'
import {
  captureDocumentSnapshot,
  restoreSnapshot,
} from '../../src/features/canvas/hooks/useUndoRedo'
import 'reactflow/dist/style.css'
import '../../src/index.css'

/** Test-only loader mounts the real application and validates saved fixture documents. */
export default function ValidationHarness() {
  const [name, setName] = useState('baseline')
  const [status, setStatus] = useState(
    'Choose a saved fixture; all calculation controls below are the real app.',
  )
  const [benchmark, setBenchmark] = useState('')
  const [displayBenchmark, setDisplayBenchmark] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [baseline, setBaseline] = useState<GeometryBaseline | null>(null)
  /** Serialize harness operations and release the busy flag on completion. */
  const run = async (action: () => void | Promise<void>) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    try {
      await action()
    } catch (error) {
      setStatus(String(error))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  /** Run the display-mode benchmark and publish its report. */
  const runDisplayBenchmark = () =>
    run(async () => {
      setStatus('Display benchmark running')
      setDisplayBenchmark(JSON.stringify(await benchmarkDisplayModes()))
      setStatus('Display benchmark complete')
    })
  /** Run the graph benchmark and publish its report. */
  const runBenchmark = () =>
    run(async () => {
      setStatus('Benchmark running')
      const result = await benchmarkBrowser(input => {
        useRecipeStore.getState().loadAll(input.recipes)
        const store = useCanvasStore.getState()
        store.setNetworkConfiguration(input.configuration!)
        store.setNodes(input.nodes)
        store.setEdges(input.edges)
      })
      setBenchmark(JSON.stringify(result))
      setStatus('Benchmark complete')
    })
  /** Fetch and apply a named fixture, replacing the input baseline. */
  const load = () =>
    run(async () => {
      setBaseline(null)
      setStatus('Loading ' + name)
      const response = await fetch(new URL(`../../fixtures/canvas/${name}.json`, import.meta.url))
      if (!response.ok) throw new Error(`Fixture load failed: ${response.status}`)
      const bytes = await response.arrayBuffer()
      const sha256 = await reportSha256(bytes)
      const { document } = readCanvasDocument(JSON.parse(new TextDecoder().decode(bytes)))
      const source = geometrySource(name, sha256, document)
      const store = useCanvasStore.getState()
      const transaction = createHistory({
        /** Capture the editable canvas before the harness operation. */
        capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
        /** Restore the captured document and republish its graph. */
        restore: snapshot => {
          restoreSnapshot(snapshot, store)
          store.setNodes(snapshot.nodes)
          store.setEdges(snapshot.edges)
        },
      })
      transaction.commit(() =>
        replaceDocument(document, {
          setNodes: store.setNodes,
          setEdges: store.setEdges,
          /** Pass through the already-normalized harness node. */
          normalizeCanvasNode: node => node,
          resetSystemStats: store.resetCalculationState,
        }),
      )
      let phase = '捕获'
      try {
        const applied = captureDocument()
        phase = '校验'
        setBaseline(geometryBaseline(source, applied))
      } catch (error) {
        throw new Error(`文档已应用，但观测基准${phase}失败：${String(error)}`, { cause: error })
      }
      setStatus('Loaded ' + name + ' through document validation')
    })
  return (
    <>
      <Profiler id="app" onRender={recordDisplayCommit}>
        <App />
      </Profiler>
      <aside
        style={{
          position: 'fixed',
          bottom: 12,
          left: 12,
          zIndex: 50,
          maxWidth: 'min(500px, calc(100vw - 24px))',
          maxHeight: 'calc(100vh - 24px)',
          overflow: 'auto',
          background: '#fff',
          color: '#111',
          border: '2px solid #334155',
          padding: 8,
        }}
      >
        <details open>
          <summary>验证工具</summary>
          <label>
            Validation fixture{' '}
            <select value={name} onChange={event => setName(event.target.value)}>
              {[
                'baseline',
                'display-stress',
                'display-global-ports',
                'display-endpoint-capacity',
                'fractional',
                'unconnected-input',
                'shortage',
                'waste',
                'splitter',
                'splitter-blocked',
                'splitter-spill',
                'splitter-capacity',
                'splitter-zero',
                'cost-alternatives',
              ].map(item => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <button disabled={busy} onClick={load}>
            Load validation fixture
          </button>
          <button disabled={busy} onClick={runBenchmark}>
            Run browser benchmark
          </button>
          <button disabled={busy} onClick={runDisplayBenchmark}>
            Benchmark display modes
          </button>
          <details>
            <summary>Benchmark raw JSON</summary>
            <pre data-testid="benchmark-results" style={{ maxHeight: 150, overflow: 'auto' }}>
              {benchmark}
            </pre>
          </details>
          <details>
            <summary>Display benchmark JSON</summary>
            <pre
              data-testid="display-benchmark-results"
              style={{ maxHeight: 150, overflow: 'auto' }}
            >
              {displayBenchmark}
            </pre>
          </details>
          <GeometryObservationPanel
            baseline={baseline}
            capture={captureDocument}
            busy={busy}
            run={run}
          />
          <GeometryComparisonPanel busy={busy} run={run} />
          <p role="status">{status}</p>
        </details>
      </aside>
    </>
  )
}
