// @vitest-environment jsdom
import { act, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactFlowInstance } from 'reactflow'
import {
  button,
  change,
  click,
  eventually,
  key,
  mount,
  required,
} from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import { getLocale, setLocale, t } from '@/common/i18n'
import { portKey } from '@/common/utils/portAddress'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useProblemLocation } from './useProblemLocation'
import { useWorkspace } from './useWorkspace'
import { useWorkspaceViewportBindings } from './workspaceViewportBindings'
import { useWorkspacePreferences } from './workspacePreferences'
import { WorkspaceNotices } from './WorkspaceNotices'
import styles from './Workspace.module.css'

/** Keep feedback fixture state aligned with the production presentation contract. */
type Props = ComponentProps<typeof WorkspaceNotices>
const initial = useCanvasStore.getState(),
  panels = useWorkspacePreferences.getState()
const locale = getLocale(),
  prior = { x: 37, y: -12, zoom: 0.65 }
const setViewport = vi.fn(),
  closeNetwork = vi.fn()
/**
 * Build fresh spies for problem navigation and trial actions.
 * @returns Fresh spies for locate and trial actions.
 */
const actions = () => ({
  locate: vi.fn<Props['onLocate']>(),
  trial: vi.fn<NonNullable<Props['onTrial']>>(),
})
let current: {
  problem: ReturnType<typeof useProblemLocation>
  workspace: ReturnType<typeof useWorkspace>
}
/** Use real problem/navigation owners and complete local feedback lifecycles.
 * @param props - Menu request and current parent callbacks.
 * @param props.request - Explicit menu-open generation.
 * @param props.callbacks - Independently observable capabilities for this render.
 * @returns Feedback at its existing overlay depth, beside the menu and canvas.
 */
function Harness({
  request = 0,
  callbacks = actions(),
}: {
  request?: number
  callbacks?: ReturnType<typeof actions>
}) {
  const [pasteNotice, dismiss] = useState<Props['pasteNotice']>({
    addedUnits: ['unit-a', 'unit-b'],
    addedPrefixes: [],
  })
  const [recoveryError, retry] = useState<Props['recoveryError']>('disk full')
  const [layoutFailure, clearLayout] = useState<Props['layoutFailure']>('dimensions')
  const nodes = useCanvasStore(s => s.nodes),
    edges = useCanvasStore(s => s.edges)
  const flow = useRef({
    /**
     * Read the viewport captured for the navigation test.
     * @returns Saved viewport coordinates and zoom.
     */
    getViewport: () => prior,
    setViewport,
    fitView: vi.fn(),
  } as unknown as ReactFlowInstance)
  const problem = useProblemLocation()
  const workspace = useWorkspace({
    nodes,
    edges,
    flow,
    /**
     * Invoke the proposed document action in the test guard.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    request: action => action(),
    /** Provide the editor activation callback required by the test harness. */
    activate: () => {},
  })
  const bindings = useWorkspaceViewportBindings({
    flowRef: flow,
    nodes,
    locateMany: workspace.locateMany,
    closeNetworkInspection: closeNetwork,
    locateProblemEvidence: problem.locate,
  })
  useLayoutEffect(() => {
    current = { problem, workspace }
  })
  return (
    <div className={styles.canvas}>
      <div className={styles.canvasOverlay}>
        <nav data-menu />
        <WorkspaceNotices
          pasteNotice={pasteNotice}
          onDismissPasteNotice={() => dismiss(null)}
          recoveryError={recoveryError}
          onRetryRecovery={() => retry(null)}
          layoutFailure={layoutFailure}
          onClearLayoutFailure={() => clearLayout(null)}
          hasProblemLocation={Boolean(problem.location)}
          locatedNodeCount={problem.nodeIds.size}
          locatedEdgeCount={problem.edgeIds.size}
          onClearProblemLocation={problem.clear}
          canReturn={workspace.canReturn}
          onReturnView={workspace.returnView}
          problemBrowserRequest={request}
          onLocate={evidence => {
            callbacks.locate(evidence)
            bindings.locateProblem(evidence)
          }}
          onTrial={callbacks.trial}
        />
      </div>
      <div className="react-flow" />
    </div>
  )
}
/**
 * Find the canvas notice region.
 * @returns Canvas notice container.
 */
