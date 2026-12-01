/** Track connected ports using the smallest UTF-16 address as representative.
 * @returns Lookup and union operations for one topology pass.
 */
export function createPortComponents() {
  const parent = new Map<string, string>()
  /** Find the representative using path halving.
   * @param key - Encoded port address.
   * @returns Canonical address for this component.
   */
  function find(key: string): string {
    let next = parent.get(key)
    while (next !== undefined) {
      const grandparent = parent.get(next)
      if (grandparent === undefined) return next
      parent.set(key, grandparent)
      key = grandparent
      next = parent.get(key)
    }
    return key
  }
  return {
    find,
    /** Join the components containing the two addresses.
     * @param source - Encoded output port address.
     * @param target - Encoded input port address.
     */
    join(source: string, target: string) {
      const a = find(source)
      const b = find(target)
      if (a !== b) parent.set(a < b ? b : a, a < b ? a : b)
    },
  }
}
