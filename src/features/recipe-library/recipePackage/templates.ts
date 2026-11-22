import type { z } from 'zod'
import type { Resource } from '@/common/types/resource'
import { parseResourceId } from '@/common/utils/resourceId'
import { getRecipeTypeDefinition } from '@/data/recipeTypes'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import type {
  ParsedLibraryRecipe,
  RecipeImportIssue,
  RecipeLibraryRegistry,
} from '../recipePackage'
import { recipeSchema, type PackageInput } from './document'
import type { PackageEnvironment } from './environment'
import { errorMessage } from '@/common/utils/errorMessage'
import { importIssue, issuePointer } from './issues'

/** Recipe fields after strict schema validation, before type and unit resolution. */
type RecipeInput = z.infer<typeof recipeSchema>

/** Resolve one port direction without changing the registry or recipe declaration.
 * @param entry - Structurally valid recipe, including its cycle duration.
 * @param direction - Port direction whose keys must be unique.
 * @param path - Recipe location within the source package.
 * @param recipeKey - Stable source identity used for entry exclusion.
 * @param environment - Resolved package definitions and unit lookup.
 * @returns Valid ports and all direction-local diagnostics.
 */
function resolveRecipePorts(
  entry: RecipeInput,
  direction: 'inputs' | 'outputs',
  path: string,
  recipeKey: string,
  environment: PackageEnvironment,
): { ports: Resource[]; issues: RecipeImportIssue[] } {
  const { registry, unitSystem, resolveUnit } = environment
  const issues: RecipeImportIssue[] = []
  const ports = entry[direction]
  const keys = new Set<string>()
  const resolved = ports.flatMap((port, portIndex): Resource[] => {
    const portPath = `${path}/${direction}/${portIndex}`
    const repeated = ports.filter(other => other.resource === port.resource).length > 1
    if (repeated && !port.key) {
      issues.push(
        importIssue(
          'PORT_KEY_REQUIRED',
          `${portPath}/key`,
          'Repeated resources in one direction require explicit keys',
          recipeKey,
        ),
      )
      return []
    }
    const key = port.key ?? port.resource
    if (keys.has(key)) {
      issues.push(
        importIssue(
          'DUPLICATE_PORT_KEY',
          `${portPath}/key`,
          `Duplicate port key: ${key}`,
          recipeKey,
        ),
      )
      return []
    }
    keys.add(key)
    const { category, id } = parseResourceId(port.resource)
    const definition = Object.hasOwn(registry.categories, category)
      ? registry.categories[category]
      : undefined
    if (!definition) {
      issues.push(
        importIssue(
          'UNKNOWN_CATEGORY',
          `${portPath}/resource`,
          `Unknown category: ${category}`,
          recipeKey,
        ),
      )
      return []
    }
    try {
      const expected = resolveUnit(
        registry.overrides[port.resource]?.unit_override ?? definition.base_unit,
      )
      const unit = port.unit ?? expected
      if (port.time_base && unitSystem.isNativeRate(unit))
        throw new Error('A native rate unit already declares time; omit time_base')
      const time_base = unitSystem.isNativeRate(unit)
        ? 'rate_per_sec'
        : (port.time_base ?? 'per_cycle')
      unitSystem
        .rateQuantity(port.amount, unit, time_base, entry.duration_seconds)
        .to(unitSystem.rateQuantity(1, expected, 'per_cycle', entry.duration_seconds).unit)
      return [
        {
          category,
          id,
          amount: port.amount,
          unit,
          time_base,
          scaling: 'per_cycle',
          portId: JSON.stringify(['recipe-port', direction, key]),
        },
      ]
    } catch (error) {
      issues.push(
        importIssue('INVALID_PORT_UNIT', `${portPath}/unit`, errorMessage(error), recipeKey),
      )
      return []
    }
  })
  return { ports: resolved, issues }
}

/** Build deterministic templates while keeping each recipe's failures local.
 * @param input - Structurally valid package with bounded declarations.
 * @param environment - Validated package environment, kept unchanged.
 * @returns Valid templates, ordered entry diagnostics and inferred resource declarations.
 */
export function buildPackageTemplates(
  input: PackageInput,
  environment: PackageEnvironment,
): {
  recipes: ParsedLibraryRecipe[]
  registry: RecipeLibraryRegistry
  issues: RecipeImportIssue[]
} {
  const registry = structuredClone(environment.registry)
  const { unitSystem } = environment
  const recipes: ParsedLibraryRecipe[] = []
  const issues: RecipeImportIssue[] = []
  input.recipes.forEach((rawRecipe, index) => {
    const path = `/recipes/${index}`
    const rawId =
      rawRecipe &&
      typeof rawRecipe === 'object' &&
      'id' in rawRecipe &&
      typeof rawRecipe.id === 'string'
        ? rawRecipe.id
        : String(index)
    const recipeKey = JSON.stringify([input.source.id, rawId])
    const parsed = recipeSchema.safeParse(rawRecipe)
    if (!parsed.success) {
      parsed.error.issues.forEach(error =>
        issues.push(
          importIssue('INVALID_RECIPE', path + issuePointer(error.path), error.message, recipeKey),
        ),
      )
      return
    }
    const entry = parsed.data
    const before = issues.length
    let parameters: Record<string, unknown> = {}
    try {
      parameters = getRecipeTypeDefinition(entry.recipeType.id).parseParameters(
        entry.recipeType.parameters,
      )
    } catch (error) {
      issues.push(
        importIssue('INVALID_RECIPE_TYPE', `${path}/recipeType`, errorMessage(error), recipeKey),
      )
    }
    const inputs = resolveRecipePorts(entry, 'inputs', path, recipeKey, environment)
    const outputs = resolveRecipePorts(entry, 'outputs', path, recipeKey, environment)
    for (const issue of inputs.issues.concat(outputs.issues)) issues.push(issue)
    // Successful ports still declare resources when a sibling port or recipe type is invalid.
    for (const port of [...inputs.ports, ...outputs.ports]) {
      const fullId = `${port.category}:${port.id}`
      registry.entries[fullId] ??= { fullId }
    }
    if (before !== issues.length) return
    try {
      const recipe = ensureRecipeDataShape({
        recipe_id: entry.id,
        machine_name: entry.name ?? entry.id,
        system: 'custom',
        recipe_type_id: entry.recipeType.id,
        recipe_type_parameters: parameters,
        duration_seconds: entry.duration_seconds,
        inputs: inputs.ports,
        outputs: outputs.ports,
        metadata: {},
      })
      runModifierPipeline(recipe, unitSystem.snapshot)
      recipes.push({ id: entry.id, name: entry.name, tags: entry.tags, recipe })
    } catch (error) {
      issues.push(importIssue('INVALID_RECIPE', path, errorMessage(error), recipeKey))
    }
  })
  return { recipes, registry, issues }
}
