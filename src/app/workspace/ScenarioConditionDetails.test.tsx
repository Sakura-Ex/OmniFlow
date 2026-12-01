import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ScenarioConditionDetails } from './ScenarioConditionDetails'

it('shows an expandable machine limit with distinct absent, unlimited and numeric values', () => {
  const html = renderToStaticMarkup(
    <ScenarioConditionDetails
      objectNames={new Map([['r', '电解机']])}
      changes={[
        {
          category: 'machines',
          id: 'r',
          kind: 'changed',
          fields: [
            { path: ['operatingUpper'], baseline: null, candidate: 3 },
            { path: ['existing'], baseline: undefined, candidate: 0 },
          ],
        },
      ]}
    />,
  )
  expect(html).toContain('<details>')
  expect(html).toContain('电解机 · r')
  expect(html).toContain('运行上限')
  expect(html).toContain('<td>无上限</td><td>3</td>')
  expect(html).toContain('<td>不存在</td><td>0</td>')
})

it('retains extension paths and escapes text without assigning machine semantics to unrelated nulls', () => {
  const html = renderToStaticMarkup(
    <ScenarioConditionDetails
      changes={[
        {
          category: 'recipes',
          id: 'r',
          kind: 'changed',
          fields: [
            { path: ['metadata', 'installed'], baseline: undefined, candidate: null },
            { path: ['metadata', 'enabled'], baseline: true, candidate: false },
            { path: ['metadata', 'label'], baseline: '', candidate: '<script>unsafe</script>' },
          ],
        },
      ]}
    />,
  )
  expect(html).toContain('metadata ›')
  expect(html).toContain('<td>不存在</td><td>未设置</td>')
  expect(html).toContain('<td>是</td><td>否</td>')
  expect(html).toContain('空文本')
  expect(html).toContain('&lt;script&gt;')
  expect(html).not.toContain('<script>')
  expect(html).not.toContain('按运行量建议')
})

it('keeps saved object and array leaves as JSON instead of treating them as invalid', () => {
  const html = renderToStaticMarkup(
    <ScenarioConditionDetails
      changes={[
        {
          category: 'recipes',
          id: 'r',
          kind: 'changed',
          fields: [{ path: ['metadata'], baseline: { a: 1 }, candidate: [1, 'x'] }],
        },
      ]}
    />,
  )
  expect(html).toContain('<td>{&quot;a&quot;:1}</td>')
  expect(html).toContain('<td>[1,&quot;x&quot;]</td>')
  expect(html).not.toContain('非法值')
})
