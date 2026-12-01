import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { NODE_DISPLAY_MODES, type NodeDisplayMode } from '../../src/common/types/nodeDisplay'
import { encodeCanvasDocument, readCanvasDocument } from '../../src/features/file-io/canvasDocument'
import { documentKey } from '../../src/common/utils/saveBaseline'
import { geometryInputSnapshot } from '../browser/geometry-input'
import { parseGeometryReport } from '../browser/geometry-report'
import {
  compareGeometryReports,
  type GeometryReportGroup,
} from '../browser/node-geometry-comparison'

const name = 'display-global-ports'
const bytes = readFileSync(new URL(`../../fixtures/canvas/${name}.json`, import.meta.url))
const sha256 = createHash('sha256').update(bytes).digest('hex')

/** Create a measured observation for the selected display mode and parent layout. */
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

/** Assemble a declared capture group with per-mode reports. */
function captureGroup(ref: string, edit?: (report: ReturnType<typeof observation>) => void) {
  return {
    declared: { ref, sourceSha256: 'b'.repeat(64), osScalePercent: 125, browserZoomPercent: 100 },
    files: NODE_DISPLAY_MODES.map(mode => {
      const report = observation(mode)
      edit?.(report)
      return { name: 'node-geometry.json', text: JSON.stringify(report) }
    }),
  }
}

const beforeRef = 'c'.repeat(40)
const afterRef = 'd'.repeat(40)

it('compares every same-version mode pair at the inclusive 0.5 CSS px threshold', () => {
  const group = captureGroup(beforeRef, ({ frame }) => {
    const node = frame.nodes[0]!
    const offset = frame.mode === 'compact' ? 0 : frame.mode === 'standard' ? -0.5 : 0.5
    node.position.x += offset
    node.outer.width += offset
    node.frame.y += offset
    node.anchors[0]!.center.y -= offset
  })
  group.files.reverse()
  const result = compareGeometryReports({ kind: 'same-version', group })
  expect(result.status).toBe('fail')
  expect(result.toleranceCssPx).toBe(0.5)
  expect(result.pairs.map(pair => [pair.expected.mode, pair.actual.mode, pair.status])).toEqual([
    ['compact', 'standard', 'pass'],
    ['compact', 'detailed', 'pass'],
    ['standard', 'detailed', 'fail'],
  ])
  const pair = result.pairs[2]!
  expect(pair.expected.fileIndices).toEqual([1])
  expect(pair.actual.fileIndices).toEqual([0])
  expect(pair.differences).toEqual(
    [
      { metric: 'position.x', expected: 559.5, actual: 560.5, delta: 1 },
      { metric: 'outer.width', expected: 479.5, actual: 480.5, delta: 1 },
      { metric: 'frame.y', expected: 3.5, actual: 4.5, delta: 1 },
      { metric: 'center.y', portId: 'recipe-in-global-a', expected: 18.5, actual: 17.5, delta: -1 },
    ].map(difference => ({ ...difference, nodeId: 'geometry-recipe', toleranceCssPx: 0.5 })),
  )
})

it('matches before and after by mode and rejects a renamed and reformatted copy of a capture', () => {
  const before = captureGroup(beforeRef)
  const after = captureGroup(afterRef, report => {
    report.name = 'same-fixture-under-another-label'
    report.sha256 = report.sha256.toUpperCase()
    report.startedAt = '2026-11-14T04:31:01.123Z'
    report.completedAt = '2026-11-14T04:31:01.180Z'
  })
  after.files.reverse()
  expect(compareGeometryReports({ kind: 'before-after', before, after }).status).toBe('pass')
  const copied = { ...observation(), name: 'other-label' }
  after.files[2] = { name: 'copy.json', text: JSON.stringify(copied, null, 2) }
  const result = compareGeometryReports({ kind: 'before-after', before, after })
  expect(result.status).toBe('incomparable')
  expect(result.pairs.map(pair => [pair.expected.mode, pair.actual.mode, pair.status])).toEqual([
    ['compact', 'compact', 'incomparable'],
    ['standard', 'standard', 'pass'],
    ['detailed', 'detailed', 'pass'],
  ])
  expect(result.pairs[0]!.issues).toContainEqual({
    field: 'files',
    detail: 'Before and after reuse the same capture',
  })
})

it('retains every import diagnostic and reports missing or ambiguous modes', () => {
  const { declared, files } = captureGroup(beforeRef)
  const failed = { ...observation('detailed'), status: 'fail', issues: ['No stable geometry'] }
  const group: GeometryReportGroup = {
    declared,
    files: [
      ...files.slice(0, 2),
      { ...files[0]!, name: 'duplicate compact.json' },
      { name: 'capture failure.json', text: JSON.stringify(failed) },
      { name: 'broken JSON', text: '{' },
      { name: 'unreadable file', readError: 'File is unavailable' },
    ],
  }
  const result = compareGeometryReports({ kind: 'same-version', group })
  expect(result.status).toBe('incomparable')
  expect(result.groups[0]!.issues).toEqual([
    'Expected exactly three reports',
    'Expected one valid compact report, found 2',
    'Expected one valid detailed report, found 0',
  ])
  expect(result.groups[0]!.files.slice(3)).toMatchObject([
    {
      diagnostic: { status: 'fail', issues: ['No stable geometry'] },
      issues: ['Observation status is fail'],
    },
    { issues: [expect.any(String)] },
    { issues: ['File is unavailable'] },
  ])
  expect(result.pairs[0]!.expected.fileIndices).toEqual([0, 2])
  expect(result.pairs[2]!.actual.fileIndices).toEqual([])
  expect(result.pairs.every(pair => pair.status === 'incomparable')).toBe(true)
})

