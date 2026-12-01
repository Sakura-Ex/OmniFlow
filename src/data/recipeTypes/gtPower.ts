import { multiplyFinite, sumFinite } from '@/common/numeric/finiteArithmetic'
import { GT_VOLTAGE_TIERS } from './gtVoltage'
export { GT_VOLTAGE_TIERS } from './gtVoltage'

/** Describes a single energy hatch on a GregTech machine: its voltage tier and amp capacity. */
export type GtEnergyHatch = {
  /** Voltage tier identifier (e.g. `"HV"`, `"EV"`). */
  tier: string
  /** Number of amps this hatch can source or sink. */
  amps: number
}

/**
 * Safely coerce a value to a finite number, falling back to a default if the result is non-finite.
 *
 * @param value - The value to convert.
 * @param fallback - The fallback number returned when `value` is not finite. Defaults to `0`.
 * @returns A finite number.
 */
export function toFiniteNumber(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Parse an unknown value into an array of {@link GtEnergyHatch} objects.
 *
 * Filters out entries with zero amps. Returns an empty array for non-array input.
 *
 * @param value - The raw value (expected to be an array of hatch-like objects).
 * @returns An array of validated {@link GtEnergyHatch} instances.
 */
export function toGtHatches(value: unknown): GtEnergyHatch[] {
  if (!Array.isArray(value)) return []
  return value
    .map((value: unknown) => {
      const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
      return {
        tier: typeof row.tier === 'string' ? row.tier : 'HV',
        amps: Math.max(0, toFiniteNumber(row.amps, 1)),
      }
    })
    .filter(row => row.amps > 0)
}

/**
 * Compute total energy capacity and the highest available voltage tier from a set of energy hatches.
 *
 * @param hatches - The energy hatches installed on the machine.
 * @returns An object with `totalEuPerTick` (sum of all hatches' EU/t) and `highestTier` (the tier ID with the greatest EU/amp).
 */
export function computePowerPool(hatches: GtEnergyHatch[]): {
  totalEuPerTick: number
  highestTier: string
} {
  const contributions: number[] = []
  let highestTier = 'N/A'
  let highestTierEu = -1

  for (const hatch of hatches) {
    const tier = GT_VOLTAGE_TIERS.find(item => item.id === hatch.tier)
    if (!tier) continue
    contributions.push(multiplyFinite(tier.euPerAmp, hatch.amps, `Hatch ${hatch.tier} power`))
    if (tier.euPerAmp > highestTierEu) {
      highestTierEu = tier.euPerAmp
      highestTier = tier.id
    }
  }

  return { totalEuPerTick: sumFinite(contributions, 'Hatch power pool'), highestTier }
}
