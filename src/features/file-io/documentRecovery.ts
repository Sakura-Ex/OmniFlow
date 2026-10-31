import { UtcDateTimeSchema } from '@/common/schemas/dateTime.schema'
import { z } from 'zod'
import { db, type StoredDocumentRecoveryRecord } from '@/common/db/omniflowDb'
import { documentKey } from '@/common/utils/saveBaseline'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  type PersistedCanvasDocument,
} from './canvasDocument'

const metadata = z
  .object({
    id: z
      .string()
      .min(1)
      .refine(
        value => value.trim() === value,
        'Recovery identity must not contain surrounding whitespace',
      ),
    createdAt: UtcDateTimeSchema,
    updatedAt: UtcDateTimeSchema,
    reason: z.enum(['automatic', 'before_restore']),
    revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    document: z.unknown(),
  })
  .strict()
  .refine(
    record => record.reason !== 'before_restore' || record.revision === 0,
    'Preserved originals have revision zero',
  )

/** A validated detached recovery input; revision orders writes within one automatic session. */
export interface DocumentRecoveryRecord extends Omit<StoredDocumentRecoveryRecord, 'document'> {
  document: PersistedCanvasDocument
}

/** Validate recovery metadata and canonicalize only the current compact document format.
 * @param value - Untrusted recovery record, including its complete captured inputs.
 * @returns Independent current-format record; unsupported or corrupt contents throw.
 */
export function readDocumentRecovery(value: unknown): DocumentRecoveryRecord {
  const parsed = metadata.parse(value)
  const { document } = readCanvasDocument(parsed.document)
  return { ...parsed, document: encodeCanvasDocument(document) }
}

/** Persist one automatic session revision or an immutable original before restoration.
 * Capture precedes every await. The transaction compares revisions under the same
 * IndexedDB write lock, so delayed older writes cannot replace a newer snapshot.
 * @param record - Reviewed record; automatic IDs identify one document session.
 * @returns Saved, idempotent unchanged, or an ignored older automatic revision.
 */
export async function saveDocumentRecovery(
  record: DocumentRecoveryRecord,
): Promise<'saved' | 'unchanged' | 'stale'> {
  const captured = readDocumentRecovery(record)
  return db.transaction('rw', db.documentRecovery, async () => {
    const stored = await db.documentRecovery.get(captured.id)
    if (!stored) {
      await db.documentRecovery.add(captured)
      return 'saved'
    }
    const existing = readDocumentRecovery(stored)
    if (existing.reason !== captured.reason || existing.createdAt !== captured.createdAt)
      throw new Error('Recovery identity already belongs to another session or preserved original')
    if (existing.reason === 'before_restore') {
      if (documentKey(existing) !== documentKey(captured))
        throw new Error('Preserved recovery originals cannot be overwritten')
      return 'unchanged'
    }
    if (captured.revision < existing.revision) return 'stale'
    if (captured.revision === existing.revision) {
      if (documentKey(existing.document) !== documentKey(captured.document))
        throw new Error('Recovery revision already belongs to different content')
      return 'unchanged'
    }
    // Even equal content must advance the high-water mark: A1 → delayed B2 → A3
    // must never let B2 win merely because A3 matches the older stored contents.
    await db.documentRecovery.put(captured)
    return 'saved'
  })
}

/** Read and revalidate the exact source just before a restoration transaction.
 * @param id - Selected recovery identity.
 * @returns Detached current record, or undefined when the record no longer exists.
 */
export async function getDocumentRecovery(id: string): Promise<DocumentRecoveryRecord | undefined> {
  const stored = await db.documentRecovery.get(id)
  return stored === undefined ? undefined : readDocumentRecovery(stored)
}

/** List valid snapshots while retaining and reporting every corrupt record.
 * @returns Most recently updated records and per-record issues; nothing is deleted or repaired.
 */
export async function listDocumentRecovery(): Promise<{
  records: DocumentRecoveryRecord[]
  issues: Array<{ id: string; message: string }>
}> {
  // An indexed orderBy would silently omit malformed rows missing updatedAt.
  const stored = await db.documentRecovery.toArray()
  const records: DocumentRecoveryRecord[] = [],
    issues: Array<{ id: string; message: string }> = []
  for (const record of stored) {
    try {
      records.push(readDocumentRecovery(record))
    } catch (failure) {
      issues.push({ id: record.id, message: String(failure) })
    }
  }
  records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  return { records, issues }
}
