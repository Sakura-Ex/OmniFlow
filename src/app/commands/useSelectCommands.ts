import { useState } from 'react'
import type { Viewport } from 'reactflow'
import type { NetworkTraceMode } from '@/features/calculation/analysis/networkTrace'
import { createSelectCommands } from './selectCommands'

/** Graph mutations remain with their owners; this hook owns Select preview state. */
type SelectActions = Omit<
  Parameters<typeof createSelectCommands>[0],
  'onTraceSelection' | 'includeGlobalBus' | 'onToggleGlobalBus'
> & {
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
      onTraceSelection: mode => {
        setTraceViewport(actions.getViewport())
        setTraceMode(mode)
      },
      includeGlobalBus,
      onToggleGlobalBus: () => setIncludeGlobalBus(value => !value),
    }),
    traceMode,
    traceViewport,
    includeGlobalBus,
    closeTrace: () => setTraceMode(null),
  }
}
