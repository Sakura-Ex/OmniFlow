import type { PersistedCanvasDocument } from './canvasDocument'

/** Identifies one copy or cut through the shared system clipboard writer. */
export type ClipboardWriteTicket = {
  readonly revision: number
}

/** Identifies the document state owned by one cut. */
type ClipboardCutTicket<TIdentity, TSnapshot> = ClipboardWriteTicket & {
  readonly identity: TIdentity
  readonly snapshot: TSnapshot
}

/** Identifies one pending external clipboard read. */
type ClipboardPasteTicket<TIdentity> = {
  readonly revision: number
  readonly identity: TIdentity
}

/** Owns tab-local clipboard state and the lifetime of asynchronous operations.
 *
 * The session is private to one mounted clipboard command surface. System
 * writes use a separate module-level coordinator because they outlive mounts.
 */
export class ClipboardSession<TIdentity, TSnapshot> {
  private readonly sameSnapshot: (left: TSnapshot, right: TSnapshot) => boolean
  private attached = true
  private writeRevision = 0
  private pasteRevision = 0
  private currentWrite: ClipboardWriteTicket | null = null
  private currentCut: ClipboardCutTicket<TIdentity, TSnapshot> | null = null
  private currentPaste: ClipboardPasteTicket<TIdentity> | null = null
  private buffer: PersistedCanvasDocument | null = null
  private pasteCount = 0

  /**
   * @param sameSnapshot - Whether two captured document states are equivalent.
   */
  constructor(sameSnapshot: (left: TSnapshot, right: TSnapshot) => boolean) {
    this.sameSnapshot = sameSnapshot
  }

  /** Reactivate a session after a Strict Mode effect replay.
   * @returns Nothing.
   */
  attach(): void {
    this.attached = true
  }

  /** Invalidate every operation that could later write the shared stores.
   * @returns Nothing.
   */
  detach(): void {
    this.attached = false
    this.writeRevision += 1
    this.pasteRevision += 1
    this.currentWrite = null
    this.currentCut = null
    this.currentPaste = null
  }

  /** Start a copy or duplicate, superseding any earlier write operation.
   * @returns The new write ownership ticket.
   */
  beginCopy(): ClipboardWriteTicket {
    return this.beginWrite()
  }

  /** Start a cut over one exact document state.
   * @param identity - Identity of the receiving document.
   * @param snapshot - Authoritative state the cut may delete.
   * @returns The cut ownership ticket.
   */
  beginCut(identity: TIdentity, snapshot: TSnapshot): ClipboardCutTicket<TIdentity, TSnapshot> {
    const write = this.beginWrite()
    const cut = { ...write, identity, snapshot }
    this.currentCut = cut
    return cut
  }

  /** Retain a tab-local copy immediately, before the system write settles.
   * @param ticket - Copy operation claiming the fallback.
   * @param payload - Document retained for paste fallback.
   * @returns Nothing.
   */
  retainCopy(ticket: ClipboardWriteTicket, payload: PersistedCanvasDocument): void {
    if (this.isWriteCurrent(ticket)) this.buffer = payload
  }

  /** Commit a successful system write as the tab-local fallback.
   * @param ticket - Copy or cut whose write succeeded.
   * @param payload - Document accepted by the system clipboard.
   * @returns Nothing.
   */
  completeWrite(ticket: ClipboardWriteTicket, payload: PersistedCanvasDocument): void {
    this.retainCopy(ticket, payload)
  }

  /** Whether a cut still owns the write revision and the captured document.
   * @param ticket - Cut being committed.
   * @param identity - Identity currently presented by the application.
   * @param snapshot - Current authoritative document state.
   * @returns Whether the cut may modify the shared stores.
   */
  isCutCurrent(
    ticket: ClipboardCutTicket<TIdentity, TSnapshot>,
    identity: TIdentity,
    snapshot: TSnapshot,
  ): boolean {
    return (
      this.attached &&
      this.currentWrite?.revision === ticket.revision &&
      this.currentCut === ticket &&
      ticket.identity === identity &&
      this.sameSnapshot(ticket.snapshot, snapshot)
    )
  }

