import { useEffect, useLayoutEffect, useRef, type SyntheticEvent } from 'react'

/** Keep presentation lifecycle separate from the owner's permission to leave. */
export type ModalDialogOptions = {
  modal?: boolean
  /** Run the owner’s dismissal handler for the native dialog. */
  onRequestClose: () => void
  /**
   * Choose where focus moves when the dialog opens.
   * @param dialog - Mounted dialog element.
   * @returns Initial element to focus, or null to use the dialog fallback.
   */
  initialFocus?: (dialog: HTMLDialogElement) => HTMLElement | null
  /**
   * Choose where focus returns after closing the dialog.
   * @param previous - Element focused before opening.
   * @returns Element to focus, or null when no replacement is available.
   */
  restoreFocus?: (previous: HTMLElement | null) => HTMLElement | null
}

/** Synchronize a persistent dialog with its owner's modal presentation state.
 * @param options - Modal state and owner-supplied close/focus policies.
 * @param options.modal - Enter the top layer while true; defaults to the mounted lifetime.
 * @param options.onRequestClose - Handle native cancel without assuming permission to close.
 * @param options.initialFocus - Optionally focus a specific control after opening.
 * @param options.restoreFocus - Choose the cleanup destination, or return null to yield focus.
 * @returns A dialog ref and cancel handler; content, busy policy and actions stay with the owner.
 */
export function useModalDialog({
  modal = true,
  onRequestClose,
  initialFocus,
  restoreFocus,
}: ModalDialogOptions) {
  const ref = useRef<HTMLDialogElement>(null)
  const focusPolicy = useRef({ initialFocus, restoreFocus })
  // Use committed policies at cleanup without reopening on callback-only renders.
  useLayoutEffect(() => {
    focusPolicy.current = { initialFocus, restoreFocus }
  }, [initialFocus, restoreFocus])

  useEffect(() => {
    const element = ref.current
    if (!modal || !element) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!element.open) element.showModal()
    focusPolicy.current.initialFocus?.(element)?.focus({ preventScroll: true })
    return () => {
      if (element.open) element.close()
      const policy = focusPolicy.current.restoreFocus
      const target = policy ? policy(previous) : previous
      if (target?.isConnected) target.focus({ preventScroll: true })
    }
  }, [modal])

  return {
    ref,
    /**
     * Route native dialog cancellation through the owner’s close handler.
     * @param event - Browser cancel event.
     */
    onCancel: (event: SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault()
      onRequestClose()
    },
  }
}
