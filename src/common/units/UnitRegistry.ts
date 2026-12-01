import { multiplyFinite, powIntegerFinite } from '@/common/numeric/finiteArithmetic'
import type { PrefixDefinition, UnitDefinition, UnitExpression } from '@/common/types/units'

/**
 * Reject invalid physical values at the unit boundary.
 * @returns The validated finite value.
 * @param value - Numeric value to validate or convert.
 */
export function finite(value: number): number {
  if (!Number.isFinite(value)) throw new Error('Quantity must be finite')
  return value
}

/**
 * Reject zero and negative durations, scales and TPS.
 * @returns The validated positive value.
 * @param value - Numeric value to validate or convert.
 */
export function positive(value: number): number {
  if (finite(value) <= 0) throw new Error('Value must be positive')
  return value
}

/** Immutable canonical multiplier and atomic dimension map. */
export interface NormalizedUnit {
  scale: number
  dimensions: Readonly<Record<string, number>>
}

/** Freeze a detached unit data tree, preserving its original serialized shape.
 * @param value - Cloned unit data or one of its branches.
 * @returns The same data, frozen at every level.
 */
export function freezeUnitData<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  const prototype: unknown = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null)
    throw new Error('Unit snapshots must contain plain data')
  Object.freeze(value)
  Object.values(value as Record<string, unknown>).forEach(freezeUnitData)
  return value
}

/** Registry owns expansion and all conversion rules. */
export class UnitRegistry {
  readonly definitions: readonly UnitDefinition[]
  readonly prefixes: readonly PrefixDefinition[]

  /** Build a validated immutable registry.
   * @param definitions - Atomic and explicitly derived unit definitions.
   * @param prefixes - Independently registered scale prefixes.
   */
  constructor(definitions: readonly UnitDefinition[], prefixes: readonly PrefixDefinition[]) {
    this.definitions = freezeUnitData(
      structuredClone(definitions).map(d => ({ ...d, derived: d.derived })),
    )
    this.prefixes = freezeUnitData(structuredClone(prefixes))
    for (const rows of [this.definitions, this.prefixes]) {
      if (new Set(rows.map(r => r.id)).size !== rows.length)
        throw new Error('Duplicate unit/prefix identity')
      if (rows.some(r => !r.id)) throw new Error('Empty unit/prefix identity')
    }
    this.prefixes.forEach(p => positive(p.scale))
    this.definitions.forEach(d => {
      positive(d.scale ?? 1)
      finite(d.offset ?? 0)
      this.normalize([{ baseUnitId: d.id, exponent: 1 }], [], true)
    })
    Object.freeze(this)
  }

  /** Resolve an expression's base unit in this registry snapshot.
   * @param id - Unit definition identity.
   * @returns Registered unit definition.
   */
  definition(id: string): UnitDefinition {
    const definition = this.definitions.find(unit => unit.id === id)
    if (!definition) throw new Error(`Unknown unit: ${id}`)
    return definition
  }

  /** Expand and sort a unit product without losing its multiplier.
   * @param expression - Structured factors to normalize.
   * @param ancestors - Definition identities visited during expansion.
   * @param allowOffset - Allow a definition-only validation of affine units.
   * @returns Canonical multiplier and atomic exponents.
   */
  normalize(
    expression: UnitExpression,
    ancestors: string[] = [],
    allowOffset = false,
  ): NormalizedUnit {
    let scale = 1
    const dimensions: Record<string, number> = {}
    Object.setPrototypeOf(dimensions, null)
    for (const factor of expression) {
      if (!Number.isSafeInteger(factor.exponent)) throw new Error('Unit powers must be integers')
      const def = this.definition(factor.baseUnitId)
      if (ancestors.includes(def.id)) throw new Error(`Cyclic unit definition: ${def.id}`)
      if (def.offset && !allowOffset)
        throw new Error('Affine absolute units cannot participate in linear algebra')
      const prefix =
        factor.prefixId === undefined
          ? undefined
          : this.prefixes.find(p => p.id === factor.prefixId)
      if (factor.prefixId !== undefined && !prefix)
        throw new Error(`Unknown prefix: ${factor.prefixId}`)
      const expanded = def.derived
        ? this.normalize(def.derived, [...ancestors, def.id])
        : { scale: 1, dimensions: { [def.id]: 1 } }
      scale = multiplyFinite(
        scale,
        powIntegerFinite(
          multiplyFinite(
            multiplyFinite(def.scale ?? 1, prefix?.scale ?? 1, `Unit ${def.id} prefix`),
            expanded.scale,
            `Unit ${def.id} scale`,
          ),
          factor.exponent,
          `Unit ${def.id} power`,
        ),
        `Unit ${def.id} product`,
      )
      for (const [id, exponent] of Object.entries(expanded.dimensions)) {
        const product = exponent * factor.exponent
        if (!Number.isSafeInteger(product)) throw new Error('Unit power overflow')
        const sum = (dimensions[id] ?? 0) + product
        if (!Number.isSafeInteger(sum)) throw new Error('Unit power overflow')
        dimensions[id] = sum
      }
    }
    return {
      scale,
      dimensions: Object.fromEntries(
        Object.entries(dimensions)
          .filter(([, e]) => e !== 0)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    }
  }
}