  /** Finish a cut before deleting so it cannot be committed twice.
   *
   * The caller must pass isCutCurrent and complete without yielding or invoking
   * code that changes clipboard ownership between the check and completion.
   * @returns Nothing.
   */
  completeCut(): void {
    this.writeRevision += 1
    this.currentWrite = null
    this.currentCut = null
  }

  /** Abandon a cut that cannot write without superseding a newer operation.
   * @param ticket - Cut to abandon.
   * @returns Nothing.
   */
  cancelCut(ticket: ClipboardCutTicket<TIdentity, TSnapshot>): void {
    if (this.currentCut === ticket) {
      this.currentWrite = null
      this.currentCut = null
    }
  }

  /** Start a paste and supersede any earlier pending read.
   * @param identity - Identity of the receiving document.
   * @returns The paste ownership ticket.
   */
  beginPaste(identity: TIdentity): ClipboardPasteTicket<TIdentity> {
    const paste = { revision: ++this.pasteRevision, identity }
    this.currentPaste = paste
    return paste
  }

  /** Whether a delayed paste still owns the current mount and document.
   * @param ticket - Paste operation being resumed.
   * @param identity - Identity currently presented by the application.
   * @returns Whether the paste may continue.
   */
  isPasteCurrent(ticket: ClipboardPasteTicket<TIdentity>, identity: TIdentity): boolean {
    return this.attached && this.currentPaste === ticket && ticket.identity === identity
  }

  /** Read the tab-local fallback produced by copy, duplicate, or a successful cut.
   * @returns The current fallback document, if any.
   */
  fallback(): PersistedCanvasDocument | null {
    return this.buffer
  }

  /** Return the next paste offset without advancing it before the edit succeeds.
   * @param step - Offset increment for one paste.
   * @returns The next offset.
   */
  nextPasteOffset(step: number): number {
    return step * (this.pasteCount + 1)
  }

  /** Record a successful paste and release its document ownership.
   *
   * The caller must pass isPasteCurrent, apply the edit and complete without
   * yielding or re-entering clipboard commands. Failed edits must not complete.
   * @returns Nothing.
   */
  completePaste(): void {
    this.pasteCount += 1
    this.currentPaste = null
  }

  /** Record a successful synchronous duplicate offset.
   * @returns Nothing.
   */
  recordDuplicate(): void {
    this.pasteCount += 1
  }

  /** Supersede any existing write operation.
   * @returns The new write ownership ticket.
   */
  private beginWrite(): ClipboardWriteTicket {
    const ticket = { revision: ++this.writeRevision }
    this.currentWrite = ticket
    this.currentCut = null
    return ticket
  }

  /** Whether a copy still owns the latest write operation.
   * @param ticket - Copy operation being checked.
   * @returns Whether the copy may update fallback state.
   */
  private isWriteCurrent(ticket: ClipboardWriteTicket): boolean {
    return this.attached && this.currentWrite?.revision === ticket.revision
  }
}

/** Read the text clipboard methods available in the current browser context.
 * @returns Browser-owned clipboard, with independently optional read and write capabilities.
 */
export function systemClipboard(): Partial<Pick<Clipboard, 'readText' | 'writeText'>> | undefined {
  return navigator.clipboard
}

/** Serialises system clipboard writes even when the command hook remounts. */
export class ClipboardWriter {
  private pending: Promise<boolean> | null = null

  /** Write one document after every earlier system write has settled.
   * @param payload - Validated canvas document to copy.
   * @returns Whether the system clipboard accepted the write.
   */
  write(payload: PersistedCanvasDocument): Promise<boolean> {
    /**
     * Serialize the payload to the browser clipboard when the browser allows writing.
     * @returns Whether the system clipboard write succeeded.
     */
    const write = async () => {
      try {
        const clipboard = systemClipboard()
        if (!clipboard?.writeText) return false
        await clipboard.writeText(JSON.stringify(payload))
        return true
      } catch (error) {
        console.warn('clipboard write failed', error)
        return false
      }
    }
    const result = this.pending ? this.pending.then(write) : write()
    this.pending = result
    void result.then(() => {
      if (this.pending === result) this.pending = null
    })
    return result
  }
}

/** Process-wide owner for the system clipboard write order. */
export const clipboardWriter = new ClipboardWriter()
