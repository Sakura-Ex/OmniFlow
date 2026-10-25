import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { runParameterScan, type ParameterScanRun } from '@/features/calculation/parameterScan'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { ParameterScanDialog } from './ParameterScanDialog'
import { ParameterScanResults } from './ParameterScanResults'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void | (() => void))[], current: true }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.slots[index], (value: unknown) => {
      hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value
    }]
  },
  useRef: (current: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = { current }
    return hooks.slots[index]
  },
  useMemo: (calculate: () => unknown) => calculate(),
  useEffect: (effect: () => void | (() => void)) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) { hooks.slots[index] = true; hooks.effects.push(effect) }
  },
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('./trialDocument', () => ({ captureTrialInput: () => compilerFixture(), isTrialInputCurrent: () => hooks.current }))
vi.mock('@/features/calculation/parameterScan', async original => ({
  ...await original<typeof import('@/features/calculation/parameterScan')>(), runParameterScan: vi.fn(),
}))

/** Controls exposed by the modal interaction contract. */
type ElementProps = {
  children?: ReactNode; onClick?: () => void; onChange?: (event: string | { target: { value: string } }) => void
  disabled?: boolean; value?: string; role?: string; options?: Array<{ value: string }>
  ref?: { current: unknown }; onCancel?: (event: { preventDefault: () => void }) => void
}

/** Inspect dialog handlers without replacing the real constraint enumeration or sampling validation.
 * @param node - Rendered dialog tree.
 * @returns Dialog elements and their event properties.
 */
const elements = (node: ReactNode): ReactElement<ElementProps>[] => {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ElementProps>(node)) return []
  return [node, ...elements(node.props.children)]
}
const cleanups: Array<() => void> = []
const onClose = vi.fn(), nativeDialog = { showModal: vi.fn(), close: vi.fn() }
/** Minimal focus-return target for the native modal lifecycle. */
class FocusTarget { isConnected = true; focus = vi.fn() }
let focus: FocusTarget
const originalCanvas = useCanvasStore.getState()
const outcome: ParameterScanRun = { status: 'complete', parameter: { kind: 'boundary', portKey: '["s","s"]' }, before: 10, unit: 'item/s', values: [0, 10], points: [] }
const render = () => {
  hooks.cursor = 0
  const tree = elements(ParameterScanDialog({ onClose }))
  tree.find(item => item.type === 'dialog')!.props.ref!.current = nativeDialog
  hooks.effects.splice(0).forEach(effect => { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) })
  return tree
}
const button = (key: string) => render().find(item => item.type === 'button' && item.props.children === key)!
const field = (index: number, value: string) => render().filter(item => item.type === 'input')[index].props.onChange!({ target: { value } })
const selectBound = () => {
  const tree = render()
  const select = tree.find(item => item.type === 'select')!
  const option = tree.find(item => item.type === 'option' && item.props.value)!
  select.props.onChange!({ target: { value: option.props.value! } })
}
const settle = async () => { for (let index = 0; index < 8; index++) await Promise.resolve() }

beforeEach(() => {
  hooks.slots = []; hooks.effects = []; hooks.cursor = 0; hooks.current = true
  vi.clearAllMocks()
  focus = new FocusTarget()
  vi.stubGlobal('HTMLElement', FocusTarget)
  vi.stubGlobal('document', { activeElement: focus })
  vi.stubGlobal('window', { location: { hostname: 'localhost' } })
  vi.mocked(runParameterScan).mockReset().mockResolvedValue(outcome)
})
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  useCanvasStore.setState(originalCanvas, true)
  vi.unstubAllGlobals()
})

