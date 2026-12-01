import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { emptyNetworkConfiguration } from '@/common/schemas/network.schema'
import {
  DEFAULT_RESOURCE_CATEGORIES,
  DEFAULT_OVERRIDES,
} from '@/features/resource-registry/registry.defaults'
import { validateCanvasDocument, type ParsedCanvasDocument } from './canvasDocument'

/** Create a validated empty document without inheriting another document's definitions.
 * @returns Independent default inputs; omitted display mode uses the local preference on replacement.
 */
export function createBlankDocument(): ParsedCanvasDocument {
  return validateCanvasDocument({
    networkConfiguration: emptyNetworkConfiguration(),
    environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
    registry: structuredClone({
      categories: Object.fromEntries(
        DEFAULT_RESOURCE_CATEGORIES.map(category => [category.id, category]),
      ),
      overrides: DEFAULT_OVERRIDES,
      entries: {},
    }),
    ui: { nodes: [], edges: [], groups: [] },
    domain: { recipes: {} },
  }).document
}
