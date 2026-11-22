import type {
  UnitDefinition,
  PrefixDefinition,
  UnitExpression,
  UnitSnapshot,
} from '@/common/types/units'
import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import { documentKey } from '@/common/utils/saveBaseline'
import {
  mergeResourceRegistries,
  type ResourceRegistrySnapshot,
} from '@/features/resource-registry/resourceDependencies'
import {
  readCanvasDocument,
  type NormalizedCanvasDocument,
  type ParsedCanvasDocument,
} from './canvasDocument'
import { clipboardDependencies } from './clipboardDependencies'

/** Receiving document inputs; selection, authorization and transaction lifetime belong to the caller. */
export interface ClipboardPasteTarget {
  environment: UnitSnapshot
  registry: ResourceRegistrySnapshot
}
/** An explicit author decision for one shared identity. */
export type ClipboardConflictChoice = 'current' | 'source' | 'rename'
/** Decisions required only for TPS and conflicting identities, never missing dependencies. */
export interface ClipboardPasteChoices {
  units?: Readonly<Record<string, ClipboardConflictChoice>>
  prefixes?: Readonly<Record<string, ClipboardConflictChoice>>
  acceptTargetTps?: boolean
}
/** Source and target declarations for the application's conflict dialog. */
export type ClipboardUnitConflict =
  | { kind: 'unit'; id: string; current: UnitDefinition; source: UnitDefinition }
  | { kind: 'prefix'; id: string; current: PrefixDefinition; source: PrefixDefinition }
/** Pure review inputs; no graph compilation or store mutations occur during preparation. */
export interface ClipboardPastePlan {
  document: NormalizedCanvasDocument
  target: ClipboardPasteTarget
  dependencies: ReturnType<typeof clipboardDependencies>
  missingUnits: UnitDefinition[]
  missingPrefixes: PrefixDefinition[]
  conflicts: ClipboardUnitConflict[]
  tpsChange: { source: number; target: number } | null
  requiresConfirmation: boolean
}
/** Independent editing inputs ready for the caller's single document transaction.
 * document.registry is the complete final receiver dictionary; restore it directly, without another merge.
 * Added lists contain actual identities, including automatic derived-unit isolation; replaced lists name global overwrites.
 */
export interface ResolvedClipboardPaste {
  document: ParsedCanvasDocument
  addedUnits: string[]
  addedPrefixes: string[]
  replacedUnits: string[]
  replacedPrefixes: string[]
  unitIds: Record<string, string>
  prefixIds: Record<string, string>
}

/** Parse the current clipboard DTO and summarize only dependencies used by its copied objects.
 * @param input - Untrusted compact clipboard document.
 * @param target - Current receiving environment and resource dictionary.
 * @returns Independent preflight inputs; missing declarations do not require confirmation.
 */
export function planClipboardPaste(
  input: unknown,
  target: ClipboardPasteTarget,
): ClipboardPastePlan {
  const { document } = readCanvasDocument(input)
  const receiving = {
    environment: new UnitSystem(target.environment).snapshot,
    registry: structuredClone(target.registry),
  }
  const dependencies = clipboardDependencies(
    document.ui.nodes,
    document.environment,
    document.registry,
  )
  // Tick is interpreted using the target TPS, rather than reported as a second definition conflict.
  dependencies.environment = new UnitSystem({
    ...dependencies.environment,
    ticksPerSecond: receiving.environment.ticksPerSecond,
  }).snapshot
  const conflicts: ClipboardUnitConflict[] = []
  for (const source of dependencies.environment.definitions) {
    const current = receiving.environment.definitions.find(item => item.id === source.id)
    if (current && documentKey(current) !== documentKey(source))
      conflicts.push({ kind: 'unit', id: source.id, current, source })
  }
  for (const source of dependencies.environment.prefixes) {
    const current = receiving.environment.prefixes.find(item => item.id === source.id)
    if (current && documentKey(current) !== documentKey(source))
      conflicts.push({ kind: 'prefix', id: source.id, current, source })
  }
  const tpsChange =
    document.environment.ticksPerSecond === receiving.environment.ticksPerSecond
      ? null
      : {
          source: document.environment.ticksPerSecond,
          target: receiving.environment.ticksPerSecond,
        }
  return {
    document,
    target: receiving,
    dependencies,
    conflicts,
    tpsChange,
    missingUnits: dependencies.environment.definitions.filter(
      item => !receiving.environment.definitions.some(current => current.id === item.id),
    ),
    missingPrefixes: dependencies.environment.prefixes.filter(
      item => !receiving.environment.prefixes.some(current => current.id === item.id),
    ),
    requiresConfirmation: tpsChange !== null || conflicts.length > 0,
  }
}

