import { UtcDateTimeSchema } from '@/common/schemas/dateTime.schema'
import { z } from 'zod'
import { db } from '@/common/db/omniflowDb'
import { generateId } from '@/common/utils/id'
import { documentKey } from '@/common/utils/saveBaseline'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  validateCanvasDocument,
  type ParsedCanvasDocument,
  type PersistedCanvasDocument,
} from './canvasDocument'
import type { NetworkCompileInput } from '@/features/calculation/networkCompiler'

const metadata = z
  .object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1).max(200),
    createdAt: UtcDateTimeSchema,
    document: z.unknown(),
  })
  .strict()

/** Self-contained named inputs, stored through the same compact contract as normal files. */
export interface ScenarioSnapshot {
  id: string
  name: string
  createdAt: string
  document: PersistedCanvasDocument
}

/** Authoritative input differences, independent from any solver output. */
export interface ScenarioConditionChange {
  category:
    | 'recipes'
    | 'nodes'
    | 'edges'
    | 'ports'
    | 'machines'
    | 'objectives'
    | 'units'
    | 'registry'
    | 'groups'
    | 'display'
  id: string
  kind: 'added' | 'removed' | 'changed'
}

/** One changed retained input; undefined means absent, while null remains an explicit value. */
export interface ScenarioFieldChange {
  path: string[]
  baseline: unknown
  candidate: unknown
}

/** Object-level change with its explicit saved input differences. */
export interface ScenarioConditionDetail extends ScenarioConditionChange {
  fields: ScenarioFieldChange[]
}

/** Resolve compact definitions into their owning recipe instance before comparing saved inputs.
 * @param snapshot - Validated or externally supplied saved scenario.
 * @returns Object categories without runtime results or shared-definition reference noise.
 */
function conditionObjects(
  snapshot: ScenarioSnapshot,
): Record<ScenarioConditionChange['category'], Record<string, unknown>> {
  const { document: expanded } = decodeScenarioSnapshot(snapshot)
  /**
   * Index environment definitions by their persisted IDs for comparison.
   * @param items - Definitions in the snapshot.
   * @returns The definitions keyed by ID.
   */
  const byId = (items: Array<{ id: string }>) =>
    Object.fromEntries(items.map(item => [item.id, item]))
  const recipes: [string, unknown][] = []
  const document = encodeCanvasDocument(expanded, (id, instance, definition) => {
    const { portIds, ...settings } = instance
    const ports = Object.fromEntries(
      (['inputs', 'outputs', 'utility_inputs', 'utility_outputs'] as const).map(direction => [
        direction,
        definition[direction].map((port, index) => ({
          ...port,
          portId: portIds[direction][index],
        })),
      ]),
    )
    recipes.push([id, { ...definition, ...settings, ...ports, portIds: { fixed: portIds.fixed } }])
  })
  return {
    recipes: Object.fromEntries(recipes),
    nodes: byId(document.ui.nodes),
    edges: byId(document.ui.edges),
    ports: document.networkConfiguration.ports,
    machines: document.networkConfiguration.machines,
    objectives: { minimizeMachines: document.networkConfiguration.minimizeMachines },
    units: { environment: document.environment },
    registry: document.registry,
    groups: byId(document.ui.groups),
    display: { mode: document.ui.nodeDisplayMode },
  }
}

/** Recursively locate changed leaf inputs, preserving array order and empty containers.
 * @param baseline - Earlier explicit input, or absent.
 * @param candidate - Later explicit input, or absent.
 * @param path - Property/index path within the owning object.
 * @returns Only changed fields; numeric values retain full precision.
 */
function fieldChanges(
  baseline: unknown,
  candidate: unknown,
  path: string[] = [],
): ScenarioFieldChange[] {
  if (documentKey(baseline) === documentKey(candidate)) return []
  /**
   * Recognize object records in persisted scenario data.
   * @param value - Value from the snapshot being decoded.
   * @returns Whether the value is a non-null object other than an array.
   */
  const record = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
  if (
    (record(baseline) || baseline === undefined) &&
    (record(candidate) || candidate === undefined)
  ) {
    const before = baseline ?? {},
      after = candidate ?? {}
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    if (keys.length)
      return keys.flatMap(key =>
        fieldChanges(
          Object.hasOwn(before, key) ? before[key] : undefined,
          Object.hasOwn(after, key) ? after[key] : undefined,
          [...path, key],
        ),
      )
  }
  if (
    (Array.isArray(baseline) || baseline === undefined) &&
    (Array.isArray(candidate) || candidate === undefined)
  ) {
    const before: unknown[] = baseline ?? [],
      after: unknown[] = candidate ?? []
    const length = Math.max(before.length, after.length)
    if (length)
      return Array.from({ length }, (_, index) =>
        fieldChanges(before[index], after[index], [...path, String(index)]),
      ).flat()
  }
  return [{ path, baseline, candidate }]
}

/** Compare retained inputs independently of shared storage references and runtime derivations.
 * @param baseline - Saved baseline inputs.
 * @param candidate - Saved candidate inputs.
 * @returns Located object changes with exact field values; numerical benefit requires recalculation.
 */
