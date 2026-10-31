/**
 * Persistent node/port address; JSON avoids delimiter collisions.
 * @returns Unambiguous serialized node/port address.
 * @param nodeId - Persistent node identity.
 * @param portId - Persistent port identity within the node.
 */
export const portKey = (nodeId: string, portId: string): string => JSON.stringify([nodeId, portId])

/**
 * Decode a persistent address without normalizing either identity.
 * Domain identity constraints belong to the configuration schema.
 * @param key - JSON pair produced by portKey or read from a document.
 * @returns The node and port identities.
 */
export function parsePortKey(key: string): [string, string] {
  const address: unknown = JSON.parse(key)
  if (
    !Array.isArray(address) ||
    address.length !== 2 ||
    typeof address[0] !== 'string' ||
    typeof address[1] !== 'string'
  ) {
    throw new Error('Port address must be a JSON pair of strings')
  }
  return [address[0], address[1]]
}
