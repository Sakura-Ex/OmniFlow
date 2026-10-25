import { beforeEach, expect, it, vi } from 'vitest'
import type { Node, ReactFlowState } from 'reactflow'
import { FitLoadedGraph } from './FitLoadedGraph'

const harness = vi.hoisted(() => ({ initialized: false, done: { current: false }, fitView: vi.fn(), state: {} as ReactFlowState }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: () => harness.done,
  useEffect: (effect: () => void) => effect(),
}))
vi.mock('reactflow', () => ({
  useNodesInitialized: () => harness.initialized,
  useReactFlow: () => ({ fitView: harness.fitView }),
  useStore: (selector: (state: ReactFlowState) => unknown) => selector(harness.state),
}))
const nodes: Node[] = [{ id: 'new', position: { x: 100, y: 200 }, data: {} }]
const onDone = vi.fn()
beforeEach(() => {
  harness.initialized = false
  harness.done.current = false
  harness.fitView.mockReset().mockReturnValue(true)
  onDone.mockReset()
  harness.state = { nodeInternals: new Map(), d3Zoom: {}, d3Selection: {}, width: 800, height: 600 } as ReactFlowState
})

it('waits for matching identities, positions and measurements then fits only once', () => {
  const render = () => FitLoadedGraph({ nodes, onDone })
  harness.initialized = true
  harness.state.nodeInternals = new Map([['old', { ...nodes[0], id: 'old', width: 200, height: 150 }]])
  render()
  harness.state.nodeInternals = new Map([['new', { ...nodes[0], position: { x: 0, y: 0 }, width: 200, height: 150 }]])
  render()
  harness.state.nodeInternals = new Map([['new', nodes[0]]])
  render()
  expect(harness.fitView).not.toHaveBeenCalled()
  harness.state.nodeInternals = new Map([['new', { ...nodes[0], width: 200, height: 150 }]])
  harness.initialized = false
  render()
  expect(harness.fitView).not.toHaveBeenCalled()
  harness.initialized = true
  render(); render()
  expect(harness.fitView).toHaveBeenCalledExactlyOnceWith({ padding: .2, maxZoom: 1 })
  expect(onDone).toHaveBeenCalledOnce()
})

it('waits for stale extra nodes to disappear and completes an empty loaded graph without fitting', () => {
  harness.state.nodeInternals = new Map([['old', { ...nodes[0], id: 'old', width: 200, height: 150 }]])
  FitLoadedGraph({ nodes: [], onDone })
  expect(onDone).not.toHaveBeenCalled()
  harness.state.nodeInternals = new Map()
  FitLoadedGraph({ nodes: [], onDone })
  expect(onDone).toHaveBeenCalledOnce()
  expect(harness.fitView).not.toHaveBeenCalled()
})
