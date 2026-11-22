import {
  encodeCanvasDocument,
  readCanvasDocument,
  type ParsedCanvasDocument,
  type PersistedCanvasDocument,
} from '../../src/features/file-io/canvasDocument'
import { graphPorts, connectionIssue } from '../../src/features/calculation/graphPorts'
import { portKey } from '../../src/common/utils/portAddress'
import { documentKey } from '../../src/common/utils/saveBaseline'
import { NODE_DISPLAY_MODES } from '../../src/common/types/nodeDisplay'

/** Compare every saved input, allowing the three presentation densities. */
export function geometryInputKey(document: PersistedCanvasDocument) {
  return documentKey({ ...document, ui: { ...document.ui, nodeDisplayMode: 'compact' } })
}

/** Derive complete topology from validated domain owners, preserving declared coordinates. */
export function geometryManifest(document: ParsedCanvasDocument) {
  const nodes = document.ui.nodes.map(({ id, type, position, parentNode }) => ({
    id,
    type,
    position,
    parentNode,
  }))
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const node of nodes) {
    const seen = new Set([node.id])
    let parent = node.parentNode
    while (parent !== undefined) {
      if (seen.has(parent) || !byId.has(parent))
        throw new Error(`Invalid parent: ${node.id}/${parent}`)
      seen.add(parent)
      parent = byId.get(parent)!.parentNode
    }
  }
  const graph = graphPorts(
    document.ui.nodes,
    document.domain.recipes,
    document.environment,
    document.networkConfiguration,
  )
  const identities = new Set<string>()
  const ports = graph.map(({ nodeId, portId, direction, resourceId, port }) => {
    const key = portKey(nodeId, portId)
    if (!portId.trim() || identities.has(key)) throw new Error(`Duplicate/blank port: ${key}`)
    identities.add(key)
    return { nodeId, portId, direction, resourceId, routing: port.routing_mode ?? 'wired' }
  })
  const edges = document.ui.edges.map(edge => {
    const issue = edge.data?.portIssue ?? connectionIssue(edge, graph)
    if (issue) throw new Error(`Edge ${edge.id}: ${issue}`)
    const { id, source, sourceHandle, target, targetHandle } = edge
    return { id, source, sourceHandle, target, targetHandle }
  })
  return { nodes, ports, edges }
}

/** Preserve the source before application owners normalize their runtime state. */
export function geometrySource(name: string, sha256: string, document: ParsedCanvasDocument) {
  const sourceDocument = structuredClone(document)
  const sourceSnapshot = encodeCanvasDocument(sourceDocument)
  return {
    name,
    sha256,
    sourceDocument,
    sourceSnapshot,
    sourceKey: geometryInputKey(sourceSnapshot),
    sourceManifest: geometryManifest(sourceDocument),
  }
}

/** Read and validate the document’s recorded display mode. */
function actualMode(document: PersistedCanvasDocument) {
  const mode = document.ui.nodeDisplayMode
  if (!mode || !NODE_DISPLAY_MODES.includes(mode))
    throw new Error('Current display mode is missing/invalid')
  return mode
}

/** Establish one immutable post-load baseline, separately reporting application changes. */
export function geometryBaseline(
  source: ReturnType<typeof geometrySource>,
  appliedDocument: PersistedCanvasDocument,
) {
  const appliedManifest = geometryManifest(readCanvasDocument(appliedDocument).document)
  const sourceAppliedTopologySame =
    documentKey(source.sourceManifest) === documentKey(appliedManifest)
  if (!sourceAppliedTopologySame) throw new Error('Source/applied topology differs')
  const appliedKey = geometryInputKey(appliedDocument)
  const before = source.sourceSnapshot
  const fields = Object.keys({ ...before, ...appliedDocument }) as (keyof PersistedCanvasDocument)[]
  const applicationChanges = fields
    .filter(field => documentKey(before[field]) !== documentKey(appliedDocument[field]))
    .map(field => ({ field, source: before[field], applied: appliedDocument[field] }))
  return {
    ...source,
    appliedDocument,
    appliedKey,
    appliedManifest,
    applicationChanges,
    appliedMode: actualMode(appliedDocument),
    sourceAppliedSame: source.sourceKey === appliedKey,
    sourceAppliedTopologySame,
  }
}

/** Input identity and topology captured from the fixture before observations begin. */
export type GeometryBaseline = ReturnType<typeof geometryBaseline>

/** Validate one current capture and preserve its complete input identity and topology. */
export function geometryInputSnapshot(document: PersistedCanvasDocument) {
  const mode = actualMode(document)
  let phase = 'read'
  try {
    const parsed = readCanvasDocument(document).document
    phase = 'manifest'
    const inputManifest = geometryManifest(parsed)
    phase = 'key'
    return { mode, normalizedDocumentKey: geometryInputKey(document), inputManifest }
  } catch (error) {
    throw new Error(`${phase}: ${String(error)}`, { cause: error })
  }
}

/** Validated input identity and topology sampled from the active document. */
export type GeometryInputSnapshot = ReturnType<typeof geometryInputSnapshot>

/** Compare both validated samples with the same applied baseline. */
export function checkGeometryInput(
  baseline: GeometryBaseline,
  start: GeometryInputSnapshot,
  end: GeometryInputSnapshot,
) {
  const issues: string[] = []
  if (start.mode !== end.mode) issues.push('Display mode changed during capture')
  for (const [sample, snapshot] of [
    ['start', start],
    ['end', end],
  ] as const) {
    if (snapshot.normalizedDocumentKey !== baseline.appliedKey)
      issues.push(`${sample}: Current input differs from the applied baseline`)
  }
  return { inputStable: issues.length === 0, issues }
}
