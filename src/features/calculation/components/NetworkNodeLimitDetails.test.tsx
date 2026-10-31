import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import type { NetworkMember } from '../networkOverview'
import { NetworkNodeLimitDetails } from './NetworkNodeLimitDetails'

const member: NetworkMember = {
  nodeId: 'n',
  portId: 'in',
  direction: 'input',
  resourceId: 'item:ore',
  key: '["n","in"]',
  nodeType: 'splitterNode',
  port: { category: 'item', id: 'ore', amount: 1 },
  policy: { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' } },
}

it('distinguishes fixed zero from unbounded operation and preserves known zero existing machines', () => {
  const markup = renderToStaticMarkup(
    <NetworkNodeLimitDetails
      member={member}
      environment={DEFAULT_UNIT_SNAPSHOT}
      limit={{
        kind: 'machine',
        nodeId: 'n',
        values: { installed: 0, operatingUpper: null, effectiveUpper: 0, existing: 0 },
      }}
    />,
  )
  expect(markup).toContain('固定安装数量（台）</dt><dd>0')
  expect(markup).toContain('配置的运行上限（等效台数）</dt><dd>不限')
  expect(markup).toContain('合并后的运行上限（等效台数）</dt><dd>0')
  expect(markup).toContain('已有设备</dt><dd>0')
})

it('shows splitter capacity with rate units and keeps ratios separate from throughput', () => {
  const markup = renderToStaticMarkup(
    <NetworkNodeLimitDetails
      member={member}
      environment={DEFAULT_UNIT_SNAPSHOT}
      limit={{
        kind: 'splitter',
        nodeId: 'n',
        capacity: 8,
        branches: [
          { portId: 'a', ratio: 0.4 },
          { portId: 'b', ratio: 0.6 },
        ],
      }}
    />,
  )
  expect(markup).toContain('8 个/s')
  expect(markup).toContain('40 %')
  expect(markup).toContain('60 %')
  expect(markup).toContain('共享总吞吐上限')
})
