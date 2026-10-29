import type { RecipeImportIssue } from '../recipePackage'

/** Preserve the public diagnostic shape at each package or recipe boundary.
 * @param code - Existing import error code.
 * @param path - JSON pointer within the package.
 * @param message - Original validation message.
 * @param recipeKey - Source identity for an entry-local failure.
 * @returns Located error with the public severity and optional identity.
 */
export const importIssue = (code: string, path: string, message: string, recipeKey?: string): RecipeImportIssue => ({
  code, path, message, severity: 'error', ...(recipeKey ? { recipeKey } : {}),
})

/** Encode schema locations as JSON pointers, including escaped field names.
 * @param path - Schema-provided field and array locations.
 * @returns Escaped pointer, or the empty package-root pointer.
 */
export const issuePointer = (path: PropertyKey[]): string => path.length
  ? '/' + path.map(part => String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('/')
  : ''

/** Retain the original message from schema, unit and recipe-type failures.
 * @param error - Value thrown by the underlying validator.
 * @returns Unmodified error message or string representation.
 */
export const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error)
