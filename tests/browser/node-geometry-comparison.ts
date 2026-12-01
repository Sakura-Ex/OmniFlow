import { z } from 'zod'
import { NODE_DISPLAY_MODES, type NodeDisplayMode } from '../../src/common/types/nodeDisplay'
import { errorMessage } from '../../src/common/utils/errorMessage'
import { documentKey } from '../../src/common/utils/saveBaseline'
import { geometryTolerance } from './geometry-position'
import { parseGeometryReport, sha256Schema } from './geometry-report'

const declaration = z.strictObject({
  ref: z.union([
    z
      .string()
      .length(40)
      .regex(/^[\da-f]{40}$/i),
    sha256Schema,
  ]),
  sourceSha256: sha256Schema,
  osScalePercent: z.number().finite().positive(),
  browserZoomPercent: z.number().finite().positive(),
})

/** Uploaded report identified by filename, with either its text or a read error. */
export type GeometryReportFile = { name: string } & ({ text: string } | { readError: string })

/** Reports captured under the same declared build and display conditions. */
export interface GeometryReportGroup {
  declared: z.input<typeof declaration>
  files: readonly GeometryReportFile[]
}

/** Request for either one group of repeated observations or paired before-and-after groups. */
export type GeometryComparisonRequest =
  | { kind: 'same-version'; group: GeometryReportGroup }
  | { kind: 'before-after'; before: GeometryReportGroup; after: GeometryReportGroup }

/** Validated observation payload available after a report parses successfully. */
type Observation = NonNullable<ReturnType<typeof parseGeometryReport>['observation']>
/** Role of a report group within its comparison. */
type GroupRole = 'same-version' | 'before' | 'after'

/** First-class report of a mismatched node or port metric and its compared values. */
interface GeometryDifference {
  nodeId: string
  portId?: string
  metric: string
  expected: number
  actual: number
  delta: number | string
  toleranceCssPx: number
}

/** Parse one uploaded report and retain its file identity on failure. */
function importFile(input: GeometryReportFile, index: number) {
  const file = { index, name: input.name }
  try {
    if ('readError' in input) return { file, issues: [input.readError] }
    const value: unknown = JSON.parse(input.text)
    const { observation, diagnostic, issues } = parseGeometryReport(value)
    return { file: { ...file, diagnostic }, observation, issues }
  } catch (error) {
    return { file, issues: [errorMessage(error)] }
  }
}

/** Normalize the fixture digest for comparison. */
function fixtureDigest(report: Observation) {
  return report.sha256.toLowerCase()
}

/** Describe mismatches between declared capture conditions. */
function conditionDifferences(expected: Observation, actual: Observation) {
  const issues: { field: string; expected?: unknown; actual?: unknown; detail?: string }[] = []
  for (const [field, left, right] of [
    ['fixtureSha256', fixtureDigest(expected), fixtureDigest(actual)],
    ['environment', expected.frame.environment, actual.frame.environment],
    ['canvasRect', expected.frame.canvasRect, actual.frame.canvasRect],
    ['viewport', expected.frame.viewport, actual.frame.viewport],
  ] as const) {
    if (documentKey(left) !== documentKey(right))
      issues.push({ field, expected: left, actual: right })
  }
  if (expected.documentKey !== actual.documentKey)
    issues.push({ field: 'normalizedDocumentKey', detail: 'Saved inputs differ' })
  return issues
}

/** Validate a group declaration and index reports by display mode. */
function importGroup(role: GroupRole, { declared, files }: GeometryReportGroup) {
  const validated = declaration.safeParse(declared)
  const issues: string[] = []
  const imported = files.map(importFile)
  const modes = new Map<NodeDisplayMode, { index: number; report: Observation }[]>()
  for (const { file, observation } of imported) {
    if (!observation) continue
    const { mode } = observation.frame
    const candidates = modes.get(mode) ?? []
    candidates.push({ index: file.index, report: observation })
    modes.set(mode, candidates)
  }
  if (files.length !== NODE_DISPLAY_MODES.length) issues.push('Expected exactly three reports')
  for (const mode of NODE_DISPLAY_MODES) {
    const count = modes.get(mode)?.length ?? 0
    if (count !== 1) issues.push(`Expected one valid ${mode} report, found ${count}`)
  }
  const available = NODE_DISPLAY_MODES.flatMap(mode => {
    const entries = modes.get(mode)
    return entries?.length === 1 ? entries : []
  })
  const reference = available[0]?.report
  if (reference) {
    for (const { report } of available.slice(1)) {
      for (const { field } of conditionDifferences(reference, report))
        issues.push(`${reference.frame.mode}/${report.frame.mode}: ${field} differs`)
    }
  }
  return {
    modes,
    declaration: validated.data,
    result: {
      role,
      declared,
      declarationIssues:
        validated.error?.issues.map(
          issue => `${issue.path.join('.') || 'declaration'}: ${issue.message}`,
        ) ?? [],
      issues,
      files: imported.map(({ file, issues }) => ({ ...file, issues })),
    },
  }
}

