import type { Command } from './command'

/** Existing owners supply authorization and execution; this binding only presents them. */
interface ShellBindings {
  objects: boolean
  properties: boolean
  toggleObjects?: () => void
  toggleProperties?: () => void
  openShortcuts?: () => void
  openGuide?: () => void
  openAbout?: () => void
  openSettings: () => void
  calculate: () => Promise<void>
  isCalculating: boolean
}

/** Bind the remaining seven shell actions without adding guards or shortcuts.
 * @param bindings - Panel visibility, existing entry actions and calculation activity.
 * @returns Menu and primary-button commands with shared availability and labels.
 */
export function createShellCommands(bindings: ShellBindings) {
  return {
    objects: {
      id: 'layout.objects',
      labelKey: 'action.leftSidebar',
      icon: 'folder',
      checked: bindings.objects,
      run: bindings.toggleObjects,
    },
    properties: {
      id: 'layout.properties',
      labelKey: 'action.rightSidebar',
      icon: 'settings',
      checked: bindings.properties,
      run: bindings.toggleProperties,
    },
    shortcuts: {
      id: 'help.shortcuts',
      labelKey: 'action.shortcuts',
      icon: 'selectAll',
      run: bindings.openShortcuts,
    },
    guide: {
      id: 'help.guide',
      labelKey: 'action.guide',
      icon: 'folder',
      run: bindings.openGuide,
    },
    about: {
      id: 'help.about',
      labelKey: 'action.about',
      icon: 'settings',
      run: bindings.openAbout,
    },
    settings: {
      id: 'settings.open',
      labelKey: 'menu.settings',
      icon: 'settings',
      run: bindings.openSettings,
    },
    calculate: {
      id: 'calculation.calculate',
      labelKey: bindings.isCalculating ? 'calculation.running' : 'calculation.calculate',
      icon: 'bolt',
      enabled: !bindings.isCalculating,
      run: bindings.calculate,
    },
  } satisfies Record<
    'objects' | 'properties' | 'shortcuts' | 'guide' | 'about' | 'settings' | 'calculate',
    Command
  >
}

/** Seven bound shell commands; workspace and calculation retain their existing owners. */
export type ShellCommands = ReturnType<typeof createShellCommands>
