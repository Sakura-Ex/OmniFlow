// @vitest-environment jsdom
import { act, StrictMode, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, required } from '../../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../../fixtures/assertions'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { setLocale } from '@/common/i18n'
import { readCanvasDocument } from '../canvasDocument'
import { captureDocument } from '../captureDocument'
import { useFileIO } from './useFileIO'

const original = useCanvasStore.getState()
const onLoaded = vi.fn(),
  onSaved = vi.fn(),
  /**
   * Approve replacing the active test document.
   * @returns True to allow the replacement.
   */
  confirmReplace = vi.fn(() => true)
const readers: ControlledReader[] = []

/** Control only the browser IO boundary; React and document stores remain real. */
class ControlledReader {
  result: string | null = null
  error = new DOMException('private device detail', 'NotReadableError')
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  /** Record this reader as the pending read so a test can settle it explicitly. */
  readAsText() {
    readers.push(this)
  }
  /** Reject the pending read through its error callback inside `act`. */
  fail() {
    act(() => this.onerror?.())
  }
  /** Report an intentional abort through its abort callback inside `act`. */
  abort() {
    act(() => this.onabort?.())
  }
  /**
   * Deliver the given text as a successful read inside `act`.
   * @param text - Canvas JSON returned as the reader result.
   */
  finish(text: string) {
    this.result = text
    act(() => this.onload?.())
  }
}

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useCanvasStore
    .getState()
    .setNodes([
      { id: 'original', type: 'sourceNode', position: { x: 10, y: 20 }, data: { ports: [] } },
    ])
  readers.length = 0
  onLoaded.mockReset()
  onSaved.mockReset()
  confirmReplace.mockClear()
  vi.stubGlobal('FileReader', ControlledReader)
  vi.stubGlobal('alert', vi.fn())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setLocale('zh-CN')
})
afterEach(() => {
  act(() => useCanvasStore.setState(original, true))
  vi.restoreAllMocks()
})

/**
 * Render the file input with live document refs and the actual history transaction.
 * @param root0 - Component props.
 * @param root0.identity - Document identity token used to reject stale reads.
 * @returns The file input wired to the hook under test.
 */
function Harness({ identity }: { identity: object }) {
  const canvas = useCanvasStore()
  const nodesRef = useRef(canvas.nodes),
    edgesRef = useRef(canvas.edges),
    fileInputRef = useRef<HTMLInputElement>(null)
  const identityRef = useRef(identity)
  useLayoutEffect(() => {
    nodesRef.current = canvas.nodes
    edgesRef.current = canvas.edges
    identityRef.current = identity
  }, [canvas.nodes, canvas.edges, identity])
  const history = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const io = useFileIO({
    storageKey: 'file-io-lifecycle',
    fileInputRef,
    nodesRef,
    edgesRef,
    setNodes: canvas.setNodes,
    setEdges: canvas.setEdges,
    commitEdit: history.commitEdit,
    confirmReplace,
    onLoaded,
    onSaved,
    /**
     * Pass test canvas nodes through unchanged.
     * @param node - Canvas node received by the adapter.
     * @returns The same node.
     */
    normalizeCanvasNode: node => node,
    resetSystemStats: canvas.resetCalculationState,
    /**
     * Read the mutable fixture identity after asynchronous file operations.
     * @returns The identity currently stored in the fixture reference.
     */
    getDocumentIdentity: () => identityRef.current,
    /**
     * Run the requested file edit immediately in the fixture.
     * @param action - Prepared edit callback.
     * @returns {void} Runs the prepared edit immediately.
     */
    requestDocumentEdit: action => action(),
    /**
     * Fail if this fixture unexpectedly invokes an application-level document operation.
     * @throws Error when invoked.
     */
    runDocumentOperation: () => {
      throw new Error('Local opening is covered by application document integration tests')
    },
  })
  return <input type="file" ref={fileInputRef} onChange={io.handleImportJson} />
}

/**
 * Select a file through the mounted DOM input and React event delegation.
 * @returns The reader created for the selected file.
 */
function selectFile() {
  const input = required<HTMLInputElement>('input[type=file]')
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['{}'], 'canvas.json')],
  })
  void act(() => input.dispatchEvent(new Event('change', { bubbles: true })))
  expect(input.value).toBe('')
  return fixtureValue(readers.at(-1))
}

it.each([
  ['zh-CN', '文件读取失败，请重新选择文件后重试'],
  ['en', 'Could not read the file. Select it again and retry.'],
] as const)(
  'reports a safe read failure in %s, preserves the document and permits retry',
  (locale, message) => {
    mount(<Harness identity={{}} />)
    setLocale(locale)
    const before = captureDocument()
    selectFile().fail()
    expect(alert).toHaveBeenCalledExactlyOnceWith(message)
    expect(confirmReplace).not.toHaveBeenCalled()
    expect(onLoaded).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
    const next = structuredClone(before)
    fixtureValue(next.ui.nodes[0]).id = 'retried'
    selectFile().finish(JSON.stringify(next))
    expect(onLoaded).toHaveBeenCalledOnce()
    expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['retried'])
    expect(alert).toHaveBeenCalledTimes(1)
  },
)

