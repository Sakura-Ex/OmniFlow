import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { ModifierPipelinePayload } from '@/features/modifier/modifier.pipeline'
import type { UnitSnapshot, UnitExpression } from '@/common/types/units'
import type { LPRequest } from '@/common/types/lp'
import type { NetworkConfiguration } from '../networkConfig'
import type { GraphPort } from '../graphPorts'

/** Gross port expression survives cancellation in a conservation row. */
export interface CompiledPort extends GraphPort {
  key: string
  netId: string
  coefficient: number
  variable: number | null
  constant: number
  semantics: 'flow' | 'capacity' | 'state'
  unit: UnitExpression
}
/** Deterministic shared pool, isolated by topology or explicit global scope. */
export interface CompiledNet {
  id: string
  resourceId: string
  ports: string[]
  semantics: CompiledPort['semantics']
}
/** Original domain evidence for a variable or constraint. */
export interface ModelOrigin {
  kind:
    | 'operation'
    | 'splitter'
    | 'source'
    | 'delivery'
    | 'spill'
    | 'conservation'
    | 'capacity'
    | 'ratio'
  nodeId?: string
  netId?: string
  portKeys: string[]
  unit?: UnitExpression | 'operating_equivalent'
}
/** The exact LP and evidence compiled from one immutable environment. */
export interface CompiledNetwork {
  environment: UnitSnapshot
  configuration: NetworkConfiguration
  recipeDefinitions: Record<string, RecipeNodeData>
  request: LPRequest
  fingerprint: string
  ports: CompiledPort[]
  nets: CompiledNet[]
  recipes: Record<string, ModifierPipelinePayload>
  provenance: { variables: ModelOrigin[]; rows: Record<string, ModelOrigin> }
}
/** Explicit immutable inputs; no store is read during compilation. */
export interface NetworkCompileInput {
  nodes: Node[]
  edges: Edge[]
  recipes: Record<string, RecipeNodeData>
  environment?: UnitSnapshot
  configuration?: NetworkConfiguration
  requestId: string
  documentRevision: number
  timeLimitMs?: number
}
