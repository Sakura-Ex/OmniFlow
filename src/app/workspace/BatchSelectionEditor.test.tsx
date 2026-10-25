import { beforeEach, expect, it, vi } from 'vitest'
import { BatchSelectionEditor } from './BatchSelectionEditor'
import { BatchMachineLimitsEditor } from './BatchMachineLimitsEditor'
import { BatchEndpointModesEditor } from './BatchEndpointModesEditor'
import { BatchModifiersEditor } from './BatchModifiersEditor'
import { createEditorGuard } from './editorGuard'

const hooks = vi.hoisted(() => ({ operation: 'machine' }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: () => [hooks.operation, (value: string) => { hooks.operation = value }],
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
beforeEach(() => { hooks.operation = 'machine' })

it('arbitrates the existing draft before entering modifier editing and cancelling its exit', () => {
  const guard = createEditorGuard(), discard = vi.fn()
  guard.register({ dirty: true, save: () => true, discard })
  const props = { selection: '[["a","b"],[]]', getDocumentIdentity: () => 'document', request: guard.request }
  BatchSelectionEditor(props).props.children[0].props.children[1].props.onChange('modifier')
  expect(hooks.operation).toBe('machine')
  guard.discard()
  expect(discard).toHaveBeenCalledOnce()
  expect(BatchSelectionEditor(props).props.children[1].type).toBe(BatchModifiersEditor)
  guard.register({ dirty: true, save: () => false, discard: vi.fn() })
  BatchSelectionEditor(props).props.children[0].props.children[1].props.onChange('endpoint')
  guard.cancel()
  expect(BatchSelectionEditor(props).props.children[1].type).toBe(BatchModifiersEditor)
})

it('retains exactly one batch editor when operation switching is cancelled', () => {
  const guard = createEditorGuard()
  guard.register({ dirty: true, save: () => true, discard: vi.fn() })
  const props = { selection: '[["a","b"],[]]', getDocumentIdentity: () => 'document', request: guard.request }
  const tree = BatchSelectionEditor(props)
  expect(tree.props.children[1].type).toBe(BatchMachineLimitsEditor)
  tree.props.children[0].props.children[1].props.onChange('endpoint')
  expect(guard.getSnapshot().asking).toBe(true)
  expect(BatchSelectionEditor(props).props.children[1].type).toBe(BatchMachineLimitsEditor)
  guard.cancel()
  expect(BatchSelectionEditor(props).props.children[1].type).toBe(BatchMachineLimitsEditor)
})

it('switches only after the old draft was saved, preserving its accepted selection', async () => {
  const guard = createEditorGuard(), save = vi.fn(() => true)
  guard.register({ dirty: true, save, discard: vi.fn() })
  const props = { selection: '[["a","b"],[]]', getDocumentIdentity: () => 'document', request: guard.request }
  BatchSelectionEditor(props).props.children[0].props.children[1].props.onChange('endpoint')
  await guard.save()
  expect(save).toHaveBeenCalledOnce()
  const editor = BatchSelectionEditor(props).props.children[1]
  expect(editor.type).toBe(BatchEndpointModesEditor)
  expect(editor.props.selection).toBe(props.selection)
})

it('keeps the old batch editor when draft validation fails', async () => {
  const guard = createEditorGuard()
  guard.register({ dirty: true, save: () => false, discard: vi.fn() })
  const props = { selection: '[["a","b"],[]]', getDocumentIdentity: () => 'document', request: guard.request }
  BatchSelectionEditor(props).props.children[0].props.children[1].props.onChange('endpoint')
  await guard.save()
  expect(BatchSelectionEditor(props).props.children[1].type).toBe(BatchMachineLimitsEditor)
})
