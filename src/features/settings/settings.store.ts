import { create } from 'zustand'
import type { UnitSnapshot } from '@/common/types/units'
import { UnitSystem } from '@/common/units/UnitSystem'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'

/** State shape for the global application settings store. */
interface SettingsState {
  tps: number
  units: UnitSnapshot
  setTps: (tps: number) => void
  setEnvironment: (snapshot: UnitSnapshot) => void
}

/** @description Zustand store for global application settings (e.g. ticks-per-second). */
export const useSettingsStore = create<SettingsState>((set, get) => ({
  tps: 20,
  units: new UnitSystem(DEFAULT_UNIT_SNAPSHOT).snapshot,
  /**
   * Replace the tick rate while retaining the rest of the unit environment.
   * @param tps - Ticks per second used to convert per-tick rates.
   * @returns {void} Installs the updated unit environment.
   */
  setTps: tps => get().setEnvironment({ ...get().units, ticksPerSecond: tps }),
  /**
   * Install a validated unit environment and keep its tick rate in sync with the settings store.
   * @param snapshot - Unit definitions, prefixes, and tick rate to restore.
   */
  setEnvironment: snapshot => {
    const units = new UnitSystem(snapshot).snapshot
    set({ tps: units.ticksPerSecond, units })
  },
}))
