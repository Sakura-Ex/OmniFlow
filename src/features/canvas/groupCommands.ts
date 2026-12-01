import { documentKey } from '@/common/utils/saveBaseline'
import { generateId } from '@/common/utils/id'
import { useCanvasStore } from './canvas.store'
import { assignGroupMembers } from './nodeGroups'

/** Organization intent shared by menus and the object browser. */
export type GroupAction =
  | { kind: 'create'; name: string }
  | { kind: 'rename'; groupId: string; name: string }
  | { kind: 'ungroup'; groupId: string }
  | { kind: 'move'; target: string | null }

/** Reviewed targets survive draft resolution without following a later selection. */
export interface GroupCommand {
  action: GroupAction
  nodeIds: string[]
  selectionSensitive: boolean
  baseline: string
}
/** A rejected command never changes the document or history. */
export type GroupCommandResult =
  { ok: true } | { ok: false; reason: 'missing' | 'conflict' | 'empty' | 'invalid' }

/** Capture the inputs for validating and applying one synchronous group operation.
 * @param action - Requested organization operation.
 * @param selectionSensitive - Whether a later selection invalidates the reviewed target.
 * @returns Current nodes, groups, stable write action and semantic target baseline.
 */
function context(action: GroupAction, selectionSensitive: boolean) {
  const canvas = useCanvasStore.getState()
  const nodeIds = canvas.nodes.filter(node => node.selected).map(node => node.id)
  const target =
    action.kind === 'rename' || action.kind === 'ungroup'
      ? action.groupId
      : action.kind === 'move'
        ? action.target
        : null
  const targetGroup = target === null ? undefined : canvas.groups.find(group => group.id === target)
  const membership =
    action.kind === 'create' || action.kind === 'move'
      ? Object.fromEntries(
          nodeIds.map(id => [
            id,
            canvas.groups.find(group => group.nodeIds.includes(id))?.id ?? null,
          ]),
        )
      : undefined
  return {
    nodes: canvas.nodes,
    groups: canvas.groups,
    setGroups: canvas.setGroups,
    nodeIds,
    targetGroup,
    baseline: documentKey({
      selected: selectionSensitive ? [...nodeIds].sort() : undefined,
      membership,
      target: target === null ? undefined : (targetGroup ?? null),
    }),
  }
}

/** Freeze the identities reviewed by a UI entry point before asking about editor drafts.
 * @param action - Shared group intent; menu names may be filled after its prompt.
 * @param selectionSensitive - Also require the reviewed menu selection to remain unchanged.
 * @returns Detached command whose target is rechecked at commit time.
 */
export function captureGroupCommand(action: GroupAction, selectionSensitive = false): GroupCommand {
  const checkSelection = selectionSensitive || action.kind === 'create' || action.kind === 'move'
  const current = context(action, checkSelection)
  return {
    action: structuredClone(action),
    selectionSensitive: checkSelection,
    baseline: current.baseline,
    nodeIds: checkSelection ? current.nodeIds : [],
  }
}

/** Recheck current targets without committing, so stale menu requests never open a name prompt.
 * @param command - Reviewed organization target.
 * @returns Acceptance or a reason the UI should retain its inputs.
 */
export function validateGroupCommand(command: GroupCommand): GroupCommandResult {
  return validateContext(command, context(command.action, command.selectionSensitive))
}

/** Validate the captured targets without reading another store revision.
 * @param command - Reviewed organization target.
 * @param current - Inputs captured for this validation or commit stage.
 * @returns Acceptance or a reason the UI should retain its inputs.
 */
function validateContext(
  command: GroupCommand,
  current: ReturnType<typeof context>,
): GroupCommandResult {
  const action = command.action
  const target =
    action.kind === 'rename' || action.kind === 'ungroup'
      ? action.groupId
      : action.kind === 'move'
        ? action.target
        : null
  if (target !== null && !current.targetGroup) return { ok: false, reason: 'missing' }
  if ((action.kind === 'create' || action.kind === 'move') && !command.nodeIds.length)
    return { ok: false, reason: 'empty' }
  if (command.nodeIds.some(id => !current.nodes.some(node => node.id === id)))
    return { ok: false, reason: 'missing' }
  return current.baseline === command.baseline ? { ok: true } : { ok: false, reason: 'conflict' }
}

/** Apply the command against fresh authoritative state as one rollback-capable edit.
 * @param command - Reviewed operation and its pre-guard targets.
 * @param commit - Application-owned history transaction.
 * @param name - Optional post-guard menu prompt value.
 * @returns Whether the command committed successfully.
 */
export function commitGroupCommand(
  command: GroupCommand,
  commit: (action: () => void) => void,
  name?: string,
): GroupCommandResult {
  const current = context(command.action, command.selectionSensitive)
  const valid = validateContext(command, current)
  if (!valid.ok) return valid
  const action = command.action
  const groupName =
    action.kind === 'create' || action.kind === 'rename' ? (name ?? action.name).trim() : ''
  if ((action.kind === 'create' || action.kind === 'rename') && !groupName)
    return { ok: false, reason: 'invalid' }
  let groups = current.groups
  if (action.kind === 'create') {
    const id = generateId()
    groups = assignGroupMembers(
      [...groups, { id, name: groupName, nodeIds: [] }],
      command.nodeIds,
      id,
    )
  } else if (action.kind === 'rename')
    groups = groups.map(group =>
      group.id === action.groupId ? { ...group, name: groupName } : group,
    )
  else if (action.kind === 'ungroup') groups = groups.filter(group => group.id !== action.groupId)
  else groups = assignGroupMembers(groups, command.nodeIds, action.target)
  commit(() => current.setGroups(groups))
  return { ok: true }
}
