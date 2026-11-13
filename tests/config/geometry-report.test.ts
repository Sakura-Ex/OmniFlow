import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { NODE_DISPLAY_MODES, type NodeDisplayMode } from '../../src/common/types/nodeDisplay'
import { encodeCanvasDocument, readCanvasDocument } from '../../src/features/file-io/canvasDocument'
import { documentKey } from '../../src/common/utils/saveBaseline'
import { geometryInputSnapshot } from '../browser/geometry-input'
import { parseGeometryReport } from '../browser/geometry-report'

const name = 'display-global-ports'
const bytes = readFileSync(new URL(`../../fixtures/canvas/${name}.json`, import.meta.url))
const sha256 = createHash('sha256').update(bytes).digest('hex')

function observation(mode: NodeDisplayMode = 'compact', withParent = false) {
  const { document } = readCanvasDocument(JSON.parse(bytes.toString()))
  document.ui.nodeDisplayMode = mode
  const [child, parent] = document.ui.nodes
  if (withParent) child!.parentNode = parent!.id
  const input = geometryInputSnapshot(encodeCanvasDocument(document))
  const nodes = input.inputManifest.nodes.map(({ id, type, position, parentNode }) => ({
    id,
    type,
    declaredPosition: { ...position },
    position: parentNode
      ? { x: position.x + parent!.position.x, y: position.y + parent!.position.y }
      : { ...position },
    outer: { width: 480, height: 200 },
    frame: { x: 2, y: 4, width: 476, height: 192 },
    anchors: input.inputManifest.ports
      .filter(port => port.nodeId === id)
      .map(({ portId, routing, direction }) => ({
        portId,
        routing,
        direction,
        side: direction === 'input' ? 'left' : 'right',
        center: { x: -4, y: 18 },
      })),
  }))
  return {
    schemaVersion: 1,
    measurementVersion: 1,
    name,
    sha256,
    startedAt: '2026-11-14T03:31:01.123Z',
    completedAt: '2026-11-14T03:31:01.180Z',
    status: 'pass',
    issues: [] as string[],
    start: input,
    end: structuredClone(input),
    framesObserved: 8,
    firstValidFrame: 3,
    frame: {
      mode,
      viewport: { x: -20, y: 10, zoom: 0.6 },
      canvasRect: { x: 4, y: 5, width: 900, height: 600 },
      environment: {
        userAgent: 'test-browser',
        language: 'en',
        locale: '',
        theme: null,
        devicePixelRatio: 2,
        innerWidth: 1000,
        innerHeight: 800,
        visualScale: undefined as number | undefined,
      },
      nodes,
    },
  }
}

it.each(NODE_DISPLAY_MODES)('validates the serialized %s report against the real fixture', mode => {
  const report = observation(mode)
  const wire = JSON.parse(JSON.stringify(report))
  const result = parseGeometryReport(wire)
  expect(result.issues).toEqual([])
  expect(result.diagnostic).toMatchObject({
    status: 'pass',
    fixture: name,
    fixtureSha256: sha256,
    mode,
  })
  expect(result.observation).toMatchObject({
    frame: wire.frame,
    documentKey: report.start.normalizedDocumentKey,
  })
  expect(result.observation?.frame.nodes.flatMap(node => node.anchors)).toHaveLength(12)
})

it('requires local declarations and absolute normalized coordinates for children', () => {
  const report = observation('standard', true)
  const child = report.frame.nodes[0]!
  expect(child.position.y).not.toBe(child.declaredPosition.y)
  child.position.y += 0.5
  expect(parseGeometryReport(report).issues).toEqual([])
  child.position.y += 0.001
  expect(parseGeometryReport(report).issues[0]).toContain('geometry-recipe" position.y')
  child.declaredPosition.y++
  expect(parseGeometryReport(report).issues[0]).toContain('declaredPosition')
})

