import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'

const script = path.resolve(import.meta.dirname, '../../scripts/validation/i18n-scan.mjs')
const diagnosticFile = 'src/features/calculation/diagnostics.ts'
const clientFile = 'src/features/calculation/calculationClient.ts'
const unitFile = 'src/common/units/defaults.ts'
const uiFile = 'src/app/View.tsx'
const stale = '图已改变，诊断已丢弃。'
const temporaryDirectory = fs.realpathSync(os.tmpdir())
const fixturePrefix = 'omniflow i18n '
let root: string | undefined

/** Create a temporary source tree for the text scan. */
function fixture(files: Record<string, string>) {
  root = fs.realpathSync(fs.mkdtempSync(path.join(temporaryDirectory, fixturePrefix)))
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  return root
}

/** Run the scanner with the fixture root as its working directory. */
function run(cwd: string, ...options: string[]) {
  return spawnSync(process.execPath, [script, '--root', '.', ...options], { cwd, encoding: 'utf8' })
}

afterEach(() => {
  if (!root) return
  const target = fs.realpathSync(root)
  if (
    target !== root ||
    path.dirname(target) !== temporaryDirectory ||
    !path.basename(target).startsWith(fixturePrefix)
  ) {
    throw new Error(`Unexpected i18n fixture directory: ${target}`)
  }
  fs.rmSync(target, { recursive: true, force: true })
  root = undefined
})

it('classifies exact paths and templates and locates unverified runtime text', () => {
  const cwd = fixture({
    [diagnosticFile]: [
      `const known = '${stale}'`,
      `const newCopy = '${stale} 新提示'`,
      `const wrapped = \`${stale}\${'嵌套中文'}\``,
    ].join('\n'),
    [clientFile]: [
      'const known = `计算服务返回格式不兼容（HTTP ${status}），请从当前项目重新启动后端。`',
      'const extra = `计算服务返回格式不兼容（HTTP ${status}），请从当前项目重新启动后端。 ${reason}`',
      String.raw`const escaped = '\u7532'`,
      'const tagged = html`模板${value}`',
      '// const comment = "注释"',
      'const pattern = /正则/',
      "type Example = '类型排除'",
      "declare module '声明排除' {}",
      "class Runtime extends makeBase('运行基类') {}",
    ].join('\n'),
    [unitFile]: "const symbol = '个'\nconst legacy = '个'\nconst hint = '个数'",
    [uiFile]: [
      'const view = <div title="&#x6C49;">',
      '  &#23383;',
      `  {'${stale}'}`,
      '</div>',
      "const copiedSymbol = '个'",
      'const uppercasePrefix = <span title="&#X6C49;">&#X6C49;</span>',
    ].join('\n'),
    'src/common/i18n/catalog.ts': "const excluded = '词库'",
    'src/fixtures/source.ts': "const excluded = '夹具'",
    'src/generated/output.ts': "const excluded = '生成'",
    'src/extra.d.ts': "const excluded = '声明'",
    'src/excluded.spec.ts': "const excluded = '测试'",
    'src/test/helper.ts': "const excluded = '测试'",
    'backend/other.ts': "const excluded = '后端'",
  })
  const result = run(cwd, '--json')
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  const report = JSON.parse(result.stdout)
  expect(report).toMatchObject({
    root: cwd,
    catalog: expect.stringMatching(/domainMessages\.ts$/),
    typescriptVersion: expect.any(String),
    counts: { files: 4, occurrences: 16, diagnostic: 2, data: 2, unverified: 12 },
    occurrences: [
      {
        file: uiFile,
        line: 1,
        column: 25,
        kind: 'jsx-attribute',
        text: '汉',
        category: 'unverified',
      },
      { file: uiFile, line: 2, column: 3, kind: 'jsx-text', text: '字', category: 'unverified' },
      { file: uiFile, line: 3, text: stale, category: 'unverified' },
      { file: uiFile, line: 5, text: '个', category: 'unverified' },
      { file: unitFile, line: 1, text: '个', category: 'data', reason: 'legacy unit symbol' },
      { file: unitFile, line: 2, text: '个', category: 'data', reason: 'legacy unit symbol' },
      { file: unitFile, line: 3, text: '个数', category: 'unverified' },
      {
        file: clientFile,
        line: 1,
        kind: 'template',
        category: 'diagnostic',
        key: 'domain.incompatibleResponse',
      },
      { file: clientFile, line: 2, kind: 'template', category: 'unverified' },
      { file: clientFile, line: 3, kind: 'literal', text: '甲', category: 'unverified' },
      {
        file: clientFile,
        line: 4,
        kind: 'tagged-template',
        text: '模板${}',
        category: 'unverified',
      },
      { file: clientFile, line: 9, text: '运行基类', category: 'unverified' },
      {
        file: diagnosticFile,
        line: 1,
        text: stale,
        category: 'diagnostic',
        key: 'domain.diagnosticStale',
      },
      { file: diagnosticFile, line: 2, text: `${stale} 新提示`, category: 'unverified' },
      {
        file: diagnosticFile,
        line: 3,
        kind: 'template',
        text: stale + '${}',
        category: 'unverified',
      },
      { file: diagnosticFile, line: 3, kind: 'literal', text: '嵌套中文', category: 'unverified' },
    ],
  })
})

