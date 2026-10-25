import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { captureDocument } from '@/features/file-io/captureDocument'
import { createScenarioSnapshot, listScenarioSnapshots, saveScenarioSnapshot } from '@/features/file-io/scenarioSnapshots'
import { createEditorGuard } from './editorGuard'
import { ScenarioDialog } from './ScenarioDialog'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void | (() => void))[] }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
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
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/file-io/scenarioSnapshots', async original => ({
  ...await original<typeof import('@/features/file-io/scenarioSnapshots')>(),
  listScenarioSnapshots: vi.fn(),
  saveScenarioSnapshot: vi.fn(),
}))

/** Control properties inspected by the dialog interaction tests. */
type ElementProps = { children?: ReactNode; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; disabled?: boolean; value?: string; role?: string }
/** Collect rendered controls without requiring a browser DOM.
 * @param node - Dialog element tree.
 * @returns Elements whose handlers and visible state form the dialog contract.
 */
const elements = (node: ReactNode): ReactElement<ElementProps>[] => {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ElementProps>(node)) return []
  return [node, ...elements(node.props.children)]
}
const guard = createEditorGuard()
const onClose = vi.fn(), onApply = vi.fn()
const render = () => {
  hooks.cursor = 0
  const tree = ScenarioDialog({ request: guard.request, onClose, onApply })
  hooks.effects.splice(0).forEach(effect => effect())
  return elements(tree)
}
const button = (key: string) => render().find(item => item.type === 'button' && item.props.children === key)!
const name = (value: string) => render().find(item => item.type === 'input')!.props.onChange!({ target: { value } })
const settle = async () => { for (let index = 0; index < 8; index++) await Promise.resolve() }

beforeEach(() => {
  hooks.slots = []; hooks.effects = []; hooks.cursor = 0
  guard.reset(); vi.clearAllMocks()
  vi.stubGlobal('document', { activeElement: null })
  vi.mocked(listScenarioSnapshots).mockReset().mockResolvedValue({ snapshots: [], issues: [] })
  vi.mocked(saveScenarioSnapshot).mockReset().mockResolvedValue('saved-id')
})
afterEach(() => vi.unstubAllGlobals())

it('returns to the draft on cancellation or rejected saves without capturing a snapshot', async () => {
  for (const fail of [false, true]) {
    guard.register({ dirty: true, save: () => false, discard: vi.fn() })
    name('Draft')
    button('scenario.saveCurrent').props.onClick!()
    if (fail) await guard.save()
    else guard.cancel()
  }
  expect(onClose).toHaveBeenCalledTimes(2)
  expect(saveScenarioSnapshot).not.toHaveBeenCalled()
})

it('cancels applying a selected snapshot through the same return-to-draft path', async () => {
  const snapshot = createScenarioSnapshot('Saved', captureDocument())
  vi.mocked(listScenarioSnapshots).mockResolvedValue({ snapshots: [snapshot], issues: [] })
  render(); await settle()
  render().filter(item => item.type === 'select')[1].props.onChange!({ target: { value: snapshot.id } })
  guard.register({ dirty: true, save: () => false, discard: vi.fn() })
  button('scenario.apply').props.onClick!()
  await guard.save()
  expect(onClose).toHaveBeenCalledOnce()
  expect(onApply).not.toHaveBeenCalled()
})

it('retains a successful save and disables retry when the following list refresh fails', async () => {
  vi.mocked(listScenarioSnapshots).mockResolvedValueOnce({ snapshots: [], issues: [] }).mockRejectedValueOnce(new Error('refresh failed'))
  name('Saved once'); await settle()
  button('scenario.saveCurrent').props.onClick!()
  await settle()
  const tree = render()
  expect(saveScenarioSnapshot).toHaveBeenCalledOnce()
  expect(tree.find(item => item.type === 'input')!.props.value).toBe('')
  expect(button('scenario.saveCurrent').props.disabled).toBe(true)
  expect(button('scenario.apply').props.disabled).toBe(false)
  expect(tree.some(item => item.props.role === 'status' && item.props.children === 'scenario.saved')).toBe(true)
  expect(tree.some(item => item.props.role === 'alert' && item.props.children === 'Error: refresh failed')).toBe(true)
})

it('preserves the name for retry after an actual write failure', async () => {
  vi.mocked(saveScenarioSnapshot).mockRejectedValueOnce(new Error('write failed'))
  name('Retry'); await settle()
  button('scenario.saveCurrent').props.onClick!()
  await settle()
  expect(render().find(item => item.type === 'input')!.props.value).toBe('Retry')
  expect(button('scenario.saveCurrent').props.disabled).toBe(false)
  expect(render().some(item => item.props.role === 'status')).toBe(false)
})

it('ignores a superseded initial list failure after saving', async () => {
  let rejectInitial!: (reason: Error) => void
  vi.mocked(listScenarioSnapshots).mockImplementationOnce(() => new Promise((_, reject) => { rejectInitial = reject }))
  name('New')
  button('scenario.saveCurrent').props.onClick!()
  await settle()
  rejectInitial(new Error('stale read'))
  await settle()
  expect(render().some(item => item.props.role === 'alert')).toBe(false)
  expect(render().some(item => item.props.role === 'status' && item.props.children === 'scenario.saved')).toBe(true)
})
