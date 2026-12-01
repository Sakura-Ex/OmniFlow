import { useEffect, useRef, useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { readRecipeLibrary, type InspectedRecipeLibrarySnapshot } from './library'

/** Own catalog reads and the panel's serialized storage operation lifetime.
 * @returns Current catalog, operation feedback and guarded storage actions.
 */
export function useRecipeLibraryOperations() {
  const { t } = useTranslation()
  const [library, setLibrary] = useState<InspectedRecipeLibrarySnapshot>({
    entries: [],
    heads: [],
    issues: [],
    storage: { entryIds: [], sourceKeys: [] },
  })
  const [busy, setBusy] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const lifetime = useRef({ active: false, operation: 0, read: 0, busy: false, backupBusy: false })

  useEffect(() => {
    const state = lifetime.current,
      read = ++state.read
    state.active = true
    void readRecipeLibrary().then(
      value => {
        if (state.active && read === state.read) setLibrary(value)
      },
      (cause: unknown) => {
        if (state.active && read === state.read) setCatalogError(String(cause))
      },
    )
    return () => {
      state.active = false
      ++state.operation
      ++state.read
    }
  }, [])

  /**
   * Run a library action while serializing writes and suppressing stale updates.
   * @param action - Action that receives a predicate for checking whether its result is still current.
   * @returns A promise that settles after the action and panel cleanup.
   */
  const run = async (action: (current: () => boolean) => Promise<void>) => {
    const state = lifetime.current
    if (!state.active || state.busy || state.backupBusy) return
    state.busy = true
    const operation = ++state.operation
    /**
     * Check whether this action still owns updates to the mounted panel.
     * @returns Whether the panel is active and the operation ID still matches.
     */
    const current = () => state.active && operation === state.operation
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await action(current)
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (current()) {
        state.busy = false
        setBusy(false)
      }
    }
  }
  /**
   * Read the catalog and display it only if this is still the latest read.
   * @returns The catalog snapshot read by this call.
   */
  const reload = async () => {
    const state = lifetime.current,
      read = ++state.read
    setCatalogError('')
    const snapshot = await readRecipeLibrary()
    if (state.active && read === state.read) setLibrary(snapshot)
    return snapshot
  }
  /**
   * Reload the visible catalog and report refresh failures for the active operation.
   * @param current - Predicate that tests whether the committed operation still owns updates.
   * @returns A promise that settles after the reload attempt.
   */
  const refreshAfterCommit = async (current: () => boolean) => {
    try {
      await reload()
    } catch (cause) {
      if (current())
        setError(
          t('library.refreshFailed', {
            error: cause instanceof Error ? cause.message : String(cause),
          }),
        )
    }
  }
  /** Track backup ownership. A committed restore supersedes older reads when it reloads the catalog.
   * @param value - Whether the backup controls own the storage operation.
   */
  const changeBackupBusy = (value: boolean) => {
    lifetime.current.backupBusy = value
    setBackupBusy(value)
  }
  return {
    library,
    catalogError,
    busy,
    backupBusy,
    error,
    status,
    setStatus,
    run,
    reload,
    refreshAfterCommit,
    changeBackupBusy,
  }
}
