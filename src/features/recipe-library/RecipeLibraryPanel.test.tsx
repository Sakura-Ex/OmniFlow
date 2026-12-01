// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { button, click, eventually, mount, required } from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import {
  getLocale,
  setLocale,
  t,
  type TranslationParams,
  type UiTranslationKey,
} from '@/common/i18n'
import examplePackage from '../../../fixtures/recipes/basic-library.json?raw'
import { RecipeLibraryPanel } from './RecipeLibraryPanel'
import {
  commitRecipeImport,
  currentLibraryEntries,
  previewRecipeImport,
  readRecipeLibrary,
  type InspectedRecipeLibrarySnapshot,
} from './library'
import { parseRecipePackage } from './recipePackage'

// Only the asynchronous storage boundary is replaced. React, translations,
// backup controls, parsing, previews and comparisons run their real code.
vi.mock('./library', async original => ({
  ...(await original<typeof import('./library')>()),
  readRecipeLibrary: vi.fn(),
  commitRecipeImport: vi.fn(),
}))

/** Control storage completion order without scheduler guesses.
 * @returns The external IO promise and its explicit completion controls.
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
 * Create a catalog with no entries, heads, issues, or occupied IDs.
 * @returns An empty library fixture.
 */
const empty = (): InspectedRecipeLibrarySnapshot => ({
  entries: [],
  heads: [],
  issues: [],
  storage: { entryIds: [], sourceKeys: [] },
})
/**
 * Build entries and head pointers from the example recipe package.
 * @returns The populated catalog fixture.
 */
