import { z } from 'zod'
import { ResourceCategorySchema } from '@/common/schemas/resource.schema'
import type { RecipeImportIssue, RecipePackageContext } from '../recipePackage'
import { errorMessage } from '@/common/utils/errorMessage'
import { importIssue, issuePointer } from './issues'

/** Shared parser limits, bounded before expensive recipe expansion. */
export const RECIPE_PACKAGE_LIMITS = {
  bytes: 5 * 1024 * 1024,
  recipes: 2000,
  portsPerRecipe: 256,
  totalPorts: 50000,
  definitions: 10000,
} as const

const identity = z
  .string()
  .min(1)
  .max(512)
  .refine(value => value.trim() === value, 'Identity must not have surrounding whitespace')
const fullResource = identity.refine(
  value => /^[^:\s]+:[^\s].*$/.test(value),
  'Use a full category:resource identity',
)
const unitExpression = z
  .array(
    z
      .object({
        baseUnitId: identity,
        prefixId: identity.optional(),
        exponent: z.number().int(),
      })
      .strict(),
  )
  .min(1)
const timeBase = z.enum(['per_cycle', 'rate_per_tick', 'rate_per_sec'])
const unitDefinition = z
  .object({
    id: identity,
    symbol: z.string(),
    scale: z.number().positive().optional(),
    offset: z.number().optional(),
    nativeRate: z.boolean().optional(),
    derived: unitExpression.optional(),
  })
  .strict()
const prefixDefinition = z
  .object({ id: identity, symbol: z.string(), scale: z.number().positive() })
  .strict()
const categoryDefinition = z
  .object({
    id: identity.and(ResourceCategorySchema),
    displayName: z.string(),
    base_unit: identity,
    themeColor: z.string(),
    preferred_time_base: timeBase,
  })
  .strict()
const definitionsSchema = z
  .object({
    units: z.array(unitDefinition).default([]),
    prefixes: z.array(prefixDefinition).default([]),
    categories: z.array(categoryDefinition).default([]),
    resources: z
      .array(
        z
          .object({ id: fullResource, name: z.string().optional(), unit: identity.optional() })
          .strict(),
      )
      .default([]),
    ticksPerSecond: z.number().positive().optional(),
    recipeTypes: z.array(z.unknown()).default([]),
  })
  .strict()
const packageSchema = z
  .object({
    format: z.literal('omniflow.recipe-library'),
    schema_version: z.literal(1),
    source: z
      .object({ id: identity, version: identity.optional(), name: z.string().optional() })
      .strict(),
    dependencies: z.array(z.object({ id: identity, version: identity }).strict()).default([]),
    definitions: definitionsSchema.prefault({}),
    recipes: z.array(z.unknown()).min(1),
  })
  .strict()
const portSchema = z
  .object({
    resource: fullResource,
    amount: z.number().positive(),
    key: identity.optional(),
    unit: unitExpression.optional(),
    time_base: timeBase.optional(),
  })
  .strict()
export const recipeSchema = z
  .object({
    id: identity,
    name: z.string().optional(),
    tags: z.array(z.string()).default([]),
    recipeType: z
      .object({ id: identity, parameters: z.record(z.string(), z.unknown()).default({}) })
      .strict(),
    duration_seconds: z.number().positive(),
    inputs: z.array(portSchema),
    outputs: z.array(portSchema).min(1),
  })
  .strict()

/** Structurally valid package; recipes remain unknown until their own validation stage. */
export type PackageInput = z.infer<typeof packageSchema>
/** Effective bounds used before recipe expansion. */
type PackageLimits = Record<keyof typeof RECIPE_PACKAGE_LIMITS, number>

/** Decode and check the external envelope; declaration issues still allow remaining preflight checks.
 * @param text - Untrusted UTF-8 JSON text.
 * @param overrides - Caller-supplied import bounds.
 * @returns Validated envelope, effective limits and ordered diagnostics.
 */
