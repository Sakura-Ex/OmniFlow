/**
 * Strip transient UI state (`selected`, `dragging`) from an array of items.
 * @param items - Array of items potentially carrying UI state.
 * @returns A new array with `selected` and `dragging` removed.
 */
export function stripState<T extends { selected?: boolean; dragging?: boolean }>(items: T[]): T[] {
  return items.map((item) => {
    const rest = { ...item }
    delete rest.selected
    delete rest.dragging
    return rest
  })
}

/** Detect a live drag transaction before document-wide derivation runs.
 * @param nodes - Current renderer nodes.
 * @returns Whether at least one node is moving.
 */
export function hasDraggingNode(nodes: readonly { dragging?: boolean }[]): boolean {
  return nodes.some(node => node.dragging)
}

/**
 * Deep-clone a value via JSON serialisation/deserialisation.
 *
 * The result is the JSON projection of `obj`, so restoring the declared `T` here
 * is the boundary of that encoding contract rather than a disguise for a type
 * error: functions, `undefined` values, dates and other non-JSON data do not
 * survive this clone.
 * @param obj - The value to clone.
 * @returns A deeply-cloned copy.
 */
export function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T
}
