import { splitterNode } from '../../../fixtures/graphNodes'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { createHistory } from '@/common/utils/history'
import { captureTrialInput, applyConstraintTrial, isTrialInputCurrent } from './trialDocument'

const canvas = useCanvasStore.getState(),
  recipes = useRecipeStore.getState(),
  settings = useSettingsStore.getState()
const change = { kind: 'boundary' as const, portKey: '["s","s"]', upper: 15 }
beforeEach(() => {
  const input = compilerFixture()
  useCanvasStore.setState({
    nodes: input.nodes,
    edges: input.edges,
    networkConfiguration: fixtureValue(input.configuration),
    documentRevision: 1,
  })
  useRecipeStore.setState({ recipes: input.recipes })
  useSettingsStore.setState({ units: settings.units })
})
afterEach(() => {
  useCanvasStore.setState(canvas, true)
  useRecipeStore.setState(recipes, true)
  useSettingsStore.setState(settings, true)
})
/**
 * Create history that captures and restores document inputs used by trial edits.
 * @returns History instance storing document inputs.
 */
const history = () =>
  createHistory({
    /**
     * Capture document inputs from the test store.
     * @returns Snapshot for later restoration.
     */
    capture: () => {
      const state = useCanvasStore.getState()
      return structuredClone({
        nodes: state.nodes,
        networkConfiguration: state.networkConfiguration,
        isDirty: state.isDirty,
      })
    },
    /**
     * Restore the captured test state.
     * @param snapshot - Fixture state to load or restore.
     * @returns {void}
     */
    restore: snapshot => useCanvasStore.setState(snapshot),
  })

it('applies once with undo and preserves geometry and selection changed since capture', () => {
  const input = captureTrialInput()
  useCanvasStore.setState(state => ({
    nodes: state.nodes.map(node => ({ ...node, selected: true, position: { x: 100, y: 200 } })),
  }))
  const before = useCanvasStore.getState(),
    transaction = history()
  expect(isTrialInputCurrent(input)).toBe(true)
  expect(applyConstraintTrial(input, [change], transaction.commit)).toBe('applied')
  expect(useCanvasStore.getState().nodes).toBe(before.nodes)
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.ports[change.portKey]).boundary,
  ).toMatchObject({ capacity: 15 })
  transaction.undo()
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before.networkConfiguration)
  expect(useCanvasStore.getState().nodes).toEqual(before.nodes)
  transaction.redo()
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.ports[change.portKey]).boundary,
  ).toMatchObject({ capacity: 15 })
})

it('rejects edits and revision changes before any candidate write', () => {
  const input = captureTrialInput(),
    commit = vi.fn()
  useCanvasStore.getState().invalidateCalculation()
  expect(applyConstraintTrial(input, [change], commit)).toBe('stale')
  expect(commit).not.toHaveBeenCalled()
})

it('rejects a revision change inside the transaction before writing the candidate', () => {
  const input = captureTrialInput(),
    before = structuredClone(useCanvasStore.getState().networkConfiguration),
    transaction = history()
  expect(() =>
    applyConstraintTrial(input, [change], action =>
      transaction.commit(() => {
        useCanvasStore.setState({ documentRevision: input.documentRevision + 1 })
        action()
      }),
    ),
  ).toThrow('Trial baseline changed before commit')
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
  expect(transaction.canUndo()).toBe(false)
})

it('applies splitter bounds to presentation updated inside the transaction', () => {
  const fixture = splitterFixture()
  splitterNode(fixture.nodes[0]).data.capacity = 5
  useCanvasStore.setState({
    nodes: fixture.nodes,
    edges: fixture.edges,
    networkConfiguration: fixtureValue(fixture.configuration),
  })
  useRecipeStore.setState({ recipes: fixture.recipes })
  const input = captureTrialInput()
  expect(
    applyConstraintTrial(input, [{ kind: 'splitter', nodeId: 'f', upper: 15 }], action => {
      useCanvasStore.setState(state => ({
        nodes: state.nodes.map(node => ({ ...node, selected: true, position: { x: 30, y: 40 } })),
      }))
      action()
    }),
  ).toBe('applied')
  const node = splitterNode(useCanvasStore.getState().nodes[0])
  expect(node.data.capacity).toBe(15)
  expect(node.selected).toBe(true)
  expect(node.position).toEqual({ x: 30, y: 40 })
})

it('commits all joint bounds in one notification and restores them with one undo', () => {
  useCanvasStore.setState(state => ({
    networkConfiguration: {
      ...state.networkConfiguration,
      machines: { r: { installed: null, operatingUpper: 10 } },
    },
  }))
  const input = captureTrialInput(),
    before = structuredClone(useCanvasStore.getState().networkConfiguration),
    transaction = history()
  const notified = vi.fn(),
    stop = useCanvasStore.subscribe(notified)
  const changes = [change, { kind: 'operation' as const, nodeId: 'r', upper: 15 }]
  expect(applyConstraintTrial(input, changes, transaction.commit)).toBe('applied')
  expect(notified).toHaveBeenCalledOnce()
  stop()
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.machines.r).operatingUpper,
  ).toBe(15)
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.ports[change.portKey]).boundary,
  ).toMatchObject({ capacity: 15 })
  transaction.undo()
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
  transaction.redo()
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.machines.r).operatingUpper,
  ).toBe(15)
})

it('restores both node-owned and policy-owned bounds after a joint commit or rollback', () => {
  const fixture = splitterFixture()
  splitterNode(fixture.nodes[0]).data.capacity = 5
  useCanvasStore.setState({
    nodes: fixture.nodes,
    edges: fixture.edges,
    networkConfiguration: fixtureValue(fixture.configuration),
  })
  useRecipeStore.setState({ recipes: fixture.recipes })
  const input = captureTrialInput(),
    transaction = history()
  const changes = [change, { kind: 'splitter' as const, nodeId: 'f', upper: 15 }]
  const beforeNodes = structuredClone(useCanvasStore.getState().nodes),
    beforePolicy = structuredClone(useCanvasStore.getState().networkConfiguration)
  applyConstraintTrial(input, changes, transaction.commit)
  expect(splitterNode(useCanvasStore.getState().nodes[0]).data.capacity).toBe(15)
  transaction.undo()
  expect(useCanvasStore.getState().nodes).toEqual(beforeNodes)
  expect(useCanvasStore.getState().networkConfiguration).toEqual(beforePolicy)
  expect(() =>
    applyConstraintTrial(input, changes, action =>
      transaction.commit(() => {
        action()
        throw new Error('rollback')
      }),
    ),
  ).toThrow('rollback')
  expect(useCanvasStore.getState().nodes).toEqual(beforeNodes)
  expect(useCanvasStore.getState().networkConfiguration).toEqual(beforePolicy)
})

it('validates before commit and rolls back if the transaction fails after a write', () => {
  const input = captureTrialInput(),
    before = structuredClone(useCanvasStore.getState().networkConfiguration)
  const commit = vi.fn()
  expect(() => applyConstraintTrial(input, [{ ...change, upper: 1 }], commit)).toThrow('increase')
  expect(commit).not.toHaveBeenCalled()
  const transaction = history()
  expect(() =>
    applyConstraintTrial(input, [change], action =>
      transaction.commit(() => {
        action()
        throw new Error('rollback')
      }),
    ),
  ).toThrow('rollback')
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
})
