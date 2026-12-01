import { afterEach, expect, it, vi } from 'vitest'
import { useCanvasStore } from './canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { captureNetworkInput, type NetworkInputCapture } from './networkInput'

const canvas = useCanvasStore.getState()
const recipes = useRecipeStore.getState()
const settings = useSettingsStore.getState()

afterEach(() => {
  vi.restoreAllMocks()
  useCanvasStore.setState(canvas, true)
  useSettingsStore.setState(settings, true)
  useRecipeStore.setState(recipes, true)
})

/** Check every field's reference identity and the revision associated with its Canvas input.
 * @param capture - Capture returned by the real owner.
 * @param input - Expected authoritative references.
 * @param revision - Revision from the expected Canvas snapshot.
 */
function expectReferences(
  capture: NetworkInputCapture,
  input: NetworkInputCapture['input'],
  revision: number,
) {
  for (const key of ['nodes', 'edges', 'recipes', 'configuration', 'environment'] as const)
    expect(capture.input[key]).toBe(input[key])
  expect(capture.documentRevision).toBe(revision)
}

it.each(['omitted', 'undefined'] as const)(
  'reads each owner once with the Canvas argument %s',
  argument => {
    const canvasRead = vi.spyOn(useCanvasStore, 'getState')
    const recipeRead = vi.spyOn(useRecipeStore, 'getState')
    const settingsRead = vi.spyOn(useSettingsStore, 'getState')
    const capture = argument === 'omitted' ? captureNetworkInput() : captureNetworkInput(undefined)
    expect(canvasRead).toHaveBeenCalledOnce()
    expect(recipeRead).toHaveBeenCalledOnce()
    expect(settingsRead).toHaveBeenCalledOnce()
    expectReferences(
      capture,
      {
        nodes: canvas.nodes,
        edges: canvas.edges,
        configuration: canvas.networkConfiguration,
        recipes: recipes.recipes,
        environment: settings.units,
      },
      canvas.documentRevision,
    )
  },
)

it('captures all updated owner references and the new revision on the next call', () => {
  const first = captureNetworkInput()
  const next = {
    nodes: [...canvas.nodes],
    edges: [...canvas.edges],
    configuration: { ...canvas.networkConfiguration },
    recipes: { ...recipes.recipes },
    environment: { ...settings.units, ticksPerSecond: settings.units.ticksPerSecond + 1 },
  }
  useCanvasStore.setState({
    nodes: next.nodes,
    edges: next.edges,
    networkConfiguration: next.configuration,
    documentRevision: canvas.documentRevision + 1,
  })
  useSettingsStore.setState({ units: next.environment })
  useRecipeStore.setState({ recipes: next.recipes })
  const second = captureNetworkInput()
  expectReferences(second, next, canvas.documentRevision + 1)
  for (const key of ['nodes', 'edges', 'recipes', 'configuration', 'environment'] as const)
    expect(second.input[key]).not.toBe(first.input[key])
})

it('uses supplied Canvas input without reading Canvas and refreshes the other owners each time', () => {
  const supplied = {
    nodes: [...canvas.nodes],
    edges: [...canvas.edges],
    networkConfiguration: { ...canvas.networkConfiguration },
    documentRevision: canvas.documentRevision + 7,
  }
  useCanvasStore.setState({ documentRevision: canvas.documentRevision + 9 })
  const canvasRead = vi.spyOn(useCanvasStore, 'getState')
  const recipeRead = vi.spyOn(useRecipeStore, 'getState')
  const settingsRead = vi.spyOn(useSettingsStore, 'getState')
  const first = captureNetworkInput(supplied)
  expectReferences(
    first,
    {
      nodes: supplied.nodes,
      edges: supplied.edges,
      configuration: supplied.networkConfiguration,
      recipes: recipes.recipes,
      environment: settings.units,
    },
    supplied.documentRevision,
  )
  expect(canvasRead).not.toHaveBeenCalled()
  expect(recipeRead).toHaveBeenCalledOnce()
  expect(settingsRead).toHaveBeenCalledOnce()
  const nextRecipes = { ...recipes.recipes }
  const nextUnits = { ...settings.units, ticksPerSecond: settings.units.ticksPerSecond + 1 }
  useSettingsStore.setState({ units: nextUnits })
  useRecipeStore.setState({ recipes: nextRecipes })
  vi.clearAllMocks()
  expectReferences(
    captureNetworkInput(supplied),
    { ...first.input, recipes: nextRecipes, environment: nextUnits },
    supplied.documentRevision,
  )
  expect(canvasRead).not.toHaveBeenCalled()
  expect(recipeRead).toHaveBeenCalledOnce()
  expect(settingsRead).toHaveBeenCalledOnce()
})
