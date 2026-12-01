import { LPRequestSchema, LP_SCHEMA_VERSION } from '@/common/types/lp'
import { UnitEnvironment } from '@/common/units/UnitSystem'
import { DEFAULT_UNIT_ENVIRONMENT } from '@/common/units/defaults'
import { NetworkConfigurationSchema, emptyNetworkConfiguration } from './networkConfig'
import { collectPorts } from './networkCompiler/ports'
import { assembleNetworks } from './networkCompiler/networks'
import { assembleModel } from './networkCompiler/model'
import { fingerprint } from './networkCompiler/identity'
import type { CompiledNetwork, NetworkCompileInput } from './networkCompiler/types'

export type { CompiledNetwork, ModelOrigin, NetworkCompileInput } from './networkCompiler/types'

/**
 * Compile final ports once into strict conserved LP rows and traceable origins.
 * @param input - Immutable graph, recipes, environment and explicit policies.
 * @returns Validated LP request and complete domain provenance.
 */
export function compileNetwork(input: NetworkCompileInput): CompiledNetwork {
  const unitEnvironment = UnitEnvironment.from(input.environment ?? DEFAULT_UNIT_ENVIRONMENT)
  const environment = unitEnvironment.snapshot
  const configuration = NetworkConfigurationSchema.parse(
    input.configuration ?? emptyNetworkConfiguration(),
  )
  const collected = collectPorts(input, unitEnvironment, configuration)
  const networks = assembleNetworks(collected, input.edges, configuration)
  const { mathematical, ports, provenance } = assembleModel(collected, networks, configuration)
  const modelFingerprint = fingerprint({
    mathematical,
    environment,
    configuration,
    recipes: Object.fromEntries(
      Object.entries(collected.recipes).map(([id, recipe]) => [id, recipe.cache_key]),
    ),
  })
  const request = LPRequestSchema.parse({
    schema_version: LP_SCHEMA_VERSION,
    request_id: input.requestId,
    document_revision: input.documentRevision,
    compiler_fingerprint: modelFingerprint,
    ...mathematical,
    solver_options: { time_limit_ms: input.timeLimitMs ?? 10000 },
  })
  return {
    environment,
    configuration,
    recipeDefinitions: structuredClone(input.recipes),
    request,
    fingerprint: modelFingerprint,
    ports,
    nets: networks.nets,
    recipes: collected.recipes,
    provenance,
  }
}
