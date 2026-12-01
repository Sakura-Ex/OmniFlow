import { z } from 'zod'
import { NODE_DISPLAY_MODES } from '../../src/common/types/nodeDisplay'
import { readCanvasDocument } from '../../src/features/file-io/canvasDocument'
import { documentKey } from '../../src/common/utils/saveBaseline'
import { portKey } from '../../src/common/utils/portAddress'
import { errorMessage } from '../../src/common/utils/errorMessage'
import { geometryManifest } from './geometry-input'
import { checkGeometryPosition } from './geometry-position'

export const sha256Schema = z
  .string()
  .length(64)
  .regex(/^[\da-f]{64}$/i)
const identity = z.string().refine(value => value.trim().length > 0, 'Blank identity')
const mode = z.enum(NODE_DISPLAY_MODES)
const coordinate = z.number().finite()
const positive = coordinate.positive()
const point = z.strictObject({ x: coordinate, y: coordinate })
const size = z.strictObject({ width: positive, height: positive })
const rect = point.extend(size.shape)
// Manifest items are compared to the exact inventory derived by the document owner below.
const manifest = z.strictObject({
  nodes: z.array(z.unknown()),
  ports: z.array(z.unknown()),
  edges: z.array(z.unknown()),
})
const snapshot = z.strictObject({ mode, normalizedDocumentKey: identity, inputManifest: manifest })
const frame = z.strictObject({
  mode,
  viewport: point.extend({ zoom: positive }),
  canvasRect: rect,
  environment: z.strictObject({
    userAgent: z.string(),
    language: z.string(),
    devicePixelRatio: positive,
    innerWidth: positive.int(),
    innerHeight: positive.int(),
    visualScale: positive.optional(),
    locale: z.string(),
    theme: z.string().nullable(),
  }),
  nodes: z.array(
    z.strictObject({
      id: identity,
      type: z.enum(['recipeNode', 'sourceNode', 'targetNode', 'splitterNode']),
      declaredPosition: point,
      position: point,
      outer: size,
      frame: rect,
      anchors: z.array(
        z.strictObject({
          portId: identity,
          routing: z.enum(['wired', 'global']),
          direction: z.enum(['input', 'output']),
          side: z.enum(['left', 'right']),
          center: point,
        }),
      ),
    }),
  ),
})
const status = z.enum(['pass', 'fail'])
const observationIssues = z.array(z.string())
const report = z.strictObject({
  status,
  issues: observationIssues,
  schemaVersion: z.literal(1),
  measurementVersion: z.literal(1),
  name: identity,
  sha256: sha256Schema,
  startedAt: z.iso.datetime({ precision: 3 }),
  completedAt: z.iso.datetime({ precision: 3 }),
  start: snapshot.optional(),
  end: snapshot.optional(),
  framesObserved: z.number().int().min(0).max(120),
  firstValidFrame: z.number().int().positive().optional(),
  frame: frame.optional(),
})

/** Compare canonical document values and locate mismatches by path. */
function expectEqual(path: string, expected: unknown, actual: unknown) {
  if (documentKey(actual) !== documentKey(expected))
    throw new Error(
      `${path}: expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)}`,
    )
}

/** Verify that the capture endpoints and measured members agree. */
function checkInventory(
  start: z.infer<typeof snapshot>,
  end: z.infer<typeof snapshot>,
  measured: z.infer<typeof frame>,
) {
  if (start.normalizedDocumentKey !== end.normalizedDocumentKey)
    throw new Error('Normalized document key changed during capture')
  const saved: unknown = JSON.parse(start.normalizedDocumentKey)
  const { document } = readCanvasDocument(saved)
  if (
    document.ui.nodeDisplayMode !== 'compact' ||
    documentKey(saved) !== start.normalizedDocumentKey
  )
    throw new Error('Normalized document key is not canonical')
  const expected = geometryManifest(document)
  for (const [phase, sample] of [
    ['start', start],
    ['end', end],
  ] as const) {
    for (const field of ['nodes', 'ports', 'edges'] as const) {
      const actual = sample.inputManifest[field]
      expectEqual(`${phase}.inputManifest.${field}.length`, expected[field].length, actual.length)
      expected[field].forEach((item, i) =>
        expectEqual(`${phase}.inputManifest.${field}[${i}]`, item, actual[i]),
      )
    }
  }
  const byId = new Map(expected.nodes.map(node => [node.id, node]))
  const portsByNode = new Map<string, typeof expected.ports>()
  for (const port of expected.ports) {
    const ports = portsByNode.get(port.nodeId)
    if (ports) ports.push(port)
    else portsByNode.set(port.nodeId, [port])
  }
  expectEqual('frame.nodes.length', expected.nodes.length, measured.nodes.length)
  measured.nodes.forEach(({ id, type, position, declaredPosition, anchors }, i) => {
    const node = expected.nodes[i]!
    const label = `Node ${JSON.stringify(node.id)}`
    expectEqual(`frame.nodes[${i}] identity`, { id: node.id, type: node.type }, { id, type })
    expectEqual(`${label} declaredPosition`, node.position, declaredPosition)
    const { expected: absolute, axis } = checkGeometryPosition(node, byId, position)
    if (axis)
      throw new Error(
        `${label} position.${axis}: expected ${absolute[axis]}, found ${position[axis]}`,
      )
    const ports = portsByNode.get(id) ?? []
    expectEqual(`${label} anchors.length`, ports.length, anchors.length)
    anchors.forEach(({ portId, routing, direction, side }, j) => {
      const port = ports[j]!
      expectEqual(
        `Port ${portKey(id, port.portId)} identity`,
        {
          portId: port.portId,
          routing: port.routing,
          direction: port.direction,
          side: port.direction === 'input' ? 'left' : 'right',
        },
        { portId, routing, direction, side },
      )
    })
  })
}

/** Parse emitted geometry v1 and independently validate the saved-input and measured inventories. */
export function parseGeometryReport(value: unknown) {
  const parsed = report.safeParse(value)
  if (!parsed.success) {
    const fields = z.object({ status: z.unknown(), issues: z.unknown() }).safeParse(value).data
    const diagnostic = {
      status: status.safeParse(fields?.status).data,
      issues: observationIssues.safeParse(fields?.issues).data,
    }
    return {
      diagnostic,
      issues: parsed.error.issues.map(
        issue => `${issue.path.join('.') || 'report'}: ${issue.message}`,
      ),
    }
  }
  const { start, end, frame: measured, firstValidFrame, ...metadata } = parsed.data
  const diagnostic = {
    status: metadata.status,
    issues: metadata.issues,
    fixture: metadata.name,
    fixtureSha256: metadata.sha256,
    startedAt: metadata.startedAt,
    completedAt: metadata.completedAt,
    mode: measured?.mode ?? start?.mode,
  }
  try {
    if (metadata.status !== 'pass') throw new Error('Observation status is fail')
    if (
      !start ||
      !end ||
      !measured ||
      !firstValidFrame ||
      firstValidFrame + 2 > metadata.framesObserved ||
      metadata.issues.length
    )
      throw new Error(
        'Passing observation requires start/end inputs, a measured frame, three valid frames and no issues',
      )
    if (start.mode !== end.mode || start.mode !== measured.mode)
      throw new Error('Start, end and measured display modes differ')
    checkInventory(start, end, measured)
    return {
      diagnostic,
      issues: [],
      observation: { ...metadata, frame: measured, documentKey: start.normalizedDocumentKey },
    }
  } catch (error) {
    return { diagnostic, issues: [errorMessage(error)] }
  }
}
