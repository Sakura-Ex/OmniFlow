import type { ComponentProps } from 'react'
import type { Icon } from '@/common/components/Icon'
import type { UiTranslationKey } from '@/common/i18n'
import type { ShortcutKey } from '@/common/utils/keyboardShortcut'

/** A bound command; business state and authorization remain with its owner. */
export interface Command {
  id: string
  labelKey: UiTranslationKey
  icon: ComponentProps<typeof Icon>['name']
  keys?: readonly ShortcutKey[]
  /** Matched canvas keys consume their native default unless the owner opts out. */
  preventDefault?: boolean
  enabled?: boolean
  danger?: boolean
  checked?: boolean
  radio?: boolean
  groupLabelKey?: UiTranslationKey
  /**
   * Execute the command.
   * @returns A completion promise for asynchronous commands.
   */
  run?: () => void | Promise<void>
}

/** Read the same availability used by presentation and dispatch.
 * @param command - Current binding supplied by the owning group.
 * @returns Whether the command can be invoked.
 */
export function isCommandAvailable(command: Command): boolean {
  return command.run !== undefined && command.enabled !== false
}

/** Invoke an available command without adding document authorization.
 * @param command - Current binding, including its owner's authorization policy.
 * @returns The owner's completion when available.
 */
export function dispatchCommand(command: Command): void | Promise<void> {
  if (isCommandAvailable(command)) return command.run?.()
}
