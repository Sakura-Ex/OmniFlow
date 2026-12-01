import { z } from 'zod'
import { generateId } from '@/common/utils/id'
import { NodeIdentitySchema } from '@/common/schemas/nodeIdentity.schema'

/** User-owned single-level node organization, in display order. */
export const NodeGroupSchema = z
  .object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    nodeIds: z.array(NodeIdentitySchema),
  })
  .strict()
/** A named ordered set of node identities. */
export type NodeGroup = z.infer<typeof NodeGroupSchema>

/** Validate identities and exclusive membership against the actual graph.
 * @param input - Untrusted group array.
 * @param nodeIds - Current graph identities.
 * @returns Validated detached groups.
 */
export function validateNodeGroups(input: unknown, nodeIds: Iterable<string>): NodeGroup[] {
  const groups = z.array(NodeGroupSchema).parse(input)
  const nodes = new Set(nodeIds),
    identities = new Set<string>(),
    members = new Set<string>()
  for (const group of groups) {
    if (identities.has(group.id)) throw new Error(`Duplicate group identity: ${group.id}`)
    identities.add(group.id)
    for (const id of group.nodeIds) {
      if (!nodes.has(id)) throw new Error(`Unknown group member: ${id}`)
      if (members.has(id)) throw new Error(`Duplicate group membership: ${id}`)
      members.add(id)
    }
  }
  return groups
}

/** Move the supplied nodes to a group, or to the ungrouped section.
 * @param groups - Current ordered groups.
 * @param ids - Members to move.
 * @param target - Target group identity, or null for ungrouped.
 * @returns New group membership.
 */
export function assignGroupMembers(
  groups: NodeGroup[],
  ids: string[],
  target: string | null,
): NodeGroup[] {
  if (target !== null && !groups.some(group => group.id === target))
    throw new Error('Unknown group')
  const members = new Set(ids)
  return groups.map(group => ({
    ...group,
    nodeIds:
      group.id === target
        ? [...group.nodeIds, ...ids.filter(id => !group.nodeIds.includes(id))]
        : group.nodeIds.filter(id => !members.has(id)),
  }))
}

/** Copy only selected membership, assigning independent group identities on paste.
 * @param groups - Copied groups.
 * @param nodeIds - Old to new node identities.
 * @returns Independent groups for the copied subgraph.
 */
export function cloneNodeGroups(groups: NodeGroup[], nodeIds: Record<string, string>): NodeGroup[] {
  const selected = new Map(Object.entries(nodeIds))
  return groups.flatMap(group => {
    const members = group.nodeIds.flatMap(id => {
      const copiedId = selected.get(id)
      return copiedId === undefined ? [] : [copiedId]
    })
    return members.length ? [{ id: generateId(), name: group.name, nodeIds: members }] : []
  })
}
