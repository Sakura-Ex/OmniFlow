import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { expect, it } from 'vitest'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { cloneSubgraph } from '@/features/canvas/cloneSubgraph'
import { remapNetworkConfiguration } from '@/features/calculation/networkConfig'
import type { NetworkConfiguration } from '@/common/schemas/network.schema'
import { portKey } from '@/common/utils/portAddress'
import { createBlankDocument } from './createBlankDocument'
import { encodeCanvasDocument, readCanvasDocument } from './canvasDocument'
import { compileNetwork } from '@/features/calculation/networkCompiler'

it('copies endpoint assumptions to new identities without retaining references to the original graph', () => {
  const node: Node = { id: 's', type: 'sourceNode' as const, position: { x: 0, y: 0 }, data: { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }] } }
  const policy = { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' as const }, boundary: { kind: 'source' as const, capacity: 7 } }
  const configuration: NetworkConfiguration = { version: 1, ports: { '["s","p"]': policy, '["outside","p"]': policy }, machines: { outside: { installed: 3, operatingUpper: null } } }
  const copied = cloneSubgraph([node], [])
  const remapped = remapNetworkConfiguration(configuration, copied.nodeIds, copied.portAddresses)
  const address = JSON.stringify([fixtureValue(copied.nodes[0]).id, fixtureValue(endpointNode(copied.nodes[0]).data.ports[0]).portId])
  expect(remapped.ports).toEqual({ [address]: policy })
  expect(remapped.machines).toEqual({})
  expect(configuration.ports['["s","p"]']).toEqual(policy)
})

it('preserves saved JSON addresses with special identities through file, compiler and copy remapping', () => {
  const nodeId = '源:节点/🧪"'
  const portId = '水\\端口\n:1'
  // This literal is the existing persisted contract, independent of the encoder.
  const historicalAddress = String.raw`["源:节点/🧪\"","水\\端口\n:1"]`
  const document = createBlankDocument()
  document.ui.nodes = [{ id: nodeId, type: 'sourceNode' as const, position: { x: 0, y: 0 }, data: { ports: [{ portId, category: 'item', id: 'ore', amount: 1 }] } }]
  const policy = { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' as const }, boundary: { kind: 'source' as const, capacity: 7 } }
  document.networkConfiguration.ports = { [historicalAddress]: policy }
  const saved = JSON.parse(JSON.stringify(encodeCanvasDocument(document)))
  const restored = readCanvasDocument(saved).document
  expect(Object.keys(restored.networkConfiguration.ports)).toEqual([historicalAddress])
  expect(portKey(nodeId, portId)).toBe(historicalAddress)
  const model = compileNetwork({ nodes: restored.ui.nodes, edges: [], recipes: {}, environment: restored.environment, configuration: restored.networkConfiguration, requestId: 'saved-address', documentRevision: 1 })
  expect(model.ports.map(port => port.key)).toEqual([historicalAddress])
  const copied = cloneSubgraph(restored.ui.nodes, [])
  const remapped = remapNetworkConfiguration(restored.networkConfiguration, copied.nodeIds, copied.portAddresses)
  const copiedNode = copied.nodes[0]!
  const copiedAddress = JSON.stringify([copiedNode.id, fixtureValue(endpointNode(copiedNode).data.ports[0]).portId])
  expect(copied.portAddresses[historicalAddress]).toBe(copiedAddress)
  expect(remapped.ports).toEqual({ [copiedAddress]: policy })
  expect(remapped.ports[historicalAddress]).toBeUndefined()
  expect(restored.networkConfiguration.ports).toEqual({ [historicalAddress]: policy })
  expect(encodeCanvasDocument(restored)).toEqual(saved)
})
