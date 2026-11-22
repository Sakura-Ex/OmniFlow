// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { button, click, mount, required } from '../../../tests/helpers/reactDom'

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  document.documentElement.lang = 'en'
})
afterEach(() => vi.restoreAllMocks())

it.each([
  { saved: null, locale: 'zh-CN', label: '文件' },
  { saved: 'en', locale: 'en', label: 'File' },
  { saved: 'unsupported', locale: 'zh-CN', label: '文件' },
])('declares the rendered initial language for saved $saved', async ({ saved, locale, label }) => {
  if (saved !== null) localStorage.setItem('omniflow.ui.locale', saved)
  const { useTranslation } = await import('./index')
  /**
   * Render the selected language through the real external-store subscription.
   * @returns The translated menu label for the active locale.
   */
  function Consumer() {
    const { t } = useTranslation()
    return <output>{t('menu.file')}</output>
  }
  mount(<Consumer />)
  expect(required('output').textContent).toBe(label)
  expect(document.documentElement.lang).toBe(locale)
})

it.each(['available', 'read-denied', 'write-denied', 'storage-denied'] as const)(
  'keeps page language and rendered labels aligned across toggles with %s storage',
  async failure => {
    /** Simulate a browser denying access to storage. */
    const denied = () => {
      throw new DOMException('Storage denied', 'SecurityError')
    }
    if (failure === 'read-denied') vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied)
    if (failure === 'write-denied')
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied)
    if (failure === 'storage-denied')
      vi.spyOn(window, 'localStorage', 'get').mockImplementation(denied)
    const { useTranslation } = await import('./index')
    /**
     * Exercise language changes through a mounted consumer.
     * @returns A translated label and a control that toggles the shared locale.
     */
    function Consumer() {
      const { locale, setLocale, t } = useTranslation()
      return (
        <>
          <output>{t('menu.file')}</output>
          <button onClick={() => setLocale(locale === 'en' ? 'zh-CN' : 'en')}>Switch</button>
        </>
      )
    }
    mount(<Consumer />)
    for (const [locale, label] of [
      ['zh-CN', '文件'],
      ['en', 'File'],
      ['zh-CN', '文件'],
    ]) {
      expect(required('output').textContent).toBe(label)
      expect(document.documentElement.lang).toBe(locale)
      click(button('Switch'))
    }
    if (failure === 'available') expect(localStorage.getItem('omniflow.ui.locale')).toBe('en')
  },
)