/** Check the two groups’ revision and capture declarations. */
function compareDeclarations(
  before: z.output<typeof declaration>,
  after: z.output<typeof declaration>,
) {
  const issues = []
  if (before.ref.toLowerCase() === after.ref.toLowerCase())
    issues.push('Before and after require distinct source refs')
  for (const field of ['osScalePercent', 'browserZoomPercent'] as const) {
    if (before[field] !== after[field])
      issues.push(`${field}: before ${before[field]}, after ${after[field]}`)
  }
  return issues
}

/** Build a stable identity for one capture. */
function captureIdentity(report: Observation) {
  return documentKey([
    report.startedAt,
    report.completedAt,
    fixtureDigest(report),
    report.documentKey,
    report.frame,
  ])
}

/** Collect differences between corresponding measured nodes and anchors. */
function geometryDifferences(expected: Observation, actual: Observation) {
  const differences: GeometryDifference[] = []
  /** Compare individual numeric fields of two geometry records. */
  const compare = (
    nodeId: string,
    metric: string,
    left: Record<string, number>,
    right: Record<string, number>,
    portId?: string,
  ) => {
    for (const [field, value] of Object.entries(left)) {
      const measured = right[field]!
      const delta = measured - value
      if (Math.abs(delta) > geometryTolerance)
        differences.push({
          nodeId,
          portId,
          metric: `${metric}.${field}`,
          expected: value,
          actual: measured,
          delta: Number.isFinite(delta) ? delta : String(delta),
          toleranceCssPx: geometryTolerance,
        })
    }
  }
  // The parser checks array order and all node and port identities against the same saved inputs.
  expected.frame.nodes.forEach((node, i) => {
    const other = actual.frame.nodes[i]!
    for (const metric of ['position', 'outer', 'frame'] as const)
      compare(node.id, metric, node[metric], other[metric])
    node.anchors.forEach((anchor, j) =>
      compare(node.id, 'center', anchor.center, other.anchors[j]!.center, anchor.portId),
    )
  })
  return differences
}

/** Match the requested modes and compare their captures. */
function comparePair(
  left: ReturnType<typeof importGroup>,
  right: ReturnType<typeof importGroup>,
  expectedMode: NodeDisplayMode,
  actualMode: NodeDisplayMode,
  declarationIssues: readonly string[],
) {
  const expected = left.modes.get(expectedMode) ?? []
  const actual = right.modes.get(actualMode) ?? []
  const pair = {
    expected: {
      role: left.result.role,
      mode: expectedMode,
      fileIndices: expected.map(file => file.index),
    },
    actual: {
      role: right.result.role,
      mode: actualMode,
      fileIndices: actual.map(file => file.index),
    },
  }
  const issues = declarationIssues.map(detail => ({ field: 'declaration', detail }))
  for (const side of [pair.expected, pair.actual]) {
    if (side.fileIndices.length !== 1)
      issues.push({
        field: 'files',
        detail: `${side.role}: expected one valid ${side.mode} report`,
      })
  }
  if (issues.length) return { ...pair, status: 'incomparable' as const, issues, differences: [] }
  const first = expected[0]!.report
  const second = actual[0]!.report
  const conditions = conditionDifferences(first, second)
  if (left !== right && captureIdentity(first) === captureIdentity(second))
    conditions.push({ field: 'files', detail: 'Before and after reuse the same capture' })
  if (conditions.length)
    return { ...pair, status: 'incomparable' as const, issues: conditions, differences: [] }
  const differences = geometryDifferences(first, second)
  return {
    ...pair,
    status: differences.length ? ('fail' as const) : ('pass' as const),
    issues: [],
    differences,
  }
}

const modePairs = [
  ['compact', 'standard'],
  ['compact', 'detailed'],
  ['standard', 'detailed'],
] as const

/** Compare geometry reports using the operator's declarations for each capture group. */
export function compareGeometryReports(request: GeometryComparisonRequest) {
  const [before, after] =
    request.kind === 'same-version'
      ? [importGroup('same-version', request.group)]
      : [importGroup('before', request.before), importGroup('after', request.after)]
  const groups = after ? [before.result, after.result] : [before.result]
  const issues =
    before.declaration && after?.declaration
      ? compareDeclarations(before.declaration, after.declaration)
      : []
  const declarationIssues = groups.some(group => group.declarationIssues.length)
    ? ['Valid operator declarations are required']
    : issues
  const pairs = after
    ? NODE_DISPLAY_MODES.map(mode => comparePair(before, after, mode, mode, declarationIssues))
    : modePairs.map(([first, second]) =>
        comparePair(before, before, first, second, declarationIssues),
      )
  const incomparable =
    groups.some(group => group.issues.length || group.files.some(file => file.issues.length)) ||
    pairs.some(pair => pair.status === 'incomparable')
  return {
    schemaVersion: 1,
    kind: request.kind,
    toleranceCssPx: geometryTolerance,
    status: incomparable
      ? ('incomparable' as const)
      : pairs.some(pair => pair.status === 'fail')
        ? ('fail' as const)
        : ('pass' as const),
    issues,
    groups,
    pairs,
  }
}