export function readPackageDocument(
  text: string,
  overrides: RecipePackageContext['limits'],
): { input?: PackageInput; limits: PackageLimits; issues: RecipeImportIssue[] } {
  const issues: RecipeImportIssue[] = []
  /**
   * Record an issue found while checking package limits.
   * @param code - Stable issue code.
   * @param path - Location in the package.
   * @param detail - Human-readable explanation.
   * @param recipeKey - ID of the affected recipe, when known.
   * @returns The updated number of issues.
   */
  const issue = (code: string, path: string, detail: string, recipeKey?: string) =>
    issues.push(importIssue(code, path, detail, recipeKey))
  const limits = { ...RECIPE_PACKAGE_LIMITS, ...overrides }
  if (Object.values(limits).some(value => !Number.isSafeInteger(value) || value <= 0)) {
    issue('INVALID_LIMITS', '', 'Import limits must be positive integers')
    return { issues, limits }
  }
  if (new TextEncoder().encode(text).byteLength > limits.bytes) {
    issue('LIMIT_EXCEEDED', '', `Package exceeds ${limits.bytes} UTF-8 bytes`)
    return { issues, limits }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    issue('INVALID_JSON', '', errorMessage(error))
    return { issues, limits }
  }
  const structural = packageSchema.safeParse(raw)
  if (!structural.success) {
    for (const error of structural.error.issues)
      issue('INVALID_PACKAGE', issuePointer(error.path), error.message)
    return { issues, limits }
  }
  const input = structural.data
  if (input.recipes.length > limits.recipes)
    issue('LIMIT_EXCEEDED', '/recipes', `Package exceeds ${limits.recipes} recipes`)
  const allDefinitions = [
    ...input.definitions.units,
    ...input.definitions.prefixes,
    ...input.definitions.categories,
    ...input.definitions.resources,
    ...input.definitions.recipeTypes,
  ]
  if (allDefinitions.length > limits.definitions)
    issue('LIMIT_EXCEEDED', '/definitions', `Package exceeds ${limits.definitions} definitions`)
  if (input.definitions.recipeTypes.length)
    issue(
      'UNSUPPORTED_RECIPE_TYPES',
      '/definitions/recipeTypes',
      'Custom executable recipe types are not supported; use a registered recipe type',
    )
  return { input, limits, issues }
}

/** Bound raw port declarations and reject duplicate recipe identities before expansion.
 * @param entries - Raw recipes from a structurally valid package.
 * @param limits - Validated import bounds.
 * @returns Package-level diagnostics in declaration order.
 */
export function validateRecipeDeclarations(
  entries: unknown[],
  limits: PackageLimits,
): RecipeImportIssue[] {
  const issues: RecipeImportIssue[] = []
  /**
   * Record a package issue found while inspecting recipe entries.
   * @param code - Stable issue code.
   * @param path - Location in the package.
   * @param detail - Human-readable explanation.
   * @param recipeKey - ID of the affected recipe, when known.
   * @returns The updated number of issues.
   */
  const issue = (code: string, path: string, detail: string, recipeKey?: string) =>
    issues.push(importIssue(code, path, detail, recipeKey))
  let totalPorts = 0
  const declaredRecipeIds = new Set<string>()
  entries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    const value = entry as Record<string, unknown>
    if (typeof value.id === 'string') {
      if (declaredRecipeIds.has(value.id))
        issue(
          'DUPLICATE_RECIPE',
          `/recipes/${index}/id`,
          `Duplicate source recipe identity: ${value.id}`,
        )
      declaredRecipeIds.add(value.id)
    }
    const count =
      (Array.isArray(value.inputs) ? value.inputs.length : 0) +
      (Array.isArray(value.outputs) ? value.outputs.length : 0)
    totalPorts += count
    if (count > limits.portsPerRecipe)
      issue('LIMIT_EXCEEDED', `/recipes/${index}`, `Recipe exceeds ${limits.portsPerRecipe} ports`)
  })
  if (totalPorts > limits.totalPorts)
    issue('LIMIT_EXCEEDED', '/recipes', `Package exceeds ${limits.totalPorts} total ports`)
  return issues
}
