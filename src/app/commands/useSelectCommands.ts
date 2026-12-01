import { useState } from 'react'
import type { Viewport } from 'reactflow'
import type { NetworkTraceMode } from '@/features/calculation/analysis/networkTrace'
import { createSelectCommands } from './selectCommands'

/** Graph mutations remain with their owners; this hook owns Select preview state. */
type SelectActions = Omit<
  Parameters<typeof createSelectCommands>[0],
  'onTraceSelection' | 'includeGlobalBus' | 'onToggleGlobalBus'
> & {
  /** Read the viewport at the time the trace is requested. */
  getViewport: () => Viewport
}

/** Bind Select actions and capture the preview viewport only after entry authorization.
 * @param actions - Current graph and owners, invoked only from command dispatch.
 * @returns Bound commands, preview state and its close action.
 */
export function useSelectCommands(actions: SelectActions) {
  const [traceMode, setTraceMode] = useState<NetworkTraceMode | null>(null)
  const [traceViewport, setTraceViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 })
  const [includeGlobalBus, setIncludeGlobalBus] = useState(false)
  return {
    commands: createSelectCommands({
      ...actions,
      /**
       * Open an inspection of the network reachable from selected graph elements.
       * @param mode - Traversal mode for the trace.
       */
      onTraceSelection: mode => {
        setTraceViewport(actions.getViewport())
        setTraceMode(mode)
      },
      includeGlobalBus,
      /**
       * Include or exclude global bus connections in network traces.
       * @returns {void}
       */
      onToggleGlobalBus: () => setIncludeGlobalBus(value => !value),
    }),
    traceMode,
    traceViewport,
    includeGlobalBus,
    /**
     * Close the selection trace dialog.
     * @returns {void}
     */
    closeTrace: () => setTraceMode(null),
  }
}
