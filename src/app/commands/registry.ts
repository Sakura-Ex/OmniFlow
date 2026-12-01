import type { AddCommands } from './addCommands'
import type { ArrangeCommands } from './arrangeCommands'
import type { CanvasMutationCommands } from './canvasMutationCommands'
import type { ClipboardCommands } from './clipboardCommands'
import type { Command } from './command'
import type { HistoryCommands } from './historyCommands'
import type { SelectCommands } from './selectCommands'
import type { ShellCommands } from './shellCommands'
import type { ViewCommands } from './viewCommands'

/** Bound owner outputs; projections never clone or rebind a command. */
interface CommandGroups {
  file: readonly (Command | null)[]
  history: HistoryCommands
  clipboard: ClipboardCommands
  select: SelectCommands
  mutations: CanvasMutationCommands
  add: AddCommands
  arrange: ArrangeCommands
  view: ViewCommands
  shell: ShellCommands
}

/** Fixed application menu destinations; separators belong to each ordered projection. */
type CommandMenus = Record<
  'file' | 'edit' | 'select' | 'add' | 'arrange' | 'view' | 'layout' | 'settings' | 'help',
  readonly (Command | null)[]
>

/** Retain the application's menu layout and two existing shortcut orders.
 * @param groups - Commands bound once by the application composition owner.
 * @returns Ordered projections referring to the same canonical objects.
 */
export function createCommandRegistry(groups: CommandGroups) {
  const { file, history, clipboard, select, mutations, add, arrange, view, shell } = groups
  const menus: CommandMenus = {
    file,
    edit: [
      history.undo,
      history.redo,
      null,
      clipboard.cut,
      clipboard.copy,
      clipboard.paste,
      clipboard.duplicate,
      null,
      mutations.delete,
      mutations.deleteNodes,
      mutations.deleteEdges,
      null,
      mutations.autoFill,
      mutations.clear,
    ],
    select: [
      select.selectAll,
      select.clearSelection,
      select.invertSelection,
      null,
      select.upstream,
      select.downstream,
      select.directUpstream,
      select.directDownstream,
      select.connected,
      select.between,
      null,
      select.includeGlobalBus,
    ],
    add: [add.recipe, add.source, add.target, add.splitter, null, add.customRecipe],
    arrange: [
      arrange.productionHorizontal,
      arrange.productionVertical,
      arrange.groupedHorizontal,
      arrange.groupedVertical,
      null,
      arrange.left,
      arrange.center,
      arrange.right,
      arrange.top,
      arrange.middle,
      arrange.bottom,
      null,
      arrange.horizontal,
      arrange.vertical,
      null,
      arrange.create,
      arrange.rename,
      arrange.ungroup,
    ],
    view: [
      view.fitView,
      view.focusSelection,
      view.returnView,
      view.zoom100,
      view.locateProblems,
      view.constructionReport,
      view.parameterScan,
      null,
      view.results,
      view.edgeLabels,
      null,
      ...view.nodeDisplay,
    ],
    layout: [shell.objects, shell.properties],
    settings: [],
    help: [shell.shortcuts, shell.guide, shell.about],
  }
  // Routing priority differs from Help's display order. Both are references,
  // including disabled commands, so matching still consumes their native keys.
  const keyboardCommands = [
    select.selectAll,
    select.clearSelection,
    ...Object.values(clipboard),
    history.undo,
    history.redo,
    mutations.delete,
  ]
  const helpCommands = [
    history.undo,
    history.redo,
    ...Object.values(clipboard),
    select.selectAll,
    select.clearSelection,
    mutations.delete,
  ]
  return {
    menus,
    settings: shell.settings,
    calculate: shell.calculate,
    keyboardCommands,
    helpCommands,
  }
}

/** Application command projections consumed by UI and keyboard routing. */
export type CommandRegistry = ReturnType<typeof createCommandRegistry>
