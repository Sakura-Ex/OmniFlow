import {
  captureGroupCommand,
  commitGroupCommand,
  validateGroupCommand,
  type GroupAction,
  type GroupCommandResult,
} from '@/features/canvas/groupCommands'

/** UI choices remain outside the shared canvas command. */
export interface GroupRequestOptions {
  onApplied?: () => void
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
  request: (action: () => void) => void
  getDocumentIdentity: () => unknown
  commit: (action: () => void) => void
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
