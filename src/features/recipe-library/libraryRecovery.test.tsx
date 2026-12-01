import { fixtureValue } from '../../../fixtures/assertions'
// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { button, change, click, mount, required } from '../../../tests/helpers/reactDom'
import sample from '../../../fixtures/recipes/basic-library.json?raw'
import { db } from '@/common/db/omniflowDb'
import { parseRecipePackage } from './recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  previewRecipeImport,
  readRecipeLibrary,
} from './library'
import { exportRecipeLibrary, parseLibraryBackup } from './libraryBackup'
import { RecipeLibraryPanel } from './RecipeLibraryPanel'
import { LibraryBackupControls } from './LibraryBackupControls'

vi.mock('@/common/i18n', () => ({
  /**
   * Keep recovery tests on the English locale for predictable assertions.
   * @returns The English locale ID.
   */
  getLocale: () => 'en',
  /**
   * Use translation keys as labels in recovery tests.
   * @returns The translation hook stub for English.
   */
  useTranslation: () => ({
    locale: 'en',
    /**
     * Echo each translation key so assertions stay independent of wording.
     * @param key - Translation key requested by the component.
     * @returns The key unchanged.
     */
    t: (key: string) => key,
  }),
}))

/** IndexedDB completes on tasks rather than microtasks; flush those tasks inside React act.
 * @param assertion - Observable committed UI behavior.
 */
async function eventually(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
    })
    assertion()
  })
}

beforeEach(async () => {
  await db.recipeLibraryEntries.clear()
  await db.recipeLibraryHeads.clear()
  await db.recipeLibraryImports.clear()
  const plan = previewRecipeImport(
    fixtureValue(parseRecipePackage(sample).package),
    [],
    await readRecipeLibrary(),
  )
  await commitRecipeImport(plan, { 'crush-ore': 'accept', 'electric-smelting': 'accept' }, false)
})

it('shows damaged references and explicitly activates a healthy orphan through the real panel', async () => {
  const healthy = await readRecipeLibrary(),
    entry = fixtureValue(healthy.entries[0])
  const key = JSON.stringify([entry.sourceId, entry.recipeId])
  await db.recipeLibraryHeads.put({ key, entryId: 'missing' })
  const onInstantiate = vi.fn()
  mount(<RecipeLibraryPanel onInstantiate={onInstantiate} getPosition={() => ({ x: 0, y: 0 })} />)
  await eventually(() => expect(document.body.textContent).toContain('library.orphanHistory'))
  expect(document.body.textContent).toContain('library.damagedHint')
  expect(document.body.textContent).toContain(entry.id)
  expect(await db.recipeLibraryHeads.get(key)).toEqual({ key, entryId: 'missing' })
  click(button('library.previewHistory'))
  await eventually(() => expect(button('library.restoreHistory').disabled).toBe(false))
  expect(document.body.textContent).toContain('library.repairHint')
  expect(await db.recipeLibraryHeads.get(key)).toEqual({ key, entryId: 'missing' })
  click(button('library.restoreHistory'))
  await eventually(() => expect(document.body.textContent).toContain('library.historyRestored'))
  expect(await db.recipeLibraryHeads.get(key)).toEqual({ key, entryId: entry.id })
  expect(await db.recipeLibraryEntries.count()).toBe(2)
  expect(onInstantiate).not.toHaveBeenCalled()
})

it('requires an explicit backup repair choice and preserves the damaged original after the real transaction', async () => {
  const healthy = await readRecipeLibrary(),
    entry = fixtureValue(healthy.entries[0])
  const text = exportRecipeLibrary(healthy)
  const damaged = { ...entry, recipe: null }
  await db.recipeLibraryEntries.put(damaged as never)
  /**
   * Record completion of the asynchronous library restoration.
   * @returns A fulfilled promise with no value.
   */
  const onRestored = vi.fn(async () => {})
  mount(<LibraryBackupControls onRestored={onRestored} />)
  const textarea = required<HTMLTextAreaElement>('textarea')
  act(() => {
    const descriptor = fixtureValue(
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value'),
    )
    if (descriptor.set === undefined) throw new Error('Expected native textarea value setter')
    descriptor.set.call(textarea, text)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  click(button('library.previewRestore'))
  await eventually(() => expect(document.body.textContent).toContain('library.repairHint'))
  const select = fixtureValue(
    Array.from(document.querySelectorAll('select')).find(
      element => element.getAttribute('aria-label') === entry.name,
    ),
  )
  expect(select.value).toBe('')
  expect(Array.from(select.options).map(option => option.value)).not.toContain('keep')
  expect(button('library.restore').disabled).toBe(true)
  expect(await db.recipeLibraryEntries.get(entry.id)).toEqual(damaged)
  change(select, 'accept')
  expect(button('library.restore').disabled).toBe(false)
  click(button('library.restore'))
  await eventually(() => expect(onRestored).toHaveBeenCalledOnce())
  expect(await db.recipeLibraryEntries.get(entry.id)).toEqual(damaged)
  expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(2)
})

it('reports exclusions and downloads only after explicit partial-backup confirmation', async () => {
  const healthy = await readRecipeLibrary(),
    orphan = fixtureValue(healthy.entries[0])
  await db.recipeLibraryHeads.delete(JSON.stringify([orphan.sourceId, orphan.recipeId]))
  const bad = { ...fixtureValue(healthy.entries[1]), id: 'damaged-history', recipe: null }
  await db.recipeLibraryEntries.add(bad as never)
  let downloaded: Blob | undefined
  /**
   * Capture the export contents when a blob URL is requested.
   * @param blob - Exported file data supplied by the download action.
   * @returns Fixture blob URL.
   */
  const createObjectURL = vi.fn((blob: Blob) => {
    downloaded = blob
    return 'blob:checked'
  })
  const revokeObjectURL = vi.fn()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL
      static revokeObjectURL = revokeObjectURL
    },
  )
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  mount(<LibraryBackupControls onRestored={async () => {}} />)
  click(button('library.exportBackup'))
  await eventually(() => expect(document.body.textContent).toContain('library.partialBackup'))
  expect(document.body.textContent).toContain('damaged-history')
  expect(document.body.textContent).toContain(orphan.id)
  expect(createObjectURL).not.toHaveBeenCalled()
  click(button('library.downloadHealthy'))
  await eventually(() => expect(anchorClick).toHaveBeenCalledOnce())
  expect(downloaded).toBeDefined()
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    /** Resolve the exported document after checking for text content. */
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Expected text from FileReader.readAsText'))
    }
    /** Propagate a failed read of the exported document. */
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read the exported document'))
    }
    reader.readAsText(fixtureValue(downloaded))
  })
  expect(parseLibraryBackup(text).entries.map(entry => entry.id)).toEqual([
    fixtureValue(healthy.entries[1]).id,
  ])
  expect(await db.recipeLibraryEntries.count()).toBe(3)
  expect(await db.recipeLibraryHeads.count()).toBe(1)
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:checked')
  anchorClick.mockRestore()
})
