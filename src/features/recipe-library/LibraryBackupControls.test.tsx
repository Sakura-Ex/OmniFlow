// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, StrictMode } from 'react'
import { button, click, eventually, mount, required } from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import sample from '../../../fixtures/recipes/basic-library.json?raw'
import { getLocale, setLocale, t, type UiTranslationKey } from '@/common/i18n'
import {
  previewRecipeImport,
  readRecipeLibrary,
  type InspectedRecipeLibrarySnapshot,
} from './library'
import { commitLibraryRestore, exportRecipeLibrary, parseLibraryBackup } from './libraryBackup'
import { parseRecipePackage } from './recipePackage'
import { LibraryBackupControls } from './LibraryBackupControls'

// Replace only storage IO. React, translations, codecs, restore planning and
// comparison views retain their real implementations.
vi.mock('./library', async original => ({
  ...(await original<typeof import('./library')>()),
  readRecipeLibrary: vi.fn<typeof readRecipeLibrary>(),
}))
vi.mock('./libraryBackup', async original => ({
  ...(await original<typeof import('./libraryBackup')>()),
  commitLibraryRestore: vi.fn<typeof commitLibraryRestore>(),
}))

/** Control the external IO completion rather than guessing scheduler turns.
 * @returns A pending promise and its completion controls.
 */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
/**
 * Create a catalog with no records, issues, or occupied storage IDs.
 * @returns An empty library fixture.
 */
const empty = (): InspectedRecipeLibrarySnapshot => ({
  entries: [],
  heads: [],
  issues: [],
  storage: { entryIds: [], sourceKeys: [] },
})
/**
 * Convert the sample package into a catalog with matching entry and head records.
 * @returns A populated library fixture.
 */
const catalog = (): InspectedRecipeLibrarySnapshot => {
  const plan = previewRecipeImport(fixtureValue(parseRecipePackage(sample).package), [], empty())
  const entries = plan.rows.map(row => row.candidate)
  const heads = plan.rows.map(row => ({
    key: JSON.stringify([row.candidate.sourceId, row.recipeId]),
    entryId: row.candidate.id,
  }))
  return {
    entries,
    heads,
    issues: [],
    storage: { entryIds: entries.map(entry => entry.id), sourceKeys: heads.map(head => head.key) },
  }
}
const onRestored = vi.fn<() => Promise<void>>()
const onBusyChange = vi.fn<(busy: boolean) => void>()
/**
 * Construct backup controls under Strict Mode to exercise their lifecycle behavior.
 * @param notify - Optional spy for changes to busy state.
 * @returns The Strict Mode test tree.
 */
const controls = (notify = onBusyChange) => (
  <StrictMode>
    <LibraryBackupControls onRestored={onRestored} onBusyChange={notify} />
  </StrictMode>
)
/**
 * Mount the backup controls and open their disclosure panel.
 * @returns The mounted test view.
 */
const render = () => {
  const view = mount(controls())
  click(required<HTMLElement>('summary'))
  expect(required<HTMLDetailsElement>('details').open).toBe(true)
  return view
}
/**
 * Find a backup button from its localized label.
 * @param key - Translation key for the button.
 * @returns The matching button.
 */
const control = (key: UiTranslationKey) => button(t(key))
/**
 * Check if a backup action is currently exposed.
 * @param key - Translation key for the button label.
 * @returns Whether a matching button exists.
 */
const hasControl = (key: UiTranslationKey) =>
  Array.from(document.querySelectorAll('button')).some(element => element.textContent === t(key))
/**
 * Read backup feedback text for an accessibility role.
 * @param role - Role used to select feedback elements.
 * @returns Current messages in document order.
 */
const messages = (role: 'alert' | 'status') =>
  Array.from(document.querySelectorAll(`[role="${role}"]`), element => element.textContent)
/**
 * Find the fieldset that tracks whether backup actions are disabled.
 * @returns The backup fieldset.
 */
const fieldset = () => required<HTMLFieldSetElement>('fieldset')
/**
 * Wait for backup controls to become enabled after an asynchronous operation.
 * @returns A promise that settles when the fieldset is enabled.
 */
