import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '@/common/i18n'
import type { RunDocumentOperation } from '@/common/types/documentOperation'
import { documentKey } from '@/common/utils/saveBaseline'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import {
  planClipboardPaste,
  resolveClipboardPaste,
  type ClipboardPastePlan,
  type ClipboardPasteChoices,
  type ResolvedClipboardPaste,
} from '../clipboardPastePlan'
import type { ParsedCanvasDocument } from '../canvasDocument'
import { type ClipboardSession, systemClipboard } from '../clipboardSession'
import type { ClipboardCutSnapshot } from '../clipboardCutSnapshot'

/** Presentation of one pending paste; the hook owns decisions and resolution. */
export interface ClipboardPasteReview {
  plan: ClipboardPastePlan
  choices: ClipboardPasteChoices
  resolved?: ResolvedClipboardPaste
  error: string
  changed: boolean
  onChange: (choices: ClipboardPasteChoices) => void
  onConfirm: () => void
  onCancel: () => void
}

/** Read only the receiving document owners, never selection or calculation state.
 * @returns Current target inputs for the pure domain planner.
 */
export function pasteTarget() {
  const { categories, overrides, entries } = useGlobalResourceTable.getState()
  return {
    environment: useSettingsStore.getState().units,
    registry: { categories, overrides, entries },
  }
}

/** Compare the effects an author reviewed, excluding unrelated target declarations.
 * @param plan - Relevant definitions and TPS.
 * @param resolved - Actual additions, overwrites and identity mappings.
 * @returns Stable identity of the review summary.
 */
function reviewKey(plan: ClipboardPastePlan, resolved: ResolvedClipboardPaste): string {
  return documentKey({
    conflicts: plan.conflicts,
    tpsChange: plan.tpsChange,
    addedUnits: resolved.addedUnits,
    addedPrefixes: resolved.addedPrefixes,
    replacedUnits: resolved.replacedUnits,
    replacedPrefixes: resolved.replacedPrefixes,
    unitIds: resolved.unitIds,
    prefixIds: resolved.prefixIds,
  })
}

/** Document and clipboard capabilities used to authorize and apply a paste. */
type PasteParams = {
  session: ClipboardSession<unknown, ClipboardCutSnapshot>
  getDocumentIdentity: () => unknown
  runDocumentOperation: RunDocumentOperation
  pastePayload: (payload: ParsedCanvasDocument, offset: number) => void
}

/** Own the paste lifetime and review while applying changes through the clipboard transaction.
 * @param params - Shared clipboard session, authorization and document mutation.
 * @param params.session - Clipboard session shared with copy and cut.
 * @param params.getDocumentIdentity - Read the destination session identity.
 * @param params.runDocumentOperation - Authorize and stage the final paste.
 * @param params.pastePayload - Apply the resolved graph and dependencies in one transaction.
 * @returns Current review, completion notice and paste command.
 */
