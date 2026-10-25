/** Represents a single GregTech voltage tier with its EU-per-amp rating. */
export type GtVoltageTier = {
  /** Tier identifier (e.g. `"LV"`, `"HV"`, `"EV"`). */
  id: string
  /** Energy units (EU) per ampere for this tier. */
  euPerAmp: number
}

/**
 * Ordered array of all GregTech voltage tiers from lowest (ULV) to highest (MAX).
 *
 * Each entry maps a tier ID to its base EU-per-amp value.
 */
export const GT_VOLTAGE_TIERS: GtVoltageTier[] = [
  { id: 'ULV', euPerAmp: 8 },
  { id: 'LV', euPerAmp: 32 },
  { id: 'MV', euPerAmp: 128 },
  { id: 'HV', euPerAmp: 512 },
  { id: 'EV', euPerAmp: 2048 },
  { id: 'IV', euPerAmp: 8192 },
  { id: 'LuV', euPerAmp: 32768 },
  { id: 'ZPM', euPerAmp: 131072 },
  { id: 'UV', euPerAmp: 524288 },
  { id: 'UHV', euPerAmp: 2097152 },
  { id: 'UEV', euPerAmp: 8388608 },
  { id: 'UIV', euPerAmp: 33554432 },
  { id: 'UXV', euPerAmp: 134217728 },
  { id: 'OpV', euPerAmp: 536870912 },
  { id: 'MAX', euPerAmp: 2147483648 },
]
