import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CalculateResponse } from '@/common/types/api'
import { emptyNetworkConfiguration } from '@/common/schemas/network.schema'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { documentResultEvidence } from '../resultEvidence'
import { SystemHUD, type ResultListView } from './SystemHUD'

const defaultView: ResultListView = {
  resourceQuery: '',
  categoryId: '',
  resourceSort: 'name',
  machineQuery: '',
  machineSort: 'name',
}

it('renders cycle components as members rather than invented directed paths', () => {
  const evidence = documentResultEvidence(
    [],
    {},
    emptyNetworkConfiguration(),
    DEFAULT_UNIT_SNAPSHOT,
    {},
  )
  evidence.recipes = {
    a: { machine_name: 'Alpha', system: 'factory' },
    b: { machine_name: 'Beta', system: 'factory' },
    c: { machine_name: 'Gamma', system: 'factory' },
  }
  const html = renderToStaticMarkup(
    <SystemHUD
      onViewChange={vi.fn()}
      view={defaultView}
      evidence={evidence}
      result={{
        status: 'success',
        startup: {
          status: 'needs_confirmation',
          catalysts: [],
          preheat: [],
          cycles: [['a', 'b', 'c'], ['missing']],
        },
      }}
    />,
  )
  expect(html).toContain('Alpha, Beta, Gamma')
  expect(html).toContain('missing')
  expect(html).not.toContain('→')
})

vi.mock('@/common/i18n', () => ({
  /**
   * Expose English translation keys and interpolation values.
   * @returns An English translation stub for HUD labels.
   */
  useTranslation: () => ({
    locale: 'en',
    /**
     * Include interpolation values in visible test labels.
     * @param key - Translation key included as the first part of the label.
     * @param values - Optional interpolation data to append as JSON.
     * @returns A stable label for HUD assertions.
     */
    t: (key: string, values?: Record<string, unknown>) =>
      key + (values ? JSON.stringify(values) : ''),
  }),
}))

it('formats canonical startup rows independently after sorting and filtering repeated resource declarations', () => {
  const evidence = documentResultEvidence(
    [],
    {},
    emptyNetworkConfiguration(),
    DEFAULT_UNIT_SNAPSHOT,
    {},
  )
  evidence.resources['item:material'] = {
    occupancyUnit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
    global: false,
  }
  const startup: NonNullable<CalculateResponse['startup']> = {
    status: 'needs_confirmation',
    cycles: [],
    preheat: [],
    catalysts: [
      { nodeId: 'r', resourceId: 'item:material', canonicalAmount: 2000 },
      { nodeId: 'r', resourceId: 'item:material', canonicalAmount: 3 },
    ],
  }
  const sorted = [...startup.catalysts].sort((a, b) => a.canonicalAmount - b.canonicalAmount)
  const html = renderToStaticMarkup(
    <SystemHUD
      onViewChange={vi.fn()}
      view={defaultView}
      result={{ status: 'success', startup: { ...startup, catalysts: sorted } }}
      evidence={evidence}
    />,
  )
  expect(html).toContain('title="0.003 kg"')
  expect(html).toContain('title="2 kg"')
  expect(html.indexOf('title="0.003 kg"')).toBeLessThan(html.indexOf('title="2 kg"'))
  const filtered = renderToStaticMarkup(
    <SystemHUD
      onViewChange={vi.fn()}
      view={defaultView}
      result={{ status: 'success', startup: { ...startup, catalysts: sorted.slice(0, 1) } }}
      evidence={evidence}
    />,
  )
  expect(filtered).toContain('title="0.003 kg"')
  expect(filtered).not.toContain('title="2 kg"')
})

it('filters all four resource sections independently of machines and network/startup evidence', () => {
  const evidence = documentResultEvidence(
    [],
    {},
    emptyNetworkConfiguration(),
    DEFAULT_UNIT_SNAPSHOT,
    {},
  )
  evidence.resources = {
    'item:iron': { name: 'Captured iron', global: false },
    'fluid:water': { name: 'Captured water', global: false },
  }
  evidence.recipes = { machine: { machine_name: 'Captured machine', system: 'factory' } }
  const result: CalculateResponse = {
    status: 'success',
    system_outputs: { 'item:iron': 2, 'fluid:water': 1 },
    system_inputs: { 'item:iron': 5 },
    system_spills: { 'fluid:water': 3 },
    bom: { 'item:iron': 4 },
    node_results: { machine: { planned_installed: 7 } },
    net_summaries: [
      { id: 'network', portKeys: [], resourceId: 'fluid:water', source: 1, delivery: 1, spill: 0 },
    ],
    startup: {
      status: 'needs_confirmation',
      catalysts: [{ nodeId: 'machine', resourceId: 'fluid:water', canonicalAmount: 6 }],
      cycles: [],
      preheat: [],
    },
  }
  const view: ResultListView = {
    resourceQuery: 'iron',
    categoryId: 'item',
    resourceSort: 'quantity',
    machineQuery: 'absent',
    machineSort: 'planned',
  }
  const html = renderToStaticMarkup(
    <SystemHUD onViewChange={vi.fn()} view={view} result={result} evidence={evidence} />,
  )
  expect(html).toContain('summary.matches{&quot;matched&quot;:1,&quot;total&quot;:2}')
  expect(html).toContain('summary.matches{&quot;matched&quot;:0,&quot;total&quot;:1}')
  expect(html).toContain('summary.noMatches')
  expect(html).toContain('Captured water') // Network and startup remain complete.
  expect(html).toContain('Captured machine') // Startup machine identity remains visible.
  expect(html).not.toContain('summary.noMachines')
  expect(html).toContain('summary.comparableUnit')
  expect(result.system_outputs).toEqual({ 'item:iron': 2, 'fluid:water': 1 })
})

it('distinguishes empty data from no matches and retains a missing category option', () => {
  const evidence = documentResultEvidence(
    [],
    {},
    emptyNetworkConfiguration(),
    DEFAULT_UNIT_SNAPSHOT,
    {},
  )
  const html = renderToStaticMarkup(
    <SystemHUD
      onViewChange={vi.fn()}
      result={{ status: 'success' }}
      evidence={evidence}
      view={{
        resourceQuery: 'absent',
        categoryId: 'removed-category',
        resourceSort: 'name',
        machineQuery: 'absent',
        machineSort: 'name',
      }}
    />,
  )
  expect(html).toContain('shell.noExchange')
  expect(html).toContain('shell.noBom')
  expect(html).toContain('summary.noMachines')
  expect(html).not.toContain('summary.noMatches')
  expect(html).toContain('value="removed-category"')
})
