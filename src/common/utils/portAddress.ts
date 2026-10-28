/**
 * Persistent node/port address; JSON avoids delimiter collisions.
 * @returns Unambiguous serialized node/port address.
 * @param nodeId - Persistent node identity.
 * @param portId - Persistent port identity within the node.
 */
export const portKey = (nodeId: string, portId: string): string => JSON.stringify([nodeId, portId])
