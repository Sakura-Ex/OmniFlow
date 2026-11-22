import { divideFinite, sumFinite } from '@/common/numeric/finiteArithmetic'
import type { LPRequest } from '@/common/types/lp'
import type { NetworkConfiguration } from '../networkConfig'
import type { CollectedPorts } from './ports'
import type { ResolvedNetworks } from './networks'
import type { CompiledPort, ModelOrigin } from './types'

/** Assemble conserved rows, boundaries, objectives and provenance from resolved ports.
 * @param collected - Operation bounds, recipe payloads and node identities.
 * @param networks - Linked pools with validated dimensions and semantics.
 * @param configuration - Validated boundary and objective policies.
 * @returns Mathematical LP fields, boundary-assigned ports and their origins.
 */
export function assembleModel(
  collected: Pick<CollectedPorts, 'nodesById' | 'operations'>,
  networks: ResolvedNetworks,
  configuration: NetworkConfiguration,
) {
  const nodesById = collected.nodesById
  const ports = networks.ports.map(port => ({ ...port }))
  const portsByNet = new Map<string, CompiledPort[]>()
  for (const port of ports) {
    const members = portsByNet.get(port.netId) ?? []
    members.push(port)
    portsByNet.set(port.netId, members)
  }
  const variables = collected.operations.map(operation => ({ ...operation.variable }))
  const variableOrigins: ModelOrigin[] = collected.operations.map(operation => ({
    ...operation.origin,
  }))
  const rowOrigins: Record<string, ModelOrigin> = {}
  const equalities: LPRequest['equalities'] = { row_ids: [], rhs: [], entries: [] }
  const inequalities: LPRequest['inequalities'] = { row_ids: [], rhs: [], entries: [] }
  const layers = new Map<number, LPRequest['objectives'][number]>()
  const ratios = new Map<
    string,
    { col: number; ratio: number | undefined; key: string; priority: number; sign: number }[]
  >()
  /**
   * Append an LP variable and parallel origin record.
   * @param id - Stable variable ID in the compiled request.
   * @param lower - Lower bound in the variable's internal units.
   * @param upper - Upper bound in internal units, or null when unbounded.
   * @param origin - Domain provenance for result and diagnostic projection.
   * @returns Zero-based column of the appended variable.
   */
  const addVariable = (id: string, lower: number, upper: number | null, origin: ModelOrigin) => {
    const col = variables.length
    variables.push({ id, lower, upper })
    variableOrigins.push({ ...origin })
    return col
  }
  /**
   * Accumulate an objective term into the requested priority layer.
   * @param col - Zero-based index of the variable.
   * @param value - Signed coefficient already adjusted for the caller's objective scale.
   * @param priority - Layer priority, with lower values evaluated first.
   */
  const addObjectiveCoefficient = (col: number, value: number, priority: number) => {
    const layer = layers.get(priority) ?? {
      id: `priority:${priority}`,
      priority,
      coefficients: [],
      normalization_scale: 1,
      abs_tolerance: 1e-8,
      rel_tolerance: 1e-9,
    }
    layer.coefficients.push({ col, value })
    layers.set(priority, layer)
  }
  /**
   * Scale and sign a policy weight before adding its objective coefficient.
   * @param col - Zero-based column of the boundary variable.
   * @param sign - Sign that expresses the policy's direction in the minimization model.
   * @param policy - Validated objective and optional fixed-ratio policy.
   * @param policy.priority - Objective layer priority, with lower values first.
   * @param policy.weight - Relative importance in the objective layer.
   * @param policy.scale - Positive scale converting the weighted coefficient to the layer's units.
   * @param policy.ratioGroup - Optional ID of the fixed-ratio group.
   * @param policy.ratio - Relative contribution within the fixed-ratio group.
   * @param key - Port address used to locate invalid arithmetic or ratio declarations.
   */
  const addObjective = (
    col: number,
    sign: number,
    policy: {
      priority: number
      weight: number
      scale: number
      ratioGroup?: string
      ratio?: number
    },
    key: string,
  ) => {
    addObjectiveCoefficient(
      col,
      divideFinite(sign * policy.weight, policy.scale, `Objective ${key}`),
      policy.priority,
    )
    if (policy.ratioGroup) {
      const group = ratios.get(policy.ratioGroup) ?? []
      group.push({ col, ratio: policy.ratio, key, priority: policy.priority, sign })
      ratios.set(policy.ratioGroup, group)
    }
  }
  // Operation columns precede all boundary columns, as in the persisted solver fixtures.
  if (configuration.minimizeMachines) {
    const policy = configuration.minimizeMachines
    collected.operations.forEach((operation, col) => {
      if (operation.objectiveCoefficient === undefined) return
      addObjectiveCoefficient(col, operation.objectiveCoefficient, policy.priority)
    })
  }
  for (const net of networks.nets) {
    const members = portsByNet.get(net.id)
    if (!members) throw new Error(`Network has no compiled ports: ${net.id}`)
    if (net.semantics === 'state') {
      if (members.some(port => configuration.ports[port.key]?.boundary))
        throw new Error(`State ports cannot have flow boundaries: ${net.id}`)
      continue
    }
    const coefficients = new Map<number, number[]>()
    const constants: number[] = []
    let available: number | undefined
    let hasProducer = false
    let requiresProducer = false
    /**
     * Accumulate another coefficient for a column before reduction.
     * @param col - Zero-based variable column.
     * @param value - Signed coefficient in the row's units per unit of the variable.
     */
    const add = (col: number, value: number) => {
      const terms = coefficients.get(col) ?? []
      terms.push(value)
      coefficients.set(col, terms)
    }
    for (const port of members) {
      const policy = configuration.ports[port.key]
      if (policy?.semantics.kind === 'capacity') {
        if (available !== undefined && available !== policy.semantics.available)
          throw new Error(`Conflicting capacity on shared pool: ${net.id}`)
        available = policy.semantics.available
      }
      const boundary = policy?.boundary
      if (net.semantics === 'capacity' && boundary)
        throw new Error(`Capacity pools use fixed available capacity: ${port.key}`)
      if (port.variable !== null || port.constant !== 0) {
        const sign = port.direction === 'output' ? 1 : -1
        if (port.variable !== null) add(port.variable, sign * port.coefficient)
        constants.push(sign * port.constant)
        if (port.direction === 'output' && port.coefficient > 0) hasProducer = true
      }
      const node = nodesById.get(port.nodeId)
      if (!node) throw new Error(`Compiled port references missing node: ${port.key}`)
      const nodeType = node.type
      const endpoint = nodeType === 'sourceNode' || nodeType === 'targetNode'
      if (
        !endpoint &&
        port.direction === 'input' &&
        port.coefficient > 0 &&
        (port.variable !== null || port.constant > 0)
      )
        requiresProducer = true
      if (endpoint && (!boundary || boundary.kind === 'forbid_spill'))
        throw new Error(`Endpoint requires explicit source/delivery/spill: ${port.key}`)
      if (endpoint && port.direction === 'output' && boundary?.kind !== 'source')
        throw new Error(`Source endpoint requires explicit source: ${port.key}`)
      if (boundary && boundary.kind !== 'forbid_spill') {
        const recipeInputSupply =
          nodeType === 'recipeNode' && port.direction === 'input' && net.semantics === 'flow'
        if (boundary.kind === 'source' && port.direction !== 'output' && !recipeInputSupply)
          throw new Error(`Source requires an output port or a recipe flow input: ${port.key}`)
        if (boundary.kind === 'delivery' && port.direction !== 'input')
          throw new Error(`Delivery requires input port: ${port.key}`)
        const lower =
          boundary.kind === 'delivery' && ['at_least', 'exact'].includes(boundary.mode)
            ? boundary.amount
            : 0
        if (
          boundary.kind === 'delivery' &&
          boundary.mode === 'exact' &&
          boundary.capacity !== null &&
          boundary.amount > boundary.capacity
        )
          throw new Error(`Exact delivery exceeds configured capacity: ${port.key}`)
        const upper =
          boundary.kind === 'delivery' && boundary.mode === 'exact'
            ? boundary.amount
            : boundary.capacity
        const col = addVariable(`${boundary.kind}:${port.key}`, lower, upper, {
          kind: boundary.kind,
          nodeId: port.nodeId,
          netId: net.id,
          portKeys: [port.key],
          unit: port.unit,
        })
        add(col, boundary.kind === 'source' ? 1 : -1)
        if (endpoint) {
          port.variable = col
          port.coefficient = 1
        }
        if (boundary.kind === 'source') hasProducer = true
        if (boundary.kind === 'delivery' && boundary.mode === 'maximize') {
          if (!boundary.objective)
            throw new Error(`Maximize requires explicit priority and scale: ${port.key}`)
          addObjective(col, -1, boundary.objective, port.key)
        } else if (boundary.kind !== 'delivery' && boundary.cost)
          addObjective(col, 1, boundary.cost, port.key)
      }
    }
    if (net.semantics === 'flow' && !hasProducer && requiresProducer)
      throw new Error(
        `Missing positive flow source: ${members
          .filter(port => port.direction === 'input')
          .map(port => port.key)
          .join(', ')}`,
      )
    const rows = net.semantics === 'capacity' ? inequalities : equalities
    const row = rows.row_ids.length
    const id = `${net.semantics}:${row}`
    rows.row_ids.push(id)
    const rhsContext = `Net ${net.id} rhs`
    if (net.semantics === 'capacity') {
      if (available === undefined) throw new Error(`${rhsContext}: non-finite input`)
      rows.rhs.push(sumFinite([available, ...constants], rhsContext))
    } else {
      rows.rhs.push(
        sumFinite(
          constants.map(value => -value),
          rhsContext,
        ),
      )
    }
    for (const [col, terms] of coefficients) {
      const value = sumFinite(terms, `Net ${net.id} column ${col}`)
      if (value !== 0)
        rows.entries.push({ row, col, value: net.semantics === 'capacity' ? -value : value })
    }
    rowOrigins[id] = {
      kind: net.semantics === 'capacity' ? 'capacity' : 'conservation',
      netId: net.id,
      portKeys: net.ports,
    }
    if (
      members.some(port => configuration.ports[port.key]?.boundary?.kind === 'forbid_spill') &&
      members.some(port => configuration.ports[port.key]?.boundary?.kind === 'spill')
    )
      throw new Error(`Conflicting spill policies on shared Net: ${net.id}`)
  }
  for (const [group, members] of ratios) {
    const [first, ...rest] = members
    if (!first || rest.length === 0)
      throw new Error(`Fixed-ratio group requires at least two members: ${group}`)
    if (members.some(member => member.priority !== first.priority || member.sign !== first.sign))
      throw new Error(`Fixed-ratio group must share priority and objective direction: ${group}`)
    for (const member of rest) {
      const row = equalities.row_ids.length,
        id = `ratio:${row}`
      equalities.row_ids.push(id)
      equalities.rhs.push(0)
      if (first.ratio === undefined || member.ratio === undefined)
        throw new Error(`Ratio ${group}: non-finite input`)
      equalities.entries.push(
        { row, col: first.col, value: divideFinite(1, first.ratio, `Ratio ${group}`) },
        { row, col: member.col, value: divideFinite(-1, member.ratio, `Ratio ${group}`) },
      )
      rowOrigins[id] = { kind: 'ratio', portKeys: [first.key, member.key] }
    }
  }
  if (
    !configuration.minimizeMachines &&
    collected.operations.some(({ origin }) => origin.kind === 'operation')
  ) {
    const priorities = [...layers.keys()]
    const priority = priorities.length ? Math.max(...priorities) + 1 : 0
    if (!Number.isSafeInteger(priority))
      throw new Error('Reserve a safe priority after user objectives for machine minimization')
    collected.operations.forEach(({ origin }, col) => {
      if (origin.kind === 'operation')
        addObjective(col, 1, { priority, weight: 1, scale: 1 }, origin.nodeId)
    })
  }
  const mathematical = {
    variables,
    equalities,
    inequalities,
    objectives: [...layers.values()].sort((a, b) => a.priority - b.priority),
  }
  return { mathematical, ports, provenance: { variables: variableOrigins, rows: rowOrigins } }
}
