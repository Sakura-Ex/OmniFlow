import { captureRecipeTypeUtilityOverrides } from '@/features/modifier/recipeTypeUtilities'
import { legacyUnit } from '@/common/units/defaults'
import { useSettingsStore } from '@/features/settings/settings.store'
import { create } from 'zustand'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { ComputedNodePayload } from '@/common/types/resource'
import {
  ensureRecipeDataShape,
  previewModifierPipeline,
  computationKey,
} from '@/features/modifier/modifier.pipeline'
import { changeRecipeType } from '@/features/modifier/recipeTypeTransition'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { buildResourceId } from '@/common/utils/resourceId'
import { flattenRecipeResources } from '@/common/utils/recipeResources'

/** State shape for the recipe store. */
export type RecipeStore = {
  /** All recipes indexed by their node ID. */
  recipes: Record<string, RecipeNodeData>
  /** Replace a recipe and return its authoritative shaped and computed value. */
  setRecipe: (nodeId: string, data: RecipeNodeData) => RecipeNodeData
  /** Merge a partial patch into an existing recipe (shapes and computes it). */
  updateRecipe: (nodeId: string, patch: Partial<RecipeNodeData>) => void
  /** Remove the recipe for a given node. */
  removeRecipe: (nodeId: string) => void
  /** Switch the recipeType of a recipe, re-applying recipeType-driven inputs/outputs. */
  switchRecipeType: (nodeId: string, recipeTypeId: string) => void
  /** Retrieve the computed payload for a given node, or null if not found. */
  getPayload: (nodeId: string) => ComputedNodePayload | null
  /** Bulk-load recipes (shapes and computes each one). */
  loadAll: (recipes: Record<string, RecipeNodeData>) => void
  /** Dump all recipes with computed fields stripped. */
  dumpAll: () => Record<string, RecipeNodeData>
}

/**
 * Ensure a recipe has the correct shape and run the modifier pipeline on it.
 * @param data - The raw recipe node data.
 * @returns A new recipe object with the `_computed` field attached.
 */
function shapeAndCompute(data: RecipeNodeData): RecipeNodeData {
  const shaped = ensureRecipeDataShape(data)
  const table = useGlobalResourceTable.getState()
  for (const group of [
    'base_inputs',
    'base_outputs',
    'base_utility_inputs',
    'base_utility_outputs',
  ] as const) {
    shaped[group] = shaped[group].map(port => ({
      ...port,
      unit: port.unit ?? legacyUnit(table.resolve(buildResourceId(port.category, port.id)).unit),
    }))
  }
  const environment = useSettingsStore.getState().units
  const cached = data._computed
  const displayPorts = new Map(flattenRecipeResources(shaped).map(p => [p.portId, p.displayUnit]))
  /**
   * Attach the display unit selected for a computed port.
   * @param port - Computed port whose identity is used to find display settings.
   * @returns A copy of the port with its display unit.
   */
  const withDisplay = (port: ComputedNodePayload['recipe_inputs'][number]) => ({
    ...port,
    displayUnit: displayPorts.get(port.portId),
  })
  const computed =
    cached?.cache_key === computationKey(shaped, environment) &&
    cached.final_ports.every(({ port }) => Number.isFinite(port.quantity_amount))
      ? {
          ...cached,
          recipe_inputs: cached.recipe_inputs.map(withDisplay),
          recipe_outputs: cached.recipe_outputs.map(withDisplay),
          utility_inputs: cached.utility_inputs.map(withDisplay),
          utility_outputs: cached.utility_outputs.map(withDisplay),
          final_ports: cached.final_ports.map(p => ({ ...p, port: withDisplay(p.port) })),
        }
      : previewModifierPipeline(shaped, environment)
  return { ...shaped, _computed: computed }
}

/**
 * Walk all resources referenced by a recipe and ensure each has an entry
 * in the global resource table so they are tracked.
 * @param data - The recipe node data whose resources should be registered.
 */
function ensureAllResourceEntries(data: RecipeNodeData) {
  const table = useGlobalResourceTable.getState()
  const resources = flattenRecipeResources(data)
  for (const res of resources) {
    if (res.id) {
      table.ensureEntry(buildResourceId(res.category, res.id))
    }
  }
}

/**
 * Strip the `_computed` runtime-only field from a recipe so it can be safely
 * serialised or persisted.
 * @param recipe - The recipe node data.
 * @returns A shallow copy without the `_computed` field.
 */
