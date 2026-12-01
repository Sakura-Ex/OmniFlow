import { createContext, useContext } from 'react'

const NetworkInspectorContext = createContext<((nodeId: string, portId: string) => void) | null>(
  null,
)

/** Application-owned read-only network inspector entry point. */
export const NetworkInspectorProvider = NetworkInspectorContext.Provider

/** Access inspection only when the application provides it.
 * @returns A port-addressed opener, or null outside the application.
 */
export function useNetworkInspector() {
  return useContext(NetworkInspectorContext)
}
