import { RESOURCE_COLORS } from '@/common/utils/resourcePalette'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { NetworkConfiguration } from '@/common/schemas/network.schema'
import { portKey } from '@/common/utils/portAddress'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import type { UnitSnapshot } from '@/common/types/units'

/** The starter document expresses its target in items per minute. */
export const initialEnvironment: UnitSnapshot = {
  ...DEFAULT_UNIT_SNAPSHOT,
  definitions: [
    ...DEFAULT_UNIT_SNAPSHOT.definitions,
    { id: 'min', symbol: 'min', scale: 60, derived: [{ baseUnitId: 's', exponent: 1 }] },
  ],
}

/** Pre-configured demo nodes for the canvas, including source, recipe, and target nodes. */
export const initialNodes = [
  {
    id: 'source-ore',
    type: 'sourceNode',
    position: { x: -440, y: 0 },
    data: { mode: 'infinite', ports: [{ id: 'iron_ore', category: 'item', amount: 1 }] },
  },
  {
    id: 'spill-hydrogen',
    type: 'targetNode',
    position: { x: 640, y: 760 },
    data: { mode: 'overflow', ports: [{ id: 'hydrogen', category: 'fluid', amount: 0 }] },
  },
  {
    id: 'spill-ashes',
    type: 'targetNode',
    position: { x: 1240, y: 300 },
    data: { mode: 'overflow', ports: [{ id: 'tiny_dark_ashes', category: 'item', amount: 0 }] },
  },
  {
    id: 'source-1',
    type: 'sourceNode',
    position: { x: -440, y: 640 },
    data: {
      mode: 'infinite',
      ports: [{ id: 'water', amount: 1000, category: 'fluid' }],
    },
  },
  {
    id: 'node-1',
    type: 'recipeNode',
    position: { x: 40, y: 640 },
    data: {
      recipe_id: 'electrolyzer_water',
      machine_name: '电解机',
      system: 'gregtech',
      recipe_type_id: 'gt_electric',
      inputs: [{ id: 'water', category: 'fluid', amount: 1000 }],
      outputs: [
        { id: 'oxygen', category: 'fluid', amount: 1000 },
        { id: 'hydrogen', category: 'fluid', amount: 2000 },
      ],
      duration_seconds: 5,
      mode: 'auto',
      recipe_type_parameters: { eu_per_tick: 32 },
      metadata: {},
    },
  },
  {
    id: 'node-2',
    type: 'recipeNode',
    position: { x: 40, y: 0 },
    data: {
      recipe_id: 'macerator_iron',
      machine_name: '粉碎机',
      system: 'gregtech',
      recipe_type_id: 'gt_electric',
      inputs: [{ id: 'iron_ore', category: 'item', amount: 1 }],
      outputs: [{ id: 'iron_dust', category: 'item', amount: 2 }],
      duration_seconds: 20,
      mode: 'auto',
      recipe_type_parameters: { eu_per_tick: 16 },
      metadata: {},
    },
  },
  {
    id: 'node-3',
    type: 'recipeNode',
    position: { x: 640, y: 0 },
    data: {
      recipe_id: 'blast_furnace_steel_01',
      machine_name: '电力高炉',
      system: 'gregtech',
      recipe_type_id: 'gt_electric',
      inputs: [
        { id: 'iron_dust', category: 'item', amount: 1 },
        { id: 'oxygen', category: 'fluid', amount: 1000 },
      ],
      outputs: [
        { id: 'steel_ingot', category: 'item', amount: 1 },
        { id: 'tiny_dark_ashes', category: 'item', amount: 1 },
      ],
      duration_seconds: 60,
      mode: 'auto',
      recipe_type_parameters: { eu_per_tick: 120 },
      metadata: {},
      recipe_type_configuration: { energyHatches: [{ tier: 'MV', amps: 1 }] },
    },
  },
  {
    id: 'target-1',
    type: 'targetNode',
    position: { x: 1240, y: 0 },
    data: {
      mode: 'demand',
      ports: [
        {
          id: 'steel_ingot',
          amount: 10,
          category: 'item',
          unit: [
            { baseUnitId: 'item', exponent: 1 },
            { baseUnitId: 'min', exponent: -1 },
          ],
        },
      ],
    },
  },
] satisfies Node[]

export const initialEdges: Edge[] = [
  {
    id: 'e-ore',
    source: 'source-ore',
    sourceHandle: 'endpoint:0',
    target: 'node-2',
    targetHandle: 'input:0',
  },
  {
    id: 'e-hydrogen',
    source: 'node-1',
    sourceHandle: 'output:1',
    target: 'spill-hydrogen',
    targetHandle: 'endpoint:0',
  },
  {
    id: 'e-ashes',
    source: 'node-3',
    sourceHandle: 'output:1',
    target: 'spill-ashes',
    targetHandle: 'endpoint:0',
  },
  {
    id: 'e-source1-water-node1-water',
    source: 'source-1',
    sourceHandle: 'endpoint:0',
    target: 'node-1',
    targetHandle: 'input:0',
    type: 'default',
    className: 'custom-edge-fluid',
    style: { stroke: RESOURCE_COLORS.fluid, strokeWidth: 2 },
  },
  {
    id: 'e-node1-oxygen-node3-oxygen',
    source: 'node-1',
    sourceHandle: 'output:0',
    target: 'node-3',
    targetHandle: 'input:1',
    type: 'default',
    className: 'custom-edge-fluid',
    style: { stroke: RESOURCE_COLORS.fluid, strokeWidth: 2 },
  },
  {
    id: 'e-node2-iron-node3-iron',
    source: 'node-2',
    sourceHandle: 'output:0',
    target: 'node-3',
    targetHandle: 'input:0',
    type: 'default',
    className: 'custom-edge-item',
    style: { stroke: RESOURCE_COLORS.item, strokeWidth: 2 },
  },
  {
    id: 'e-node3-steel-target1-steel',
    source: 'node-3',
    sourceHandle: 'output:0',
    target: 'target-1',
    targetHandle: 'endpoint:0',
    type: 'default',
    className: 'custom-edge-item',
    style: { stroke: RESOURCE_COLORS.item, strokeWidth: 2 },
  },
]

/** Create explicit unlimited power policies for built-in example machines.
 * @param nodeIds - Starter machines to connect to the document bus.
 * @returns Port policies keyed by the machine and its fixed power port.
 */
export function starterPowerPorts(...nodeIds: string[]): NetworkConfiguration['ports'] {
  return Object.fromEntries(
    nodeIds.map(nodeId => [
      portKey(nodeId, 'utility-gt_energy'),
      {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'flow' as const },
        boundary: { kind: 'source' as const, capacity: null },
      },
    ]),
  )
}

/** Explicit power supply for the starter line; endpoint policies are seeded normally. */
export const initialConfiguration: NetworkConfiguration = {
  version: 1,
  ports: starterPowerPorts('node-1', 'node-2', 'node-3'),
  machines: {},
}
