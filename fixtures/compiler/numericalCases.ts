import { fixtureValue } from '../assertions'
import type { NetworkCompileInput } from '@/features/calculation/networkCompiler'
import { configuredCompilerFixture } from './cases'

/** Recirculation leaves a net feed per unit of delivered product.
 * @param amounts - Feed amounts, with the first returned unchanged.
 * @returns Complete compiler input.
 */
export function recirculationFixture(amounts = [10, 0.25]): NetworkCompileInput {
  const input = configuredCompilerFixture()
  input.recipes.r.inputs = amounts.map((amount, i) => ({ portId: `feed-${i}`, category: 'item', id: 'ore', amount }))
  input.recipes.r.outputs.push({ portId: 'return', category: 'item', id: 'ore', amount: fixtureValue(amounts[0]) })
  input.edges = [
    ...amounts.map((_, i) => ({ id: `feed-${i}`, source: 's', sourceHandle: 's', target: 'r', targetHandle: `feed-${i}` })),
    { id: 'return', source: 'r', sourceHandle: 'return', target: 'r', targetHandle: 'feed-0' },
    { id: 'delivery', source: 'r', sourceHandle: 'out', target: 't', targetHandle: 't' },
  ]
  return input
}