const idle = () => eventually(() => expect(fieldset().disabled).toBe(false))
let source: InspectedRecipeLibrarySnapshot, backup: string, ids: string[]

/** Edit the controlled textarea through React's delegated input event.
 * @param value - Backup text supplied by the user.
 */
function enterBackup(value = backup) {
  const textarea = required<HTMLTextAreaElement>('textarea')
  act(() => {
    const descriptor = fixtureValue(
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value'),
    )
    if (descriptor.set === undefined) throw new Error('Expected native textarea value setter')
    descriptor.set.call(textarea, value)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
/**
 * Open the backup editor and preview the fixture with its conflict selections visible.
 * @returns The mounted view after the preview is ready.
 */
const prepare = async () => {
  const view = render()
  enterBackup()
  click(control('library.previewRestore'))
  await idle()
  expect(control('library.restore').matches(':disabled')).toBe(false)
  expect(document.querySelectorAll('select')).toHaveLength(source.heads.length)
  onBusyChange.mockClear()
  return view
}
const originalLocale = getLocale()
beforeEach(() => {
  setLocale('en')
  source = catalog()
  backup = exportRecipeLibrary(source)
  ids = source.entries.map(entry => entry.id)
  vi.mocked(readRecipeLibrary).mockReset().mockResolvedValue(empty())
  vi.mocked(commitLibraryRestore).mockReset().mockResolvedValue(ids)
  onRestored.mockReset().mockResolvedValue(undefined)
  onBusyChange.mockReset()
})
afterEach(() => {
  act(() => setLocale(originalLocale))
  vi.restoreAllMocks()
})

it('retains committed success and consumes the preview even when the awaited refresh fails', async () => {
  await prepare()
  const refresh = deferred<undefined>()
  onRestored.mockReturnValueOnce(refresh.promise)
  click(control('library.restore'))
  await eventually(() => expect(onRestored).toHaveBeenCalledOnce())
  expect(messages('status')).toContain(t('library.restored', { count: ids.length }))
  expect(hasControl('library.restore')).toBe(false)
  expect(fieldset().disabled).toBe(true)
  expect(onBusyChange.mock.calls).toEqual([[true]])
  await act(async () => {
    refresh.reject(new Error('read failed'))
    await refresh.promise.catch(() => {})
  })
  await idle()
  expect(messages('status')).toEqual([t('library.restored', { count: ids.length })])
  expect(messages('alert')).toEqual([t('library.refreshFailed', { error: 'read failed' })])
  expect(hasControl('library.restore')).toBe(false)
  expect(onBusyChange.mock.calls).toEqual([[true], [false]])
})

it('disables sibling controls and submits only once while a restore is pending', async () => {
  await prepare()
  const saved = deferred<string[]>()
  vi.mocked(commitLibraryRestore).mockReturnValueOnce(saved.promise)
  const restore = control('library.restore')
  act(() => {
    restore.click()
    restore.click()
    control('library.exportBackup').click()
  })
  expect(commitLibraryRestore).toHaveBeenCalledOnce()
  expect(readRecipeLibrary).toHaveBeenCalledOnce()
  expect(fieldset().disabled).toBe(true)
  for (const element of document.querySelectorAll(
    'fieldset button, fieldset input, fieldset textarea, fieldset select',
  )) {
    expect(element.matches(':disabled')).toBe(true)
  }
  expect(messages('status')).toEqual([t('library.working')])
  expect(onRestored).not.toHaveBeenCalled()
  expect(onBusyChange.mock.calls).toEqual([[true]])
  await act(async () => {
    saved.resolve(ids)
    await saved.promise
  })
  await idle()
  expect(onRestored).toHaveBeenCalledOnce()
  expect(onBusyChange.mock.calls).toEqual([[true], [false]])
  expect(control('library.exportBackup').matches(':disabled')).toBe(false)
})

it('retains the same reviewed plan and decisions for retry after a failed storage transaction', async () => {
  await prepare()
  vi.mocked(commitLibraryRestore).mockRejectedValueOnce(new Error('storage full'))
  click(control('library.restore'))
  await idle()
  expect(onRestored).not.toHaveBeenCalled()
  expect(messages('alert')).toEqual(['storage full'])
  expect(control('library.restore').matches(':disabled')).toBe(false)
  const first = fixtureValue(vi.mocked(commitLibraryRestore).mock.calls[0])
  expect(first[0].entryIds).toEqual(ids)
  expect(first[1]).toEqual(Object.fromEntries(source.heads.map(head => [head.key, 'accept'])))
  click(control('library.restore'))
  await idle()
  expect(commitLibraryRestore).toHaveBeenCalledTimes(2)
  const second = fixtureValue(vi.mocked(commitLibraryRestore).mock.calls[1])
  expect(second[0]).toBe(first[0])
  expect(second[1]).toEqual(first[1])
  expect(onRestored).toHaveBeenCalledOnce()
  expect(messages('alert')).toEqual([])
  expect(hasControl('library.restore')).toBe(false)
  expect(onBusyChange.mock.calls).toEqual([[true], [false], [true], [false]])
})

it.each(['resolve', 'reject'] as const)(
  'releases the shared lock on real unmount and ignores a late restore %s',
  async outcome => {
    const view = await prepare()
    const saved = deferred<string[]>()
    vi.mocked(commitLibraryRestore).mockReturnValueOnce(saved.promise)
    click(control('library.restore'))
    expect(onBusyChange.mock.calls).toEqual([[true]])
    view.unmount()
    expect(onBusyChange.mock.calls).toEqual([[true], [false]])
    await act(async () => {
      if (outcome === 'resolve') saved.resolve(ids)
      else saved.reject(new Error('late write failed'))
      await saved.promise.catch(() => {})
    })
    expect(commitLibraryRestore).toHaveBeenCalledOnce()
    expect(onRestored).not.toHaveBeenCalled()
    expect(onBusyChange.mock.calls).toEqual([[true], [false]])
  },
)

it.each(['finish', 'unmount'] as const)(
  'notifies the latest busy callback when a pending refresh ends by %s',
  async ending => {
    const view = await prepare()
    const refresh = deferred<undefined>()
    onRestored.mockReturnValueOnce(refresh.promise)
    click(control('library.restore'))
    await eventually(() => expect(onRestored).toHaveBeenCalledOnce())
    const latest = vi.fn<(busy: boolean) => void>()
    view.render(controls(latest))
    expect(onBusyChange.mock.calls).toEqual([[true]])
    expect(latest).not.toHaveBeenCalled()
    expect(fieldset().disabled).toBe(true)
    if (ending === 'unmount') {
      view.unmount()
      expect(latest.mock.calls).toEqual([[false]])
    }
    await act(async () => {
      if (ending === 'finish') refresh.resolve(undefined)
      else refresh.reject(new Error('late refresh failed'))
      await refresh.promise.catch(() => {})
    })
    if (ending === 'finish') {
      await idle()
      expect(messages('alert')).toEqual([])
      expect(messages('status')).toEqual([t('library.restored', { count: ids.length })])
    }
    expect(onBusyChange.mock.calls).toEqual([[true]])
    expect(latest.mock.calls).toEqual([[false]])
    expect(onRestored).toHaveBeenCalledOnce()
  },
)

it('waits for the catalog before showing a real restore review and retains text after a read failure', async () => {
  render()
  enterBackup()
  const read = deferred<InspectedRecipeLibrarySnapshot>()
  vi.mocked(readRecipeLibrary).mockReturnValueOnce(read.promise)
  click(control('library.previewRestore'))
  expect(fieldset().disabled).toBe(true)
  expect(hasControl('library.restore')).toBe(false)
  await act(async () => {
    read.reject(new Error('catalog unavailable'))
    await read.promise.catch(() => {})
  })
  await idle()
  expect(messages('alert')).toEqual(['catalog unavailable'])
  expect(required<HTMLTextAreaElement>('textarea').value).toBe(backup)
  click(control('library.previewRestore'))
  await idle()
  expect(control('library.restore').matches(':disabled')).toBe(false)
  expect(messages('alert')).toEqual([])
  expect(commitLibraryRestore).not.toHaveBeenCalled()
})

it('rejects malformed backup text before any storage read or restore', async () => {
  render()
  enterBackup('{}')
  click(control('library.previewRestore'))
  await idle()
  expect(messages('alert')).toHaveLength(1)
  expect(required<HTMLTextAreaElement>('textarea').value).toBe('{}')
  expect(hasControl('library.restore')).toBe(false)
  expect(readRecipeLibrary).not.toHaveBeenCalled()
  expect(commitLibraryRestore).not.toHaveBeenCalled()
})

it('awaits a selected file before making its real backup text available for preview', async () => {
  render()
  const content = deferred<string>()
  const file = new File(['pending'], 'backup.json', { type: 'application/json' })
  /**
   * Hold parsing until the test releases the backup contents.
   * @returns The controlled backup-text promise.
   */
  const text = vi.fn(() => content.promise)
  Object.defineProperty(file, 'text', { value: text })
  const input = required<HTMLInputElement>('input[type="file"]')
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(text).toHaveBeenCalledOnce()
  expect(fieldset().disabled).toBe(true)
  expect(required<HTMLTextAreaElement>('textarea').value).toBe('')
  expect(readRecipeLibrary).not.toHaveBeenCalled()
  await act(async () => {
    content.resolve(backup)
    await content.promise
  })
  await idle()
  expect(required<HTMLTextAreaElement>('textarea').value).toBe(backup)
  click(control('library.previewRestore'))
  await idle()
  expect(control('library.restore').matches(':disabled')).toBe(false)
  expect(readRecipeLibrary).toHaveBeenCalledOnce()
})

it.each(['mounted', 'unmounted'] as const)(
  'downloads a serialized backup only if the owner stays %s after its read',
  async lifetime => {
    const createObjectURL = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:backup')
    const revokeObjectURL = vi.fn<(url: string) => void>()
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectURL
        static revokeObjectURL = revokeObjectURL
      },
    )
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.isConnected).toBe(true)
      expect(this.download).toMatch(/^omniflow-library-\d+\.json$/)
      expect(this.href).toBe('blob:backup')
    })
    const read = deferred<InspectedRecipeLibrarySnapshot>()
    vi.mocked(readRecipeLibrary).mockReturnValueOnce(read.promise)
    const view = render()
    click(control('library.exportBackup'))
    expect(fieldset().disabled).toBe(true)
    expect(createObjectURL).not.toHaveBeenCalled()
    if (lifetime === 'unmounted') view.unmount()
    await act(async () => {
      read.resolve(source)
      await read.promise
    })
    if (lifetime === 'mounted') {
      await idle()
      expect(anchorClick).toHaveBeenCalledOnce()
      expect(createObjectURL).toHaveBeenCalledOnce()
      const blob = fixtureValue(createObjectURL.mock.calls[0])[0]
      expect(blob.type).toBe('application/json')
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        /** Resolve the downloaded backup text after checking the reader result. */
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result)
          else reject(new Error('Expected downloaded backup text'))
        }
        /**
         * Reject the download check when reading the backup fails.
         * @returns {void}
         */
        reader.onerror = () => reject(new Error('Could not read downloaded backup'))
        reader.readAsText(blob)
      })
      expect(parseLibraryBackup(text)).toEqual(parseLibraryBackup(backup))
      expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:backup')
      expect(document.querySelector('a[download]')).toBeNull()
      expect(messages('status')).toEqual([t('library.backupDownloaded')])
    } else {
      expect(createObjectURL).not.toHaveBeenCalled()
      expect(anchorClick).not.toHaveBeenCalled()
      expect(revokeObjectURL).not.toHaveBeenCalled()
    }
    expect(onRestored).not.toHaveBeenCalled()
    expect(onBusyChange.mock.calls).toEqual([[true], [false]])
  },
)
