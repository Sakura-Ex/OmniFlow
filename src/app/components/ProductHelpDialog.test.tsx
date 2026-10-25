import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { version } from '../../../package.json'
import { ProductHelpDialog } from './ProductHelpDialog'

const lifecycle = vi.hoisted(() => ({ effects: [] as (() => void | (() => void))[], ref: { current: null as unknown } }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: (effect: () => void | (() => void)) => lifecycle.effects.push(effect),
  useRef: () => lifecycle.ref,
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string, params?: { version: string }) => params ? `${key}: ${params.version}` : key.endsWith('.body') ? `${key}\nStep two\nStep three` : key }) }))
beforeEach(() => { lifecycle.effects = []; lifecycle.ref.current = null })
afterEach(() => vi.unstubAllGlobals())

it('contains all eight guide sections with associated headings and bodies', () => {
  const html = renderToStaticMarkup(<ProductHelpDialog page="guide" onClose={vi.fn()} />)
  expect(html.match(/<section /g)).toHaveLength(8)
  expect(html.match(/<ol>/g)).toHaveLength(8)
  expect(html.match(/<li>/g)).toHaveLength(24)
  for (const section of ['start', 'library', 'connect', 'organize', 'calculate', 'analyze', 'build', 'save']) {
    expect(html).toContain(`aria-labelledby="guide-${section}-title"`)
    expect(html).toContain(`guide.${section}.title`)
    expect(html).toContain(`guide.${section}.body`)
  }
  expect(html).not.toContain('about.version')
})

it('shows the actual package version and verified external project link', () => {
  const html = renderToStaticMarkup(<ProductHelpDialog page="about" onClose={vi.fn()} />)
  expect(html).toContain('<h3>OmniFlow</h3>')
  expect(html).toContain(`about.version: ${version}`)
  expect(html).toContain('href="https://github.com/Sakura-Ex/OmniFlow"')
  expect(html).toContain('target="_blank" rel="noopener noreferrer"')
  expect(html).not.toContain('<section')
})

it('opens natively, handles Escape, and restores connected focus on cleanup', () => {
  const onClose = vi.fn(), focus = vi.fn(), preventDefault = vi.fn()
  /** Native focus origin retained by the dialog effect. */
  class FocusTarget { isConnected = true; focus = focus }
  vi.stubGlobal('HTMLElement', FocusTarget)
  vi.stubGlobal('document', { activeElement: new FocusTarget() })
  const modal = { showModal: vi.fn(), close: vi.fn() }
  lifecycle.ref.current = modal
  const tree = ProductHelpDialog({ page: 'guide', onClose })
  const cleanup = lifecycle.effects[0]()
  expect(modal.showModal).toHaveBeenCalledOnce()
  tree.props.onCancel({ preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(onClose).toHaveBeenCalledOnce()
  cleanup!()
  expect(modal.close).toHaveBeenCalledOnce()
  expect(focus).toHaveBeenCalledWith({ preventScroll: true })
})
