import type { RecipeNodeData } from '@/common/types/recipe'
import type { GlobalResourceTableState } from '@/common/types/registry'
import type { UnitSnapshot } from '@/common/types/units'
import { validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import {
  readPackageDocument,
  validateRecipeDeclarations,
  RECIPE_PACKAGE_LIMITS,
} from './recipePackage/document'
import { resolvePackageEnvironment, validatePackageDependencies } from './recipePackage/environment'
import { errorMessage } from '@/common/utils/errorMessage'
import { importIssue } from './recipePackage/issues'
import { buildPackageTemplates } from './recipePackage/templates'

export { RECIPE_PACKAGE_LIMITS } from './recipePackage/document'

/** Definitions required to reproduce library recipes independently of a canvas. */
export type RecipeLibraryRegistry = Pick<
  GlobalResourceTableState,
  'categories' | 'overrides' | 'entries'
>
/** A localized validation location; absent recipeKey means the entire package is blocked. */
export interface RecipeImportIssue {
  code: string
  severity: 'error'
  recipeKey?: string
  path: string
  message: string
  suggestion?: string
}
/** Validated, deterministic template; canvas instantiation gives its ports independent identities. */
export interface ParsedLibraryRecipe {
  id: string
  name?: string
  tags: string[]
  recipe: RecipeNodeData
}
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
/** Explicit dependency environment; omission uses the schema's bundled defaults. */
export interface RecipePackageContext {
  environment?: UnitSnapshot
  registry?: RecipeLibraryRegistry
  dependencies?: Record<string, string>
  limits?: Partial<Record<keyof typeof RECIPE_PACKAGE_LIMITS, number>>
}
/** Parsed templates and all errors, including excluded invalid entries. */
export interface RecipePackageResult {
  package?: ParsedRecipePackage
  issues: RecipeImportIssue[]
}

/** Read a UTF-8 JSON package without writing application state.
 * @param text - JSON text retained by the caller for correction or retry.
 * @param context - Explicit available definitions, dependencies and resource limits.
 * @returns Valid entries and located errors; package-level errors prevent commitment.
 */
export function parseRecipePackage(
  text: string,
  context: RecipePackageContext = {},
): RecipePackageResult {
  try {
    if (context.registry) validateResourceRegistryIdentity(context.registry)
  } catch (error) {
    return { issues: [importIssue('INVALID_CONTEXT', '/registry', errorMessage(error))] }
  }

  const document = readPackageDocument(text, context.limits)
  const { input, limits } = document
  if (!input) return { issues: document.issues }
  const packageIssues = document.issues.concat(
    validatePackageDependencies(input.dependencies, context.dependencies),
    validateRecipeDeclarations(input.recipes, limits),
  )
  if (packageIssues.length) return { issues: packageIssues }

  const resolved = resolvePackageEnvironment(input.definitions, context)
  if (!resolved.environment) return { issues: resolved.issues }

  const templates = buildPackageTemplates(input, resolved.environment)
  return {
    package: {
      format: input.format,
      schema_version: input.schema_version,
      source: input.source,
      dependencies: input.dependencies,
      recipes: templates.recipes,
      environment: structuredClone(resolved.environment.unitSystem.snapshot),
      registry: templates.registry,
    },
    issues: templates.issues,
  }
}

/** Instantiate a template with repeatable identities local to the new canvas node.
 * @param entry - Validated library recipe, kept unchanged.
 * @param nodeId - New canvas node identity.
 * @returns Independent editable recipe with newly scoped ports and modifiers.
 */
export function instantiateLibraryRecipe(
  entry: ParsedLibraryRecipe,
  nodeId: string,
): RecipeNodeData {
  if (!nodeId.trim()) throw new Error('A new node identity is required')
  const recipe = structuredClone(entry.recipe)
  for (const group of [
    'base_inputs',
    'base_outputs',
    'base_utility_inputs',
    'base_utility_outputs',
  ] as const) {
    recipe[group] = recipe[group]?.map(port => ({
      ...port,
      portId: JSON.stringify(['node-port', nodeId, port.portId]),
    }))
  }
  recipe.inputs = recipe.base_inputs ?? []
  recipe.outputs = recipe.base_outputs ?? []
  recipe.active_modifiers = recipe.active_modifiers?.map(modifier => ({
    ...modifier,
    instance_id: JSON.stringify(['node-modifier', nodeId, modifier.instance_id]),
  }))
  return ensureRecipeDataShape(recipe)
}