const notices = () => required<HTMLDivElement>('.canvas-notices')
/**
 * Find the problem browser in the canvas notice region.
 * @returns Problem browser details element.
 */
const browser = () => required<HTMLDetailsElement>('.canvas-notices > details')
/**
 * Find the diagnostic filter in the problem browser.
 * @returns Select element for filtering diagnostics.
 */
const filter = () => required<HTMLSelectElement>('.canvas-notices > details > label > select')
/**
 * Find a navigation button for locating a problem on the canvas.
 * @returns Button for locating the selected problem.
 */
const locate = () =>
  fixtureValue(
    Array.from(document.querySelectorAll('button')).find(b =>
      b.textContent?.includes('invalid boundary'),
    ),
  )
/**
 * Find the buttons opening a constraint trial.
 * @returns Constraint trial buttons in document order.
 */
const trials = () =>
  Array.from(document.querySelectorAll('button')).filter(b => b.textContent === t('trial.open'))

beforeEach(() => {
  setLocale('en')
  useCanvasStore.setState(
    {
      ...initial,
      nodes: ['a', 'b'].map((id, index) => ({
        id,
        type: 'sourceNode',
        position: { x: index * 200, y: 0 },
        width: 100,
        height: 80,
        selected: true,
        data: { ports: [] },
      })),
      edges: [{ id: 'ab', source: 'a', target: 'b', selected: true }],
      groups: [],
      error: 'server unavailable',
      calculationStatus: 'success',
      calculationIssues: [{ node_id: 'a', code: 'invalid', message: 'invalid boundary', path: [] }],
      activeLimits: [
        {
          id: 'limit-a',
          slack: 0,
          atLimit: true,
          nodeIds: ['a'],
          portKeys: [],
          benefit: 'unknown',
        },
      ],
    },
    true,
  )
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    /** Stub event registration for the mock browser capability. */
    addEventListener: () => {},
    /** Stub event unregistration for the mock browser capability. */
    removeEventListener: () => {},
  }))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  act(() => {
    useCanvasStore.setState(initial, true)
    useWorkspacePreferences.setState(panels, true)
    setLocale(locale)
  })
})

