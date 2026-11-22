import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from './index'
import { domainEn, domainZhCN, type DomainMessageKey } from './domainMessages'
import { translateDiagnostic } from './translateDiagnostic'

const domainKeys = Object.keys(domainZhCN) as DomainMessageKey[]
const parameterPattern = /\{(\w+)\}/g
const valuesByKey: Partial<Record<DomainMessageKey, string>> = {
  'domain.invalidJson': '502',
  'domain.incompatibleResponse': '502',
  'domain.unexpectedSuccess': '200',
  'domain.missingRecipe': 'Infeasible',
  'domain.missingSupply': '["node:中文-1","dynamic:gt:water-$&"]',
  'domain.numberMin': '-1.25',
  'domain.numberPositive': '0',
  'domain.numberMax': '1',
  'domain.numberLess': '20',
}

/** Build a catalog example and require a deliberate sample for each named placeholder.
 * @param template - Original catalog text.
 * @param params - Sample values for named placeholders.
 * @returns A fully rendered diagnostic.
 */
function renderExample(template: string, params: Record<string, string>): string {
  return template.replace(parameterPattern, (_, name: string) => {
    const value = params[name]
    if (value === undefined) throw new Error(`Missing sample for {${name}} in ${template}`)
    return value
  })
}

afterEach(() => setLocale('zh-CN'))

