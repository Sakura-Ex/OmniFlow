import type { UnitExpression } from '@/common/types/units'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { parseResourceId } from '@/common/utils/resourceId'
import { documentKey } from '@/common/utils/saveBaseline'
import {
  DEFAULT_RESOURCE_CATEGORIES,
  DEFAULT_OVERRIDES,
} from '@/features/resource-registry/registry.defaults'
import type {
  RecipeImportIssue,
  RecipeLibraryRegistry,
  RecipePackageContext,
} from '../recipePackage'
import type { PackageInput } from './document'
import { errorMessage } from '@/common/utils/errorMessage'
import { importIssue } from './issues'

/** Package-local definitions and unit lookup shared by all template builders. */
export interface PackageEnvironment {
  registry: RecipeLibraryRegistry
  unitSystem: UnitSystem
  resolveUnit: (label: string) => UnitExpression
}

/** Require exact dependency revisions without resolving or changing application state.
 * @param dependencies - Declared source revisions.
 * @param available - Revisions explicitly made available by the caller.
 * @returns All duplicate and missing-dependency diagnostics.
 */
export function validatePackageDependencies(
  dependencies: PackageInput['dependencies'],
  available: Record<string, string> = {},
): RecipeImportIssue[] {
  const issues: RecipeImportIssue[] = []
  /**
   * Record a problem found while checking declared dependencies.
   * @param code - Stable issue code.
   * @param path - Location of the dependency in the package.
   * @param detail - Human-readable explanation.
   * @param recipeKey - ID of the affected recipe, when known.
   * @returns The updated number of issues.
   */
  const issue = (code: string, path: string, detail: string, recipeKey?: string) =>
    issues.push(importIssue(code, path, detail, recipeKey))
  const seenDependencies = new Set<string>()
  dependencies.forEach((dependency, index) => {
    if (seenDependencies.has(dependency.id))
      issue(
        'DUPLICATE_DEPENDENCY',
        `/dependencies/${index}/id`,
        `Duplicate dependency: ${dependency.id}`,
      )
    seenDependencies.add(dependency.id)
    if (!Object.hasOwn(available, dependency.id) || available[dependency.id] !== dependency.version)
      issue(
        'MISSING_DEPENDENCY',
        `/dependencies/${index}`,
        `Missing dependency ${dependency.id} at revision ${dependency.version}`,
      )
  })
  return issues
}

/** Merge and validate retained definitions in an isolated package environment.
 * @param definitions - Structurally validated package declarations.
 * @param context - Available registry and unit snapshot, kept unchanged.
 * @returns A resolved environment only when all definition checks succeed.
 */
