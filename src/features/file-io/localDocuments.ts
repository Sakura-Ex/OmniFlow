import { UtcDateTimeSchema } from '@/common/schemas/dateTime.schema'
import { z } from 'zod'
import { db, type StoredLocalDocumentRecord } from '@/common/db/omniflowDb'
import { generateId } from '@/common/utils/id'
import { documentKey } from '@/common/utils/saveBaseline'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  type PersistedCanvasDocument,
} from './canvasDocument'

const nameSchema = z.string().trim().min(1).max(200)
const metadata = z
  .object({
    id: z
      .string()
      .min(1)
      .refine(
        value => value.trim() === value,
        'Local document identity must not contain surrounding whitespace',
      ),
    name: nameSchema,
    createdAt: UtcDateTimeSchema,
    updatedAt: UtcDateTimeSchema,
    openedAt: UtcDateTimeSchema.nullable(),
    document: z.unknown(),
  })
  .strict()

/** Detached current-format document with its independent local identity. */
export interface LocalDocumentRecord extends Omit<StoredLocalDocumentRecord, 'document'> {
  document: PersistedCanvasDocument
}

/** Validate local metadata and reconstruct only the current canvas format.
 * @param value - Untrusted database record.
 * @returns Canonical detached record.
 */
function readLocalDocumentRecord(value: unknown): LocalDocumentRecord {
  const parsed = metadata.parse(value)
  return { ...parsed, document: encodeCanvasDocument(readCanvasDocument(parsed.document).document) }
}

/** Validate an encoder result before it crosses into persistent storage.
 * @param document - Current compact snapshot emitted by the document encoder.
 * @returns Canonical snapshot that the persistent reader can reconstruct.
 */
function capturedLocalDocument(document: PersistedCanvasDocument): PersistedCanvasDocument {
  return encodeCanvasDocument(readCanvasDocument(document).document)
}

/** Save a new independent named copy, capturing all input before awaiting storage.
 * @param name - User-provided name, trimmed and bounded to 200 characters.
 * @param document - Internal compact snapshot produced by captureDocument/encodeCanvasDocument.
 * @returns The new copy with an independent identity.
 */
export async function createLocalDocument(
  name: string,
  document: PersistedCanvasDocument,
): Promise<LocalDocumentRecord> {
  const now = new Date().toISOString()
  const captured = {
    id: generateId(),
    name: nameSchema.parse(name),
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    document: capturedLocalDocument(document),
  }
  await db.localDocuments.add(captured)
  return captured
}

/** Read one named local document without altering its recent-open timestamp.
 * @param id - Persistent local document identity.
 * @returns Validated detached record, or undefined if missing.
 */
export async function readLocalDocument(id: string): Promise<LocalDocumentRecord | undefined> {
  const stored = await db.localDocuments.get(id)
  return stored === undefined ? undefined : readLocalDocumentRecord(stored)
}

/** List local documents without dropping malformed or hidden-from-recent records.
 * @returns Valid records ordered by update time, plus individually reported issues.
 */
export async function listLocalDocuments(): Promise<{
  records: LocalDocumentRecord[]
  issues: Array<{ id: string; message: string }>
}> {
  const stored = await db.localDocuments.toArray()
  const records: LocalDocumentRecord[] = [],
    issues: Array<{ id: string; message: string }> = []
  for (const record of stored) {
    try {
      records.push(readLocalDocumentRecord(record))
    } catch (failure) {
      issues.push({ id: record.id, message: String(failure) })
    }
  }
  records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  return { records, issues }
}

/** Replace a named copy only if its persisted inputs still match the opened baseline.
 * @param id - Existing local identity.
 * @param expectedDocumentKey - Canonical documentKey of the previously read document.
 * @param document - Internal compact snapshot, detached before awaiting the write lock.
 * @returns Updated record; conflicts and missing records leave storage unchanged.
 */
export async function updateLocalDocument(
  id: string,
  expectedDocumentKey: string,
  document: PersistedCanvasDocument,
): Promise<LocalDocumentRecord> {
  const captured = capturedLocalDocument(document)
  return db.transaction('rw', db.localDocuments, async () => {
    const stored = await db.localDocuments.get(id)
    if (!stored) throw new Error('Local document no longer exists')
    const existing = readLocalDocumentRecord(stored)
    if (documentKey(existing.document) !== expectedDocumentKey)
      throw new Error(
        'Local document changed since it was opened; save an independent copy or reopen it',
      )
    const now = new Date().toISOString()
    const updated = { ...existing, updatedAt: now, openedAt: now, document: captured }
    await db.localDocuments.put(updated)
    return updated
  })
}

/** Record a successful open while preserving document contents and update time.
 * @param id - Existing local identity.
 * @returns The current record with a refreshed recent-open timestamp.
 */
export async function markLocalDocumentOpened(id: string): Promise<LocalDocumentRecord> {
  return db.transaction('rw', db.localDocuments, async () => {
    const stored = await db.localDocuments.get(id)
    if (!stored) throw new Error('Local document no longer exists')
    const updated = { ...readLocalDocumentRecord(stored), openedAt: new Date().toISOString() }
    await db.localDocuments.put(updated)
    return updated
  })
}

/** Hide a document from recents without deleting the saved copy.
 * @param id - Existing local identity.
 * @returns Updated record, still available through the complete local-document list.
 */
export async function hideLocalDocumentFromRecent(id: string): Promise<LocalDocumentRecord> {
  return db.transaction('rw', db.localDocuments, async () => {
    const stored = await db.localDocuments.get(id)
    if (!stored) throw new Error('Local document no longer exists')
    const updated = { ...readLocalDocumentRecord(stored), openedAt: null }
    await db.localDocuments.put(updated)
    return updated
  })
}
