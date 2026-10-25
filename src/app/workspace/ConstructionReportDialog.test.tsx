import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { ConstructionReportDialog } from './ConstructionReportDialog'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = value }]
  },
  useRef: () => ({ current: null }), useEffect: () => {}, useMemo: (callback: () => unknown) => callback(),
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ locale: 'en', t: (key: string, values?: Record<string, unknown>) => key + (values ? JSON.stringify(values) : '') }) }))
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
  return { ...module, useCanvasStore: Object.assign((select: (state: ReturnType<typeof module.useCanvasStore.getState>) => unknown) => select(module.useCanvasStore.getState()), module.useCanvasStore) }
})

/** Control and text properties used to exercise report filters and download actions. */
type Props = { children?: ReactNode; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; disabled?: boolean; value?: string; role?: string; 'aria-label'?: string }
const elements = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
const render = () => { hooks.cursor = 0; return elements(ConstructionReportDialog({ onClose: vi.fn() })) }
const button = (key: string) => render().find(item => item.type === 'button' && item.props.children === key)!
const initial = useCanvasStore.getState()
const blobs: Blob[] = []
const click = vi.fn(), remove = vi.fn(), revoke = vi.fn()
beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; blobs.length = 0
  click.mockReset(); remove.mockReset(); revoke.mockReset()
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => { blobs.push(blob as Blob); return 'blob:report' })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoke)
  vi.stubGlobal('document', { createElement: () => ({ click, remove }), body: { appendChild: vi.fn() } })
  useCanvasStore.setState({ calculationStatus: 'success', groups: [],
    lastCalculationResult: { status: 'success', has_verified_solution: true, node_results: {
      a: { planned_installed: 4, existing_installed: 1, additional_installed: 3, operating_equivalent: 2.125 },
      b: { planned_installed: 2 },
    }, bom: { 'item:catalyst': 5 } },
    resultEvidence: { environment: useSettingsStore.getState().units, recipes: { a: { machine_name: 'Furnace', system: 'test' }, b: { machine_name: 'Mill', system: 'test' } },
      resources: { 'item:catalyst': { global: false, name: 'Catalyst', occupancyUnit: [{ baseUnitId: 'item', exponent: 1 }] } },
      targets: [], netKinds: {},
    },
  })
})
afterEach(() => { useCanvasStore.setState(initial, true); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('exports the visible machine selection with document-wide occupancy and revokes download URLs', async () => {
  const before = useCanvasStore.getState()
  render().find(item => item.type === 'input')!.props.onChange!({ target: { value: 'FURN' } })
  render().find(item => item.type === 'select')!.props.onChange!({ target: { value: 'additional' } })
  const rows = render().filter(item => item.type === 'tr')
  expect(rows).toHaveLength(4)
  button('build.exportJSON').props.onClick!()
  button('build.exportCSV').props.onClick!()
  const exported = JSON.parse(await blobs[0].text())
  expect(exported.machines.map((item: { nodeId: string }) => item.nodeId)).toEqual(['a'])
  expect(exported.selection).toEqual({ query: 'FURN', mode: 'additional' })
  expect(exported.occupancyScope).toBe('document')
  expect(exported.occupancy[0].canonicalAmount).toBe(5)
  const csv = await blobs[1].text()
  expect(csv).toContain('"machine","a"')
  expect(csv).not.toContain('"machine","b"')
  expect(csv).toContain('"occupancy","item:catalyst"')
  expect(click).toHaveBeenCalledTimes(2)
  expect(remove).toHaveBeenCalledTimes(2)
  expect(revoke).toHaveBeenCalledTimes(2)
  expect(useCanvasStore.getState()).toBe(before)
})

it('keeps unknown quantities visible and filters unknown inventory independently of installation demand', () => {
  render().find(item => item.type === 'select')!.props.onChange!({ target: { value: 'unknown' } })
  const tree = render()
  expect(tree.some(item => item.props.children === 'build.quantityUnknown')).toBe(true)
  button('build.exportJSON').props.onClick!()
  expect(blobs).toHaveLength(1)
})

it.each(['stale', 'running', 'error'] as const)('retains readable results but blocks exports while %s', status => {
  useCanvasStore.setState({ calculationStatus: status })
  expect(render().some(item => item.props.children === 'build.retained')).toBe(true)
  expect(render().filter(item => item.type === 'tr')).toHaveLength(5)
  expect(button('build.exportJSON').props.disabled).toBe(true)
  button('build.exportJSON').props.onClick!()
  expect(blobs).toHaveLength(0)
})

it('requires explicit verified evidence and guards status changes before the next render', () => {
  const priorClick = button('build.exportJSON').props.onClick!
  useCanvasStore.setState({ calculationStatus: 'stale' })
  priorClick()
  expect(blobs).toHaveLength(0)
  useCanvasStore.setState({ calculationStatus: 'success', lastCalculationResult: { ...useCanvasStore.getState().lastCalculationResult!, has_verified_solution: undefined } })
  expect(button('build.exportJSON').props.disabled).toBe(true)
  useCanvasStore.setState({ calculationStatus: 'feasible', lastCalculationResult: { ...useCanvasStore.getState().lastCalculationResult!, status: 'limit_reached', has_verified_solution: true } })
  expect(button('build.exportJSON').props.disabled).toBe(false)
})

it('reports a download failure and still revokes its object URL', () => {
  click.mockImplementationOnce(() => { throw new Error('download failed') })
  button('build.exportJSON').props.onClick!()
  expect(revoke).toHaveBeenCalledOnce()
  expect(remove).toHaveBeenCalledOnce()
  expect(render().some(item => item.props.children === 'Error: download failed')).toBe(true)
})

const groupSelect = () => render().find(item => item.type === 'select' && item.props['aria-label'] === 'build.groupFilter')!
const selectGroup = (value: string | null | undefined) => groupSelect().props.onChange!({ target: { value: value === undefined ? '' : JSON.stringify(value) } })

it('shows exact group identities, follows live rename and membership moves, and keeps result quantities unchanged', async () => {
  useCanvasStore.setState({ groups: [{ id: 'first', name: 'Same name', nodeIds: ['a'] }, { id: 'second', name: 'Same name', nodeIds: ['b'] }] })
  const original = useCanvasStore.getState(), groups = original.groups
  const optionText = render().filter(item => item.type === 'option').map(item => JSON.stringify(item.props.children)).join('\n')
  expect(optionText).toContain('first'); expect(optionText).toContain('second')
  expect(render().some(item => item.props.children === 'build.machineGroup{"name":"Same name · first"}')).toBe(true)
  selectGroup('first')
  button('build.exportJSON').props.onClick!()
  const first = JSON.parse(await blobs[0].text())
  expect(first.machines.map((machine: { nodeId: string }) => machine.nodeId)).toEqual(['a'])
  expect(first.selection.groupId).toBe('first')
  expect(first.groupScope).toBe('current-document')
  expect(first.occupancy[0].canonicalAmount).toBe(5)
  useCanvasStore.setState({ groups: [{ ...groups[0], name: 'Renamed' }, groups[1]] })
  expect(render().some(item => item.props.children === 'build.machineGroup{"name":"Renamed"}')).toBe(true)
  useCanvasStore.setState({ groups: [{ ...groups[0], nodeIds: [] }, { ...groups[1], nodeIds: ['b', 'a'] }] })
  expect(render().some(item => item.props.children === 'build.empty')).toBe(true)
  selectGroup('second')
  button('build.exportJSON').props.onClick!()
  const moved = JSON.parse(await blobs[1].text())
  expect(moved.machines.map((machine: { nodeId: string }) => machine.nodeId)).toEqual(['a', 'b'])
  expect(moved.machines[0].planned).toBe(4)
  expect(useCanvasStore.getState().lastCalculationResult).toBe(original.lastCalculationResult)
  expect(useCanvasStore.getState().resultEvidence).toBe(original.resultEvidence)
  expect(useCanvasStore.getState().calculationStatus).toBe('success')
})

it('retains a deleted selected group as an invalid condition instead of exporting all machines', () => {
  useCanvasStore.setState({ groups: [{ id: 'first', name: 'Area', nodeIds: ['a'] }] })
  selectGroup('first')
  useCanvasStore.setState({ groups: [] })
  expect(groupSelect().props.value).toBe(JSON.stringify('first'))
  expect(render().some(item => item.props.role === 'alert' && item.props.children === 'build.missingGroup')).toBe(true)
  expect(render().some(item => item.props.children === 'build.unverified')).toBe(false)
  expect(render().some(item => item.props.children === 'build.empty')).toBe(true)
  expect(button('build.exportJSON').props.disabled).toBe(true)
  button('build.exportJSON').props.onClick!()
  expect(blobs).toHaveLength(0)
})

it('rejects old export handlers after group changes before another render', async () => {
  useCanvasStore.setState({ groups: [{ id: 'first', name: 'Before', nodeIds: ['a'] }] })
  const json = button('build.exportJSON').props.onClick!, csv = button('build.exportCSV').props.onClick!
  useCanvasStore.setState({ groups: [{ id: 'first', name: 'After', nodeIds: ['b'] }] })
  const before = useCanvasStore.getState()
  json(); csv()
  expect(blobs).toHaveLength(0)
  button('build.exportJSON').props.onClick!()
  const exported = JSON.parse(await blobs[0].text())
  expect(exported.groups).toEqual([{ id: 'first', name: 'After' }])
  expect(exported.machines.find((machine: { nodeId: string }) => machine.nodeId === 'a').groupId).toBeNull()
  expect(exported.machines.find((machine: { nodeId: string }) => machine.nodeId === 'b').groupId).toBe('first')
  expect(useCanvasStore.getState()).toBe(before)
})

it('combines group, query and inventory filters and distinguishes ungrouped from a literal null group ID', async () => {
  useCanvasStore.setState({ groups: [{ id: 'null', name: 'Literal null', nodeIds: ['a'] }] })
  selectGroup('null')
  render().find(item => item.type === 'input')!.props.onChange!({ target: { value: 'MILL' } })
  expect(render().some(item => item.props.children === 'build.empty')).toBe(true)
  render().find(item => item.type === 'input')!.props.onChange!({ target: { value: '' } })
  render().find(item => item.type === 'select')!.props.onChange!({ target: { value: 'additional' } })
  button('build.exportJSON').props.onClick!()
  expect(JSON.parse(await blobs[0].text()).machines.map((machine: { nodeId: string }) => machine.nodeId)).toEqual(['a'])
  selectGroup(null)
  render().find(item => item.type === 'select')!.props.onChange!({ target: { value: 'all' } })
  const before = useCanvasStore.getState()
  button('build.exportJSON').props.onClick!()
  const ungrouped = JSON.parse(await blobs[1].text())
  expect(ungrouped.selection.groupId).toBeNull()
  expect(ungrouped.machines.map((machine: { nodeId: string }) => machine.nodeId)).toEqual(['b'])
  expect(ungrouped.occupancyScope).toBe('document')
  expect(useCanvasStore.getState()).toBe(before)
})
