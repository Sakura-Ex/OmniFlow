import { buildResourceId } from '@/common/utils/resourceId'
import type { Edge } from 'reactflow'
import type { RecipeGraphNode } from '@/common/types/graphNode'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import type { UnitSnapshot } from '@/common/types/units'
import { UnitSystem } from '@/common/units/UnitSystem'
import { generateId } from '@/common/utils/id'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { instantiateLibraryRecipe } from './recipePackage'
import { canonicalLibraryContent, readRecipeLibrary } from './library'
import { recipeLibraryDependencies } from './libraryDependencies'
import { mergeResourceRegistries } from '@/features/resource-registry/resourceDependencies'
import { connectionIssue, graphPorts } from '@/features/calculation/graphPorts'

/** A validated, detached node-generation preview tied to the current document. */
export interface RecipeInstantiationPlan {
  id: string
  baseline: string
  libraryReferences: { key: string; entryId: string }[]
  nodes: RecipeGraphNode[]
  edges: Edge[]
  environment: UnitSnapshot
  registry: RecipeLibraryEntry['registry']
  globalResources: string[]
  adoptedTicks: { source: number; target: number }[]
  addedUnits: string[]
}

/** Merge named definitions without silently changing existing quantities.
 * @param current - Definitions already present in the document.
 * @param incoming - Required definitions carried by the library entry.
 * @param label - Definition kind for a precise conflict message.
 * @returns Merged definitions with current order retained.
 */
function mergeDefinitions<T extends { id: string }>(
  current: readonly T[],
  incoming: readonly T[],
  label: string,
): T[] {
  const merged = new Map(current.map(item => [item.id, item]))
  for (const item of incoming) {
    const previous = merged.get(item.id)
    if (previous && canonicalLibraryContent(previous) !== canonicalLibraryContent(item))
      throw new Error(`${label} ${item.id} 与当前文档定义不同，请先解决定义冲突。`)
    merged.set(item.id, previous ?? structuredClone(item))
  }
  return [...merged.values()]
}

/** Prepare independent recipe nodes and preview environment/global-bus effects.
 * @param entries - Frozen selected library entries.
 * @param position - Desired canvas insertion origin.
 * @param position.x - Horizontal canvas coordinate.
 * @param position.y - Vertical canvas coordinate.
 * @param adoptCurrentTicks - Explicitly use the target document's tick rate when it differs.
 * @returns A validated plan; nothing has been written to the document.
 */
export function previewRecipeInstantiation(
  entries: RecipeLibraryEntry[],
  position: { x: number; y: number },
  adoptCurrentTicks = false,
): RecipeInstantiationPlan {
  if (!entries.length) throw new Error('请至少选择一条库配方。')
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y))
    throw new Error('节点位置无效。')
  const baseline = canonicalLibraryContent(captureDocument())
  const current = useSettingsStore.getState().units
  let environment = structuredClone(current)
  const table = useGlobalResourceTable.getState()
  let registry = structuredClone({
    categories: table.categories,
    overrides: table.overrides,
    entries: table.entries,
  })
  const adoptedTicks: RecipeInstantiationPlan['adoptedTicks'] = []
  for (const entry of entries) {
    const required = recipeLibraryDependencies(entry.recipe, entry.environment, entry.registry)
    if (required.usesTicks && entry.environment.ticksPerSecond !== current.ticksPerSecond) {
      if (!adoptCurrentTicks)
        throw new Error(
          `来源为 ${entry.environment.ticksPerSecond} TPS，当前文档为 ${current.ticksPerSecond} TPS；请明确选择使用当前工况后重新预览。`,
        )
      if (!adoptedTicks.some(change => change.source === entry.environment.ticksPerSecond))
        adoptedTicks.push({
          source: entry.environment.ticksPerSecond,
          target: current.ticksPerSecond,
        })
    }
    const incomingEnvironment = new UnitSystem({
      ...required.environment,
      ticksPerSecond: current.ticksPerSecond,
    }).snapshot
    environment = {
      ...environment,
      definitions: mergeDefinitions(
        environment.definitions,
        incomingEnvironment.definitions,
        '单位',
      ),
      prefixes: mergeDefinitions(environment.prefixes, incomingEnvironment.prefixes, '单位前缀'),
    }
    registry = mergeResourceRegistries(registry, required.registry)
  }
  environment = new UnitSystem(environment).snapshot
  const canvas = useCanvasStore.getState()
  // Place generated nodes beside the existing drawing. Conservative dimensions
  // cover long resource lists before React Flow has measured the new nodes.
  const startX = Math.max(
    position.x,
    ...canvas.nodes.map(node => node.position.x + (node.width ?? 480) + 100),
  )
  let rowY = position.y,
    rowHeight = 0
  const globalResources = new Set<string>()
  const nodes = entries.map((entry, index): RecipeGraphNode => {
    const id = generateId()
    const recipe = instantiateLibraryRecipe(
      { id: entry.recipeId, name: entry.name, tags: entry.tags, recipe: entry.recipe },
      id,
    )
    const payload = previewModifierPipeline(recipe, environment)
    const ports = [
      ...payload.recipe_inputs,
      ...payload.recipe_outputs,
      ...payload.utility_inputs,
      ...payload.utility_outputs,
    ]
    for (const port of ports)
      if (port.routing_mode === 'global')
        globalResources.add(buildResourceId(port.category, port.id))
    const height = 320 + ports.length * 72
    if (index % 2 === 0 && index > 0) {
      rowY += rowHeight + 100
      rowHeight = 0
    }
    rowHeight = Math.max(rowHeight, height)
    return {
      id,
      type: 'recipeNode',
      position: { x: startX + (index % 2) * 600, y: rowY },
      data: recipe,
      selected: true,
    }
  })
  return {
    id: generateId(),
    baseline,
    libraryReferences: entries.map(entry => ({
      key: JSON.stringify([entry.sourceId, entry.recipeId]),
      entryId: entry.id,
    })),
    nodes,
    edges: [],
    environment,
    registry,
    globalResources: [...globalResources],
    adoptedTicks,
    addedUnits: environment.definitions
      .filter(definition => !current.definitions.some(item => item.id === definition.id))
      .map(definition => definition.id),
  }
}

