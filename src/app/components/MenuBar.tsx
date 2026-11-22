import type { CommandRegistry } from '../commands/registry'
import { useRef } from 'react'
import { dispatchCommand, isCommandAvailable, type Command } from '../commands/command'
import type { ComponentProps, KeyboardEvent, RefObject } from 'react'
import { classNames } from '@/common/components/classNames'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import styles from './MenuBar.module.css'
import { shortcutLabel as shortcut } from './shortcutLabel'

/** Optional capabilities stay visibly unavailable until a real handler is supplied. */
export type MenuBarProps = {
  registry: CommandRegistry
  isDirty?: boolean
  documentName?: string | null
  menuRef: RefObject<HTMLDivElement | null>
  openMenu: string | null
  /**
   * Set the visible menu in the menu bar.
   * @param menu - Menu identifier, or null to close the menus.
   */
  setOpenMenu: (menu: string | null) => void
  /**
   * Dispatch a menu item action through the menu controller.
   * @param action - Action bound to the chosen item.
   */
  handleMenuAction: (action: () => void) => void
  status?: {
    kind: 'idle' | 'running' | 'success' | 'feasible' | 'stale' | 'error' | 'retained'
    message?: string
  }
}

/** One flat action row; missing actions are distinct from context-disabled actions. */
type MenuAction = {
  label: string
  icon: ComponentProps<typeof Icon>['name']
  /** Execute the selected menu item. */
  action?: () => void | Promise<void>
  shortcut?: string
  disabled?: boolean
  checked?: boolean
  radio?: boolean
  groupLabel?: string
  danger?: boolean
}

const mainMenuIds = ['file', 'edit', 'select', 'add', 'arrange', 'view', 'layout'] as const
const utilityMenuIds = ['settings', 'help'] as const
const menuIds = [...mainMenuIds, ...utilityMenuIds] as const

/** Render the document menus and the single primary calculation action.
 * @param props - Existing canvas commands and explicitly supported optional capabilities.
 * @returns Accessible menu bar with flat command groups.
 */
