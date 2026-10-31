import type { UnitSnapshot } from '@/common/types/units'
import type { ResourceCategoryDef } from '@/common/types/registry'

// Format 1.0.0 fixes these short-ID meanings independently of runtime defaults.
// These literals are file-format data, not new-document defaults.
// Keep existing identities and meanings unchanged when runtime defaults evolve.
const catalog: { environment: UnitSnapshot; categories: ResourceCategoryDef[] } = {
  environment: {
    ticksPerSecond: 20,
    prefixes: [
      { id: 'k', symbol: 'k', scale: 1000 },
      { id: 'milli', symbol: 'm', scale: 0.001 },
      { id: 'micro', symbol: 'µ', scale: 0.000001 },
      { id: 'mega', symbol: 'M', scale: 1000000 },
    ],
    definitions: [
      { id: 's', symbol: 's' },
      { id: 'g', symbol: 'g' },
      { id: 'm', symbol: 'm' },
      { id: 'L', symbol: 'L' },
      { id: 'J', symbol: 'J' },
      { id: 'EU', symbol: 'EU' },
      { id: 'RF', symbol: 'RF' },
      { id: 'HU', symbol: 'HU' },
      { id: 'su', symbol: 'su' },
      { id: 'RPM', symbol: 'RPM' },
      { id: 'mB', symbol: 'mB' },
      { id: 'item', symbol: '个' },
      { id: 'tick', symbol: 't', scale: 0.05, derived: [{ baseUnitId: 's', exponent: 1 }] },
      {
        id: 'W',
        symbol: 'W',
        nativeRate: true,
        derived: [
          { baseUnitId: 'J', exponent: 1 },
          { baseUnitId: 's', exponent: -1 },
        ],
      },
    ],
  },
  categories: [
    {
      id: 'item',
      displayName: '物品',
      base_unit: '个',
      themeColor: '#e5e7eb',
      preferred_time_base: 'per_cycle',
    },
    {
      id: 'fluid',
      displayName: '流体',
      base_unit: 'mB',
      themeColor: '#4ddcff',
      preferred_time_base: 'per_cycle',
    },
    {
      id: 'energy',
      displayName: '能源',
      base_unit: 'EU',
      themeColor: '#f59e0b',
      preferred_time_base: 'rate_per_tick',
    },
    {
      id: 'stress',
      displayName: '应力',
      base_unit: 'su',
      themeColor: '#c084fc',
      preferred_time_base: 'per_cycle',
    },
    {
      id: 'heat',
      displayName: '热能',
      base_unit: 'HU',
      themeColor: '#fb7185',
      preferred_time_base: 'rate_per_tick',
    },
  ],
}

/** Read detached definitions for format 1.0.0.
 * @returns Fixed short-ID meanings; tick normalization uses each saved document's TPS.
 */
export function getCompactBuiltinCatalog() {
  return structuredClone(catalog)
}