function stripComputed(recipe: RecipeNodeData): RecipeNodeData {
  const { _computed, ...rest } = recipe as RecipeNodeData & { _computed?: unknown }
  void _computed
  const metadata = { ...rest.metadata }
  delete metadata._calculated_preview
  return {
    ...rest,
    metadata,
    inputs: rest.base_inputs ?? rest.inputs,
    outputs: rest.base_outputs ?? rest.outputs,
  }
}

/** Serialize captured recipes using the same rules as the store's public dump.
 * @param recipes - Authoritative recipe references from one owner snapshot.
 * @returns Shallow recipe copies with base ports and without computed fields.
 */
export function serializeRecipes(
  recipes: Record<string, RecipeNodeData>,
): Record<string, RecipeNodeData> {
  return Object.fromEntries(
    Object.entries(recipes).map(([id, recipe]) => [id, stripComputed(recipe)]),
  )
}

/**
 * Zustand store that manages all recipe node data within the editor.
 * Each recipe is keyed by its React Flow node ID.
 */
export const useRecipeStore = create<RecipeStore>((set, get) => ({
  recipes: {},

  /**
   * Store a complete recipe after computing its payload and registering its resources.
   * @param nodeId - Canvas node that owns the recipe.
   * @param data - Recipe data to normalize and evaluate.
   * @returns The stored recipe.
   */
  setRecipe: (nodeId, data) => {
    set(state => {
      const shaped = shapeAndCompute(data)
      ensureAllResourceEntries(shaped)
      return { recipes: { ...state.recipes, [nodeId]: shaped } }
    })
    const recipes = get().recipes
    const stored = Object.hasOwn(recipes, nodeId) ? recipes[nodeId] : undefined
    if (!stored) throw new Error(`Recipe removed during write: ${nodeId}`)
    return stored
  },

  /**
   * Apply a recipe patch and recompute the payload, capturing utility overrides when utility ports change.
   * @param nodeId - Canvas node that owns the recipe.
   * @param patch - Recipe fields to replace.
   */
  updateRecipe: (nodeId, patch) => {
    set(state => {
      const current = state.recipes[nodeId]
      if (!current) return state
      const merged = { ...current, ...patch }
      const shaped = shapeAndCompute(
        patch.base_utility_inputs || patch.base_utility_outputs
          ? captureRecipeTypeUtilityOverrides(merged)
          : merged,
      )
      ensureAllResourceEntries(shaped)
      return { recipes: { ...state.recipes, [nodeId]: shaped } }
    })
  },

  /**
   * Remove the stored recipe for a canvas node.
   * @param nodeId - Canvas node whose recipe is removed.
   */
  removeRecipe: nodeId => {
    set(state => {
      const next = { ...state.recipes }
      Reflect.deleteProperty(next, nodeId)
      return { recipes: next }
    })
  },

  /**
   * Apply the target type's defaults, then recalculate the recipe and register its resources.
   * @param nodeId - Canvas node that owns the recipe.
   * @param recipeTypeId - Recipe type to activate.
   */
  switchRecipeType: (nodeId, recipeTypeId) => {
    set(state => {
      const current = state.recipes[nodeId]
      if (!current) return state
      const shaped = shapeAndCompute(changeRecipeType(current, recipeTypeId))
      ensureAllResourceEntries(shaped)
      return { recipes: { ...state.recipes, [nodeId]: shaped } }
    })
  },

  /**
   * Look up the computed recipe payload used by calculation and previews.
   * @param nodeId - Canvas node that owns the recipe.
   * @returns Cached payload or null if it is unavailable.
   */
  getPayload: nodeId => {
    const recipe = get().recipes[nodeId]
    if (!recipe) return null
    const computed = (recipe as RecipeNodeData & { _computed?: ComputedNodePayload })._computed
    return computed ?? null
  },

  /**
   * Load recipes into the store and recompute each one in the current environment.
   * @param recipes - Recipe records keyed by canvas node ID.
   */
  loadAll: recipes => {
    set(state => {
      const shaped: Record<string, RecipeNodeData> = {}
      for (const [id, data] of Object.entries(recipes)) {
        shaped[id] = shapeAndCompute(data)
        ensureAllResourceEntries(shaped[id])
      }
      return { recipes: { ...state.recipes, ...shaped } }
    })
  },

  /**
   * Serialize stored recipes for a document snapshot.
   * @returns Recipe records keyed by canvas node ID.
   */
  dumpAll: () => serializeRecipes(get().recipes),
}))

// Environment changes invalidate all computed rates and update subscribed previews.
useSettingsStore.subscribe((state, previous) => {
  if (state.units !== previous.units) {
    const recipes = useRecipeStore.getState().dumpAll()
    useRecipeStore.getState().loadAll(recipes)
  }
})