it.each<[string, (report: ReturnType<typeof observation>) => void]>([
  ['schemaVersion', report => (report.schemaVersion = 2)],
  ['measurementVersion', report => (report.measurementVersion = 2)],
  ['startedAt', report => (report.startedAt = 'now')],
  ['sha256', report => (report.sha256 = 'missing')],
  ['sha256', report => (report.sha256 += '\n')],
  ['three valid frames', report => (report.framesObserved = 4)],
  ['three valid frames', report => report.issues.push('Collector issue')],
  ['display modes differ', report => (report.end.mode = 'detailed')],
  ['document key changed', report => (report.end.normalizedDocumentKey = '{}')],
  [
    'key is not canonical',
    report => {
      const value = JSON.parse(report.start.normalizedDocumentKey)
      value.ui.nodeDisplayMode = 'standard'
      report.start.normalizedDocumentKey = report.end.normalizedDocumentKey = documentKey(value)
    },
  ],
  [
    'key is not canonical',
    report => {
      report.start.normalizedDocumentKey =
        report.end.normalizedDocumentKey = ` ${report.start.normalizedDocumentKey}`
    },
  ],
  ['frame.viewport.zoom', report => (report.frame.viewport.zoom = 0)],
  ['frame.environment.visualScale', report => (report.frame.environment.visualScale = Infinity)],
  ['frame.environment.innerWidth', report => (report.frame.environment.innerWidth = -1)],
  ['frame.canvasRect.height', report => (report.frame.canvasRect.height = 0)],
  ['frame.nodes.0.outer.height', report => (report.frame.nodes[0]!.outer.height = -1)],
  ['frame.nodes.0.frame.x', report => (report.frame.nodes[0]!.frame.x = NaN)],
  [
    'frame.nodes.0.anchors.0.center.y',
    report => (report.frame.nodes[0]!.anchors[0]!.center.y = Infinity),
  ],
  ['frame.nodes.length', report => report.frame.nodes.pop()],
  ['frame.nodes[1] identity', report => (report.frame.nodes[1]!.id = report.frame.nodes[0]!.id)],
  ['frame.nodes[0] identity', report => (report.frame.nodes[0]!.type = 'sourceNode')],
  ['anchors.length', report => report.frame.nodes[0]!.anchors.pop()],
  [
    'recipe-in-wired',
    report => (report.frame.nodes[0]!.anchors[1] = report.frame.nodes[0]!.anchors[0]!),
  ],
  ['recipe-in-global-a', report => (report.frame.nodes[0]!.anchors[0]!.routing = 'wired')],
  ['recipe-in-global-a', report => (report.frame.nodes[0]!.anchors[0]!.direction = 'output')],
  ['recipe-in-global-a', report => (report.frame.nodes[0]!.anchors[0]!.side = 'right')],
  [
    'start.inputManifest.ports.length',
    report => {
      report.start.inputManifest.ports.shift()
      report.end.inputManifest.ports.shift()
      report.frame.nodes[0]!.anchors.shift()
    },
  ],
  [
    'end.inputManifest.ports[0]',
    report => (report.end.inputManifest.ports[0]!.resourceId = 'item:other'),
  ],
  [
    'start.inputManifest.edges[0]',
    report => (report.start.inputManifest.edges[0]!.targetHandle = 'recipe-in-global-a'),
  ],
])('rejects malformed or inconsistent evidence at %s', (issue, alter) => {
  const report = observation()
  alter(report)
  const result = parseGeometryReport(report)
  expect(result.observation).toBeUndefined()
  expect(result.issues[0]).toContain(issue)
})

it('keeps failed collection evidence even when the imported measurement is malformed', () => {
  const issue = 'No stable geometry: missing port'
  const report = { ...observation(), status: 'fail', issues: [issue], frame: undefined }
  expect(parseGeometryReport(report)).toMatchObject({
    diagnostic: { status: 'fail', issues: [issue] },
    issues: ['Observation status is fail'],
  })
  const malformed = parseGeometryReport({ ...report, frame: { nodes: null } })
  expect(malformed.observation).toBeUndefined()
  expect(malformed.diagnostic).toEqual({ status: 'fail', issues: [issue] })
  expect(malformed.issues).toEqual(expect.arrayContaining([expect.stringContaining('frame.nodes')]))
  expect(parseGeometryReport({ ...report, issues: null }).diagnostic.status).toBe('fail')
})

it('rejects missing, extra or malformed fields in imported JSON', () => {
  const report = observation()
  expect(parseGeometryReport(null).issues[0]).toContain('report')
  expect(parseGeometryReport({ ...report, start: undefined }).issues[0]).toContain('start/end')
  expect(parseGeometryReport({ ...report, unexpected: true }).issues[0]).toContain('unexpected')
  const wire: unknown = JSON.parse(JSON.stringify(report).replace('"zoom":0.6', '"zoom":1e999'))
  expect(parseGeometryReport(wire).issues[0]).toContain('frame.viewport.zoom')
})
