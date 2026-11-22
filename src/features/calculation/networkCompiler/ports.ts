import { multiplyFinite, divideFinite } from '@/common/numeric/finiteArithmetic'
import { stripCalculationResults } from '@/common/utils/calculationState'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { EndpointPort } from '@/common/types/recipe'
import type { UnitExpression, UnitSnapshot } from '@/common/types/units'
import type { LPRequest } from '@/common/types/lp'
import {
  type ModifierPipelinePayload,
  ResourceConversionError,
  runModifierPipeline,
} from '@/features/modifier/modifier.pipeline'
import type { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import { identifyPorts, portIdentity } from '@/common/utils/ports'
import { buildResourceId } from '@/common/utils/resourceId'
import { portKey } from '@/common/utils/portAddress'
import { SplitterNodeDataSchema } from '@/common/schemas/splitter.schema'
import type { NetworkConfiguration } from '../networkConfig'
import type { GraphPort } from '../graphPorts'
import { splitterPorts } from '../splitter'
import { resolveMachineLimits } from '../machineLimits'
import { stable } from './identity'
import type { CompiledNetwork, CompiledPort, ModelOrigin, NetworkCompileInput } from './types'

/** Preserve pipeline evidence until quantity projection without widening it to editable ports. */
type CollectedGraphPort =
  | {
      source: 'recipe'
      value: GraphPort & { port: ModifierPipelinePayload['final_ports'][number]['port'] }
    }
  | { source: 'raw'; value: GraphPort }

/** Machine/splitter bounds and evidence in deterministic LP column order. */
interface CollectedOperation {
  variable: LPRequest['variables'][number]
  origin: ModelOrigin & { nodeId: string }
  objectiveCoefficient?: number
}

/** Final independent ports and the single pipeline result for each recipe. */
export interface CollectedPorts {
  nodesById: Map<string, Node>
  ports: CompiledPort[]
  recipes: CompiledNetwork['recipes']
  operations: CollectedOperation[]
}

/** Collect final ports and node-local policies without reading application state.
 * @param input - Explicit graph and authoritative recipes.
 * @param environment - Resolved unit snapshot.
 * @param units - Unit system constructed before configuration validation.
 * @param configuration - Schema-validated document policies.
 * @returns Ports without network membership and ordered operation bounds.
 */
export function collectPorts(
  input: Pick<NetworkCompileInput, 'nodes' | 'recipes'>,
  environment: UnitSnapshot,
  units: UnitSystem,
  configuration: NetworkConfiguration,
): CollectedPorts {
  const nodes = [...input.nodes].sort((a, b) => a.id.localeCompare(b.id))
  const nodesById = new Map(nodes.map(node => [node.id, node]))
  if (nodesById.size !== nodes.length) throw new Error('Duplicate node identity')
  const recipes: CompiledNetwork['recipes'] = {}
  const ports: CompiledPort[] = []
  const portIndex = new Map<string, CompiledPort>()
  const rateUnitCache = new Map<string, UnitExpression>()
  const operations: CollectedOperation[] = []
  for (const node of nodes) {
    let graph: CollectedGraphPort[]
    let operation: number | null = null
    let splitterOrigin: CollectedOperation['origin'] | undefined
    switch (node.type) {
      case 'recipeNode': {
        const recipe = input.recipes[node.id]
        if (!recipe) throw new Error(`Missing recipe: ${node.id}`)
        let payload: ModifierPipelinePayload
        try {
          payload = runModifierPipeline(recipe, environment)
        } catch (error) {
          if (error instanceof ResourceConversionError)
            throw new Error(
              `Port ${portKey(node.id, error.portId)}: ${JSON.stringify(error.message)}`,
              { cause: error },
            )
          throw error
        }
        if (!payload.eligibility.eligible)
          throw new Error(`${node.id}: ${payload.eligibility.reasons.join('; ')}`)
        payload.bom_occupancy = payload.bom_occupancy.filter(
          entry =>
            (configuration.ports[portKey(node.id, portIdentity(entry.resource))]?.semantics.kind ??
              'flow') === 'flow',
        )
        recipes[node.id] = payload
        const machine = configuration.machines[node.id]
        const limits = resolveMachineLimits(node.id, recipe, machine)
        operation = operations.length
        const objective = configuration.minimizeMachines
        operations.push({
          variable: { id: `operation:${node.id}`, lower: 0, upper: limits.effectiveUpper },
          origin: {
            kind: 'operation',
            nodeId: node.id,
            portKeys: payload.final_ports.map(({ port }) => portKey(node.id, portIdentity(port))),
            unit: 'operating_equivalent',
          },
          // Resolve here to retain node-local arithmetic failure order before port conversion.
          objectiveCoefficient: objective
            ? divideFinite(objective.weight, objective.scale, `Objective ${node.id}`)
            : undefined,
        })
        graph = payload.final_ports.map(({ port, direction }) => ({
          source: 'recipe',
          value: {
            nodeId: node.id,
            portId: portIdentity(port),
            direction,
            resourceId: buildResourceId(port.category, port.id),
            port,
          },
        }))
        break
      }
      case 'splitterNode': {
        const data = SplitterNodeDataSchema.parse(stripCalculationResults(node.data))
        graph = splitterPorts(node.id, data).map(value => ({ source: 'raw', value }))
        operation = operations.length
        splitterOrigin = {
          kind: 'splitter',
          nodeId: node.id,
          portKeys: graph.map(({ value }) => portKey(node.id, value.portId)),
        }
        operations.push({
          variable: { id: `splitter:${node.id}`, lower: 0, upper: data.capacity },
          origin: splitterOrigin,
        })
        break
      }
      case 'sourceNode':
      case 'targetNode': {
        graph = identifyPorts<EndpointPort>(node.data.ports ?? [], 'endpoint').map(port => ({
          source: 'raw',
          value: {
            nodeId: node.id,
            portId: portIdentity(port),
            direction: node.type === 'sourceNode' ? 'output' : 'input',
            resourceId: buildResourceId(port.category, port.id),
            port,
          },
        }))
        if (!graph.length) throw new Error(`Endpoint ${node.id} has no ports`)
        break
      }
    }
    for (const entry of graph) {
      const graphPort = entry.value
      const key = portKey(node.id, graphPort.portId)
      const policy = configuration.ports[key]
      const semantics = policy?.semantics.kind ?? 'flow'
      const quantity =
        entry.source === 'recipe'
          ? entry.value.port.quantity_amount
          : multiplyFinite(
              graphPort.port.amount,
              units.registry.normalize(
                graphPort.port.unit ??
                  defaultResourceUnit(graphPort.port.category, graphPort.port.id),
              ).scale,
              `Port ${key} quantity`,
            )
      const amount =
        semantics === 'flow'
          ? node.type === 'recipeNode' || node.type === 'splitterNode'
            ? graphPort.port.amount
            : units.toRate(
                graphPort.port.amount,
                graphPort.port.unit ??
                  defaultResourceUnit(graphPort.port.category, graphPort.port.id),
                'rate_per_sec',
                1,
              )
          : quantity
      if (semantics !== 'flow' && (graphPort.port.probability ?? 1) !== 1)
        throw new Error(`Non-flow quantities require deterministic amounts: ${key}`)
      if (!Number.isFinite(amount) || amount < 0 || !graphPort.port.id.trim())
        throw new Error(`Invalid quantity/resource: ${key}`)
      const resourceUnit =
        graphPort.port.unit ?? defaultResourceUnit(graphPort.port.category, graphPort.port.id)
      const unitKey = stable([semantics, resourceUnit])
      let unit = rateUnitCache.get(unitKey)
      if (!unit) {
        const rateDimensions = units.registry.normalize(
          semantics === 'flow'
            ? units.rateQuantity(1, resourceUnit, 'rate_per_sec', 1).unit.expression
            : resourceUnit,
        ).dimensions
        unit = Object.entries(rateDimensions).map(([baseUnitId, exponent]) => ({
          baseUnitId,
          exponent,
        }))
        rateUnitCache.set(unitKey, unit)
      }
      const port: CompiledPort = {
        ...graphPort,
        key,
        netId: '',
        coefficient: amount,
        variable: operation,
        constant: 0,
        semantics,
        unit,
      }
      if (
        node.type === 'splitterNode' &&
        (semantics !== 'flow' ||
          (policy?.boundary &&
            (graphPort.direction !== 'output' ||
              !['spill', 'forbid_spill'].includes(policy.boundary.kind))))
      )
        throw new Error(
          `Splitter allocation ports require flow semantics and only output spill policies: ${key}`,
        )
      if (graphPort.port.scaling === 'per_installed_machine' && amount !== 0) {
        const recipe = input.recipes[node.id]
        const machine = configuration.machines[node.id]
        const installed = recipe
          ? resolveMachineLimits(node.id, recipe, machine).installed
          : (machine?.installed ?? null)
        if (installed === null)
          throw new Error(`Fixed installation required for fixed load: ${key}`)
        port.constant = multiplyFinite(amount, installed, `Port ${key} installed load`)
        port.variable = null
      }
      if (policy?.semantics.kind === 'state') {
        const state = policy.semantics
        if (
          (state.minimum !== undefined && state.actual < state.minimum) ||
          (state.maximum !== undefined && state.actual > state.maximum)
        )
          throw new Error(`Fixed state requirement failed: ${key}`)
      }
      if (splitterOrigin) splitterOrigin.unit = unit
      ports.push(port)
      portIndex.set(key, port)
    }
  }
  for (const key of Object.keys(configuration.ports))
    if (!portIndex.has(key)) throw new Error(`Configuration references missing port: ${key}`)
  for (const key of Object.keys(configuration.machines))
    if (!recipes[key]) throw new Error(`Configuration references missing machine: ${key}`)
  return { nodesById, ports, recipes, operations }
}
