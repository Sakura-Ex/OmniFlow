import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { expect, it } from 'vitest'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { encodeCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'
import { readClipboardDocument } from './clipboardDocument'

const document = createBlankDocument()
document.ui.nodes = [{ id: 's', type: 'sourceNode' as const, position: { x: 0, y: 0 }, data: { mode: 'limit' as const, ports: [{ portId: 'ore', category: 'item', id: 'ore', amount: 1, unit: [{ baseUnitId: 'item', exponent: 1 }] }] } }]
const payload = encodeCanvasDocument(document)

it('preserves persistent port identities through validated clipboard round trips', () => {
  const result = readClipboardDocument(JSON.parse(JSON.stringify(payload)), DEFAULT_UNIT_SNAPSHOT)
  expect(fixtureValue(endpointNode(result.ui.nodes[0]).data.ports[0]).portId).toBe(fixtureValue(endpointNode(document.ui.nodes[0]).data.ports[0]).portId)
})
it('rejects malformed clipboard data and incompatible TPS without changing the receiver', () => {
  expect(() => readClipboardDocument({ nodes: [{}], edges: [] }, DEFAULT_UNIT_SNAPSHOT)).toThrow()
  const target = { ...DEFAULT_UNIT_SNAPSHOT, ticksPerSecond: 40 }
  expect(() => readClipboardDocument(payload, target)).toThrow('TPS')
  expect(target.ticksPerSecond).toBe(40)
})