export function MenuBar(props: MenuBarProps) {
  const { t } = useTranslation()
  const triggers = useRef<Record<string, HTMLButtonElement | null>>({})
  const { openMenu, setOpenMenu, menuRef, handleMenuAction } = props
  /**
   * Convert a visible command to a menu action.
   * @param command - Command to expose as a menu item.
   * @returns Menu action or null for a hidden command.
   */
  const commandItem = (command: Command | null): MenuAction | null =>
    command === null
      ? null
      : {
          danger: command.danger,
          checked: command.checked,
          radio: command.radio,
          groupLabel: command.groupLabelKey ? t(command.groupLabelKey) : undefined,
          label: t(command.labelKey),
          icon: command.icon,
          action: command.run ? () => dispatchCommand(command) : undefined,
          disabled: !isCommandAvailable(command),
          shortcut: command.keys ? shortcut(command.keys) : undefined,
        }
  /**
   * Focus an enabled item at the chosen end of a menu.
   * @param id - Menu identifier.
   * @param last - Whether to focus the last item instead of the first.
   */
  const focusItems = (id: string, last = false) => {
    requestAnimationFrame(() => {
      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>(
        `[data-menu="${id}"] button:not(:disabled)`,
      )
      items?.[last ? items.length - 1 : 0]?.focus()
    })
  }
  /**
   * Switch the visible menu and position focus.
   * @param id - Menu identifier.
   * @param focus - Whether to focus an item.
   * @param last - Whether initial focus should target the last item.
   */
  const switchMenu = (id: string, focus = false, last = false) => {
    setOpenMenu(id === 'settings' ? null : id)
    if (focus && id !== 'settings') focusItems(id, last)
  }
  /** Close the active menu and focus its trigger. */
  const closeMenu = () => {
    if (openMenu) triggers.current[openMenu]?.focus()
    setOpenMenu(null)
  }
  /**
   * Handle keyboard interaction on a menu trigger.
   * @param event - Trigger keydown event.
   * @param id - Menu identifier.
   */
  const onTriggerKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    id: (typeof menuIds)[number],
  ) => {
    if (
      ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(
        event.key,
      )
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') closeMenu()
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (id !== 'settings') switchMenu(id, true, event.key === 'ArrowUp')
      } else {
        const index = menuIds.indexOf(id)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? menuIds.length - 1
              : (index + (event.key === 'ArrowRight' ? 1 : -1) + menuIds.length) % menuIds.length
        // The fixed nonempty menu tuple and member ID keep this index in bounds.
        const nextId = menuIds[next]!
        triggers.current[nextId]?.focus()
        if (openMenu) switchMenu(nextId)
      }
    }
  }
  /**
   * Navigate menu items or switch menus from within an open menu.
   * @param event - Menu keydown event.
   * @param id - Open menu identifier.
   */
  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>, id: (typeof menuIds)[number]) => {
    if (event.key === 'Tab') {
      setOpenMenu(null)
      return
    }
    if (
      !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(
        event.key,
      )
    )
      return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') closeMenu()
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const index =
        (menuIds.indexOf(id) + (event.key === 'ArrowRight' ? 1 : -1) + menuIds.length) %
        menuIds.length
      // Wrapping a member index stays within the fixed nonempty menu tuple.
      const nextId = menuIds[index]!
      triggers.current[nextId]?.focus()
      switchMenu(nextId, true)
    } else {
      const items = [
        ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
      ]
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    }
  }
  /**
   * Render the menu items for a menu bar section.
   * @param id - Menu identifier.
   * @returns Menu group containing the trigger and any open menu items.
   */
  const renderMenu = (id: (typeof menuIds)[number]) => (
    <div className={styles.group} key={id}>
      <button
        ref={element => {
          triggers.current[id] = element
        }}
        className={styles.trigger}
        type="button"
        role="menuitem"
        aria-haspopup={id === 'settings' ? 'dialog' : 'menu'}
        aria-expanded={id === 'settings' ? undefined : openMenu === id}
        aria-controls={id === 'settings' ? 'application-settings' : `canvas-menu-${id}`}
        disabled={id === 'settings' && !isCommandAvailable(props.registry.settings)}
        id={`canvas-menu-trigger-${id}`}
        data-workspace-properties-toggle={id === 'layout' ? '' : undefined}
        onClick={() => {
          if (id === 'settings')
            handleMenuAction(() => {
              void dispatchCommand(props.registry.settings)
            })
          else setOpenMenu(openMenu === id ? null : id)
        }}
        onPointerEnter={() => {
          if (openMenu && openMenu !== id) switchMenu(id)
        }}
        onKeyDown={event => onTriggerKeyDown(event, id)}
      >
        {t(id === 'settings' ? props.registry.settings.labelKey : `menu.${id}`)}
        {id !== 'settings' && <Icon name="chevronDown" size={12} />}
      </button>
      {openMenu === id && (
        <div
          className={classNames(
            styles.dropdown,
            (id === 'help' || id === 'settings') && styles.alignEnd,
          )}
          role="menu"
          aria-labelledby={`canvas-menu-trigger-${id}`}
          id={`canvas-menu-${id}`}
          data-menu={id}
          onKeyDown={event => onMenuKeyDown(event, id)}
        >
          {props.registry.menus[id].map(commandItem).map((item, index) =>
            item === null ? (
              <div key={`divider-${index}`} role="separator" className={styles.divider} />
            ) : (
              <div key={item.label} role="presentation">
                {item.groupLabel && <div className={styles.groupLabel}>{item.groupLabel}</div>}
                <button
                  className={classNames(styles.item, item.danger && styles.danger)}
                  type="button"
                  role={
                    item.radio
                      ? 'menuitemradio'
                      : item.checked === undefined
                        ? 'menuitem'
                        : 'menuitemcheckbox'
                  }
                  aria-checked={item.checked}
                  disabled={!item.action || item.disabled}
                  onClick={
                    item.action && !item.disabled
                      ? () => {
                          triggers.current[id]?.focus()
                          handleMenuAction(() => {
                            void item.action?.()
                          })
                        }
                      : undefined
                  }
                >
                  <span className={styles.itemIcon}>
                    <Icon name={item.checked ? 'check' : item.icon} />
                  </span>
                  <span className={styles.label}>{item.label}</span>
                  <span className={styles.hint}>
                    {!item.action ? t('common.unavailable') : item.shortcut}
                  </span>
                </button>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  )
  const status = !props.registry.calculate.enabled ? 'running' : (props.status?.kind ?? 'idle')
  return (
    <div className={styles.bar} ref={menuRef}>
      <div className={styles.menus} role="menubar" aria-label="OmniFlow">
        {mainMenuIds.map(renderMenu)}
      </div>
      <button
        className={styles.calculate}
        type="button"
        disabled={!isCommandAvailable(props.registry.calculate)}
        onClick={() => {
          setOpenMenu(null)
          void dispatchCommand(props.registry.calculate)
        }}
      >
        <Icon name={props.registry.calculate.icon} />
        {t(props.registry.calculate.labelKey)}
      </button>
      <div
        className={classNames(styles.status, styles[status])}
        role="status"
        title={props.status?.message || t(`calculation.${status}`)}
      >
        <span className={styles.statusDot} aria-hidden="true" />
        <span className={styles.statusText}>{t(`calculation.${status}`)}</span>
      </div>
      <div className={styles.utilities} role="menubar" aria-label={t('menu.settings')}>
        {utilityMenuIds.map(renderMenu)}
      </div>
      {props.documentName && (
        <span className={styles.status} title={props.documentName}>
          <span className={styles.statusText}>{props.documentName}</span>
        </span>
      )}
      {props.isDirty && (
        <span className={styles.status} role="status">
          {t('shell.unsaved')}
        </span>
      )}
    </div>
  )
}
