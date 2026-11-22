import { createPortComponents } from './portComponents'
import { portKey } from '@/common/utils/portAddress'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { UnitSnapshot } from '@/common/types/units'
import { buildNetName, buildGlobalName, buildVoidName } from '@/common/utils/resourceId'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { graphPorts, resolveConnection, type GraphPort } from './graphPorts'

/** Net lookup is keyed by port identity, never resource identity. */
type NetLookupTable = Map<string, string>
/** Final topology retains gross ports as provenance. */
export interface TopologicalNets {
  lookup: NetLookupTable
  nets: Map<string, Set<string>>
  ports: GraphPort[]
}

/**
 * Collision-free suffix compatible with the current API's routed-name parser.
 * @returns Deterministic net lookup and port provenance.
 * @param key - Stable port address.
 */
function suffix(key: string): string {
  let encoded = ''
  let offset = 0
  for (let point = key.codePointAt(offset); point !== undefined; point = key.codePointAt(offset)) {
    encoded += point.toString(16).padStart(6, '0')
    offset += point > 0xffff ? 2 : 1
  }
  return encoded
}

/**
 * Resolve each independent final port, then form deterministic shared nets.
 * @deprecated Legacy naming model retained for regression comparison only. Use compileNetwork for v2 network identity, including scope and bus isolation.
 * @returns Deterministic net lookup and port provenance.
 * @param nodes - Canvas nodes.
 * @param edges - Canvas edges with persistent port handles.
 * @param recipes - Authoritative recipes keyed by node identity.
 * @param environment - Serializable environment, definitions and prefixes.
 */
export function buildTopologicalNets(
  nodes: Node[],
  edges: Edge[],
  recipes: Map<string, RecipeNodeData>,
  environment: UnitSnapshot = DEFAULT_UNIT_SNAPSHOT,
): TopologicalNets {
  const ports = graphPorts(nodes, Object.fromEntries(recipes), environment)
  const components = createPortComponents()
  const connected = new Set<string>()
  for (const edge of edges) {
    const connection = resolveConnection(edge, ports)
    if (typeof connection === 'string') throw new Error(`Edge ${edge.id}: ${connection}`)
    const a = portKey(connection.source.nodeId, connection.source.portId)
    const b = portKey(connection.target.nodeId, connection.target.portId)
    components.join(a, b)
    connected.add(a)
    connected.add(b)
  }
  const lookup: NetLookupTable = new Map()
  const nets = new Map<string, Set<string>>()
  for (const p of ports) {
    const key = portKey(p.nodeId, p.portId)
    const name =
      p.port.routing_mode === 'global'
        ? buildGlobalName(p.resourceId)
        : connected.has(key)
          ? buildNetName(p.resourceId, suffix(components.find(key)))
          : buildVoidName(suffix(key), p.resourceId)
    lookup.set(key, name)
    const members = nets.get(name)
    if (members) members.add(key)
    else nets.set(name, new Set([key]))
  }
  return { lookup, nets, ports }
}
