import { expect, it, vi } from 'vitest'
import type { GraphNode } from '@/common/types/graphNode'
import { createEditorGuard } from '../workspace/editorGuard'
import { dispatchCommand, isCommandAvailable } from './command'
import { createSelectCommands } from './selectCommands'

const modes = [
  'upstream',
  'downstream',
  'directUpstream',
  'directDownstream',
  'connected',
  'between',
] as const

/** Bind observable owners to a real draft arbiter.
 * @param count - Selected node count in a nonempty graph.
 * @returns Commands, arbiter and action spies.
 */
function bindings(count: number) {
  const guard = createEditorGuard()
  const nodes: GraphNode[] = Array.from({ length: 3 }, (_, index) => ({
    id: String(index),
    type: 'recipeNode',
    data: {},
    position: { x: 0, y: 0 },
    selected: index < count,
  }))
  const actions = {
    handleSelectAll: vi.fn(),
    handleClearSelection: vi.fn(),
    handleInvertSelection: vi.fn(),
    onTraceSelection: vi.fn(),
    onToggleGlobalBus: vi.fn(),
  }
  const commands = createSelectCommands({
    ...actions,
    nodes,
    edges: [],
    request: guard.request,
    includeGlobalBus: true,
  })
  return { commands, guard, actions }
}

it.each([0, 1, 2, 3])('shares precise trace availability with %s selected nodes', count => {
  const { commands, actions } = bindings(count)
  for (const mode of modes) {
    const available = mode === 'between' ? count === 2 : count > 0
    expect(isCommandAvailable(commands[mode])).toBe(available)
    void dispatchCommand(commands[mode])
    if (available) expect(actions.onTraceSelection).toHaveBeenLastCalledWith(mode)
  }
  expect(actions.onTraceSelection).toHaveBeenCalledTimes(count === 0 ? 0 : count === 2 ? 6 : 5)
  expect(isCommandAvailable(commands.selectAll)).toBe(true)
  expect(isCommandAvailable(commands.invertSelection)).toBe(true)
  expect(isCommandAvailable(commands.clearSelection)).toBe(count > 0)
  expect(commands.includeGlobalBus.checked).toBe(true)
  expect(
    Object.values(commands)
      .filter(command => 'keys' in command)
      .map(command => command.id),
  ).toEqual(['select.all', 'select.clear'])
})

it.each(modes)('authorizes %s preview entry without applying selection', mode => {
  const { commands, guard, actions } = bindings(2)
  guard.register({
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    /** Provide a discard callback for a draft with no cleanup effects. */
    discard: () => {},
  })
  void dispatchCommand(commands[mode])
  expect(guard.getSnapshot().asking).toBe(true)
  expect(actions.onTraceSelection).not.toHaveBeenCalled()
  guard.cancel()
  expect(actions.onTraceSelection).not.toHaveBeenCalled()
  void dispatchCommand(commands[mode])
  guard.discard()
  expect(actions.onTraceSelection).toHaveBeenCalledExactlyOnceWith(mode)
  expect(actions.handleSelectAll).not.toHaveBeenCalled()
  expect(actions.handleClearSelection).not.toHaveBeenCalled()
})
