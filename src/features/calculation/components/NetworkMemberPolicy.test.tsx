import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import type { NetworkMember } from '../networkOverview'
import { NetworkMemberPolicy } from './NetworkMemberPolicy'
import { networkMemberFormatters } from '../networkMemberPresentation'

const member: NetworkMember = {
  nodeId: 'n',
  portId: 'p',
  key: '["n","p"]',
  nodeType: 'recipeNode',
  direction: 'input',
  resourceId: 'fluid:water',
  port: {
    category: 'fluid',
    id: 'water',
    amount: 1,
    unit: [{ baseUnitId: 'L', exponent: 1 }],
    displayUnit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
  },
  policy: { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' } },
}

describe('network member assumptions', () => {
  it('reports invalid display dimensions without throwing from the inspector', () => {
    const invalid = {
      ...member,
      port: { ...member.port, displayUnit: [{ baseUnitId: 'item', exponent: 1 }] },
    }
    const markup = renderToStaticMarkup(
      <NetworkMemberPolicy member={invalid} environment={DEFAULT_UNIT_SNAPSHOT} />,
    )
    expect(markup).toContain('单位配置无效')
  })
  it('converts canonical flow and capacity values without conflating their dimensions', () => {
    const format = networkMemberFormatters(member, DEFAULT_UNIT_SNAPSHOT)
    expect(format.flow(2)).toBe('2 000 mL/s')
    expect(format.quantity(2)).toBe('2 000 mL')
  })
  it('shows zero external supply explicitly and leaves missing boundaries absent', () => {
    const absent = renderToStaticMarkup(
      <NetworkMemberPolicy member={member} environment={DEFAULT_UNIT_SNAPSHOT} />,
    )
    expect(absent).toContain('未声明外部边界')
    const supply = renderToStaticMarkup(
      <NetworkMemberPolicy
        member={{
          ...member,
          policy: { ...member.policy, boundary: { kind: 'source', capacity: 0 } },
        }}
        environment={DEFAULT_UNIT_SNAPSHOT}
      />,
    )
    expect(supply).toContain('0 mL/s')
    expect(supply).not.toContain('不限')
  })
  it('shows exact delivery amount, limit and objective independently', () => {
    const markup = renderToStaticMarkup(
      <NetworkMemberPolicy
        member={{
          ...member,
          policy: {
            ...member.policy,
            boundary: {
              kind: 'delivery',
              mode: 'exact',
              amount: 2,
              capacity: 3,
              objective: { priority: 2, weight: 4, scale: 5, ratioGroup: 'pair', ratio: 2 },
            },
          },
        }}
        environment={DEFAULT_UNIT_SNAPSHOT}
      />,
    )
    expect(markup).toContain('2 000 mL/s')
    expect(markup).toContain('3 000 mL/s')
    expect(markup).toContain('pair')
    expect(markup).toContain('优先级 2')
  })
  it('shows state ranges without an artificial time divisor', () => {
    const markup = renderToStaticMarkup(
      <NetworkMemberPolicy
        member={{
          ...member,
          policy: {
            ...member.policy,
            semantics: { kind: 'state', actual: 1, minimum: 0, maximum: 2 },
          },
        }}
        environment={DEFAULT_UNIT_SNAPSHOT}
      />,
    )
    expect(markup).toContain('1 000 mL')
    expect(markup).toContain('≥ 0 mL')
    expect(markup).toContain('≤ 2 000 mL')
    expect(markup).not.toContain('/s')
  })
})
