/** Stable JSON identity ignores object insertion order, preserving array order.
 * @param value - Serializable document content.
 * @returns Canonical document identity.
 */
export function documentKey(value: unknown): string {
  return JSON.stringify(value, (_key: string, item: unknown): unknown => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
    const entries: [string, unknown][] = Object.entries(item)
    return Object.fromEntries(entries.sort(([left], [right]) => (left < right ? -1 : 1)))
  })
}

/** Track the exact document that was saved, independently from calculation state.
 * @param initial - Initial document baseline.
 * @returns Baseline comparison and successful-save acknowledgement.
 */
export function createSaveBaseline(initial: unknown) {
  let saved = documentKey(initial)
  return {
    /**
     * Check whether the current persisted content differs from the save baseline.
     * @param current - Capture key for the current document.
     * @returns Whether the current document key differs from the saved key.
     */
    isDirty: (current: unknown) => documentKey(current) !== saved,
    /**
     * Update the saved content baseline after persistence succeeds.
     * @param snapshot - Capture key of the saved document.
     */
    markSaved: (snapshot: unknown) => {
      saved = documentKey(snapshot)
    },
  }
}
