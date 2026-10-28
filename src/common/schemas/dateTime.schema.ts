import { z } from 'zod'

/** Persisted UTC timestamps retain minute, second and fractional-second precision. */
export const UtcDateTimeSchema = z.iso.datetime().or(z.iso.datetime({ precision: -1 }))