export function useClipboardPaste({
  session,
  getDocumentIdentity,
  runDocumentOperation,
  pastePayload,
}: PasteParams) {
  const [pasteReview, setPasteReview] = useState<ClipboardPasteReview | null>(null)
  const [pasteNotice, setPasteNotice] = useState<Pick<
    ResolvedClipboardPaste,
    'addedUnits' | 'addedPrefixes'
  > | null>(null)
  const pending = useRef<{
    controller: AbortController
    refresh?: () => void
    isCurrent: () => boolean
  } | null>(null)
  useEffect(() => {
    session.attach()
    /** Abort an obsolete paste or ask its active review to refresh bounds and conflicts. */
    const refresh = () => {
      const operation = pending.current
      if (operation && !operation.isCurrent()) operation.controller.abort()
      else operation?.refresh?.()
    }
    const stop = [useSettingsStore.subscribe(refresh), useGlobalResourceTable.subscribe(refresh)]
    return () => {
      session.detach()
      pending.current?.controller.abort()
      stop.forEach(dispose => dispose())
    }
  }, [session])
  useEffect(() => {
    if (pending.current && !pending.current.isCurrent()) pending.current.controller.abort()
  })

  /** Read the clipboard, review dependency conflicts and recheck the destination before committing. */
  const handlePaste = useCallback(async () => {
    pending.current?.controller.abort()
    const paste = session.beginPaste(getDocumentIdentity())
    const controller = new AbortController()
    /**
     * Check whether the paste can update the active document and panel.
     * @returns Whether this paste is active and its abort signal remains clear.
     */
    const isCurrent = () =>
      !controller.signal.aborted && session.isPasteCurrent(paste, getDocumentIdentity())
    const operation: NonNullable<typeof pending.current> = { controller, isCurrent }
    pending.current = operation
    let choices: ClipboardPasteChoices = {},
      accepted: string | undefined
    let previous: ClipboardPastePlan | undefined
    /**
     * Rebuild the paste plan from current document state and retain choices for unchanged conflicts.
     * @param input - Clipboard payload being prepared.
     * @returns The refreshed paste plan.
     */
    const updatePlan = (input: unknown) => {
      const plan = planClipboardPaste(input, pasteTarget())
      if (previous) {
        /**
         * Keep resolutions for unit conflicts whose definitions have stayed the same.
         * @param kind - Kind of definition to filter.
         * @param values - Previous resolutions keyed by definition ID.
         * @returns The surviving resolutions.
         */
        const retain = (
          kind: 'unit' | 'prefix',
          values: Readonly<Record<string, 'current' | 'source' | 'rename'>> | undefined,
        ) =>
          Object.fromEntries(
            plan.conflicts
              .filter(
                conflict =>
                  conflict.kind === kind &&
                  previous?.conflicts.some(
                    old =>
                      old.kind === kind &&
                      old.id === conflict.id &&
                      documentKey(old) === documentKey(conflict),
                  ),
              )
              .flatMap(conflict => {
                const choice = values?.[conflict.id]
                return choice ? [[conflict.id, choice] as const] : []
              }),
          )
        choices = {
          units: retain('unit', choices.units),
          prefixes: retain('prefix', choices.prefixes),
          acceptTargetTps:
            documentKey(previous.tpsChange) === documentKey(plan.tpsChange) &&
            choices.acceptTargetTps,
        }
      }
      previous = plan
      return plan
    }
    try {
      let payload: unknown, text: string | undefined
      try {
        const clipboard = systemClipboard()
        if (clipboard?.readText) text = await clipboard.readText()
      } catch {
        /* Only unavailable/denied system reads may use the explicit tab-local copy. */
      }
      if (!isCurrent()) return
      if (text === undefined) payload = session.fallback()
      else {
        if (!text.trim()) {
          alert(t('shell.clipboardEmpty'))
          return
        }
        payload = JSON.parse(text)
      }
      if (!payload || !updatePlan(payload).document.ui.nodes.length) return
      const input = payload
      const result = await runDocumentOperation({
        signal: controller.signal,
        authorizeFirst: true,
        /**
         * Abort the paste if the document or operation changed while awaiting user action.
         * @throws DOMException with the AbortError name when the paste is obsolete.
         */
        verify: () => {
          if (!isCurrent()) {
            controller.abort()
            throw new DOMException('Paste cancelled', 'AbortError')
          }
        },
        /**
         * Resolve conflicts in the current destination and wait for review before staging a paste.
         * @param ready - Callback that registers the final document mutation.
         */
        prepare: async ready => {
          while (isCurrent()) {
            const plan = updatePlan(input)
            const complete =
              plan.conflicts.every(
                conflict =>
                  (conflict.kind === 'unit' ? choices.units : choices.prefixes)?.[conflict.id],
              ) &&
              (!plan.tpsChange || choices.acceptTargetTps)
            let resolved: ResolvedClipboardPaste | undefined
            if (complete) {
              try {
                resolved = resolveClipboardPaste(plan, choices)
              } catch (error) {
                if (!plan.requiresConfirmation) throw error
              }
            }
            if (
              !plan.requiresConfirmation ||
              (resolved && accepted === reviewKey(plan, resolved))
            ) {
              const final = resolved ?? resolveClipboardPaste(plan, choices)
              ready(() => {
                pastePayload(final.document, session.nextPasteOffset(30))
                session.completePaste()
                setPasteNotice(
                  final.addedUnits.length || final.addedPrefixes.length
                    ? { addedUnits: final.addedUnits, addedPrefixes: final.addedPrefixes }
                    : null,
                )
              })
              return
            }
            await new Promise<void>(resume => {
              let displayedKey: string | undefined,
                changed = false
              /** Clean up the review and resume the pending paste when it is confirmed or aborted. */
              const finish = () => {
                controller.signal.removeEventListener('abort', finish)
                operation.refresh = undefined
                if (pending.current === operation) setPasteReview(null)
                resume()
              }
              /**
               * Refresh the conflicts and preview against the latest document state.
               * @param targetChanged - Whether the destination changed since the previous review.
               */
              const refresh = (targetChanged = false) => {
                if (!isCurrent()) {
                  controller.abort()
                  return
                }
                try {
                  const latest = updatePlan(input)
                  let preview: ResolvedClipboardPaste | undefined,
                    error = ''
                  const complete =
                    latest.conflicts.every(
                      conflict =>
                        (conflict.kind === 'unit' ? choices.units : choices.prefixes)?.[
                          conflict.id
                        ],
                    ) &&
                    (!latest.tpsChange || choices.acceptTargetTps)
                  if (complete) {
                    try {
                      preview = resolveClipboardPaste(latest, choices)
                    } catch (failure) {
                      error = failure instanceof Error ? failure.message : String(failure)
                    }
                  }
                  const key = documentKey({
                    conflicts: latest.conflicts,
                    tps: latest.tpsChange,
                    missingUnits: latest.missingUnits,
                    missingPrefixes: latest.missingPrefixes,
                    effects: preview ? reviewKey(latest, preview) : null,
                  })
                  if (targetChanged && displayedKey !== undefined && displayedKey !== key)
                    changed = true
                  displayedKey = key
                  setPasteReview({
                    plan: latest,
                    choices,
                    resolved: preview,
                    error,
                    changed,
                    /**
                     * Store updated conflict choices and recompute the preview.
                     * @param next - Next set of paste conflict choices.
                     */
                    onChange: next => {
                      choices = next
                      refresh()
                    },
                    /** Compare the reviewed plan with current state before accepting the preview. */
                    onConfirm: () => {
                      // Re-read synchronously; a click may precede React's next rendering of store changes.
                      const fresh = updatePlan(input)
                      if (
                        !preview ||
                        documentKey(fresh.conflicts) !== documentKey(latest.conflicts) ||
                        documentKey(fresh.tpsChange) !== documentKey(latest.tpsChange)
                      ) {
                        refresh()
                        return
                      }
                      const final = resolveClipboardPaste(fresh, choices)
                      if (reviewKey(fresh, final) !== reviewKey(latest, preview)) {
                        refresh()
                        return
                      }
                      accepted = reviewKey(fresh, final)
                      finish()
                    },
                    /**
                     * Abort the paste without changing the destination.
                     * @returns {void} Sends the abort signal to the pending review.
                     */
                    onCancel: () => controller.abort(),
                  })
                } catch (failure) {
                  if (isCurrent())
                    alert(failure instanceof Error ? failure.message : String(failure))
                  controller.abort()
                }
              }
              /**
               * Refresh the paste review after a change to the destination.
               * @returns {void}
               */
              operation.refresh = () => refresh(true)
              controller.signal.addEventListener('abort', finish, { once: true })
              refresh()
            })
          }
        },
      })
      if (result.status === 'cancelled') controller.abort()
    } catch (error) {
      if (isCurrent()) alert(error instanceof Error ? error.message : String(error))
    } finally {
      controller.abort()
      if (pending.current === operation) {
        pending.current = null
        setPasteReview(null)
      }
    }
  }, [getDocumentIdentity, pastePayload, runDocumentOperation, session])

  return {
    pasteReview,
    pasteNotice,
    /**
     * Clear the status notice from the last paste.
     * @returns {void} Clears the pending notice in component state.
     */
    dismissPasteNotice: () => setPasteNotice(null),
    handlePaste,
  }
}