it('retains the measured DOM and independent feedback lifecycles through real problem navigation', () => {
  mount(<Harness />)
  const canvas = useCanvasStore.getState()
  act(() => {
    current.problem.locate({ nodeIds: ['a', 'b'], edgeIds: ['ab'] })
  })
  const region = notices(),
    children = Array.from(region.children)
  expect(document.querySelectorAll('.canvas-notices')).toHaveLength(1)
  expect(region.parentElement?.className).toBe(styles.canvasOverlay)
  expect(region.previousElementSibling?.hasAttribute('data-menu')).toBe(true)
  expect(region.parentElement?.nextElementSibling?.className).toBe('react-flow')
  expect(children.map(child => child.tagName)).toEqual(['DIV', 'DIV', 'DIV', 'DIV', 'DETAILS'])
  expect(children.map(child => child.getAttribute('role'))).toEqual([
    'status',
    'alert',
    'status',
    'status',
    null,
  ])
  expect(children.slice(0, 4).map(child => child.className)).toEqual([
    styles.clipboardNotice,
    'toast-error',
    'toast-error',
    'problem-location',
  ])
  expect(
    children.slice(0, 4).map(child => Array.from(child.children).map(el => el.tagName)),
  ).toEqual([['SPAN', 'BUTTON'], ['SPAN', 'BUTTON'], ['BUTTON'], ['SPAN', 'BUTTON', 'BUTTON']])
  expect(required('[aria-label="' + t('clipboard.dismiss') + '"] > svg')).toBeTruthy()
  expect(required('[aria-label="' + t('canvas.close') + '"] > svg')).toBeTruthy()
  expect(children[0]?.textContent).toBe(
    t('clipboard.added', { units: 'unit-a, unit-b', prefixes: '—' }),
  )
  expect(children[1]?.textContent).toContain(t('recovery.autoFailed') + ' disk full')
  expect(children[2]?.textContent).toContain(t('layout.failure.dimensions'))
  expect(children[3]?.textContent).toContain(t('problem.highlightCount', { nodes: 2, edges: 1 }))
  expect(button(t('action.returnView')).disabled).toBe(true)
  click(button(t('action.returnView')))
  expect(setViewport).not.toHaveBeenCalled()
  const measure = vi
    .spyOn(region, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(20, 16, 380, 200))
  vi.spyOn(required('.react-flow'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1200, 900),
  )
  expect(measure).not.toHaveBeenCalled()
  click(locate())
  expect(measure).toHaveBeenCalledOnce()
  expect(closeNetwork).toHaveBeenCalledOnce()
  expect(current.problem.nodeIds.size).toBe(1)
  expect(button(t('action.returnView')).disabled).toBe(false)
  click(button(t('action.returnView')))
  expect(setViewport).toHaveBeenLastCalledWith(prior)
  expect(current.problem.location).not.toBeNull()
  expect(button(t('action.returnView')).disabled).toBe(true)
  click(locate())
  click(button(t('problem.clearHighlight')))
  expect(document.querySelector('.problem-location')).toBeNull()
  expect(current.workspace.canReturn).toBe(true)
  const clipboardNotice = fixtureValue(children[0])
  const dismissSelector = `[aria-label="${t('clipboard.dismiss')}"]`
  const dismissClipboard = required<HTMLButtonElement>(dismissSelector)
  expect(clipboardNotice.contains(dismissClipboard)).toBe(true)
  click(dismissClipboard)
  expect(region.contains(clipboardNotice)).toBe(false)
  expect(region.getElementsByClassName(fixtureValue(styles.clipboardNotice))).toHaveLength(0)
  expect(region.querySelector(dismissSelector)).toBeNull()
  expect(region.querySelectorAll('.toast-error')).toHaveLength(2)
  click(button(t('recovery.retry')))
  expect(region.querySelector(':scope > [role="alert"]')).toBeNull()
  expect(region.querySelectorAll('.toast-error')).toHaveLength(1)
  click(required('[aria-label="' + t('canvas.close') + '"]'))
  expect(Array.from(region.children)).toEqual([browser()])
  expect(useCanvasStore.getState()).toBe(canvas)
})

it('keeps same-request browser state and uses current capabilities, then resets on explicit reopen', async () => {
  const first = actions(),
    second = actions()
  const view = mount(<Harness request={1} callbacks={first} />)
  const details = browser(),
    select = filter(),
    summary = required<HTMLElement>('.canvas-notices > details > summary')
  change(select, 'calculation')
  key(select, 'Escape')
  expect(details.open).toBe(false)
  expect(document.activeElement).toBe(summary)
  const outside = document.body.appendChild(document.createElement('button'))
  outside.focus()
  act(() => useCanvasStore.setState({ error: 'updated error' }))
  view.render(<Harness request={1} callbacks={second} />)
  expect(browser()).toBe(details)
  expect(filter()).toBe(select)
  expect(select.value).toBe('calculation')
  expect(details.open).toBe(false)
  expect(document.activeElement).toBe(outside)
  expect(details.textContent).toContain('updated error')
  act(() => setLocale('zh-CN'))
  expect(browser()).toBe(details)
  expect(select.value).toBe('calculation')
  expect(document.activeElement).toBe(outside)
  expect(notices().textContent).toContain(t('recovery.autoFailed'))
  expect(required('[aria-label="' + t('clipboard.dismiss') + '"]')).toBeTruthy()
  click(summary)
  await eventually(() => expect(details.open).toBe(true))
  change(select, 'all')
  click(locate())
  click(fixtureValue(trials()[0]))
  click(fixtureValue(trials()[1]))
  expect(first.locate).not.toHaveBeenCalled()
  expect(first.trial).not.toHaveBeenCalled()
  expect(second.locate).toHaveBeenCalledWith(expect.objectContaining({ nodeIds: ['a'] }))
  expect(second.trial.mock.calls).toEqual([[], ['limit-a']])
  change(select, 'structure')
  key(select, 'Escape')
  outside.focus()
  view.render(<Harness request={2} callbacks={second} />)
  expect(details.isConnected).toBe(false)
  expect(browser().open).toBe(true)
  expect(filter().value).toBe('all')
  expect(document.activeElement).toBe(required('.canvas-notices > details > summary'))
  expect(notices().textContent).toContain('updated error')
  // Other feedback belongs to its existing owner, outside the keyed evidence browser.
  expect(notices().querySelectorAll(':scope > div')).toHaveLength(4)
})

