import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactNode, type ReactElement } from 'react'
import { Combobox } from './Combobox'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, host: null as unknown }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = initial; return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = value }] },
  useRef: (current: unknown) => ({ current }), useId: () => 'candidate', useEffect: () => {}, useLayoutEffect: () => {},
}))
vi.mock('react-dom', () => ({ createPortal: (content: ReactNode, host: unknown) => { hooks.host = host; return content } }))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

/** Events used to focus the input and choose an actual rendered candidate. */
type Props = { children?: ReactNode; role?: string; onFocus?: (event: { currentTarget: { closest: (selector: string) => unknown; select: () => void } }) => void; onClick?: (event: { preventDefault: () => void; stopPropagation: () => void }) => void }
/** Inspect portal contents without emulating browser top-layer mechanics.
 * @param node - Combobox tree.
 * @returns Flattened input and option elements.
 */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
const onChange = vi.fn()
const render = () => { hooks.cursor = 0; return elements(Combobox({ value: '', onChange, options: [{ value: 'supplier', label: 'Supplier' }] })) }
const body = { kind: 'body' }
beforeEach(() => { hooks.slots = []; hooks.cursor = 0; hooks.host = null; onChange.mockReset(); vi.stubGlobal('document', { body }) })
afterEach(() => vi.unstubAllGlobals())

it.each(['dialog', '[popover]', 'outside'] as const)('keeps candidate portals in their active %s scope and preserves selection', scope => {
  const owner = { kind: scope }
  const closest = vi.fn((selectors: string) => selectors.split(',').map(selector => selector.trim()).includes(scope) ? owner : null)
  render().find(element => element.props.role === 'combobox')!.props.onFocus!({ currentTarget: { closest, select: vi.fn() } })
  const controls = render()
  expect(hooks.host).toBe(scope === 'outside' ? body : owner)
  controls.find(element => element.props.role === 'option')!.props.onClick!({ preventDefault: vi.fn(), stopPropagation: vi.fn() })
  expect(onChange).toHaveBeenCalledWith('supplier')
})
