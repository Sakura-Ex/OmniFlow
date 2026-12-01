// @vitest-environment jsdom
import { act } from 'react'
import { assert, afterEach, expect, it, vi } from 'vitest'
import { change, click, eventually, key, mount, required } from '../../../tests/helpers/reactDom'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import * as topology from '@/features/calculation/networkTopology'
import { ProblemBrowser } from './ProblemBrowser'

const initial = useCanvasStore.getState()
afterEach(() => {
  vi.restoreAllMocks()
  act(() => useCanvasStore.setState(initial, true))
})

it('reuses topology while hidden or collapsed during a drag and refreshes it after membership changes', () => {
  const { setNodes, applyNodeChanges } = useCanvasStore.getState()
  setNodes([{ id: 'source', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } }])
  const inspect = vi.spyOn(topology, 'inspectNetworkTopology')
  const onLocate = vi.fn()
  const view = mount(<ProblemBrowser openRequest={0} onLocate={onLocate} />)
  expect(view.host.querySelector('details')).toBeNull()
  expect(inspect).toHaveBeenCalledOnce()
  act(() =>
    applyNodeChanges([
      { type: 'position', id: 'source', position: { x: 20, y: 0 }, dragging: true },
    ]),
  )
  view.render(<ProblemBrowser openRequest={0} onLocate={onLocate} />)
  expect(inspect).toHaveBeenCalledOnce()

  view.render(<ProblemBrowser openRequest={1} onLocate={onLocate} />)
  key(required('summary'), 'Escape')
  expect(required<HTMLDetailsElement>('details').open).toBe(false)
  act(() => applyNodeChanges([{ type: 'position', id: 'source', dragging: false }]))
  expect(inspect).toHaveBeenCalledOnce()

  act(() => applyNodeChanges([{ type: 'remove', id: 'source' }]))
  expect(inspect).toHaveBeenCalledTimes(2)
  expect(inspect.mock.lastCall?.[0].nodes).toEqual([])
})

it('allows explicit inspection of an empty document without asserting feasibility', () => {
  const { host } = mount(<ProblemBrowser openRequest={1} onLocate={() => {}} />)
  expect(host.textContent).toContain('问题与约束')
  expect(host.textContent).toContain('这不代表产线已验证可行')
  expect(document.activeElement).toBe(required('summary'))
})
it('shows unlocated service errors as explanations rather than navigation controls', () => {
  useCanvasStore.setState({
    error: 'server unavailable',
    calculationIssues: [{ code: 'service', message: 'transport failed', path: [] }],
  })
  const { host } = mount(<ProblemBrowser openRequest={0} onLocate={() => {}} />)
  expect(host.textContent).toContain('server unavailable')
  expect(host.textContent).toContain('transport failed')
  expect(host.querySelector('button')).toBeNull()
})
it('keeps explicit node evidence locatable without changing selection', () => {
  useCanvasStore.setState({
    nodes: [{ id: 'source', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } }],
    calculationIssues: [
      { node_id: 'source', code: 'invalid', message: 'invalid boundary', path: [] },
    ],
  })
  const onLocate = vi.fn()
  const before = useCanvasStore.getState()
  const { host } = mount(<ProblemBrowser openRequest={0} onLocate={onLocate} />)
  const location = Array.from(host.querySelectorAll('button')).find(button =>
    button.textContent.includes('invalid boundary'),
  )
  assert.isDefined(location)
  click(location)
  expect(onLocate).toHaveBeenCalledWith(expect.objectContaining({ nodeIds: ['source'] }))
  expect(useCanvasStore.getState()).toBe(before)
})
it('does not present stale reached limits as current evidence', () => {
  useCanvasStore.setState({
    calculationStatus: 'stale',
    activeLimits: [
      {
        id: 'limit',
        slack: 0,
        atLimit: true,
        nodeIds: ['old-limit-node'],
        portKeys: [],
        benefit: 'unknown',
      },
    ],
  })
  const { host } = mount(<ProblemBrowser openRequest={1} onLocate={() => {}} />)
  expect(host.textContent).not.toContain('old-limit-node')
})

it.each([
  { request: 0, collapse: 'escape' },
  { request: 1, collapse: 'escape' },
  { request: 1, collapse: 'summary' },
])(
  'restores all evidence and focus after filtering and $collapse from request $request',
  async ({ request, collapse }) => {
    useCanvasStore.setState({ error: 'server unavailable' })
    const onLocate = vi.fn()
    // App keys this panel by the menu request so each explicit open starts a fresh view.
    const view = mount(<ProblemBrowser key={request} openRequest={request} onLocate={onLocate} />)
    const details = required<HTMLDetailsElement>('details')
    const select = required<HTMLSelectElement>('select')
    const summary = required<HTMLElement>('summary')
    change(select, 'structure')
    expect(view.host.textContent).not.toContain('server unavailable')
    if (collapse === 'escape') {
      key(select, 'Escape')
      expect(document.activeElement).toBe(summary)
    } else {
      click(summary)
      await eventually(() => expect(details.open).toBe(false))
    }
    expect(details.open).toBe(false)
    const outside = document.body.appendChild(document.createElement('button'))
    outside.focus()
    view.render(<ProblemBrowser key={request + 1} openRequest={request + 1} onLocate={onLocate} />)
    expect(details.isConnected).toBe(false)
    expect(required<HTMLDetailsElement>('details').open).toBe(true)
    expect(required<HTMLSelectElement>('select').value).toBe('all')
    expect(view.host.textContent).toContain('server unavailable')
    expect(document.activeElement).toBe(required('summary'))
    expect(onLocate).not.toHaveBeenCalled()
  },
)

it('preserves filters, collapsed state and external focus on store updates and unchanged requests', () => {
  useCanvasStore.setState({ error: 'first error' })
  const onLocate = vi.fn()
  const view = mount(<ProblemBrowser key={1} openRequest={1} onLocate={onLocate} />)
  const select = required<HTMLSelectElement>('select')
  change(select, 'calculation')
  key(select, 'Escape')
  const outside = document.body.appendChild(document.createElement('button'))
  outside.focus()
  act(() => useCanvasStore.setState({ error: 'updated error' }))
  expect(view.host.textContent).toContain('updated error')
  view.render(<ProblemBrowser key={1} openRequest={1} onLocate={onLocate} />)
  expect(required<HTMLDetailsElement>('details').open).toBe(false)
  expect(select.value).toBe('calculation')
  expect(document.activeElement).toBe(outside)
  change(select, 'structure')
  select.focus()
  expect(select.value).toBe('structure')
  expect(required<HTMLDetailsElement>('details').open).toBe(false)
})