describe('diagnostic presentation translation', () => {
  it('keeps matching catalogs and parameter names for every known diagnostic', () => {
    expect(Object.keys(domainEn).sort()).toEqual([...domainKeys].sort())
    for (const key of domainKeys) {
      /**
       * Read and sort the interpolation placeholders in a message.
       * @param text - Localized message containing placeholders.
       * @returns Placeholder names in sorted order.
       */
      const parameters = (text: string) =>
        [...text.matchAll(parameterPattern)].map(match => match[1]).sort()
      expect(parameters(domainEn[key]), key).toEqual(parameters(domainZhCN[key]))
      expect(domainEn[key].length, key).toBeGreaterThan(0)
      expect(domainZhCN[key].length, key).toBeGreaterThan(0)
    }
  })

  it.each(domainKeys)('round trips rendered diagnostic %s between display locales', key => {
    const values = {
      value: valuesByKey[key] ?? 'node:铜/input-$&',
      resource: 'fluid:水',
      dependency: 'mod:voltage',
      instance: 'mod-并行-7',
      expected: 'number',
      received: 'string',
    }
    const englishParams = {
      ...values,
      detail: 'Missing input port: target-水/in:0',
      status: 'Infeasible',
    }
    const chineseParams = {
      ...values,
      detail: '缺少输入端口：target-水/in:0',
      status: '不可行',
    }
    const english = renderExample(domainEn[key], englishParams)
    const chinese = renderExample(domainZhCN[key], chineseParams)
    if (key === 'domain.migrationEdge') {
      // The English text can also represent an ordinary diagnostic for an ID ending in " needs repair".
      const warning = { key, value: values.value }
      expect(translateDiagnostic({ ...warning, detail: englishParams.detail }, 'en')).toBe(english)
      expect(translateDiagnostic({ ...warning, detail: chineseParams.detail }, 'zh-CN')).toBe(
        chinese,
      )
      return
    }

    const toEnglish = translateDiagnostic(chinese, 'en')
    const toChinese = translateDiagnostic(english, 'zh-CN')
    expect(toEnglish).toBe(english)
    expect(toChinese).toBe(chinese)
    expect(translateDiagnostic(toEnglish, 'zh-CN')).toBe(chinese)
    expect(translateDiagnostic(toChinese, 'en')).toBe(english)
    expect(translateDiagnostic(english, 'en')).toBe(english)
    expect(translateDiagnostic(chinese, 'zh-CN')).toBe(chinese)
  })

  it.each([
    ['success', 'Success', '成功'],
    ['infeasible', 'Infeasible', '不可行'],
    ['unbounded', 'Unbounded', '无界'],
    ['limit_reached', 'Solver limit reached', '达到求解限制'],
    ['solver_error', 'Solver error', '求解服务错误'],
    ['invalid_model', 'Invalid model', '模型无效'],
  ])('localizes the solver status alias %s in standalone and nested text', (alias, en, zh) => {
    expect(translateDiagnostic(alias, 'en')).toBe(en)
    expect(translateDiagnostic(alias, 'zh-CN')).toBe(zh)
    expect(translateDiagnostic(`Optimization stopped with ${alias}`, 'en')).toBe(
      `Optimization stopped with ${en}`,
    )
    expect(translateDiagnostic(`Optimization stopped with ${alias}`, 'zh-CN')).toBe(
      `求解停止，状态为 ${zh}`,
    )
  })

  it('translates compiler diagnostics without changing JSON port identities', () => {
    const address = '["node:中文-1","dynamic:gt:water-$&"]'
    const canonical = `Missing positive flow source: ${address}`
    const chinese = `缺少正流量来源：${address}`
    expect(translateDiagnostic(canonical, 'zh-CN')).toBe(chinese)
    expect(translateDiagnostic(chinese, 'en')).toBe(canonical)
  })

  it('translates nested edge and modifier messages in both directions', () => {
    const canonical = 'Edge edge-水: Missing input port: node-目标/in:0'
    const chinese = '连线 edge-水：缺少输入端口：node-目标/in:0'
    expect(translateDiagnostic(canonical, 'zh-CN')).toBe(chinese)
    expect(translateDiagnostic(chinese, 'en')).toBe(canonical)
    expect(translateDiagnostic('mod:parallel must run after mod:voltage', 'zh-CN')).toBe(
      'mod:parallel 必须在 mod:voltage 之后运行',
    )
  })

  it('translates the repair marker in a migration warning with an opaque stored detail', () => {
    const warning = {
      key: 'domain.migrationEdge',
      value: 'edge-水:7',
      detail: 'Custom port issue: old-id',
    } as const
    const english = 'Edge edge-水:7 needs repair: Custom port issue: old-id'
    expect(translateDiagnostic(warning, 'en')).toBe(english)
    expect(translateDiagnostic(warning, 'zh-CN')).toBe(
      '连线 edge-水:7 待修复：Custom port issue: old-id',
    )
  })

  it('keeps a repair marker that is part of an ordinary edge diagnostic detail', () => {
    const english = 'Edge edge-水: Missing input port: target-水/needs repair: custom'
    const chinese = '连线 edge-水：缺少输入端口：target-水/needs repair: custom'
    expect(translateDiagnostic(english, 'zh-CN')).toBe(chinese)
    expect(translateDiagnostic(chinese, 'en')).toBe(english)
  })

  it('relocalizes retained calculation errors when the UI language changes', () => {
    const message = [
      'solver_error: 请求总预算已用尽，尚未取得已验证方案。',
      'node-铜: ports.0 — 缺少输入端口：target-水/in:0',
      'node-2: 供电不足，请提高能源仓电压或数量。; 并行数量无效; opaque detail',
    ].join('\n')
    setLocale('en')
    const english = translateDiagnostic(message)
    expect(english).toBe(
      [
        'Solver error: The total request budget has expired without a verified solution.',
        'node-铜: ports.0 — Missing input port: target-水/in:0',
        'node-2: Insufficient power. Increase the energy hatch voltage or quantity.; Invalid parallel count; opaque detail',
      ].join('\n'),
    )
    setLocale('zh-CN')
    expect(translateDiagnostic(english)).toBe(message.replace('solver_error', '求解服务错误'))
  })

  it('keeps deeply nested location text bounded and intact', () => {
    const locations = Array.from({ length: 100 }, (_, index) => `node-${index}: `)
    const message = locations.join('') + 'Invalid parallel count'
    expect(translateDiagnostic(message, 'zh-CN')).toBe(message)
  })

  it('translates schema issue messages while preserving codes, paths, and values', () => {
    const issues = [
      {
        code: 'custom',
        message: 'Splitter ratios must sum to one',
        path: ['outputs', 2],
        received: 0.3,
      },
    ]
    expect(JSON.parse(translateDiagnostic(JSON.stringify(issues), 'zh-CN'))).toEqual([
      { ...issues[0], message: '分流比例合计必须为 100%' },
    ])
  })

  it.each([
    ['zh-CN', 'Splitter ratios must sum to one', '分流比例合计必须为 100%'],
    ['en', '分流比例合计必须为 100%', 'Splitter ratios must sum to one'],
  ] as const)('preserves mixed issue details when translating to %s', (locale, source, target) => {
    const issues = [
      { message: 'Opaque server detail', path: ['constructor', 0], extra: { received: null } },
      { message: source, path: ['outputs', 2], code: 'custom', received: [0.3, 0.2] },
      { message: 'Another unknown detail', path: [], input: { toString: 'identity' } },
    ]
    const localized = translateDiagnostic(JSON.stringify(issues), locale)
    expect(JSON.parse(localized)).toEqual(
      issues.map(issue => ({
        ...issue,
        message: issue.message === source ? target : issue.message,
      })),
    )
    expect(translateDiagnostic(localized, locale)).toBe(localized)
  })

  it.each([
    '[]',
    '[null]',
    '[42]',
    '["opaque"]',
    '[{}]',
    '[{"message":42,"path":[]}]',
    '[{"message":"opaque","path":null}]',
    '[{"message":"opaque"}]',
    '[{"path":[]}]',
    '[{"message":"opaque","path":[]},null]',
    '[not JSON',
  ])('preserves non-issue JSON and malformed details: %s', message => {
    expect(translateDiagnostic(message, 'zh-CN')).toBe(message)
    expect(translateDiagnostic(message, 'en')).toBe(message)
  })

  it('preserves unknown backend details byte for byte', () => {
    for (const message of [
      'HiGHS unexpected internal status 42: custom detail',
      '["node","port"]',
      'upstream error\nopaque code=42',
      '[{"message":"Opaque server detail","path":["variables",1],"code":"custom"}]',
    ]) {
      expect(translateDiagnostic(message, 'zh-CN')).toBe(message)
      expect(translateDiagnostic(message, 'en')).toBe(message)
    }
  })

  it('covers environment/file migration and solver diagnostics at the display boundary', () => {
    expect(translateDiagnostic('Unknown project: 项目-A', 'zh-CN')).toBe('未知项目：项目-A')
    expect(
      translateDiagnostic('计算服务返回格式不兼容（HTTP 502），请从当前项目重新启动后端。', 'en'),
    ).toContain('HTTP 502')
    expect(translateDiagnostic('Diagnostic variable identities do not match.', 'zh-CN')).toBe(
      '诊断变量身份不匹配。',
    )
    expect(translateDiagnostic('Optimization stopped with infeasible', 'zh-CN')).toBe(
      '求解停止，状态为 不可行',
    )
  })
})
