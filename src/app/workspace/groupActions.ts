import {
  captureGroupCommand,
  commitGroupCommand,
  validateGroupCommand,
  type GroupAction,
  type GroupCommandResult,
} from '@/features/canvas/groupCommands'

/** UI choices remain outside the shared canvas command. */
export interface GroupRequestOptions {
  /** Notify the caller after a group change is applied. */
  onApplied?: () => void
  /** Obtain the group name after draft authorization. */
  resolveName?: () => string | null
  selectionSensitive?: boolean
}

/** Give every organization entry point the same draft and document-session protection.
 * @param dependencies - Application draft arbitration, document identity and history.
 * @param dependencies.request - Resolve the active editor draft before executing.
 * @param dependencies.getDocumentIdentity - Read the current stable document-session token.
 * @param dependencies.commit - Apply one rollback-capable document transaction.
 * @param dependencies.onRejected - Show an actionable stale-target failure.
 * @returns A group request shared by menus and inline object-browser controls.
 */
export function createGroupActions({
  request,
  getDocumentIdentity,
  commit,
  onRejected,
}: {
  /**
   * Defer a group edit until the active draft is resolved.
   * @param action - Group edit callback.
   */
  request: (action: () => void) => void
  /** Read the active document session token. */
  getDocumentIdentity: () => unknown
  /**
   * Record the group change in document history.
   * @param action - Synchronous group edit.
   */
  commit: (action: () => void) => void
  /**
   * Notify the caller that the group operation was rejected.
   * @param reason - Group edit rejection code.
   */
  onRejected: (reason: Extract<GroupCommandResult, { ok: false }>['reason']) => void
}) {
  return (action: GroupAction, options: GroupRequestOptions = {}) => {
    const identity = getDocumentIdentity(),
      command = captureGroupCommand(action, options.selectionSensitive)
    request(() => {
      if (identity !== getDocumentIdentity()) {
        onRejected('conflict')
        return
      }
      const valid = validateGroupCommand(command)
      if (!valid.ok) {
        onRejected(valid.reason)
        return
      }
      const name = options.resolveName?.()
      if (name === null) return
      if (identity !== getDocumentIdentity()) {
        onRejected('conflict')
        return
      }
      const result = commitGroupCommand(command, commit, name)
      if (result.ok) options.onApplied?.()
      else onRejected(result.reason)
    })
  }
}
