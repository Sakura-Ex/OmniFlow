// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { act } from 'react'
import { change, key, mount, required } from '../../../tests/helpers/reactDom'
import { BatchSelectionEditor } from './BatchSelectionEditor'
import { createEditorGuard } from './editorGuard'

vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @returns Deterministic text derived from the translation key.
     */
    t: (key: string) => key,
  }),
}))
// Child forms own draft validation; these views expose the chosen editor and
// accepted selection while the real chooser, combobox and guard handle navigation.
vi.mock('./BatchMachineLimitsEditor', () => ({
  /**
   * Render machine-limit selection data for the parent test.
   * @param options - Batch editor inputs.
   * @param options.selection - Batch selection exposed by the fixture.
   * @returns Element exposing the selected machine-limit targets.
   */
  BatchMachineLimitsEditor: ({ selection }: { selection: string }) => (
    <output data-editor="machine">{selection}</output>
  ),
}))
vi.mock('./BatchEndpointModesEditor', () => ({
  /**
   * Render endpoint selection data for the parent test.
   * @param options - Batch editor inputs.
   * @param options.selection - Batch selection exposed by the fixture.
   * @returns Element exposing the selected endpoint targets.
   */
  BatchEndpointModesEditor: ({ selection }: { selection: string }) => (
    <output data-editor="endpoint">{selection}</output>
  ),
}))
vi.mock('./BatchModifiersEditor', () => ({
  /**
   * Render modifier selection data for the parent test.
   * @param options - Batch editor inputs.
   * @param options.selection - Batch selection exposed by the fixture.
   * @returns Element exposing the selected modifier targets.
   */
  BatchModifiersEditor: ({ selection }: { selection: string }) => (
    <output data-editor="modifier">{selection}</output>
  ),
}))
const selection = '[["a","b"],[]]'

/** Select an operation through the real combobox and React event handlers.
 * @param operation - Requested batch operation.
 */
function choose(operation: 'machine' | 'endpoint' | 'modifier') {
  const input = required<HTMLInputElement>('input[role="combobox"]')
  change(input, `batchSelection.${operation}`)
  key(input, 'ArrowDown')
  key(input, 'Enter')
}

/** Navigation leaves exactly one editor with the accepted selection.
 * @param operation - Editor expected after draft arbitration.
 */
function expectEditor(operation: string) {
  expect(document.querySelectorAll('[data-editor]')).toHaveLength(1)
  const editor = required('[data-editor]')
  expect(editor.getAttribute('data-editor')).toBe(operation)
  expect(editor.textContent).toBe(selection)
}

it('arbitrates the existing draft before entering modifier editing and cancelling its exit', async () => {
  const guard = createEditorGuard(),
    discard = vi.fn()
  guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard,
  })
  mount(
    <BatchSelectionEditor
      selection={selection}
      getDocumentIdentity={() => 'document'}
      request={guard.request}
    />,
  )
  choose('modifier')
  expectEditor('machine')
  await act<undefined>(() => {
    guard.discard()
  })
  expect(discard).toHaveBeenCalledOnce()
  expectEditor('modifier')
  guard.register({
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    discard: vi.fn(),
  })
  choose('endpoint')
  await act<undefined>(() => {
    guard.cancel()
  })
  expectEditor('modifier')
})

it('retains exactly one batch editor when operation switching is cancelled', async () => {
  const guard = createEditorGuard()
  guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard: vi.fn(),
  })
  mount(
    <BatchSelectionEditor
      selection={selection}
      getDocumentIdentity={() => 'document'}
      request={guard.request}
    />,
  )
  expectEditor('machine')
  choose('endpoint')
  expect(guard.getSnapshot().asking).toBe(true)
  expectEditor('machine')
  await act<undefined>(() => {
    guard.cancel()
  })
  expectEditor('machine')
})

it('switches only after the old draft was saved, preserving its accepted selection', async () => {
  const guard = createEditorGuard(),
    /**
     * Acknowledge the editor save and permit the pending action.
     * @returns True to confirm a successful save.
     */
    save = vi.fn(() => true)
  guard.register({ dirty: true, save, discard: vi.fn() })
  mount(
    <BatchSelectionEditor
      selection={selection}
      getDocumentIdentity={() => 'document'}
      request={guard.request}
    />,
  )
  choose('endpoint')
  expectEditor('machine')
  await act(() => guard.save())
  expect(save).toHaveBeenCalledOnce()
  expectEditor('endpoint')
})

it('keeps the old batch editor when draft validation fails', async () => {
  const guard = createEditorGuard()
  guard.register({
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    discard: vi.fn(),
  })
  mount(
    <BatchSelectionEditor
      selection={selection}
      getDocumentIdentity={() => 'document'}
      request={guard.request}
    />,
  )
  choose('endpoint')
  await act(() => guard.save())
  expectEditor('machine')
})
