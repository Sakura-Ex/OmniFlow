import { fixtureValue } from '../../../../fixtures/assertions'
import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ActiveLimit, DiagnosticReport } from '../diagnostics'
import { DiagnosticsPanel } from './DiagnosticsPanel'

const report: DiagnosticReport = {
  status: 'explained',
  message: 'diagnostic evidence',
  assumptions: ['hypothetical only'],
  issues: [
    {
      rowId: 'row',
      kind: 'missing_supply',
      amount: 2,
      scale: 1,
      nodeIds: ['evidence-node'],
      portKeys: [],
    },
  ],
}

it.each(['stale', 'unavailable'] as const)(
  'does not offer navigation from %s diagnostic evidence',
  status => {
    const markup = renderToStaticMarkup(
      <DiagnosticsPanel report={{ ...report, status }} onLocate={() => {}} />,
    )
    expect(markup).not.toContain('evidence-node')
    expect(markup).not.toContain('<button')
    expect(markup).toContain('hypothetical only')
  },
)

it.each(['explained', 'incomplete'] as const)(
  'keeps %s explanations filterable and locatable',
  status => {
    const markup = renderToStaticMarkup(
      <DiagnosticsPanel report={{ ...report, status }} onLocate={() => {}} />,
    )
    expect(markup).toContain('<select')
    expect(markup).toContain('evidence-node')
    expect(markup).toContain('<button')
  },
)

it('initially shows only reached limits without claiming improvement', () => {
  const limits: ActiveLimit[] = [
    {
      id: 'binding',
      slack: 0,
      atLimit: true,
      nodeIds: ['reached-node'],
      portKeys: [],
      benefit: 'unknown',
    },
    {
      id: 'free',
      slack: 3,
      atLimit: false,
      nodeIds: ['free-node'],
      portKeys: [],
      benefit: 'unknown',
    },
  ]
  const markup = renderToStaticMarkup(<DiagnosticsPanel limits={limits} onLocate={() => {}} />)
  expect(markup).toContain('reached-node')
  expect(markup).not.toContain('free-node')
  expect(markup).toContain('checked')
})

it('labels deficits with captured resource and unit evidence', () => {
  const markup = renderToStaticMarkup(
    <DiagnosticsPanel
      report={{
        ...report,
        issues: [
          { ...fixtureValue(report.issues[0]), resourceId: 'fluid:water', unitLabel: 'm^3/s' },
        ],
      }}
      onLocate={() => {}}
    />,
  )
  expect(markup).toContain('fluid:water')
  expect(markup).toContain('m^3/s')
  expect(markup).not.toContain('标准资源单位')
})

it('does not label unknown capacity dimensions as a per-second flow', () => {
  const markup = renderToStaticMarkup(
    <DiagnosticsPanel
      report={{
        ...report,
        issues: [{ ...fixtureValue(report.issues[0]), kind: 'capacity_shortfall' }],
      }}
      onLocate={() => {}}
    />,
  )
  expect(markup).toContain('单位尚未确定')
  expect(markup).not.toContain('标准资源单位')
})

it('distinguishes reached machine and resource limits without claiming an expansion benefit', () => {
  const base = {
    slack: 0,
    atLimit: true,
    nodeIds: ['n'],
    portKeys: [],
    benefit: 'unknown' as const,
  }
  const markup = renderToStaticMarkup(
    <DiagnosticsPanel
      limits={[
        { ...base, id: 'machine', kind: 'operation' },
        { ...base, id: 'supply', kind: 'source', resourceId: 'fluid:water', unitLabel: 'L/s' },
      ]}
      onLocate={() => {}}
    />,
  )
  expect(markup).toContain('机器运行上限')
  expect(markup).toContain('外部供应上限')
  expect(markup).toContain('fluid:water')
  expect(markup).toContain('已达上限')
  expect(markup).toContain('是否增容有收益尚未评估')
})
