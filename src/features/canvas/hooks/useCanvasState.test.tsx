// @vitest-environment jsdom
import { act, StrictMode, useLayoutEffect } from 'react'
import { afterEach, expect, it } from 'vitest'
import { mount } from '../../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../../fixtures/assertions'
import { portKey } from '@/common/utils/portAddress'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useCanvasStore } from '../canvas.store'
import {
  initialNodes,
  initialEdges,
  initialConfiguration,
  initialEnvironment,
} from '../canvas.initialState'
import { normalizeGraph } from '../graphDocument'
import { useCanvasState } from './useCanvasState'

const original = {
  canvas: useCanvasStore.getState(),
  settings: useSettingsStore.getState(),
  recipes: useRecipeStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
let state: ReturnType<typeof useCanvasState>
let view: ReturnType<typeof mount> | undefined

/** Mount the real starter initialization and expose the committed refs.
 * @returns No DOM content; the committed hook state is observed by the test.
 */
function Harness() {
  const current = useCanvasState(
    initialNodes,
    initialEdges,
    initialConfiguration,
    initialEnvironment,
  )
  useLayoutEffect(() => {
    state = current
  })
  return null
}

afterEach(() => {
  view?.unmount()
  act(() => {
    useCanvasStore.setState(original.canvas, true)
    useSettingsStore.setState(original.settings, true)
    useRecipeStore.setState(original.recipes, true)
    useGlobalResourceTable.setState(original.registry, true)
  })
})

it('applies starter units before endpoint policies and preserves edited graph refs in StrictMode', () => {
  useCanvasStore.getState().resetCanvas()
  const graph = normalizeGraph(structuredClone(initialNodes), structuredClone(initialEdges), {})
  // loadAll owns unit completion and computed recipe fields; raw normalization does not.
  useSettingsStore.getState().setEnvironment(initialEnvironment)
  useRecipeStore.getState().loadAll(graph.recipes)
  const expectedRecipes = structuredClone(useRecipeStore.getState().recipes)
  useRecipeStore.setState({ recipes: {} })
  useGlobalResourceTable.setState(original.registry, true)
  useSettingsStore.getState().setEnvironment({
    ...initialEnvironment,
    definitions: initialEnvironment.definitions.map(unit =>
      unit.id === 'min' ? { ...unit, scale: 120 } : unit,
    ),
  })
  view = mount(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  expect(
    fixtureValue(useSettingsStore.getState().units.definitions.find(unit => unit.id === 'min'))
      .scale,
  ).toBe(60)
  expect(
    useCanvasStore.getState().networkConfiguration.ports[portKey('target-1', 'endpoint:0')]
      ?.boundary,
  ).toMatchObject({ kind: 'delivery', mode: 'at_least', amount: 10 / 60 })
  expect(useCanvasStore.getState().networkConfiguration.ports).toMatchObject(
    initialConfiguration.ports,
  )
  expect(state.nodes).toEqual(graph.nodes)
  expect(state.edges).toEqual(graph.edges)
  expect(useRecipeStore.getState().recipes).toEqual(expectedRecipes)
  expect(state.nodesRef.current).toBe(state.nodes)
  expect(state.edgesRef.current).toBe(state.edges)
  act(() => {
    state.onNodesChange([{ type: 'position', id: 'node-1', position: { x: 123, y: 456 } }])
    state.onEdgesChange([{ type: 'remove', id: 'e-ore' }])
  })
  const edited = useCanvasStore.getState()
  expect(fixtureValue(edited.nodes.find(node => node.id === 'node-1')).position).toEqual({
    x: 123,
    y: 456,
  })
  expect(edited.edges.map(edge => edge.id)).toEqual(
    initialEdges.filter(edge => edge.id !== 'e-ore').map(edge => edge.id),
  )
  view.render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  expect(state.nodesRef.current).toBe(edited.nodes)
  expect(state.edgesRef.current).toBe(edited.edges)
  expect(state.nodes).toBe(edited.nodes)
  expect(state.edges).toBe(edited.edges)
  view.unmount()
})
