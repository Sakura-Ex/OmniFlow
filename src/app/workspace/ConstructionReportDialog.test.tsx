// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { act } from 'react'
import { button, change, click, modal, mount, required } from '../../../tests/helpers/reactDom'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { ConstructionReportDialog } from './ConstructionReportDialog'
vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    locale: 'en',
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @param values - Translation substitutions supplied by the component.
     * @returns Deterministic text derived from the translation key.
     */
    t: (key: string, values?: Record<string, unknown>) =>
      key + (values ? JSON.stringify(values) : ''),
  }),
}))
const initial = useCanvasStore.getState(),
  blobs: Blob[] = [],
  download = vi.fn(),
  revoke = vi.fn()
/**
 * Mount the construction report with a close spy.
 * @returns Mounted report dialog fixture.
 */
const render = () => mount(<ConstructionReportDialog onClose={vi.fn()} />)
/**
 * Change the group filter using the encoded option value.
 * @param value - Value chosen for this test case.
 * @returns {void}
 */
const selectGroup = (value: string | null) =>
  change(required<HTMLSelectElement>('[aria-label="build.groupFilter"]'), JSON.stringify(value))
beforeEach(() => {
  blobs.length = 0
  download.mockReset()
  revoke.mockReset()
  URL.createObjectURL = vi.fn(blob => {
    blobs.push(blob as Blob)
    return 'blob:report'
  })
  URL.revokeObjectURL = revoke
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(download)
  useCanvasStore.setState({
    calculationStatus: 'success',
    groups: [],
    lastCalculationResult: {
      status: 'success',
      has_verified_solution: true,
      node_results: {
        a: {
          planned_installed: 4,
          existing_installed: 1,
          additional_installed: 3,
          operating_equivalent: 2.125,
        },
        b: { planned_installed: 2 },
      },
      bom: { 'item:catalyst': 5 },
    },
    resultEvidence: {
      environment: useSettingsStore.getState().units,
      recipes: {
        a: { machine_name: 'Furnace', system: 'test' },
        b: { machine_name: 'Mill', system: 'test' },
      },
      resources: {
        'item:catalyst': {
          global: false,
          name: 'Catalyst',
          occupancyUnit: [{ baseUnitId: 'item', exponent: 1 }],
        },
      },
      targets: [],
      netKinds: {},
    },
  })
})
afterEach(() => {
  act(() => useCanvasStore.setState(initial, true))
  vi.restoreAllMocks()
})
it('exports visible selection with document-wide occupancy and revokes URLs', async () => {
  const before = useCanvasStore.getState()
  render()
  change(required<HTMLInputElement>('input'), 'FURN')
  change(required<HTMLSelectElement>('select'), 'additional')
  expect(document.querySelectorAll('tr')).toHaveLength(4)
  click(button('build.exportJSON'))
  click(button('build.exportCSV'))
  const exported = JSON.parse(await readBlob(fixtureValue(blobs[0]))) as {
    machines: Array<{ nodeId: string }>
    selection: unknown
    occupancyScope: string
    occupancy: Array<{ canonicalAmount: number }>
  }
  expect(exported.machines.map(item => item.nodeId)).toEqual(['a'])
  expect(exported.selection).toEqual({ query: 'FURN', mode: 'additional' })
  expect(exported.occupancyScope).toBe('document')
  expect(fixtureValue(exported.occupancy[0]).canonicalAmount).toBe(5)
  const csv = await readBlob(fixtureValue(blobs[1]))
  expect(csv).toContain('"machine","a"')
  expect(csv).not.toContain('"machine","b"')
  expect(csv).toContain('"occupancy","item:catalyst"')
  expect(download).toHaveBeenCalledTimes(2)
  expect(revoke).toHaveBeenCalledTimes(2)
  expect(document.querySelector('a[download]')).toBeNull()
  expect(useCanvasStore.getState()).toBe(before)
})
it.each(['stale', 'running', 'error'] as const)(
  'reacts to %s store updates and retains readable evidence while blocking export',
  status => {
    render()
    act(() => useCanvasStore.setState({ calculationStatus: status }))
    expect(document.body.textContent).toContain('build.retained')
    expect(document.querySelectorAll('tr')).toHaveLength(5)
    expect(button('build.exportJSON').disabled).toBe(true)
    click(button('build.exportJSON'))
    expect(blobs).toHaveLength(0)
  },
)
it('requires verified evidence but permits verified limited results', () => {
  render()
  act(() =>
    useCanvasStore.setState({
      lastCalculationResult: {
        ...fixtureValue(useCanvasStore.getState().lastCalculationResult ?? undefined),
        has_verified_solution: undefined,
      },
    }),
  )
  expect(button('build.exportJSON').disabled).toBe(true)
  act(() =>
    useCanvasStore.setState({
      calculationStatus: 'feasible',
      lastCalculationResult: {
        ...fixtureValue(useCanvasStore.getState().lastCalculationResult ?? undefined),
        status: 'limit_reached',
        has_verified_solution: true,
      },
    }),
  )
  expect(button('build.exportJSON').disabled).toBe(false)
})
it('reports download failure while revoking its URL and removing the anchor', () => {
  render()
  download.mockImplementationOnce(() => {
    throw new Error('download failed')
  })
  click(button('build.exportJSON'))
  expect(revoke).toHaveBeenCalledOnce()
  expect(document.querySelector('a[download]')).toBeNull()
  expect(document.body.textContent).toContain('Error: download failed')
})
it.each(['result', 'evidence', 'groups', 'status'] as const)(
  'rechecks %s at export time before a store-driven rerender',
  changed => {
    render()
    const state = useCanvasStore.getState()
    const exportButton = button('build.exportJSON')
    expect(exportButton.disabled).toBe(false)
    act(() => {
      useCanvasStore.setState({
        ...(changed === 'result' && {
          lastCalculationResult: { ...fixtureValue(state.lastCalculationResult ?? undefined) },
        }),
        ...(changed === 'evidence' && {
          resultEvidence: { ...fixtureValue(state.resultEvidence ?? undefined) },
        }),
        ...(changed === 'groups' && { groups: [...state.groups] }),
        ...(changed === 'status' && { calculationStatus: 'running' }),
      })
      exportButton.click()
    })
    expect(blobs).toHaveLength(0)
    expect(download).not.toHaveBeenCalled()
  },
)
it('retains report controls across callback updates and releases the modal without owner callbacks', () => {
  const onClose = vi.fn()
  const root = mount(<ConstructionReportDialog onClose={onClose} />)
  const search = required<HTMLInputElement>('input')
  change(search, 'FURN')
  const latestClose = vi.fn()
  root.render(<ConstructionReportDialog onClose={latestClose} />)
  expect(required('input')).toBe(search)
  expect(search.value).toBe('FURN')
  expect(modal.show).toHaveBeenCalledOnce()
  const cancel = new Event('cancel', { cancelable: true })
  void act(() => required('dialog').dispatchEvent(cancel))
  expect(cancel.defaultPrevented).toBe(true)
  expect(latestClose).toHaveBeenCalledOnce()
  expect(required<HTMLDialogElement>('dialog').open).toBe(true)
  click(button('common.close'))
  root.unmount()
  expect(modal.close).toHaveBeenCalledOnce()
  expect(latestClose).toHaveBeenCalledTimes(2)
  expect(onClose).not.toHaveBeenCalled()
})
it('follows live group rename/membership and refuses a deleted selected group', () => {
  useCanvasStore.setState({
    groups: [
      { id: 'first', name: 'Same name', nodeIds: ['a'] },
      { id: 'second', name: 'Same name', nodeIds: ['b'] },
    ],
  })
  const original = useCanvasStore.getState()
  render()
  selectGroup('first')
  expect(document.body.textContent).toContain('Same name · first')
  act(() =>
    useCanvasStore.setState({
      groups: [{ id: 'first', name: 'Renamed', nodeIds: ['a'] }, fixtureValue(original.groups[1])],
    }),
  )
  expect(document.body.textContent).toContain('Renamed')
  act(() =>
    useCanvasStore.setState({
      groups: [
        { id: 'first', name: 'Renamed', nodeIds: [] },
        { ...fixtureValue(original.groups[1]), nodeIds: ['a', 'b'] },
      ],
    }),
  )
  expect(document.body.textContent).toContain('build.empty')
  act(() => useCanvasStore.setState({ groups: [] }))
  expect(required<HTMLSelectElement>('[aria-label="build.groupFilter"]').value).toBe(
    JSON.stringify('first'),
  )
  expect(document.body.textContent).toContain('build.missingGroup')
  expect(button('build.exportJSON').disabled).toBe(true)
  expect(useCanvasStore.getState().lastCalculationResult).toBe(original.lastCalculationResult)
  expect(useCanvasStore.getState().resultEvidence).toBe(original.resultEvidence)
})
it('distinguishes ungrouped objects from a literal null group ID and combines filters', async () => {
  useCanvasStore.setState({ groups: [{ id: 'null', name: 'Literal null', nodeIds: ['a'] }] })
  render()
  selectGroup('null')
  change(required<HTMLInputElement>('input'), 'MILL')
  expect(document.body.textContent).toContain('build.empty')
  change(required<HTMLInputElement>('input'), '')
  change(required<HTMLSelectElement>('select'), 'additional')
  click(button('build.exportJSON'))
  const first = JSON.parse(await readBlob(fixtureValue(blobs[0]))) as {
    machines: Array<{ nodeId: string }>
  }
  expect(first.machines.map(item => item.nodeId)).toEqual(['a'])
  selectGroup(null)
  change(required<HTMLSelectElement>('select'), 'all')
  click(button('build.exportJSON'))
  const ungrouped = JSON.parse(await readBlob(fixtureValue(blobs[1]))) as {
    machines: Array<{ nodeId: string }>
    selection: { groupId: null }
  }
  expect(ungrouped.selection.groupId).toBeNull()
  expect(ungrouped.machines.map(item => item.nodeId)).toEqual(['b'])
})

/**
 * Read an exported blob as text through the real FileReader used by the dialog.
 * @param blob - Document blob created by the export action.
 * @returns Text content resolved from the reader.
 */
function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    /** Resolve the exported report text or reject an unexpected reader result. */
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Expected text from FileReader.readAsText'))
    }
    /** Reject the report read with the reader's error or a fallback diagnostic. */
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read the exported document'))
    }
    reader.readAsText(blob)
  })
}
