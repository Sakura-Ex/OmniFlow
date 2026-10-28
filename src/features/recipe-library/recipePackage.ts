import { ResourceCategorySchema } from '@/common/schemas/resource.schema'
import { validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import { z } from 'zod'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import type { GlobalResourceTableState } from '@/common/types/registry'
import type { UnitExpression, UnitSnapshot } from '@/common/types/units'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { parseResourceId } from '@/common/utils/resourceId'
import { getRecipeTypeDefinition } from '@/data/recipeTypes'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { DEFAULT_RESOURCE_CATEGORIES, DEFAULT_OVERRIDES } from '@/features/resource-registry/registry.defaults'

/** Definitions required to reproduce library recipes independently of a canvas. */
export type RecipeLibraryRegistry = Pick<GlobalResourceTableState, 'categories' | 'overrides' | 'entries'>
/** A localized validation location; absent recipeKey means the entire package is blocked. */
export interface RecipeImportIssue { code: string; severity: 'error'; recipeKey?: string; path: string; message: string; suggestion?: string }
/** Validated, deterministic template; canvas instantiation gives its ports independent identities. */
export interface ParsedLibraryRecipe { id: string; name?: string; tags: string[]; recipe: RecipeNodeData }
/** Resolved package kept with its frozen environment and resource declarations. */
export interface ParsedRecipePackage {
  format: 'omniflow.recipe-library'
  schema_version: 1
  source: { id: string; version?: string; name?: string }
  dependencies: { id: string; version: string }[]
  recipes: ParsedLibraryRecipe[]
  environment: UnitSnapshot
  registry: RecipeLibraryRegistry
}
/** Shared parser limits, bounded before expensive recipe expansion. */
export const RECIPE_PACKAGE_LIMITS = { bytes: 5 * 1024 * 1024, recipes: 2000, portsPerRecipe: 256, totalPorts: 50000, definitions: 10000 } as const
/** Explicit dependency environment; omission uses the schema's bundled defaults. */
export interface RecipePackageContext {
  environment?: UnitSnapshot
  registry?: RecipeLibraryRegistry
  dependencies?: Record<string, string>
  limits?: Partial<Record<keyof typeof RECIPE_PACKAGE_LIMITS, number>>
}
/** Parsed templates and all errors, including excluded invalid entries. */
export interface RecipePackageResult { package?: ParsedRecipePackage; issues: RecipeImportIssue[] }

const identity = z.string().min(1).max(512).refine(value => value.trim() === value, 'Identity must not have surrounding whitespace')
const fullResource = identity.refine(value => /^[^:\s]+:[^\s].*$/.test(value), 'Use a full category:resource identity')
const unitExpression = z.array(z.object({ baseUnitId: identity, prefixId: identity.optional(), exponent: z.number().int().safe() }).strict()).min(1)
const timeBase = z.enum(['per_cycle', 'rate_per_tick', 'rate_per_sec'])
const unitDefinition = z.object({ id: identity, symbol: z.string(), scale: z.number().finite().positive().optional(), offset: z.number().finite().optional(), nativeRate: z.boolean().optional(), derived: unitExpression.optional() }).strict()
const prefixDefinition = z.object({ id: identity, symbol: z.string(), scale: z.number().finite().positive() }).strict()
const categoryDefinition = z.object({ id: identity.and(ResourceCategorySchema), displayName: z.string(), base_unit: identity, themeColor: z.string(), preferred_time_base: timeBase }).strict()
const definitionsSchema = z.object({
  units: z.array(unitDefinition).default([]), prefixes: z.array(prefixDefinition).default([]),
  categories: z.array(categoryDefinition).default([]),
  resources: z.array(z.object({ id: fullResource, name: z.string().optional(), unit: identity.optional() }).strict()).default([]),
  ticksPerSecond: z.number().finite().positive().optional(), recipeTypes: z.array(z.unknown()).default([]),
}).strict()
const packageSchema = z.object({
  format: z.literal('omniflow.recipe-library'), schema_version: z.literal(1),
  source: z.object({ id: identity, version: identity.optional(), name: z.string().optional() }).strict(),
  dependencies: z.array(z.object({ id: identity, version: identity }).strict()).default([]),
  definitions: definitionsSchema.prefault({}), recipes: z.array(z.unknown()).min(1),
}).strict()
const portSchema = z.object({ resource: fullResource, amount: z.number().finite().positive(), key: identity.optional(), unit: unitExpression.optional(), time_base: timeBase.optional() }).strict()
const recipeSchema = z.object({
  id: identity, name: z.string().optional(), tags: z.array(z.string()).default([]),
  recipeType: z.object({ id: identity, parameters: z.record(z.string(), z.unknown()).default({}) }).strict(),
  duration_seconds: z.number().finite().positive(), inputs: z.array(portSchema), outputs: z.array(portSchema).min(1),
}).strict()

const pointer = (path: PropertyKey[]) => path.length ? '/' + path.map(part => String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('/') : ''
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Read a UTF-8 JSON package without writing application state.
 * @param text - JSON text retained by the caller for correction or retry.
 * @param context - Explicit available definitions, dependencies and resource limits.
 * @returns Valid entries and located errors; package-level errors prevent commitment.
 */
export function parseRecipePackage(text: string, context: RecipePackageContext = {}): RecipePackageResult {
  const issues: RecipeImportIssue[] = []
  const issue = (code: string, path: string, detail: string, recipeKey?: string) => issues.push({ code, path, message: detail, severity: 'error', ...(recipeKey ? { recipeKey } : {}) })
  try { if (context.registry) validateResourceRegistryIdentity(context.registry) } catch (error) { issue('INVALID_CONTEXT', '/registry', message(error)); return { issues } }
  const limits = { ...RECIPE_PACKAGE_LIMITS, ...context.limits }
  if (Object.values(limits).some(value => !Number.isSafeInteger(value) || value <= 0)) { issue('INVALID_LIMITS', '', 'Import limits must be positive integers'); return { issues } }
  if (new TextEncoder().encode(text).byteLength > limits.bytes) { issue('LIMIT_EXCEEDED', '', `Package exceeds ${limits.bytes} UTF-8 bytes`); return { issues } }
  let raw: unknown
  try { raw = JSON.parse(text) } catch (error) { issue('INVALID_JSON', '', message(error)); return { issues } }
  const structural = packageSchema.safeParse(raw)
  if (!structural.success) {
    for (const error of structural.error.issues) issue('INVALID_PACKAGE', pointer(error.path), error.message)
    return { issues }
  }
  const input = structural.data
  if (input.recipes.length > limits.recipes) issue('LIMIT_EXCEEDED', '/recipes', `Package exceeds ${limits.recipes} recipes`)
  const allDefinitions = [...input.definitions.units, ...input.definitions.prefixes, ...input.definitions.categories, ...input.definitions.resources, ...input.definitions.recipeTypes]
  if (allDefinitions.length > limits.definitions) issue('LIMIT_EXCEEDED', '/definitions', `Package exceeds ${limits.definitions} definitions`)
  if (input.definitions.recipeTypes.length) issue('UNSUPPORTED_RECIPE_TYPES', '/definitions/recipeTypes', 'Custom executable recipe types are not supported; use a registered recipe type')
  const seenDependencies = new Set<string>()
  input.dependencies.forEach((dependency, index) => {
    if (seenDependencies.has(dependency.id)) issue('DUPLICATE_DEPENDENCY', `/dependencies/${index}/id`, `Duplicate dependency: ${dependency.id}`)
    seenDependencies.add(dependency.id)
    if (!Object.hasOwn(context.dependencies ?? {}, dependency.id) || context.dependencies![dependency.id] !== dependency.version) issue('MISSING_DEPENDENCY', `/dependencies/${index}`, `Missing dependency ${dependency.id} at revision ${dependency.version}`)
  })
  let totalPorts = 0
  const declaredRecipeIds = new Set<string>()
  input.recipes.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    const value = entry as Record<string, unknown>
    if (typeof value.id === 'string') {
      if (declaredRecipeIds.has(value.id)) issue('DUPLICATE_RECIPE', `/recipes/${index}/id`, `Duplicate source recipe identity: ${value.id}`)
      declaredRecipeIds.add(value.id)
    }
    const count = (Array.isArray(value.inputs) ? value.inputs.length : 0) + (Array.isArray(value.outputs) ? value.outputs.length : 0)
    totalPorts += count
    if (count > limits.portsPerRecipe) issue('LIMIT_EXCEEDED', `/recipes/${index}`, `Recipe exceeds ${limits.portsPerRecipe} ports`)
  })
  if (totalPorts > limits.totalPorts) issue('LIMIT_EXCEEDED', '/recipes', `Package exceeds ${limits.totalPorts} total ports`)
  if (issues.length) return { issues }

  const registry: RecipeLibraryRegistry = structuredClone(context.registry ?? { categories: Object.fromEntries(DEFAULT_RESOURCE_CATEGORIES.map(category => [category.id, category])), overrides: DEFAULT_OVERRIDES, entries: {} })
  const baseEnvironment = structuredClone(context.environment ?? DEFAULT_UNIT_SNAPSHOT)
  const mergeDefinitions = <T extends { id: string }>(base: readonly T[], additions: T[], path: string): T[] => {
    const merged = new Map(base.map(item => [item.id, item])), declared = new Set<string>()
    additions.forEach((item, index) => {
      if (declared.has(item.id)) issue('DUPLICATE_DEFINITION', `${path}/${index}/id`, `Duplicate definition: ${item.id}`)
      declared.add(item.id)
      if (merged.has(item.id) && canonical(merged.get(item.id)) !== canonical(item)) issue('DEFINITION_CONFLICT', `${path}/${index}`, `Definition conflicts with available identity: ${item.id}`)
      else merged.set(item.id, item)
    })
    return [...merged.values()]
  }
  const units = mergeDefinitions(baseEnvironment.definitions, input.definitions.units, '/definitions/units')
  const prefixes = mergeDefinitions(baseEnvironment.prefixes, input.definitions.prefixes, '/definitions/prefixes')
  registry.categories = Object.fromEntries(mergeDefinitions(Object.values(registry.categories), input.definitions.categories, '/definitions/categories').map(category => [category.id, category]))
  let unitSystem: UnitSystem
  try { unitSystem = new UnitSystem({ ticksPerSecond: input.definitions.ticksPerSecond ?? baseEnvironment.ticksPerSecond, definitions: units, prefixes }) }
  catch (error) { issue('INVALID_UNIT_ENVIRONMENT', '/definitions', message(error)); return { issues } }
  const resolveUnit = (label: string): UnitExpression => {
    const matches = units.filter(unit => unit.id === label || unit.symbol === label)
    const exact = units.find(unit => unit.id === label)
    if (!exact && matches.length !== 1) throw new Error(`Unknown or ambiguous unit: ${label}`)
    return [{ baseUnitId: (exact ?? matches[0]).id, exponent: 1 }]
  }
  for (const category of Object.values(registry.categories)) {
    try { unitSystem.expression(resolveUnit(category.base_unit)) }
    catch (error) { issue('INVALID_CATEGORY_UNIT', '/definitions/categories', `${category.id}: ${message(error)}`) }
  }
  const declaredResources = new Set<string>()
  input.definitions.resources.forEach((resource, index) => {
    const path = `/definitions/resources/${index}`
    if (declaredResources.has(resource.id)) issue('DUPLICATE_DEFINITION', path, `Duplicate resource: ${resource.id}`)
    declaredResources.add(resource.id)
    const { category } = parseResourceId(resource.id)
    if (!Object.hasOwn(registry.categories, category)) issue('UNKNOWN_CATEGORY', path, `Unknown category: ${category}`)
    const entry = { fullId: resource.id, ...(resource.name === undefined ? {} : { displayName: resource.name }) }
    const existing = registry.entries[resource.id]
    if (existing && existing.displayName !== undefined && resource.name !== undefined && existing.displayName !== resource.name) issue('DEFINITION_CONFLICT', path, `Resource name conflicts with available identity: ${resource.id}`)
    else registry.entries[resource.id] = { ...existing, ...entry }
    if (resource.unit) {
      try {
        unitSystem.expression(resolveUnit(resource.unit))
        const existingUnit = registry.overrides[resource.id]?.unit_override
        if (existingUnit && canonical(resolveUnit(existingUnit)) !== canonical(resolveUnit(resource.unit))) issue('DEFINITION_CONFLICT', `${path}/unit`, `Resource unit conflicts with available identity: ${resource.id}`)
        else registry.overrides[resource.id] = { unit_override: resource.unit }
      } catch (error) { issue('INVALID_RESOURCE_UNIT', `${path}/unit`, message(error)) }
    }
  })
  if (issues.length) return { issues }

  const recipes: ParsedLibraryRecipe[] = []
  input.recipes.forEach((rawRecipe, index) => {
    const path = `/recipes/${index}`
    const rawId = rawRecipe && typeof rawRecipe === 'object' && 'id' in rawRecipe && typeof rawRecipe.id === 'string' ? rawRecipe.id : String(index)
    const recipeKey = JSON.stringify([input.source.id, rawId])
    const parsed = recipeSchema.safeParse(rawRecipe)
    if (!parsed.success) { parsed.error.issues.forEach(error => issue('INVALID_RECIPE', path + pointer(error.path), error.message, recipeKey)); return }
    const entry = parsed.data
    const before = issues.length
    let parameters: Record<string, unknown> = {}
    try { parameters = getRecipeTypeDefinition(entry.recipeType.id).parseParameters(entry.recipeType.parameters) }
    catch (error) { issue('INVALID_RECIPE_TYPE', `${path}/recipeType`, message(error), recipeKey) }
    const resolvePorts = (direction: 'inputs' | 'outputs'): Resource[] => {
      const ports = entry[direction], keys = new Set<string>()
      return ports.flatMap((port, portIndex) => {
        const portPath = `${path}/${direction}/${portIndex}`
        const repeated = ports.filter(other => other.resource === port.resource).length > 1
        if (repeated && !port.key) { issue('PORT_KEY_REQUIRED', `${portPath}/key`, 'Repeated resources in one direction require explicit keys', recipeKey); return [] }
        const key = port.key ?? port.resource
        if (keys.has(key)) { issue('DUPLICATE_PORT_KEY', `${portPath}/key`, `Duplicate port key: ${key}`, recipeKey); return [] }
        keys.add(key)
        const { category, id } = parseResourceId(port.resource)
        if (!Object.hasOwn(registry.categories, category)) { issue('UNKNOWN_CATEGORY', `${portPath}/resource`, `Unknown category: ${category}`, recipeKey); return [] }
        try {
          const expected = resolveUnit(registry.overrides[port.resource]?.unit_override ?? registry.categories[category].base_unit)
          const unit = port.unit ?? expected
          if (port.time_base && unitSystem.isNativeRate(unit)) throw new Error('A native rate unit already declares time; omit time_base')
          const time_base = unitSystem.isNativeRate(unit) ? 'rate_per_sec' : port.time_base ?? 'per_cycle'
          unitSystem.rateQuantity(port.amount, unit, time_base, entry.duration_seconds).to(unitSystem.rateQuantity(1, expected, 'per_cycle', entry.duration_seconds).unit)
          registry.entries[port.resource] ??= { fullId: port.resource }
          return [{ category, id, amount: port.amount, unit, time_base, scaling: 'per_cycle', portId: JSON.stringify(['recipe-port', direction, key]) } as Resource]
        } catch (error) { issue('INVALID_PORT_UNIT', `${portPath}/unit`, message(error), recipeKey); return [] }
      })
    }
    const inputs = resolvePorts('inputs'), outputs = resolvePorts('outputs')
    if (before !== issues.length) return
    try {
      const recipe = ensureRecipeDataShape({ recipe_id: entry.id, machine_name: entry.name ?? entry.id, system: 'custom', recipe_type_id: entry.recipeType.id, recipe_type_parameters: parameters, duration_seconds: entry.duration_seconds, inputs, outputs, metadata: {} })
      runModifierPipeline(recipe, unitSystem.snapshot)
      recipes.push({ id: entry.id, name: entry.name, tags: entry.tags, recipe })
    } catch (error) { issue('INVALID_RECIPE', path, message(error), recipeKey) }
  })
  return { package: { format: input.format, schema_version: input.schema_version, source: input.source, dependencies: input.dependencies, recipes, environment: structuredClone(unitSystem.snapshot), registry }, issues }
}

/** Instantiate a template with repeatable identities local to the new canvas node.
 * @param entry - Validated library recipe, kept unchanged.
 * @param nodeId - New canvas node identity.
 * @returns Independent editable recipe with newly scoped ports and modifiers.
 */
export function instantiateLibraryRecipe(entry: ParsedLibraryRecipe, nodeId: string): RecipeNodeData {
  if (!nodeId.trim()) throw new Error('A new node identity is required')
  const recipe = structuredClone(entry.recipe)
  for (const group of ['base_inputs', 'base_outputs', 'base_utility_inputs', 'base_utility_outputs'] as const) {
    recipe[group] = recipe[group]?.map(port => ({ ...port, portId: JSON.stringify(['node-port', nodeId, port.portId]) }))
  }
  recipe.inputs = recipe.base_inputs ?? []
  recipe.outputs = recipe.base_outputs ?? []
  recipe.active_modifiers = recipe.active_modifiers?.map(modifier => ({ ...modifier, instance_id: JSON.stringify(['node-modifier', nodeId, modifier.instance_id]) }))
  return ensureRecipeDataShape(recipe)
}
