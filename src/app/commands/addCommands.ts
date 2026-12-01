import type { Command } from './command'

/** Existing creation owners retain node, recipe and snapshot responsibilities. */
interface AddBindings {
  /** Add a furnace recipe node. */
  handleAddFurnace: () => void
  /** Add a source endpoint. */
  handleAddSource: () => void
  /** Add a target endpoint. */
  handleAddTarget: () => void
  /** Add a splitter node. */
  handleAddSplitter: () => void
  /** Add a custom recipe node. */
  handleAddCustomRecipe: () => void
}

/** Bind the existing direct creation policy without draft or selection checks.
 * @param bindings - Canvas creation handlers, including their pre-edit snapshots.
 * @returns Five Add commands with no keyboard shortcuts.
 */
export function createAddCommands(bindings: AddBindings) {
  return {
    recipe: {
      id: 'add.recipe',
      labelKey: 'action.recipe',
      icon: 'plus',
      run: bindings.handleAddFurnace,
    },
    source: {
      id: 'add.source',
      labelKey: 'action.source',
      icon: 'plus',
      run: bindings.handleAddSource,
    },
    target: {
      id: 'add.target',
      labelKey: 'action.target',
      icon: 'plus',
      run: bindings.handleAddTarget,
    },
    splitter: {
      id: 'add.splitter',
      labelKey: 'action.splitter',
      icon: 'plus',
      run: bindings.handleAddSplitter,
    },
    customRecipe: {
      id: 'add.customRecipe',
      labelKey: 'action.customRecipe',
      icon: 'plus',
      run: bindings.handleAddCustomRecipe,
    },
  } satisfies Record<'recipe' | 'source' | 'target' | 'splitter' | 'customRecipe', Command>
}

/** Bound Add commands; creation remains owned by useCanvasOperations. */
export type AddCommands = ReturnType<typeof createAddCommands>
