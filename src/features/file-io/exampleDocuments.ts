import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { Resource } from '@/common/types/resource'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { defaultResourceUnit } from '@/common/units/defaults'
import {
  initialConfiguration,
  initialEdges,
  initialEnvironment,
  initialNodes,
} from '@/features/canvas/canvas.initialState'
import { normalizeGraph } from '@/features/canvas/graphDocument'
import { configureEndpointPorts } from '@/features/calculation/endpointConfiguration'
import { portKey } from '@/common/utils/portAddress'
import { validateCanvasDocument, type ParsedCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'

/** Built-in examples contain editable inputs, never saved calculation results. */
export const EXAMPLE_DOCUMENTS = [
  { id: 'starter', nameKey: 'example.starterName', descriptionKey: 'example.starterDescription' },
  { id: 'simple', nameKey: 'example.simpleName', descriptionKey: 'example.simpleDescription' },
] as const

/** Build an independent validated example without consulting the active document.
 * @param id - Identifier from EXAMPLE_DOCUMENTS.
 * @returns Editable graph, authoritative recipes and explicit boundary policies.
 */
export function createExampleDocument(id: string): ParsedCanvasDocument {
  if (id !== 'starter' && id !== 'simple') throw new Error(`Unknown example document: ${id}`)
  const blank = createBlankDocument()
  const environment = structuredClone(initialEnvironment)
  // Shipped endpoints always declare ports. Resolve their units before widening
  // to the editable node type, whose unfinished endpoints may omit them.
  let nodes: Node[] = structuredClone(initialNodes).map(node =>
    node.type === 'recipeNode'
      ? node
      : mapGraphNodeData(node, data => ({
          ...data,
          ports: node.data.ports.map((port: Resource) => ({
            ...port,
            unit: port.unit ?? defaultResourceUnit(port.category, port.id),
          })),
        })),
  )
  let edges: Edge[] = structuredClone(initialEdges)
  let configuration = structuredClone(initialConfiguration)
  if (id === 'simple') {
    nodes = nodes
      .filter(node => node.id === 'source-ore' || node.id === 'node-2')
      .map(node =>
        node.type === 'sourceNode'
          ? { ...node, position: { x: 0, y: 0 }, data: { ...node.data, mode: 'limit' } }
          : { ...node, position: { x: 600, y: 0 } },
      )
    nodes.push({
      id: 'target-dust',
      type: 'targetNode',
      position: { x: 1200, y: 0 },
      data: {
        mode: 'demand',
        ports: [
          {
            id: 'iron_dust',
            category: 'item',
            amount: 10,
            unit: [
              { baseUnitId: 'item', exponent: 1 },
              { baseUnitId: 'min', exponent: -1 },
            ],
          },
        ],
      },
    })
    edges = [
      ...edges.filter(edge => edge.id === 'e-ore'),
      {
        id: 'e-dust-delivery',
        source: 'node-2',
        sourceHandle: 'output:0',
        target: 'target-dust',
        targetHandle: 'endpoint:0',
      },
    ]
    const powerKey = portKey('node-2', 'utility-gt_energy')
    configuration.ports = { [powerKey]: configuration.ports[powerKey] }
  }
  const graph = normalizeGraph(nodes, edges, {})
  configuration = graph.nodes.reduce(
    (current, node) => configureEndpointPorts(current, node, environment),
    configuration,
  )
  return validateCanvasDocument({
    ...blank,
    environment,
    networkConfiguration: configuration,
    ui: { nodes: graph.nodes, edges: graph.edges, groups: [] },
    domain: { recipes: graph.recipes },
  }).document
}
