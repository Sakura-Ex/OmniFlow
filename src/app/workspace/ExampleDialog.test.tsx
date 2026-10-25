import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { ExampleDialog } from './ExampleDialog'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void | (() => void))[] }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = value }]
  },
  useRef: (current: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = { current }
    return hooks.slots[index]
  },
  useEffect: (effect: () => void | (() => void)) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) { hooks.slots[index] = true; hooks.effects.push(effect) }
  },
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

/** Native control properties exercised without a browser DOM. */
type Props = { children?: ReactNode; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; onCancel?: (event: { preventDefault: () => void }) => void; role?: string; value?: string; ref?: { current: unknown } }
const elements = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
const onLoad = vi.fn<(id: string) => boolean>(), onClose = vi.fn()
const render = () => { hooks.cursor = 0; return elements(ExampleDialog({ onLoad, onClose })) }
const open = () => render().find(element => element.type === 'button' && element.props.children === 'example.open')!.props.onClick!()
beforeEach(() => {
  hooks.slots = []; hooks.effects = []; hooks.cursor = 0
  onLoad.mockReset(); onClose.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

it('loads only the explicitly selected example and closes only after success', () => {
  render().find(element => element.type === 'select')!.props.onChange!({ target: { value: 'simple' } })
  onLoad.mockReturnValueOnce(false).mockReturnValueOnce(true)
  open()
  expect(onLoad).toHaveBeenCalledWith('simple')
  expect(onClose).not.toHaveBeenCalled()
  expect(render().find(element => element.type === 'select')!.props.value).toBe('simple')
  open()
  expect(onClose).toHaveBeenCalledOnce()
})

it('keeps the selected example and reports load errors for a retry', () => {
  onLoad.mockImplementationOnce(() => { throw new Error('invalid example') }).mockReturnValueOnce(true)
  open()
  expect(onClose).not.toHaveBeenCalled()
  expect(render().find(element => element.props.role === 'alert')!.props.children).toBe('Error: invalid example')
  open()
  expect(onClose).toHaveBeenCalledOnce()
  expect(render().some(element => element.props.role === 'alert')).toBe(false)
})

it('uses native modal lifecycle, handles Escape without loading, and restores connected focus', () => {
  const focus = vi.fn()
  /** Connected native focus origin used by modal cleanup. */
  class FocusTarget { isConnected = true; focus = focus }
  vi.stubGlobal('HTMLElement', FocusTarget)
  vi.stubGlobal('document', { activeElement: new FocusTarget() })
  const modal = { showModal: vi.fn(), close: vi.fn() }
  const tree = render()
  tree[0].props.ref!.current = modal
  const cleanup = hooks.effects[0]()
  expect(modal.showModal).toHaveBeenCalledOnce()
  const preventDefault = vi.fn()
  tree[0].props.onCancel!({ preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(onClose).toHaveBeenCalledOnce()
  expect(onLoad).not.toHaveBeenCalled()
  cleanup!()
  expect(modal.close).toHaveBeenCalledOnce()
  expect(focus).toHaveBeenCalledWith({ preventScroll: true })
})
