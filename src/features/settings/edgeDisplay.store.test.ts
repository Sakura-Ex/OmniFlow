import { afterEach, expect, it, vi } from 'vitest'
import { captureDocument } from '@/features/file-io/captureDocument'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from './settings.store'
import { useEdgeDisplayStore } from './edgeDisplay.store'

afterEach(() => {
  useEdgeDisplayStore.setState({ showLabels: true })
  vi.unstubAllGlobals()
})

it('toggles only a local preference without changing document inputs or calculation identity', () => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { setItem })
  const before = captureDocument()
  const key = () => {
    const canvas = useCanvasStore.getState()
    return calculationDocumentKey(
      canvas.nodes,
      canvas.edges,
      useRecipeStore.getState().recipes,
      canvas.networkConfiguration,
      useSettingsStore.getState().units,
    )
  }
  const beforeKey = key()
  expect(useEdgeDisplayStore.getState().showLabels).toBe(true)
  useEdgeDisplayStore.getState().toggle()
  expect(useEdgeDisplayStore.getState().showLabels).toBe(false)
  expect(setItem).toHaveBeenCalledWith('omniflow.ui.edgeLabels', 'false')
  expect(captureDocument()).toEqual(before)
  expect(key()).toBe(beforeKey)
})

it('continues toggling when local storage is blocked', () => {
  vi.stubGlobal('localStorage', {
    setItem: () => {
      throw new Error('blocked')
    },
  })
  useEdgeDisplayStore.getState().toggle()
  expect(useEdgeDisplayStore.getState().showLabels).toBe(false)
  useEdgeDisplayStore.getState().toggle()
  expect(useEdgeDisplayStore.getState().showLabels).toBe(true)
})