export function resolvePackageEnvironment(
  definitions: PackageInput['definitions'],
  context: Pick<RecipePackageContext, 'registry' | 'environment'>,
): { environment?: PackageEnvironment; issues: RecipeImportIssue[] } {
  const issues: RecipeImportIssue[] = []
  /**
   * Record a problem discovered while resolving the package environment.
   * @param code - Stable issue code.
   * @param path - Location in the package.
   * @param detail - Human-readable explanation.
   * @param recipeKey - ID of the affected recipe, when known.
   * @returns The updated number of issues.
   */
  const issue = (code: string, path: string, detail: string, recipeKey?: string) =>
    issues.push(importIssue(code, path, detail, recipeKey))
  const registry: RecipeLibraryRegistry = structuredClone(
    context.registry ?? {
      categories: Object.fromEntries(
        DEFAULT_RESOURCE_CATEGORIES.map(category => [category.id, category]),
      ),
      overrides: DEFAULT_OVERRIDES,
      entries: {},
    },
  )
  const baseEnvironment = structuredClone(context.environment ?? DEFAULT_UNIT_SNAPSHOT)
  /**
   * Combine unit definitions by ID and record conflicting definitions.
   * @param base - Existing environment definitions.
   * @param additions - Definitions supplied by the package.
   * @param path - Package path used in conflict reports.
   * @returns The merged definitions.
   */
  const mergeDefinitions = <T extends { id: string }>(
    base: readonly T[],
    additions: T[],
    path: string,
  ): T[] => {
    const merged = new Map(base.map(item => [item.id, item])),
      declared = new Set<string>()
    additions.forEach((item, index) => {
      if (declared.has(item.id))
        issue('DUPLICATE_DEFINITION', `${path}/${index}/id`, `Duplicate definition: ${item.id}`)
      declared.add(item.id)
      if (merged.has(item.id) && documentKey(merged.get(item.id)) !== documentKey(item))
        issue(
          'DEFINITION_CONFLICT',
          `${path}/${index}`,
          `Definition conflicts with available identity: ${item.id}`,
        )
      else merged.set(item.id, item)
    })
    return [...merged.values()]
  }
  const units = mergeDefinitions(
    baseEnvironment.definitions,
    definitions.units,
    '/definitions/units',
  )
  const prefixes = mergeDefinitions(
    baseEnvironment.prefixes,
    definitions.prefixes,
    '/definitions/prefixes',
  )
  registry.categories = Object.fromEntries(
    mergeDefinitions(
      Object.values(registry.categories),
      definitions.categories,
      '/definitions/categories',
    ).map(category => [category.id, category]),
  )
  let unitSystem: UnitSystem
  try {
    unitSystem = new UnitSystem({
      ticksPerSecond: definitions.ticksPerSecond ?? baseEnvironment.ticksPerSecond,
      definitions: units,
      prefixes,
    })
  } catch (error) {
    issue('INVALID_UNIT_ENVIRONMENT', '/definitions', errorMessage(error))
    return { issues }
  }
  /**
   * Resolve a legacy unit label, giving an exact ID precedence over symbols.
   * @param label - Legacy unit ID or symbol.
   * @returns A single-factor expression for the resolved unit.
   * @throws Error if the label is unknown or ambiguous.
   */
  const resolveUnit = (label: string): UnitExpression => {
    const matches = units.filter(unit => unit.id === label || unit.symbol === label)
    const exact = units.find(unit => unit.id === label)
    const resolved = exact ?? (matches.length === 1 ? matches[0] : undefined)
    if (!resolved) throw new Error(`Unknown or ambiguous unit: ${label}`)
    return [{ baseUnitId: resolved.id, exponent: 1 }]
  }
  for (const category of Object.values(registry.categories)) {
    try {
      unitSystem.expression(resolveUnit(category.base_unit))
    } catch (error) {
      issue(
        'INVALID_CATEGORY_UNIT',
        '/definitions/categories',
        `${category.id}: ${errorMessage(error)}`,
      )
    }
  }
  const declaredResources = new Set<string>()
  definitions.resources.forEach((resource, index) => {
    const path = `/definitions/resources/${index}`
    if (declaredResources.has(resource.id))
      issue('DUPLICATE_DEFINITION', path, `Duplicate resource: ${resource.id}`)
    declaredResources.add(resource.id)
    const { category } = parseResourceId(resource.id)
    if (!Object.hasOwn(registry.categories, category))
      issue('UNKNOWN_CATEGORY', path, `Unknown category: ${category}`)
    const entry = {
      fullId: resource.id,
      ...(resource.name === undefined ? {} : { displayName: resource.name }),
    }
    const existing = registry.entries[resource.id]
    if (
      existing &&
      existing.displayName !== undefined &&
      resource.name !== undefined &&
      existing.displayName !== resource.name
    )
      issue(
        'DEFINITION_CONFLICT',
        path,
        `Resource name conflicts with available identity: ${resource.id}`,
      )
    else registry.entries[resource.id] = { ...existing, ...entry }
    if (resource.unit) {
      try {
        unitSystem.expression(resolveUnit(resource.unit))
        const existingUnit = registry.overrides[resource.id]?.unit_override
        if (
          existingUnit &&
          documentKey(resolveUnit(existingUnit)) !== documentKey(resolveUnit(resource.unit))
        )
          issue(
            'DEFINITION_CONFLICT',
            `${path}/unit`,
            `Resource unit conflicts with available identity: ${resource.id}`,
          )
        else registry.overrides[resource.id] = { unit_override: resource.unit }
      } catch (error) {
        issue('INVALID_RESOURCE_UNIT', `${path}/unit`, errorMessage(error))
      }
    }
  })
  if (issues.length) return { issues }
  return { environment: { registry, unitSystem, resolveUnit }, issues }
}