it('reports a measured regression alongside incompatible evidence in other mode pairs', () => {
  const before = captureGroup(beforeRef, report => {
    if (report.frame.mode === 'detailed') report.frame.nodes[0]!.anchors.pop()
  })
  const after = captureGroup(afterRef, report => {
    report.startedAt = '2026-11-14T04:31:01.123Z'
    report.completedAt = '2026-11-14T04:31:01.180Z'
    if (report.frame.mode === 'compact') report.frame.viewport.x += 0.001
    if (report.frame.mode === 'standard') report.frame.nodes[0]!.anchors[1]!.center.y += 0.5001
    if (report.frame.mode === 'detailed') report.frame.nodes[0]!.anchors.pop()
  })
  after.declared.sourceSha256 = 'e'.repeat(64)
  const result = compareGeometryReports({ kind: 'before-after', before, after })
  expect(result.status).toBe('incomparable')
  expect(result.pairs.map(pair => pair.status)).toEqual(['incomparable', 'fail', 'incomparable'])
  expect(result.pairs[0]!.issues[0]).toMatchObject({ field: 'viewport' })
  expect(result.pairs[1]!.differences[0]).toMatchObject({
    portId: 'recipe-in-wired',
    metric: 'center.y',
    actual: 18.5001,
  })
  for (const group of result.groups) expect(group.files[2]!.issues[0]).toContain('anchors.length')
})

it.each<[string, (report: ReturnType<typeof observation>) => void]>([
  ['fixtureSha256', report => (report.sha256 = '1'.repeat(64))],
  ['viewport', report => (report.frame.viewport.x += 0.001)],
  ['canvasRect', report => (report.frame.canvasRect.width += 0.001)],
  ['environment', report => (report.frame.environment.theme = 'dark')],
  [
    'normalizedDocumentKey',
    report => {
      const doc = JSON.parse(report.start.normalizedDocumentKey)
      doc.registry.entries['item:ore'].displayName = 'Renamed'
      report.start.normalizedDocumentKey = report.end.normalizedDocumentKey = documentKey(doc)
    },
  ],
])('requires exact %s within each group even when mode-matched pairs agree', (field, alter) => {
  /** Alter the detailed capture while preserving the other modes. */
  const edit = (report: ReturnType<typeof observation>) => {
    if (report.frame.mode === 'detailed') alter(report)
  }
  const before = captureGroup(beforeRef, edit)
  const after = captureGroup(afterRef, report => {
    edit(report)
    report.startedAt = '2026-11-14T04:31:01.123Z'
    report.completedAt = '2026-11-14T04:31:01.180Z'
  })
  const result = compareGeometryReports({ kind: 'before-after', before, after })
  expect(result.status).toBe('incomparable')
  expect(result.groups[0]!.issues).toEqual([`compact/detailed: ${field} differs`])
  expect(result.pairs.every(pair => pair.status === 'pass')).toBe(true)
  const mismatch = compareGeometryReports({ kind: 'same-version', group: before })
  expect(mismatch.pairs.map(pair => pair.status)).toEqual(['pass', 'incomparable', 'incomparable'])
  expect(mismatch.pairs[1]!.issues).toContainEqual(expect.objectContaining({ field }))
})

it('validates complete operator declarations and requires distinct refs and equal scales', () => {
  const before = captureGroup(beforeRef)
  const after = captureGroup(beforeRef.toUpperCase())
  after.declared.browserZoomPercent = 90
  after.declared.osScalePercent = 100
  const mismatch = compareGeometryReports({ kind: 'before-after', before, after })
  expect(mismatch.status).toBe('incomparable')
  expect(mismatch.issues).toEqual([
    'Before and after require distinct source refs',
    'osScalePercent: before 125, after 100',
    'browserZoomPercent: before 100, after 90',
  ])
  expect(mismatch.pairs.every(pair => pair.status === 'incomparable')).toBe(true)
  after.declared.ref = `${'a'.repeat(39)}\n`
  after.declared.sourceSha256 += '\n'
  after.declared.browserZoomPercent = Infinity
  after.declared.osScalePercent = 0
  const invalid = compareGeometryReports({ kind: 'same-version', group: after })
  expect(invalid.status).toBe('incomparable')
  const fields = new Set(invalid.groups[0]!.declarationIssues.map(issue => issue.split(':')[0]))
  expect(fields).toEqual(new Set(['ref', 'sourceSha256', 'osScalePercent', 'browserZoomPercent']))
})

it('rejects missing, extra or malformed fields in imported JSON', () => {
  const report = observation()
  expect(parseGeometryReport(null).issues[0]).toContain('report')
  expect(parseGeometryReport({ ...report, start: undefined }).issues[0]).toContain('start/end')
  expect(parseGeometryReport({ ...report, unexpected: true }).issues[0]).toContain('unexpected')
  const wire: unknown = JSON.parse(JSON.stringify(report).replace('"zoom":0.6', '"zoom":1e999'))
  expect(parseGeometryReport(wire).issues[0]).toContain('frame.viewport.zoom')
})