it('validates finite ranges and sample counts before dispatch and passes an explicit independent parameter', async () => {
  expect(button('scan.run').props.disabled).toBe(true)
  selectBound()
  expect(button('scan.run').props.disabled).toBe(false)
  for (const [index, value] of [[0, '-1'], [1, '0'], [2, '32'], [2, '2.5'], [1, '']] as const) {
    field(index, value)
    expect(button('scan.run').props.disabled).toBe(true)
    field(0, '0'); field(1, '10'); field(2, '5')
  }
  button('scan.run').props.onClick!()
  await settle()
  expect(runParameterScan).toHaveBeenCalledOnce()
  expect(vi.mocked(runParameterScan).mock.calls[0][0]).toMatchObject({ parameter: { kind: 'boundary', portKey: '["s","s"]' }, min: 0, max: 10, samples: 5, budgetMs: 10000 })
  expect(render().some(item => item.type === ParameterScanResults)).toBe(true)
  field(1, '20')
  expect(render().some(item => item.type === ParameterScanResults)).toBe(false)
})

it('aborts the active request and rejects its late result when the range changes', async () => {
  let resolve!: (result: ParameterScanRun) => void
  vi.mocked(runParameterScan).mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const fetcher = vi.fn<typeof fetch>((_url, init) => init?.method === 'DELETE'
    ? Promise.resolve(Response.json({ cancelled: true }))
    : new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })))
  vi.stubGlobal('fetch', fetcher)
  selectBound(); button('scan.run').props.onClick!()
  expect(button('scan.run').props.disabled).toBe(true)
  const options = vi.mocked(runParameterScan).mock.calls[0][0]
  const request = { solver_options: { time_limit_ms: 5000 } } as Parameters<typeof options.solve>[0]
  const pending = options.solve(request)
  const submitted = fetcher.mock.calls[0] as unknown as [string, RequestInit]
  expect(submitted[1].signal!.aborted).toBe(false)
  field(1, '20')
  await expect(pending).rejects.toThrow()
  expect(submitted[1].signal!.aborted).toBe(true)
  expect(options.isCurrent()).toBe(false)
  resolve(outcome); await settle()
  expect(render().some(item => item.type === ParameterScanResults)).toBe(false)
  expect(button('scan.run').props.disabled).toBe(false)
})

it('cancels active evidence on semantic input changes and prevents another dispatch from that captured baseline', async () => {
  let resolve!: (result: ParameterScanRun) => void
  vi.mocked(runParameterScan).mockImplementationOnce(() => new Promise(done => { resolve = done }))
  selectBound(); button('scan.run').props.onClick!()
  const options = vi.mocked(runParameterScan).mock.calls[0][0]
  hooks.current = false
  useCanvasStore.setState({ isDirty: !originalCanvas.isDirty })
  expect(options.isCurrent()).toBe(false)
  resolve(outcome); await settle()
  expect(render().some(item => item.props.role === 'alert' && item.props.children === 'scan.stale')).toBe(true)
  expect(render().some(item => item.type === ParameterScanResults)).toBe(false)
  expect(button('scan.run').props.disabled).toBe(true)
  button('scan.run').props.onClick!()
  expect(runParameterScan).toHaveBeenCalledOnce()
})

it('cancels explicitly, closes the native modal and restores focus without accepting old completion', async () => {
  let resolve!: (result: ParameterScanRun) => void
  vi.mocked(runParameterScan).mockImplementationOnce(() => new Promise(done => { resolve = done }))
  selectBound(); button('scan.run').props.onClick!()
  button('trial.cancel').props.onClick!()
  resolve(outcome); await settle()
  expect(render().some(item => item.props.children === 'scan.cancelled')).toBe(true)
  expect(render().some(item => item.type === ParameterScanResults)).toBe(false)
  button('common.close').props.onClick!()
  expect(onClose).toHaveBeenCalledOnce()
  cleanups.splice(0).forEach(cleanup => cleanup())
  expect(nativeDialog.showModal).toHaveBeenCalledOnce()
  expect(nativeDialog.close).toHaveBeenCalledOnce()
  expect(focus.focus).toHaveBeenCalledWith({ preventScroll: true })
})