it('locates broken edges, missing recipes and removed ports without changing selection', () => {
  const removedPort = portKey('b', 'removed-port')
  useCanvasStore.setState({
    nodes: [
      {
        id: 'a',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        selected: true,
        data: { ports: [{ portId: 'out', category: 'item', id: 'ore', amount: 1 }] },
      },
      { id: 'b', type: 'targetNode', position: { x: 200, y: 0 }, data: { ports: [] } },
      { id: 'missing-recipe-node', type: 'recipeNode', position: { x: 400, y: 0 }, data: {} },
    ],
    edges: [
      {
        id: 'broken',
        source: 'a',
        sourceHandle: 'out',
        target: 'b',
        targetHandle: 'missing-input',
      },
    ],
    networkConfiguration: {
      version: 1,
      ports: {
        [removedPort]: { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' } },
      },
      machines: {},
    },
  })
  const callbacks = actions()
  const canvas = useCanvasStore.getState()
  mount(<Harness request={1} callbacks={callbacks} />)
  change(filter(), 'structure')
  const cases = [
    {
      label: 'broken Edge broken: Missing input port: b/missing-input',
      evidence: { nodeIds: [], edgeIds: ['broken'], portKeys: [] },
      location: { nodeIds: ['a', 'b'], edgeIds: ['broken'], portKeys: [] },
    },
    {
      label: 'missing-recipe-node Missing recipe: missing-recipe-node',
      evidence: { nodeIds: ['missing-recipe-node'], edgeIds: [], portKeys: [] },
      location: { nodeIds: ['missing-recipe-node'], edgeIds: [], portKeys: [] },
    },
    {
      label: `${removedPort} Configuration references missing port`,
      evidence: { nodeIds: [], edgeIds: [], portKeys: [removedPort] },
      location: { nodeIds: ['b'], edgeIds: [], portKeys: [removedPort] },
    },
  ]
  for (const [index, { label, evidence, location }] of cases.entries()) {
    click(button(label))
    expect(callbacks.locate).toHaveBeenNthCalledWith(index + 1, evidence)
    expect(current.problem.location).toEqual(location)
    expect(required('.problem-location').textContent).toContain(
      t('problem.highlightCount', {
        nodes: location.nodeIds.length,
        edges: location.edgeIds.length,
      }),
    )
    expect(useCanvasStore.getState()).toBe(canvas)
  }
  expect(button(t('action.returnView')).disabled).toBe(false)
})

it('keeps the empty measured region mounted and opens an empty browser on request', () => {
  useCanvasStore.setState({
    nodes: [],
    edges: [],
    error: null,
    calculationIssues: [],
    activeLimits: [],
  })
  const view = mount(<Harness />),
    region = notices()
  click(required('[aria-label="' + t('clipboard.dismiss') + '"]'))
  click(button(t('recovery.retry')))
  click(required('[aria-label="' + t('canvas.close') + '"]'))
  expect(region.childElementCount).toBe(0)
  view.render(<Harness request={1} />)
  expect(notices()).toBe(region)
  expect(Array.from(region.children)).toEqual([browser()])
  expect(browser().textContent).toContain(t('problem.noEvidence'))
})