/** Resolve author decisions without changing quantities, source inputs or receiving stores.
 * @param plan - Preflight tied to the receiver reviewed by the application.
 * @param choices - Explicit TPS acceptance and per-identity conflict choices.
 * @returns Transaction inputs, identity mappings and the actual global replacement summary.
 */
export function resolveClipboardPaste(
  plan: ClipboardPastePlan,
  choices: ClipboardPasteChoices = {},
): ResolvedClipboardPaste {
  if (plan.tpsChange && !choices.acceptTargetTps)
    throw new Error('Target TPS must be accepted before paste')
  for (const conflict of plan.conflicts) {
    const choice = (conflict.kind === 'unit' ? choices.units : choices.prefixes)?.[conflict.id]
    if (!choice || !['current', 'source', 'rename'].includes(choice))
      throw new Error(`Choose ${conflict.kind} definition: ${conflict.id}`)
  }
  const { environment: current, registry: currentRegistry } = plan.target
  const incoming = plan.dependencies.environment
  const unitIds = Object.create(null) as Record<string, string>,
    prefixIds = Object.create(null) as Record<string, string>
  const unitNames = new Set([...current.definitions, ...incoming.definitions].map(item => item.id))
  const prefixNames = new Set([...current.prefixes, ...incoming.prefixes].map(item => item.id))
  /**
   * Reserve a unique clipboard name by adding a numeric suffix on collisions.
   * @param id - Original definition ID.
   * @param names - Occupied IDs, updated with the reservation.
   * @returns The reserved ID.
   */
  const rename = (id: string, names: Set<string>) => {
    let candidate = `${id}:clipboard`,
      suffix = 2
    while (names.has(candidate)) candidate = `${id}:clipboard:${suffix++}`
    names.add(candidate)
    return candidate
  }
  for (const conflict of plan.conflicts) {
    if (conflict.kind === 'unit' && choices.units?.[conflict.id] === 'rename')
      unitIds[conflict.id] = rename(conflict.id, unitNames)
    if (conflict.kind === 'prefix' && choices.prefixes?.[conflict.id] === 'rename')
      prefixIds[conflict.id] = rename(conflict.id, prefixNames)
  }
  // An otherwise equal derived definition must also be isolated when its source dependencies change.
  let changed = true
  while (changed) {
    changed = false
    for (const definition of incoming.definitions) {
      if (
        unitIds[definition.id] ||
        choices.units?.[definition.id] === 'current' ||
        choices.units?.[definition.id] === 'source'
      )
        continue
      if (
        current.definitions.some(item => item.id === definition.id) &&
        definition.derived?.some(
          factor =>
            unitIds[factor.baseUnitId] ||
            (factor.prefixId !== undefined && prefixIds[factor.prefixId]),
        )
      ) {
        unitIds[definition.id] = rename(definition.id, unitNames)
        changed = true
      }
    }
  }
  /**
   * Rewrite copied unit factors using the selected unit and prefix IDs.
   * @param value - Expression from the source document.
   * @returns An expression that refers to definitions in the paste environment.
   */
  const expression = (value: UnitExpression): UnitExpression =>
    value.map(factor => ({
      ...factor,
      baseUnitId: unitIds[factor.baseUnitId] ?? factor.baseUnitId,
      ...(factor.prefixId !== undefined && {
        prefixId: prefixIds[factor.prefixId] ?? factor.prefixId,
      }),
    }))
  const definitions = new Map(current.definitions.map(item => [item.id, item]))
  const prefixes = new Map(current.prefixes.map(item => [item.id, item]))
  for (const item of incoming.definitions) {
    if (choices.units?.[item.id] === 'current') continue
    const id = unitIds[item.id] ?? item.id
    definitions.set(id, { ...item, id, ...(item.derived && { derived: expression(item.derived) }) })
  }
  for (const item of incoming.prefixes) {
    if (choices.prefixes?.[item.id] !== 'current') {
      const id = prefixIds[item.id] ?? item.id
      prefixes.set(id, { ...item, id })
    }
  }
  // Current choices can make parts of the original source closure unnecessary.
  const neededUnits = new Set(plan.dependencies.roots.units.map(id => unitIds[id] ?? id))
  const neededPrefixes = new Set(plan.dependencies.roots.prefixes.map(id => prefixIds[id] ?? id))
  for (const id of neededUnits) {
    const definition = definitions.get(id)
    if (!definition) throw new Error(`Unknown unit: ${id}`)
    for (const factor of definition.derived ?? []) {
      neededUnits.add(factor.baseUnitId)
      if (factor.prefixId !== undefined) neededPrefixes.add(factor.prefixId)
    }
  }
  const environment = new UnitSystem({
    ticksPerSecond: current.ticksPerSecond,
    definitions: [
      ...current.definitions.map(
        item => (neededUnits.has(item.id) ? definitions.get(item.id) : undefined) ?? item,
      ),
      ...[...definitions.values()].filter(
        item =>
          neededUnits.has(item.id) &&
          !current.definitions.some(previous => previous.id === item.id),
      ),
    ],
    prefixes: [
      ...current.prefixes.map(
        item => (neededPrefixes.has(item.id) ? prefixes.get(item.id) : undefined) ?? item,
      ),
      ...[...prefixes.values()].filter(
        item =>
          neededPrefixes.has(item.id) &&
          !current.prefixes.some(previous => previous.id === item.id),
      ),
    ],
  }).snapshot
  const declarations = structuredClone(plan.dependencies.registry)
  // Dictionary labels are presentation defaults; copied ports retain their explicit structured units.
  for (const id of Object.keys(declarations.categories))
    if (currentRegistry.categories[id]) declarations.categories[id] = currentRegistry.categories[id]
  for (const id of Object.keys(declarations.overrides))
    if (currentRegistry.overrides[id]) declarations.overrides[id] = currentRegistry.overrides[id]
  const registry = mergeResourceRegistries(currentRegistry, declarations)
  const document = structuredClone(plan.document)
  /**
   * Rewrite explicit quantity and display units on a copied port.
   * @param value - Source port with optional unit expressions.
   * @returns The port with remapped expressions.
   */
  const port = <T extends { unit?: UnitExpression; displayUnit?: UnitExpression }>(
    value: T,
  ): T => ({
    ...value,
    ...(value.unit && { unit: expression(value.unit) }),
    ...(value.displayUnit && { displayUnit: expression(value.displayUnit) }),
  })
  for (const recipe of Object.values(document.domain.recipes)) {
    // Fixed utilities are regenerated by normalization and the compact codec. Persist their changed units as overrides.
    const overrides = Object.fromEntries(
      Object.entries(recipe.recipe_type_utility_overrides ?? {}).map(([id, value]) => [
        id,
        port(value),
      ]),
    )
    for (const resource of [...recipe.base_utility_inputs, ...recipe.base_utility_outputs]) {
      if (!resource._uid?.startsWith('utility-')) continue
      const original = resource.unit ?? defaultResourceUnit(resource.category, resource.id)
      const remapped = expression(original)
      if (documentKey(original) !== documentKey(remapped))
        overrides[resource._uid] = { ...overrides[resource._uid], unit: remapped }
    }
    recipe.recipe_type_utility_overrides = overrides
    recipe.inputs = recipe.inputs.map(port)
    recipe.outputs = recipe.outputs.map(port)
    recipe.base_inputs = recipe.base_inputs.map(port)
    recipe.base_outputs = recipe.base_outputs.map(port)
    recipe.base_utility_inputs = recipe.base_utility_inputs.map(port)
    recipe.base_utility_outputs = recipe.base_utility_outputs.map(port)
  }
  for (const node of document.ui.nodes) {
    if (node.type === 'recipeNode') {
      const recipes = document.domain.recipes
      const recipe = Object.hasOwn(recipes, node.id) ? recipes[node.id] : undefined
      if (!recipe) throw new Error(`Missing recipe: ${node.id}`)
      node.data = recipe
    } else if (node.type === 'splitterNode') {
      node.data.input = port(node.data.input)
      node.data.outputs = node.data.outputs.map(port)
    } else node.data.ports = node.data.ports.map(port)
  }
  document.environment = environment
  document.registry = registry
  return {
    document,
    unitIds,
    prefixIds,
    addedUnits: environment.definitions
      .filter(item => !current.definitions.some(previous => previous.id === item.id))
      .map(item => item.id),
    addedPrefixes: environment.prefixes
      .filter(item => !current.prefixes.some(previous => previous.id === item.id))
      .map(item => item.id),
    replacedUnits: current.definitions
      .filter(
        item =>
          documentKey(item) !==
          documentKey(environment.definitions.find(next => next.id === item.id)),
      )
      .map(item => item.id),
    replacedPrefixes: current.prefixes
      .filter(
        item =>
          documentKey(item) !== documentKey(environment.prefixes.find(next => next.id === item.id)),
      )
      .map(item => item.id),
  }
}
