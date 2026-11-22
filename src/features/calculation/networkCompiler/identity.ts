// Native JSON.stringify can return undefined for a top-level non-JSON value.
const stringifyScalar: (value: unknown) => string | undefined = JSON.stringify

/**
 * Serialize object keys canonically so graph ordering cannot alter identity.
 * @param value - Serializable snapshot.
 * @returns Canonical JSON representation.
 */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`)
      .join(',')}}`
  return stringifyScalar(value) ?? 'null'
}

/**
 * Compute a compact deterministic fingerprint without request identity.
 * @param value - Serializable compilation evidence.
 * @returns Stable model fingerprint.
 */
export function fingerprint(value: unknown): string {
  let hash = 2166136261
  for (const character of stable(value)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return `network-v1:${(hash >>> 0).toString(16)}`
}
