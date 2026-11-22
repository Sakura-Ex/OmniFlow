import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { requestUnloadConfirmation } from '../document/requestUnloadConfirmation'
import { createEditorGuard } from './editorGuard'

/** Coordinate navigation around the active editor without owning its form data.
 * @returns Draft registration, guarded navigation and three-way leave actions.
 */
export function useEditorGuard() {
  const [controller] = useState(createEditorGuard)
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  )
  const lastEditorFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    /**
     * Remember the control to focus if the user cancels leaving the draft.
     * @param event - Event whose target identifies the control.
     */
    const remember = (event: FocusEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('[data-workspace-properties]')
      )
        lastEditorFocus.current = event.target
    }
    document.addEventListener('focusin', remember)
    return () => document.removeEventListener('focusin', remember)
  }, [])
  useEffect(() => {
    if (!state.returnFocus) return
    // Run after the modal's cleanup restores its trigger so the invalid editor wins focus.
    const frame = requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLElement>('[data-workspace-properties]:not([hidden])')
      if (!panel) return
      const invalid = state.failed
        ? Array.from(
            panel.querySelectorAll<HTMLElement>(
              '[aria-invalid="true"], input:invalid, [role="alert"]',
            ),
          )
        : []
      const fields = Array.from(
        panel.querySelectorAll<HTMLElement>(
          '[data-workspace-initial-focus], input:not([type="hidden"]):not([role="combobox"]), textarea, select',
        ),
      )
      // Docking keeps the window controls mounted inside a hidden header. A
      // connected remembered control may therefore no longer accept focus.
      for (const target of [...invalid, lastEditorFocus.current, ...fields, panel]) {
        if (
          !target?.isConnected ||
          !panel.contains(target) ||
          target.closest('[hidden], [inert]') ||
          target.matches(':disabled, input[type="hidden"]')
        )
          continue
        if (!target.matches('input, button, select, textarea, [tabindex]')) target.tabIndex = -1
        target.focus({ preventScroll: true })
        if (document.activeElement === target) break
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [state.failed, state.returnFocus])
  useEffect(() => {
    /**
     * Warn the browser before leaving with an unsaved editor draft.
     * @param event - Browser beforeunload event.
     */
    const leave = (event: BeforeUnloadEvent) => {
      if (!controller.hasDraft()) return
      requestUnloadConfirmation(event)
    }
    window.addEventListener('beforeunload', leave)
    return () => {
      window.removeEventListener('beforeunload', leave)
      controller.reset('disposed')
    }
  }, [controller])
  return { ...controller, ...state }
}