/** Recheck library sources after leave protection, then enter the synchronous canvas transaction.
 * @param plan - Reviewed node plan including selected immutable library references.
 * @param commit - Application-owned history transaction with rollback.
 * @returns Completion only after the entire insertion succeeds.
 */
export async function commitRecipeInstantiation(
  plan: RecipeInstantiationPlan,
  commit: (action: () => void) => void,
): Promise<void> {
  const library = await readRecipeLibrary()
  const heads = new Map(library.heads.map(head => [head.key, head.entryId]))
  if (
    plan.libraryReferences.some(
      reference =>
        heads.get(reference.key) !== reference.entryId ||
        !library.entries.some(entry => entry.id === reference.entryId),
    )
  ) {
    throw new Error('所选配方的库内容已改变，请重新生成节点预览。')
  }
  // No further await: the document baseline is checked immediately before mutation.
  commit(() => applyRecipeInstantiation(plan))
}

/** Reject a generation preview after any persisted document input has changed.
 * @param plan - The displayed generation preview.
 */
export function assertRecipeInstantiationCurrent(plan: RecipeInstantiationPlan): void {
  if (canonicalLibraryContent(captureDocument()) !== plan.baseline)
    throw new Error('当前画布已改变，请重新生成预览。')
}

/** Apply a preview inside the application's rollback-capable document transaction.
 * @param plan - Reviewed, current generation preview.
 */
export function applyRecipeInstantiation(plan: RecipeInstantiationPlan): void {
  assertRecipeInstantiationCurrent(plan)
  const nodes = structuredClone(plan.nodes)
  const edges = structuredClone(plan.edges)
  const canvas = useCanvasStore.getState()
  if (nodes.some(node => canvas.nodes.some(existing => existing.id === node.id)))
    throw new Error('节点身份已存在，请重新生成预览。')
  if (
    new Set(edges.map(edge => edge.id)).size !== edges.length ||
    edges.some(edge => canvas.edges.some(existing => existing.id === edge.id))
  )
    throw new Error('连线身份已存在，请重新生成预览。')
  if (edges.length) {
    const relatedIds = new Set(edges.flatMap(edge => [edge.source, edge.target]))
    const recipes = {
      ...useRecipeStore.getState().recipes,
      ...Object.fromEntries(nodes.map(node => [node.id, node.data])),
    }
    const ports = graphPorts(
      [...canvas.nodes, ...nodes].filter(node => relatedIds.has(node.id)),
      recipes,
      plan.environment,
      canvas.networkConfiguration,
    )
    for (const edge of edges) {
      const issue = connectionIssue(edge, ports)
      if (issue) throw new Error(issue)
    }
  }
  useSettingsStore.getState().setEnvironment(structuredClone(plan.environment))
  useGlobalResourceTable.getState().restore(structuredClone(plan.registry))
  const insertedNodes = nodes.map(node => ({
    ...node,
    data: useRecipeStore.getState().setRecipe(node.id, node.data),
  }))
  canvas.setNodes([...canvas.nodes.map(node => ({ ...node, selected: false })), ...insertedNodes])
  canvas.setEdges([...canvas.edges.map(edge => ({ ...edge, selected: false })), ...edges])
}
