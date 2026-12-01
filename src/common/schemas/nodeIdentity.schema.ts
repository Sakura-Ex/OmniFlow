import { z } from 'zod'

/**
 * Detect the prototype key reserved by object-backed node lookups.
 * @param id - Identifier to check.
 * @returns Whether the trimmed identifier is the reserved prototype key.
 */
const reservedIdentity = (id: string) => id.trim() === '__proto__'
const reservedMessage = 'Unsupported identity: __proto__'

/** Node identities must survive both object dictionaries and persisted JSON. */
export const NodeIdentitySchema = z
  .string()
  .refine(id => id.trim().length > 0, 'Identity must not be blank')
  .refine(id => !reservedIdentity(id), reservedMessage)

/** Reject reserved identity keys before Zod records can silently discard them.
 * @param key - Existing constraints on the dictionary's identities.
 * @param value - Schema for each stored value.
 * @returns A record parser retaining its existing value and key validation.
 */
export function identityRecord<Value extends z.ZodType>(key: z.ZodString, value: Value) {
  return z.preprocess(
    (input, context) => {
      if (input !== null && typeof input === 'object') {
        for (const id of Object.keys(input)) {
          if (reservedIdentity(id))
            context.addIssue({ code: 'custom', path: [id], message: reservedMessage })
        }
      }
      return input
    },
    z.record(key, value),
  )
}
