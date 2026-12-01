import type { GlobalResourceTableState } from '@/common/types/registry'

/**
 * The default resource category assigned when no category prefix is present
 * in a resource ID string.
 */
export const DEFAULT_RESOURCE_CATEGORY = 'item'

/**
 * The result of parsing a resource ID string into its category and id components.
 */
export interface ParsedResourceId {
  /** The resource category (e.g. "item", "fluid"). */
  category: string
  /** The resource identifier within its category. */
  id: string
}

/**
 * Parse a resource ID string of the form `"category:id"` into its components.
 * If no colon separator is found, the entire string is treated as the resource
 * ID and the default category (`"item"`) is used.
 *
 * @param raw - The raw resource identifier string.
 * @returns An object with `category` and `id` properties.
 *
 * @example
 * parseResourceId("fluid:water")       // => { category: "fluid", id: "water" }
 * parseResourceId("iron_ingot")        // => { category: "item", id: "iron_ingot" }
 * parseResourceId("item:iron_ingot")   // => { category: "item", id: "iron_ingot" }
 */
export const parseResourceId = (raw: string): ParsedResourceId => {
  const idx = raw.indexOf(':')
  if (idx === -1) return { category: DEFAULT_RESOURCE_CATEGORY, id: raw }
  return {
    category: raw.slice(0, idx),
    id: raw.slice(idx + 1),
  }
}

/**
 * Build a fully qualified resource ID string from a category and identifier.
 *
 * @param category - The resource category (e.g. "item", "fluid").
 * @param id - The resource identifier within its category.
 * @returns A string in the form `"category:id"`.
 *
 * @example
 * buildResourceId("fluid", "water")    // => "fluid:water"
 * buildResourceId("item", "iron_ingot") // => "item:iron_ingot"
 */
export const buildResourceId = (category: string, id: string): string => {
  assertResourceCategory(category)
  return `${category}:${id}`
}

/** Whether category text can be encoded without ambiguity.
 * @param category - Category text, including unfinished drafts.
 * @returns Whether the text excludes the resource separator.
 */
export const isResourceCategory = (category: string): boolean => !category.includes(':')

/** Reject an ambiguous category without rewriting its original text.
 * @param category - Declared category.
 * @param path - Owning field for diagnostics.
 */
export function assertResourceCategory(category: string, path = 'category'): void {
  if (!isResourceCategory(category))
    throw new Error(
      `Invalid category identity at ${path}: ${JSON.stringify(category)}; category must not contain ':'`,
    )
}

/** Validate a registered full identity; resource IDs may contain colons.
 * @param fullId - Encoded identity.
 * @param path - Owning field for diagnostics.
 */
export function assertFullResourceId(fullId: string, path = 'resource'): void {
  if (!/^[^:]+:.+$/.test(fullId) || fullId.startsWith('__new_'))
    throw new Error(`Invalid resource identity at ${path}: ${JSON.stringify(fullId)}`)
}

/** Validate complete declarations before selection or registry side effects.
 * @param registry - Complete source registry.
 */
export function validateResourceRegistryIdentity(
  registry: Pick<GlobalResourceTableState, 'categories' | 'overrides' | 'entries'>,
): void {
  for (const [key, category] of Object.entries(registry.categories)) {
    assertResourceCategory(key, `registry.categories[${JSON.stringify(key)}]`)
    assertResourceCategory(category.id, `registry.categories[${JSON.stringify(key)}].id`)
    if (!key.trim() || key.startsWith('__new_') || category.id !== key)
      throw new Error(`Invalid category identity at registry.categories[${JSON.stringify(key)}].id`)
  }
  for (const key of Object.keys(registry.overrides))
    assertFullResourceId(key, `registry.overrides[${JSON.stringify(key)}]`)
  for (const [key, entry] of Object.entries(registry.entries)) {
    assertFullResourceId(key, `registry.entries[${JSON.stringify(key)}]`)
    if (entry.fullId !== key)
      throw new Error(
        `Resource entry identity mismatch at registry.entries[${JSON.stringify(key)}].fullId`,
      )
  }
}

/**
 * Extract the category portion from a resource ID string.
 *
 * @param raw - The raw resource identifier string.
 * @returns The category component.
 *
 * @example
 * getCategory("fluid:water")   // => "fluid"
 * getCategory("iron_ingot")    // => "item"
 */
export const getCategory = (raw: string): string => parseResourceId(raw).category

/**
 * Extract the ID portion (without category) from a resource ID string.
 *
 * @param raw - The raw resource identifier string.
 * @returns The identifier component.
 *
 * @example
 * getId("fluid:water")      // => "water"
 * getId("item:iron_ingot")  // => "iron_ingot"
 */
export const getId = (raw: string): string => parseResourceId(raw).id

/** Prefix for network-routed names. */
const NET_PREFIX = 'Net_'
/** Prefix for globally-routed names. */
const GLOBAL_PREFIX = 'Global_'
/** Prefix for void/sink names. */
const VOID_PREFIX = 'Void_'

/**
 * Build a network-routed name from a resource ID and a suffix.
 *
 * @param resourceId - The fully qualified resource ID.
 * @param suffix - A disambiguation suffix (e.g. "in", "out").
 * @returns A string with the `Net_` prefix.
 *
 * @example
 * buildNetName("item:iron_ingot", "in") // => "Net_item:iron_ingot_in"
 */
export const buildNetName = (resourceId: string, suffix: string): string =>
  `${NET_PREFIX}${resourceId}_${suffix}`

/**
 * Build a globally-routed name from a qualifier string.
 *
 * @param qualifier - The global qualifier (e.g. a resource or category name).
 * @returns A string with the `Global_` prefix.
 *
 * @example
 * buildGlobalName("item:iron_ingot") // => "Global_item:iron_ingot"
 */
export const buildGlobalName = (qualifier: string): string => `${GLOBAL_PREFIX}${qualifier}`

/**
 * Build a void/sink name from a node ID and a fully qualified resource ID.
 *
 * @param nodeId - The ID of the void node.
 * @param fullId - The fully qualified resource ID being voided.
 * @returns A string with the `Void_` prefix.
 *
 * @example
 * buildVoidName("node_1", "item:iron_ingot") // => "Void_node_1_item:iron_ingot"
 */
export const buildVoidName = (nodeId: string, fullId: string): string =>
  `${VOID_PREFIX}${nodeId}_${fullId}`
