import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import { generateId } from '@/common/utils/id'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { graphPorts, connectionIssue, type GraphPort } from '@/features/calculation/graphPorts'
import { portKey } from '@/common/utils/portAddress'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import {
  assertRecipeInstantiationCurrent,
  previewRecipeInstantiation,
  type RecipeInstantiationPlan,
} from './instantiation'

/** Persistent identity of the single input the user wants to supply. */
export interface RecipeSupplyAddress {
  nodeId: string
  portId: string
}

/** Validate a current disconnected wired flow input without adding an external boundary.
 * @param address - Selected recipe or delivery-node input.
 * @returns Current evaluated input and its complete resource identity.
 */
export function getRecipeSupplyTarget(address: RecipeSupplyAddress): GraphPort {
  const canvas = useCanvasStore.getState()
  const node = canvas.nodes.find(node => node.id === address.nodeId)
  if (!node || (node.type !== 'recipeNode' && node.type !== 'targetNode'))
    throw new Error('请选择配方或目标节点的输入端口。')
  const recipes = useRecipeStore.getState().recipes,
    environment = useSettingsStore.getState().units
  if (node.type === 'recipeNode') {
    const recipe = recipes[node.id]
    if (!recipe) throw new Error('目标配方不存在。')
    const payload = previewModifierPipeline(recipe, environment)
    if (!payload.eligibility.eligible)
      throw new Error(`目标配方当前不可运行：${payload.eligibility.reasons.join('；')}`)
  }
  const target = graphPorts([node], recipes, environment, canvas.networkConfiguration).find(
    port => port.portId === address.portId && port.direction === 'input',
  )
  if (!target || !Number.isFinite(target.port.amount) || target.port.amount <= 0)
    throw new Error('目标必须是具有正消耗量的输入端口。')
  if (target.port.routing_mode === 'global') throw new Error('全局总线端口不能生成有线供应连接。')
  const policy = canvas.networkConfiguration.ports[portKey(address.nodeId, address.portId)]
  if (policy && policy.semantics.kind !== 'flow') throw new Error('当前仅支持流量输入的供应候选。')
  if (policy?.boundary?.kind === 'source')
    throw new Error('该输入已有显式外部供应，请先处理原供应条件。')
  if (
    canvas.edges.some(
      edge =>
        (edge.target === address.nodeId && edge.targetHandle === address.portId) ||
        (edge.source === address.nodeId && edge.sourceHandle === address.portId),
    )
  )
    throw new Error('该输入已有连接，请先处理原连线。')
  return structuredClone(target)
}

/** Evaluate matching positive output ports under the target document's operating conditions.
 * @param plan - Single-node generation preview.
 * @param node - The validated single candidate node.
 * @param target - Validated target input.
 * @returns Every valid source port; duplicate-resource outputs require an explicit choice.
 */
function supplyOutputs(
  plan: RecipeInstantiationPlan,
  node: RecipeInstantiationPlan['nodes'][number],
  target: GraphPort,
): Array<{ portId: string; resourceId: string }> {
  const recipe = node.data
  const payload = previewModifierPipeline(recipe, plan.environment)
  if (!payload.eligibility.eligible)
    throw new Error(`候选配方在当前工况下不可运行：${payload.eligibility.reasons.join('；')}`)
  const units = new UnitSystem(plan.environment)
  /**
   * Resolve a port's rate dimension using an explicit unit or its resource default.
   * @param port - Graph port whose quantity unit is needed.
   * @returns A unit-rate quantity for compatibility checks.
   */
  const quantityUnit = (port: GraphPort) =>
    units.rateQuantity(
      1,
      port.port.unit ?? defaultResourceUnit(port.port.category, port.port.id),
      'rate_per_sec',
      1,
    ).unit
  const targetUnit = quantityUnit(target)
  const outputs = graphPorts(plan.nodes, { [node.id]: recipe }, plan.environment).filter(
    port =>
      port.direction === 'output' &&
      port.resourceId === target.resourceId &&
      port.port.routing_mode !== 'global' &&
      Number.isFinite(port.port.amount) &&
      port.port.amount > 0,
  )
  const matches = outputs.filter(port => {
    try {
      quantityUnit(port).conversionScale(targetUnit)
      return true
    } catch {
      return false
    }
  })
  if (!matches.length) throw new Error('候选在当前工况下没有资源与单位匹配的正流量有线输出。')
  return matches.map(({ portId, resourceId }) => ({ portId, resourceId }))
}

/**
 * Require exactly one candidate node for a supply plan.
 * @param plan - Generation preview to validate.
 * @returns The only candidate node.
 */
function supplyNode(plan: RecipeInstantiationPlan) {
  const [node] = plan.nodes
  if (node === undefined || plan.nodes.length !== 1)
    throw new Error('一次供应预览只能生成一个配方节点。')
  return node
}

/** Prepare one candidate node without selecting any of its matching output ports automatically.
 * @param entry - Selected immutable library entry.
 * @param address - Current disconnected target input.
 * @param position - Requested node insertion position.
 * @param position.x - Horizontal canvas coordinate.
 * @param position.y - Vertical canvas coordinate.
 * @param adoptCurrentTicks - Explicitly adopt the target TPS when required by the source recipe.
 * @returns Detached node plan and valid matching source-port choices.
 */
export function previewRecipeSupply(
  entry: RecipeLibraryEntry,
  address: RecipeSupplyAddress,
  position: { x: number; y: number },
  adoptCurrentTicks = false,
) {
  const target = getRecipeSupplyTarget(address)
  const plan = previewRecipeInstantiation([entry], position, adoptCurrentTicks)
  return { plan, outputs: supplyOutputs(plan, supplyNode(plan), target) }
}

/** Add exactly one reviewed edge to the node preview, leaving document state untouched.
 * @param plan - Current single-node generation preview.
 * @param address - Input reviewed before choosing the output.
 * @param sourcePortId - Explicit selected output identity, even when only one is available.
 * @returns A new plan containing the candidate node and one validated wired edge.
 */
export function connectRecipeSupply(
  plan: RecipeInstantiationPlan,
  address: RecipeSupplyAddress,
  sourcePortId: string,
): RecipeInstantiationPlan {
  assertRecipeInstantiationCurrent(plan)
  const target = getRecipeSupplyTarget(address)
  const node = supplyNode(plan)
  if (!supplyOutputs(plan, node, target).some(port => port.portId === sourcePortId))
    throw new Error('请选择预览中的有效输出端口。')
  const sourcePorts = graphPorts(plan.nodes, { [node.id]: node.data }, plan.environment)
  const edge = {
    id: generateId(),
    source: node.id,
    sourceHandle: sourcePortId,
    target: address.nodeId,
    targetHandle: address.portId,
    selected: true,
  }
  const issue = connectionIssue(edge, [...sourcePorts, target])
  if (issue) throw new Error(issue)
  return structuredClone({ ...plan, edges: [edge] })
}