export function compareScenarioConditionDetails(
  baseline: ScenarioSnapshot,
  candidate: ScenarioSnapshot,
): ScenarioConditionDetail[] {
  const before = conditionObjects(baseline),
    after = conditionObjects(candidate)
  const changes: ScenarioConditionDetail[] = []
  for (const category of Object.keys(before) as ScenarioConditionChange['category'][]) {
    const left = before[category],
      right = after[category]
    for (const id of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      const fields = fieldChanges(
        Object.hasOwn(left, id) ? left[id] : undefined,
        Object.hasOwn(right, id) ? right[id] : undefined,
      )
      if (fields.length)
        changes.push({
          category,
          id,
          fields,
          kind: !Object.hasOwn(left, id)
            ? 'added'
            : !Object.hasOwn(right, id)
              ? 'removed'
              : 'changed',
        })
    }
  }
  return changes
}

/** Compare all retained inputs without changing the established overview contract.
 * @param baseline - Saved baseline inputs.
 * @param candidate - Saved candidate inputs.
 * @returns Located input changes; numerical benefit requires separate calculations.
 */
export function compareScenarioConditions(
  baseline: ScenarioSnapshot,
  candidate: ScenarioSnapshot,
): ScenarioConditionChange[] {
  return compareScenarioConditionDetails(baseline, candidate).map(({ category, id, kind }) => ({
    category,
    id,
    kind,
  }))
}

/** Validate both layers before reading or comparing a saved scenario.
 * @param value - Untrusted persisted snapshot.
 * @returns Validated metadata with expanded editing inputs.
 */
function decodeScenarioSnapshot(value: unknown) {
  const { document, ...fields } = metadata.parse(value)
  return { ...fields, document: readCanvasDocument(document).document }
}

/** Validate stored metadata and rebuild/canonicalize the complete document without store writes.
 * @param value - Untrusted persisted snapshot.
 * @returns Independent current-format snapshot; unsupported/corrupt contents throw.
 */
export function readScenarioSnapshot(value: unknown): ScenarioSnapshot {
  const { document, ...fields } = decodeScenarioSnapshot(value)
  return {
    ...fields,
    document: encodeCanvasDocument(document),
  }
}

/** Create a named point-in-time input snapshot before any asynchronous persistence.
 * @param name - User-provided name.
 * @param document - Captured document, validated and compacted independently.
 * @returns A detached snapshot with a unique identity and creation time.
 */
export function createScenarioSnapshot(
  name: string,
  document: ParsedCanvasDocument | PersistedCanvasDocument,
): ScenarioSnapshot {
  const validated =
    'version' in document
      ? readCanvasDocument(document).document
      : validateCanvasDocument(document).document
  return readScenarioSnapshot({
    id: generateId(),
    name,
    createdAt: new Date().toISOString(),
    document: encodeCanvasDocument(validated),
  })
}

/** Save immutable inputs atomically; retrying the same snapshot never overwrites another record.
 * @param snapshot - Complete snapshot captured before the write.
 * @returns Saved snapshot identity, without changing canvas state or its save baseline.
 */
export async function saveScenarioSnapshot(snapshot: ScenarioSnapshot): Promise<string> {
  const captured = readScenarioSnapshot(snapshot)
  await db.transaction('rw', db.savedScenarios, async () => {
    const existing = await db.savedScenarios.get(captured.id)
    if (existing) {
      if (documentKey(readScenarioSnapshot(existing)) !== documentKey(captured))
        throw new Error('Snapshot identity already belongs to different content')
      return
    }
    await db.savedScenarios.add(captured)
  })
  return captured.id
}

/** Read retained scenarios while keeping corrupt records available for later recovery.
 * @returns Valid snapshots and per-record failures; no records are modified or removed.
 */
export async function listScenarioSnapshots(): Promise<{
  snapshots: ScenarioSnapshot[]
  issues: Array<{ id: string; message: string }>
}> {
  // Secondary indexes omit missing/non-indexable values, including damaged dates.
  // Enumerate retained records before validating so recovery can report every issue.
  const records = await db.savedScenarios.toArray()
  const snapshots: ScenarioSnapshot[] = [],
    issues: Array<{ id: string; message: string }> = []
  for (const record of records) {
    try {
      snapshots.push(readScenarioSnapshot(record))
    } catch (error) {
      issues.push({ id: record.id, message: String(error) })
    }
  }
  snapshots.sort((left, right) => {
    // The schema accepts minute precision and arbitrary fractional seconds in UTC.
    // Compare padded components rather than rounding through Date's milliseconds.
    const [leftTime = '', leftFraction = ''] = left.createdAt.slice(0, -1).split('.')
    const [rightTime = '', rightFraction = ''] = right.createdAt.slice(0, -1).split('.')
    const seconds = rightTime.padEnd(19, ':00').localeCompare(leftTime.padEnd(19, ':00'))
    const width = Math.max(leftFraction.length, rightFraction.length)
    return (
      seconds ||
      rightFraction.padEnd(width, '0').localeCompare(leftFraction.padEnd(width, '0')) ||
      right.id.localeCompare(left.id)
    )
  })
  return { snapshots, issues }
}

/** Reconstruct isolated calculation inputs from a saved scenario.
 * @param snapshot - Stored input snapshot.
 * @param requestId - Unique request identity for this comparison run.
 * @returns Domain input using the saved units and policies, independent of current stores.
 */
export function scenarioCalculationInput(
  snapshot: ScenarioSnapshot,
  requestId: string,
): NetworkCompileInput {
  const validated = readScenarioSnapshot(snapshot)
  const { document } = readCanvasDocument(validated.document)
  return {
    nodes: document.ui.nodes,
    edges: document.ui.edges,
    recipes: document.domain.recipes,
    configuration: document.networkConfiguration,
    environment: document.environment,
    requestId,
    documentRevision: 0,
  }
}
