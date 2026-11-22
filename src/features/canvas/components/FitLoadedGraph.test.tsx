// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import type { Node, ReactFlowState } from 'reactflow'
import { mount } from '../../../../tests/helpers/reactDom'
import { FitLoadedGraph } from './FitLoadedGraph'

const harness = vi.hoisted(() => ({
  initialized: false,
  fitView: vi.fn(),
  state: {} as ReactFlowState,
}))
vi.mock('reactflow', () => ({
  /**
   * Expose the fixture’s node measurement readiness.
   * @returns Whether fixture nodes have been measured.
   */
  useNodesInitialized: () => harness.initialized,
  /**
   * Provide the test’s fitView spy.
   * @returns An object exposing the fixture's fitView spy.
   */
  useReactFlow: () => ({ fitView: harness.fitView }),
  /**
   * Evaluate a selector against the simulated React Flow state.
   * @param selector - React Flow state selector under test.
   * @returns The selected value from the simulated state.
   */
  useStore: (selector: (state: ReactFlowState) => unknown) => selector(harness.state),
}))
const node: Node = { id: 'new', position: { x: 100, y: 200 }, data: {} }
const nodes = [node]
const onDone = vi.fn()
beforeEach(() => {
  harness.initialized = false
  harness.fitView.mockReset().mockReturnValue(true)
  onDone.mockReset()
  harness.state = {
    nodeInternals: new Map(),
    d3Zoom: {},
    d3Selection: {},
    width: 800,
    height: 600,
  } as ReactFlowState
})
it('waits for replacement identity, position, measurement and initialization then fits once', () => {
  const root = mount(<FitLoadedGraph nodes={nodes} onDone={onDone} />)
  /**
   * Render the fit controller with the current nodes.
   * @returns {void} Updates the mounted React root.
   */
  const render = () => root.render(<FitLoadedGraph nodes={nodes} onDone={onDone} />)
  harness.initialized = true
  for (const actual of [
    { ...node, id: 'old', width: 200, height: 150 },
    { ...node, position: { x: 0, y: 0 }, width: 200, height: 150 },
    node,
  ]) {
    harness.state.nodeInternals = new Map([[actual.id, actual]])
    render()
    expect(harness.fitView).not.toHaveBeenCalled()
  }
  harness.state.nodeInternals = new Map([[node.id, { ...node, width: 200, height: 150 }]])
  harness.initialized = false
  render()
  expect(onDone).not.toHaveBeenCalled()
  harness.initialized = true
  render()
  render()
  expect(harness.fitView).toHaveBeenCalledExactlyOnceWith({ padding: 0.2, maxZoom: 1 })
  expect(onDone).toHaveBeenCalledOnce()
})
it('completes an empty graph only after stale nodes disappear', () => {
  harness.state.nodeInternals = new Map([[node.id, node]])
  const empty: Node[] = []
  const root = mount(<FitLoadedGraph nodes={empty} onDone={onDone} />)
  expect(onDone).not.toHaveBeenCalled()
  harness.state.nodeInternals = new Map()
  root.render(<FitLoadedGraph nodes={empty} onDone={onDone} />)
  expect(onDone).toHaveBeenCalledOnce()
  expect(harness.fitView).not.toHaveBeenCalled()
})
it('does not complete a failed fit and starts a fresh lifetime for a new load', () => {
  harness.initialized = true
  harness.state.nodeInternals = new Map([[node.id, { ...node, width: 200, height: 150 }]])
  harness.fitView.mockReturnValueOnce(false)
  const root = mount(<FitLoadedGraph key="first" nodes={nodes} onDone={onDone} />)
  expect(onDone).not.toHaveBeenCalled()
  root.render(<FitLoadedGraph key="first" nodes={[...nodes]} onDone={onDone} />)
  expect(onDone).toHaveBeenCalledOnce()
  root.render(<FitLoadedGraph key="second" nodes={nodes} onDone={onDone} />)
  expect(onDone).toHaveBeenCalledTimes(2)
  act(() => root.unmount())
})