const populated = (): InspectedRecipeLibrarySnapshot => {
  const preview = previewRecipeImport(
    fixtureValue(parseRecipePackage(examplePackage).package),
    [],
    empty(),
  )
  const entries = preview.rows.map(row => row.candidate)
  const heads = preview.rows.map(row => ({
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
/**
 * Record the asynchronous recipe-instantiation request.
 * @returns A fulfilled promise with no value.
 */
const onInstantiate = vi.fn(async () => {})
/**
 * Mount the library panel with a fixed placement position and an instantiation spy.
 * @returns The mounted test view.
 */
const render = () =>
  mount(<RecipeLibraryPanel onInstantiate={onInstantiate} getPosition={() => ({ x: 0, y: 0 })} />)
/**
 * Find a library action from its localized button label.
 * @param key - Translation key for the control.
 * @returns The matching button.
 */
const control = (key: UiTranslationKey) => button(t(key))
/**
 * Open the library disclosure with the expected localized heading.
 * @param key - Translation key for the heading.
 * @param params - Interpolation values for that heading.
 * @returns {void} Clicks the matching disclosure control.
 */
const expand = (key: UiTranslationKey, params?: TranslationParams) =>
  click(
    fixtureValue(
      Array.from(document.querySelectorAll('summary')).find(
        item => item.textContent === t(key, params),
      ),
    ),
  )
/**
 * Check whether a library action is present.
 * @param key - Translation key for the button label.
 * @returns Whether a matching button exists.
 */
const hasControl = (key: UiTranslationKey) =>
  Array.from(document.querySelectorAll('button')).some(item => item.textContent === t(key))
/**
 * Read library feedback text for the requested accessibility role.
 * @param role - Role used to select feedback elements.
 * @returns Current messages in document order.
 */
const messages = (role: 'alert' | 'status') =>
  Array.from(document.querySelectorAll(`[role="${role}"]`), item => item.textContent)
/**
 * Wait for the library operation fieldset to be enabled again.
 * @returns A promise that settles once the operation controls are enabled.
 */
const idle = () =>
  eventually(() => expect(required<HTMLFieldSetElement>('section > fieldset').disabled).toBe(false))

/** Edit the real controlled textarea through React's delegated input event. */
function enterPackage() {
  const textarea = required<HTMLTextAreaElement>('textarea[rows="7"]')
  act(() => {
    const descriptor = fixtureValue(
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value'),
    )
    if (descriptor.set === undefined) throw new Error('Expected native textarea value setter')
    descriptor.set.call(textarea, examplePackage)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
/**
 * Open the import and backup panels and prepare the example package for import.
 * @returns The mounted view after the preview is ready.
 */
const preview = async () => {
  const view = render()
  await eventually(() => expect(readRecipeLibrary).toHaveBeenCalledOnce())
  expand('library.import')
  expand('library.backup')
  enterPackage()
  click(control('library.previewImport'))
  await eventually(() => expect(hasControl('library.save')).toBe(true))
  await idle()
  return view
}
const originalLocale = getLocale()
beforeEach(() => {
  setLocale('en')
  onInstantiate.mockClear()
  vi.mocked(readRecipeLibrary).mockReset().mockResolvedValue(empty())
  vi.mocked(commitRecipeImport).mockReset().mockResolvedValue(['saved'])
})
afterEach(() => {
  act(() => setLocale(originalLocale))
  vi.restoreAllMocks()
})

it.each(['resolve', 'reject'] as const)(
  'ignores the late initial read after refresh: %s',
  async outcome => {
    const initial = deferred<InspectedRecipeLibrarySnapshot>()
    const refreshed = populated()
    vi.mocked(readRecipeLibrary)
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce(refreshed)
    render()
    expect(readRecipeLibrary).toHaveBeenCalledOnce()
    click(control('library.reload'))
    await idle()
    /**
     * Collect the emphasized recipe names displayed by the library.
     * @returns Rendered name text in document order.
     */
    const names = () => Array.from(document.querySelectorAll('strong'), item => item.textContent)
    expect(names()).toEqual(currentLibraryEntries(refreshed).map(entry => entry.name))
    expect(names()).toHaveLength(2)
    await act(async () => {
      if (outcome === 'resolve') initial.resolve(empty())
      else initial.reject(new Error('old read failed'))
      await initial.promise.catch(() => {})
    })
    expect(names()).toEqual(currentLibraryEntries(refreshed).map(entry => entry.name))
    expect(messages('alert')).toEqual([])
    expect(readRecipeLibrary).toHaveBeenCalledTimes(2)
  },
)

it('acknowledges restored history before a failed catalog refresh', async () => {
  const catalog = populated()
  const previous = {
    ...structuredClone(fixtureValue(catalog.entries[0])),
    id: 'previous',
    createdAt: '2026-10-01T00:00:00.000Z',
  }
  catalog.entries.push(previous)
  vi.mocked(readRecipeLibrary).mockResolvedValue(catalog)
  render()
  await eventually(() => expect(hasControl('library.previewHistory')).toBe(true))
  expand('library.history', { count: 1 })
  click(control('library.previewHistory'))
  await idle()
  vi.mocked(readRecipeLibrary).mockRejectedValueOnce(new Error('refresh unavailable'))
  click(control('library.restoreHistory'))
  await idle()
  expect(commitRecipeImport).toHaveBeenCalledOnce()
  expect(messages('status')[0]).toContain(t('library.historyRestored', { name: previous.name }))
  expect(messages('alert')[0]).toContain(
    t('library.refreshFailed', { error: 'refresh unavailable' }),
  )
  expect(hasControl('library.restoreHistory')).toBe(false)
})

it('acknowledges a committed import even when catalog refresh fails and removes the consumed preview', async () => {
  await preview()
  const saved = deferred<string[]>()
  vi.mocked(commitRecipeImport).mockReturnValueOnce(saved.promise)
  vi.mocked(readRecipeLibrary).mockRejectedValueOnce(new Error('refresh unavailable'))
  const save = control('library.save')
  act(() => {
    save.click()
    save.click()
  })
  expect(commitRecipeImport).toHaveBeenCalledOnce()
  expect(messages('status')).toContain(t('library.working'))
  expect(save.matches(':disabled')).toBe(true)
  expect(control('library.exportBackup').matches(':disabled')).toBe(true)
  click(control('library.exportBackup'))
  expect(readRecipeLibrary).toHaveBeenCalledTimes(2)
  await act(async () => {
    saved.resolve(['saved'])
    await saved.promise
  })
  await idle()
  expect(commitRecipeImport).toHaveBeenCalledOnce()
  expect(messages('status')).toContain(t('library.saved', { count: 1 }))
  expect(messages('alert')[0]).toContain(
    t('library.refreshFailed', { error: 'refresh unavailable' }),
  )
  expect(messages('alert')[0]).toContain('refresh unavailable')
  expect(hasControl('library.save')).toBe(false)
})

it('retains a failed import preview for an explicit retry', async () => {
  await preview()
  vi.mocked(commitRecipeImport).mockRejectedValueOnce(new Error('write failed'))
  click(control('library.save'))
  await idle()
  expect(messages('alert')).toEqual(['write failed'])
  expect(hasControl('library.save')).toBe(true)
  expect(messages('status')).toEqual([])
  click(control('library.save'))
  await idle()
  expect(commitRecipeImport).toHaveBeenCalledTimes(2)
  const [first, second] = vi.mocked(commitRecipeImport).mock.calls
  expect(second).toEqual(first)
  expect(messages('alert')).toEqual([])
  expect(messages('status')).toContain(t('library.saved', { count: 1 }))
  expect(hasControl('library.save')).toBe(false)
})

it('ignores late action results after the panel is unmounted', async () => {
  const view = await preview()
  const saved = deferred<string[]>()
  vi.mocked(commitRecipeImport).mockReturnValueOnce(saved.promise)
  click(control('library.save'))
  expect(messages('status')).toContain(t('library.working'))
  view.unmount()
  const calls = vi.mocked(readRecipeLibrary).mock.calls.length
  await act(async () => {
    saved.resolve(['saved'])
    await saved.promise
  })
  expect(readRecipeLibrary).toHaveBeenCalledTimes(calls)
  expect(view.host.innerHTML).toBe('')
  expect(messages('status')).not.toContain(t('library.saved', { count: 1 }))
})

it('blocks parent operations immediately while backup controls are busy', async () => {
  render()
  await eventually(() => expect(readRecipeLibrary).toHaveBeenCalledOnce())
  expand('library.backup')
  const backupRead = deferred<InspectedRecipeLibrarySnapshot>()
  vi.mocked(readRecipeLibrary).mockReturnValueOnce(backupRead.promise)
  const reload = control('library.reload')
  const backup = control('library.exportBackup')
  act(() => {
    backup.click()
    reload.click()
    backup.click()
  })
  // The second read belongs to the real backup child; neither duplicate nor
  // parent reload may start a third read before React commits disabled fields.
  expect(readRecipeLibrary).toHaveBeenCalledTimes(2)
  expect(required<HTMLFieldSetElement>('section > fieldset').disabled).toBe(true)
  expect(reload.matches(':disabled')).toBe(true)
  expect(messages('status')).toContain(t('library.working'))
  await act(async () => {
    backupRead.reject(new Error('backup read failed'))
    await backupRead.promise.catch(() => {})
  })
  await idle()
  expect(messages('alert')).toEqual(['backup read failed'])
  expect(reload.matches(':disabled')).toBe(false)
  click(reload)
  await idle()
  expect(readRecipeLibrary).toHaveBeenCalledTimes(3)
})

it.each(['catalog', 'file'] as const)(
  'publishes the initial catalog and import draft independently when %s finishes first',
  async first => {
    const initial = deferred<InspectedRecipeLibrarySnapshot>()
    const content = deferred<string>()
    vi.mocked(readRecipeLibrary).mockReturnValueOnce(initial.promise)
    render()
    const file = new File(['pending'], 'recipes.json', { type: 'application/json' })
    /**
     * Hold the import file read until the test releases its contents.
     * @returns The controlled file-text promise.
     */
    const text = vi.fn(() => content.promise)
    Object.defineProperty(file, 'text', { value: text })
    expand('library.import')
    const input = fixtureValue(
      Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]')).find(
        element => element.parentElement?.textContent === t('library.file'),
      ),
    )
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(text).toHaveBeenCalledOnce()
    expect(control('library.reload').matches(':disabled')).toBe(true)
    const catalog = populated()
    /** Publish the delayed initial catalog and check its visible entries. */
    const finishCatalog = async () => {
      await act(async () => {
        initial.resolve(catalog)
        await initial.promise
      })
      expect(document.querySelectorAll('strong')).toHaveLength(catalog.heads.length)
    }
    /** Publish the file text and check that panel controls are available again. */
    const finishFile = async () => {
      await act(async () => {
        content.resolve(examplePackage)
        await content.promise
      })
      expect(required<HTMLTextAreaElement>('textarea[rows="7"]').value).toBe(examplePackage)
      expect(control('library.reload').matches(':disabled')).toBe(false)
    }
    if (first === 'catalog') {
      await finishCatalog()
      expect(control('library.reload').matches(':disabled')).toBe(true)
      await finishFile()
    } else {
      await finishFile()
      await finishCatalog()
    }
    expect(messages('alert')).toEqual([])
    expect(readRecipeLibrary).toHaveBeenCalledOnce()
  },
)

it('keeps the refreshed catalog when the initial read finishes after an import commit', async () => {
  const initial = deferred<InspectedRecipeLibrarySnapshot>()
  const saved = deferred<string[]>()
  const catalog = populated()
  vi.mocked(readRecipeLibrary)
    .mockReturnValueOnce(initial.promise)
    .mockResolvedValueOnce(empty())
    .mockResolvedValueOnce(catalog)
  vi.mocked(commitRecipeImport).mockReturnValueOnce(saved.promise)
  await preview()
  click(control('library.save'))
  await act(async () => {
    saved.resolve(['saved'])
    await saved.promise
  })
  await eventually(() =>
    expect(document.querySelectorAll('strong')).toHaveLength(catalog.heads.length),
  )
  await act(async () => {
    initial.resolve(empty())
    await initial.promise
  })
  expect(document.querySelectorAll('strong')).toHaveLength(catalog.heads.length)
  expect(control('library.reload').matches(':disabled')).toBe(false)
  expect(readRecipeLibrary).toHaveBeenCalledTimes(3)
})

it('updates mounted controls through the real locale subscription', async () => {
  const initial = deferred<InspectedRecipeLibrarySnapshot>()
  vi.mocked(readRecipeLibrary).mockReturnValueOnce(initial.promise)
  const view = render()
  const english = control('library.reload').textContent
  act(() => setLocale('zh-CN'))
  expect(control('library.reload').textContent).not.toBe(english)
  expect(readRecipeLibrary).toHaveBeenCalledOnce()
  view.unmount()
  await act(async () => {
    initial.resolve(empty())
    await initial.promise
  })
})
