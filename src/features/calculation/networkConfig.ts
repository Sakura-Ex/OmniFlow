import {
  NetworkConfigurationSchema,
  type NetworkConfiguration,
} from '@/common/schemas/network.schema'
export * from '@/common/schemas/network.schema'

/**
 * Remap selected document identities, isolating copied fixed-ratio groups.
 * @param configuration - Full document policy before selection.
 * @param nodeIds - Selected old/new machine identities.
 * @param portAddresses - Selected old/new persistent port addresses.
 * @returns Only selected policies, with all ratio members kept together.
 */
export function remapNetworkConfiguration(
  configuration: NetworkConfiguration,
  nodeIds: Record<string, string>,
  portAddresses: Record<string, string>,
): NetworkConfiguration {
  const groups = new Map<string, string[]>()
  for (const [address, policy] of Object.entries(configuration.ports)) {
    const boundary = policy.boundary
    const objective =
      boundary?.kind === 'delivery'
        ? boundary.objective
        : boundary && boundary.kind !== 'forbid_spill'
          ? boundary.cost
          : undefined
    if (objective?.ratioGroup)
      groups.set(objective.ratioGroup, [...(groups.get(objective.ratioGroup) ?? []), address])
  }
  const copiedGroups = new Map<string, string>()
  for (const [group, members] of groups) {
    const selected = members.filter(address => address in portAddresses)
    if (!selected.length) continue
    if (selected.length !== members.length)
      throw new Error(`Copy all fixed-ratio group members together: ${group}`)
    const copiedGroup = JSON.stringify([
      'copy',
      group,
      members.map(address => portAddresses[address]).sort(),
    ])
    for (const address of members) copiedGroups.set(address, copiedGroup)
  }
  const copiedPorts = Object.entries(configuration.ports).flatMap(([address, policy]) => {
    const copiedAddress = portAddresses[address]
    if (copiedAddress === undefined) return []
    const copied = structuredClone(policy)
    const boundary = copied.boundary
    const objective =
      boundary?.kind === 'delivery'
        ? boundary.objective
        : boundary && boundary.kind !== 'forbid_spill'
          ? boundary.cost
          : undefined
    const copiedGroup = copiedGroups.get(address)
    if (objective && copiedGroup !== undefined) objective.ratioGroup = copiedGroup
    return [[copiedAddress, copied] as const]
  })
  const copiedMachines = Object.entries(nodeIds)
    .filter(([id]) => Object.hasOwn(configuration.machines, id))
    .map(([id, copiedId]) => [copiedId, structuredClone(configuration.machines[id])] as const)
  return NetworkConfigurationSchema.parse({
    ...configuration,
    ports: Object.fromEntries(copiedPorts),
    machines: Object.fromEntries(copiedMachines),
  })
}