it('retains runtime operands and module references while skipping type-only syntax', () => {
  const cwd = fixture({
    'src/syntax.ts': [
      "const specialized = (factory('运行实例'))<'类型参数'>",
      "class Runtime extends makeBase('运行基类')<'基类参数'> implements Shape<'实现参数'> {}",
      "interface TypeOnly extends Shape<'接口参数'> {}",
      "@decorate('装饰器') abstract class Decorated { abstract '抽象方法'(): void; abstract '抽象字段': string; '运行字段' = 1 }",
      "const asserted = runtime('断言值') as Shape<'断言类型'>",
      "import { type '类型入口' as Imported, '值入口' as actual } from './dep'",
      "export { type Imported as '类型出口', actual as '值出口' }",
      "import { type '副作用类型' as Unused } from '副作用模块'",
      "export { type Missing as '再导出类型' } from '再导出模块'",
      "import type { '整句类型导入' as Other } from '类型模块'",
      "export type { Other as '整句类型导出' } from '类型模块'",
      "class Overloaded { '重载方法'(value: number): number; '重载方法'(value: number) { return value } }",
      "const arrow = () => '箭头返回值'",
    ].join('\n'),
  })
  const result = run(cwd, '--json')
  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(JSON.parse(result.stdout)).toMatchObject({
    counts: { files: 1, occurrences: 11, diagnostic: 0, data: 0, unverified: 11 },
    occurrences: [
      { line: 1, text: '运行实例' },
      { line: 2, text: '运行基类' },
      { line: 4, text: '装饰器' },
      { line: 4, text: '运行字段' },
      { line: 5, text: '断言值' },
      { line: 6, text: '值入口' },
      { line: 7, text: '值出口' },
      { line: 8, text: '副作用模块' },
      { line: 9, text: '再导出模块' },
      { line: 12, text: '重载方法' },
      { line: 13, text: '箭头返回值' },
    ],
  })
})

it('reports findings as warnings and invalid inputs as failed scans', () => {
  const cwd = fixture({
    [diagnosticFile]: `const known = '${stale}'`,
    [uiFile]: 'const view = <div>待翻译</div>',
  })
  const result = run(cwd)
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('2 occurrences (1 diagnostics, 0 data, 1 unverified)')
  expect(result.stderr.trim()).toBe('Warning: src/app/View.tsx:1:19 [jsx-text] "待翻译"')

  const invalidOption = run(cwd, '--unexpected')
  expect(invalidOption.status).toBe(1)
  expect(invalidOption.stderr).toContain('i18n scan failed:')

  fs.writeFileSync(path.join(cwd, uiFile), 'const view = <div>未闭合')
  const malformed = run(cwd, '--json')
  expect(malformed.status).toBe(1)
  expect(malformed.stdout).toBe('')
  expect(malformed.stderr).toMatch(/i18n scan failed: src\/app\/View\.tsx:\d+:\d+:/)
})