it('keeps read errors distinct from invalid JSON feedback', () => {
  mount(<Harness identity={{}} />)
  selectFile().fail()
  selectFile().finish('{invalid')
  expect(alert).toHaveBeenNthCalledWith(1, '文件读取失败，请重新选择文件后重试')
  expect(alert).toHaveBeenNthCalledWith(2, '导入失败，请检查 JSON 文件格式')
  expect(onLoaded).not.toHaveBeenCalled()
})

it.each([
  ['en', '/iron: ambiguous port; target/water: missing port'],
  ['zh-CN', '/iron：端口身份不明确; target/water：端口不存在'],
] as const)(
  'localizes converter repair details without changing address text in %s',
  (locale, expected) => {
    mount(<Harness identity={{}} />)
    setLocale(locale)
    const payload = captureDocument()
    const source = 'node; Infeasible; tail\nrow'
    const detail = `${source}/iron: ambiguous port; target/water: missing port`
    payload.ui.edges.push({
      id: 'edge-水:7',
      source,
      sourceHandle: 'iron',
      target: 'target',
      targetHandle: 'water',
      data: { portIssue: detail },
    })
    expect(readCanvasDocument(payload).warnings).toEqual([`连线 edge-水:7 待修复：${detail}`])
    selectFile().finish(JSON.stringify(payload))
    expect(onLoaded).toHaveBeenCalledOnce()
    const prefix = locale === 'en' ? 'Edge edge-水:7 needs repair: ' : '连线 edge-水:7 待修复：'
    expect(alert).toHaveBeenCalledExactlyOnceWith(prefix + source + expected)
    expect(captureDocument().ui.edges).toEqual(payload.ui.edges)
  },
)

it.each([
  ['node; Infeasible; tail/iron: missing port', 'node; Infeasible; tail/iron：端口不存在'],
  ['custom; Infeasible; detail', 'custom; Infeasible; detail'],
] as const)('handles a single saved repair detail on import: %s', (detail, expected) => {
  mount(<Harness identity={{}} />)
  const payload = captureDocument()
  payload.ui.edges.push({
    id: 'edge-水:7',
    source: 'node; Infeasible; tail',
    sourceHandle: 'iron',
    target: 'target',
    targetHandle: 'water',
    data: { portIssue: detail },
  })
  selectFile().finish(JSON.stringify(payload))
  expect(alert).toHaveBeenCalledExactlyOnceWith(`连线 edge-水:7 待修复：${expected}`)
})

it('ignores a superseded read error across rerenders while reporting the current failure', () => {
  const identity = {},
    view = mount(<Harness identity={identity} />)
  const first = selectFile()
  view.render(<Harness identity={identity} />)
  const second = selectFile()
  first.fail()
  expect(alert).not.toHaveBeenCalled()
  second.fail()
  expect(alert).toHaveBeenCalledExactlyOnceWith('文件读取失败，请重新选择文件后重试')
  expect(onLoaded).not.toHaveBeenCalled()
})

it('ignores failures and completions from the previous document identity', () => {
  const view = mount(<Harness identity={{}} />)
  const before = captureDocument(),
    reader = selectFile()
  view.render(<Harness identity={{}} />)
  reader.fail()
  reader.finish(JSON.stringify(before))
  expect(alert).not.toHaveBeenCalled()
  expect(confirmReplace).not.toHaveBeenCalled()
  expect(onLoaded).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
})

it('does not report an intentional reader abort as a read error', () => {
  mount(<Harness identity={{}} />)
  const before = captureDocument()
  selectFile().abort()
  expect(alert).not.toHaveBeenCalled()
  expect(onLoaded).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
})

it.each(['failure', 'success', 'invalid JSON'] as const)(
  'ignores a late %s after its owner unmounts',
  outcome => {
    const view = mount(<Harness identity={{}} />)
    const before = captureDocument(),
      reader = selectFile()
    view.unmount()
    if (outcome === 'failure') reader.fail()
    else reader.finish(outcome === 'success' ? JSON.stringify(before) : '{invalid')
    expect(alert).not.toHaveBeenCalled()
    expect(confirmReplace).not.toHaveBeenCalled()
    expect(onLoaded).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
  },
)

it('accepts current reads after StrictMode effect replay and invalidates them on unmount', () => {
  const view = mount(
    <StrictMode>
      <Harness identity={{}} />
    </StrictMode>,
  )
  selectFile().fail()
  expect(alert).toHaveBeenCalledExactlyOnceWith('文件读取失败，请重新选择文件后重试')
  selectFile().finish(JSON.stringify(captureDocument()))
  expect(onLoaded).toHaveBeenCalledOnce()
  const late = selectFile()
  view.unmount()
  late.fail()
  late.finish(JSON.stringify(captureDocument()))
  expect(alert).toHaveBeenCalledTimes(1)
  expect(onLoaded).toHaveBeenCalledTimes(1)
})
