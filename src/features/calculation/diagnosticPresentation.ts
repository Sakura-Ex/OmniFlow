import { UnitSystem } from '@/common/units/UnitSystem'
import type { CompiledNetwork, ModelOrigin } from './networkCompiler'

/** Port evidence in the compiler's original order. */
type Port = CompiledNetwork['ports'][number]

/** Index ports by key and remember the first port in each network.
 * @param ports - Ports in their original model order.
 * @returns Key matches in model order and the first member of each network.
 */
function indexPorts(ports: Port[]) {
  const byKey = new Map<string, number[]>()
  const firstByNet = new Map<string, Port>()
  ports.forEach((port, index) => {
    const matches = byKey.get(port.key)
    if (matches) matches.push(index)
    else byKey.set(port.key, [index])
    if (!firstByNet.has(port.netId)) firstByNet.set(port.netId, port)
  })
  return { byKey, firstByNet }
}

/** Create a reader for constraint locations and labels.
 * @param model - Compiled model in its original order.
 * @returns A reader sharing lazy indexes and units across displayed constraints.
 */
export function createDiagnosticPresentation(model: CompiledNetwork) {
  let units: UnitSystem | undefined
  let ports: ReturnType<typeof indexPorts> | undefined
  let nets: Map<string, CompiledNetwork['nets'][number]> | undefined
  let lookedUpPorts = false
  let lookedUpNets = false

  return (origin: ModelOrigin) => {
    let net: CompiledNetwork['nets'][number] | undefined
    if (origin.kind !== 'operation' && origin.netId !== undefined) {
      if (!nets && lookedUpNets) {
        nets = new Map()
        for (const item of model.nets) if (!nets.has(item.id)) nets.set(item.id, item)
      }
      net = nets ? nets.get(origin.netId) : model.nets.find(item => item.id === origin.netId)
      lookedUpNets = true
    }

    const keys = new Set(origin.portKeys)
    let matches: Port[] = []
    if (keys.size || net) {
      if (!ports && lookedUpPorts) ports = indexPorts(model.ports)
      lookedUpPorts = true
      if (keys.size) {
        if (ports) {
          const { byKey } = ports
          const indexes = Array.from(keys).flatMap(key => byKey.get(key) ?? [])
          if (keys.size > 1) indexes.sort((a, b) => a - b)
          matches = indexes.flatMap(index => model.ports[index] ?? [])
        } else {
          matches = model.ports.filter(port => keys.has(port.key))
        }
      }
    }
    const nodeIds = new Set(origin.nodeId ? [origin.nodeId] : [])
    for (const match of matches) nodeIds.add(match.nodeId)
    const location = { nodeIds: [...nodeIds], portKeys: origin.portKeys }
    if (origin.kind === 'operation') return location

    const port = net
      ? ports
        ? ports.firstByNet.get(net.id)
        : model.ports.find(item => item.netId === net.id)
      : matches[0]
    const unit = origin.unit && origin.unit !== 'operating_equivalent' ? origin.unit : port?.unit
    return {
      ...location,
      resourceId: net?.resourceId ?? port?.resourceId,
      unitLabel: unit
        ? (units ??= UnitSystem.from(model.environment)).expression(unit).toString()
        : undefined,
    }
  }
}
