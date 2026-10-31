import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { expect, it } from 'vitest'
import { encodeCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'
import { planClipboardPaste } from './clipboardPastePlan'

const document = createBlankDocument()
document.ui.nodes = [
  {
    id: 's',
    type: 'sourceNode' as const,
    position: { x: 0, y: 0 },
    data: {
      mode: 'limit' as const,
      ports: [
        {
          portId: 'ore',
          category: 'item',
          id: 'ore',
          amount: 1,
          unit: [{ baseUnitId: 'item', exponent: 1 }],
        },
      ],
    },
  },
]
const payload = encodeCanvasDocument(document)

it('preserves persistent port identities through validated clipboard round trips', () => {
  const result = planClipboardPaste(JSON.parse(JSON.stringify(payload)), document).document
  expect(fixtureValue(endpointNode(result.ui.nodes[0]).data.ports[0]).portId).toBe(
    fixtureValue(endpointNode(document.ui.nodes[0]).data.ports[0]).portId,
  )
})
it('rejects malformed data but reviews differing TPS without changing the receiver', () => {
  expect(() => planClipboardPaste({ nodes: [{}], edges: [] }, document)).toThrow()
  const target = { ...document, environment: { ...document.environment, ticksPerSecond: 40 } }
  expect(planClipboardPaste(payload, target).tpsChange).toEqual({ source: 20, target: 40 })
  expect(target.environment.ticksPerSecond).toBe(40)
})
