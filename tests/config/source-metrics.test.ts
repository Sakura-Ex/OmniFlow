import { expect, it } from 'vitest'
import { productionMetrics, menuBarProps } from '../../scripts/validation/source-metrics.mjs'
import { fixture } from './review-metrics.fixture'

it('reuses production classification/line debt and counts only real named AST calls', async () => {
  const p = fixture({
    'src/calls.ts':
      '// store.getState()\nconst text = "x.getState()"\nstore.getState(); store?.getState?.(); store["getState"](); (store.getState)(); getState(); store[key]();\n',
    'src/healthy.ts': 'x\r\n'.repeat(300),
    'src/debt.ts': 'x\n'.repeat(301),
    'src/empty.ts': '',
    'src/ignored.test.ts': 'store.getState();\n'.repeat(301),
    'src/common/i18n/text.ts': 'store.getState();\n'.repeat(301),
    'src/generated/code.ts': 'store.getState();\n'.repeat(301),
    'src/shape.d.ts': 'declare const ignored: unknown',
  })
  const initial = await productionMetrics(p.root)
  expect(initial).toMatchObject({
    files: { total: 5, over300: 1 },
    types: { getStateCalls: 5 },
    source: { structureSchemaVersion: 3 },
  })
  p.write(
    'src/optional.tsx',
    'store?.["getState"]?.(); ((getState))?.(); store[`getState`](); const read = store.getState; read(); const view = <span>getState()</span>',
  )
  expect(await productionMetrics(p.root)).toMatchObject({
    files: { total: 6, over300: 1 },
    types: { getStateCalls: 7 },
  })
  p.write('src/empty.ts', '\n')
  expect((await productionMetrics(p.root)).source.sha256).not.toBe(initial.source.sha256)
  p.write('src/healthy.ts', '/** getState() */\n\n'.repeat(301) + 'x\n'.repeat(300))
  expect((await productionMetrics(p.root)).files.over300).toBe(1)
  p.write('src/calls.ts', 'const broken = {')
  await expect(productionMetrics(p.root)).rejects.toThrow('Invalid TypeScript')
})

it('resolves actual alias, imported inheritance and intersections without counting unrelated text', () => {
  const p = fixture({
    'src/app/components/shared.ts': 'export interface Base { a: string; b?: boolean }',
    'src/app/components/MenuBar.tsx':
      'import type { Base } from "./shared"\ninterface Actual extends Base { c: number }\nexport type MenuBarProps = Actual & { d: () => void; a: string }\nconst text = "extra?: boolean"',
  })
  expect(menuBarProps(p.root)).toBe(4)
  p.write('src/app/components/MenuBar.tsx', 'interface MenuBarProps extends Missing { a: string }')
  expect(() => menuBarProps(p.root)).toThrow()
  p.write(
    'src/app/components/MenuBar.tsx',
    'import type { Base } from "./shared"; export type MenuBarProps = Base',
  )
  p.write('src/app/components/shared.ts', 'export interface Base extends Missing { a: string }')
  expect(() => menuBarProps(p.root)).toThrow()
  p.write('src/app/components/MenuBar.tsx', 'type MenuBarProps = Missing')
  expect(() => menuBarProps(p.root)).toThrow()
  p.write('src/app/components/MenuBar.tsx', 'type Other = { a: string }')
  expect(() => menuBarProps(p.root)).toThrow('not found')
})

it('counts named store reads when the selected checkout still has a schema 1 collector', async () => {
  const p = fixture({
    'scripts/validation/structure-ratchet.mjs': [
      'export const isSource = file => file.endsWith(".ts")',
      'export const collectStructure = () => ({ schemaVersion: 1, files: {} })',
    ].join('\n'),
    'src/calls.ts': '// getState()\nstore.getState();\n',
  })
  expect(await productionMetrics(p.root)).toMatchObject({
    source: { structureSchemaVersion: 1 },
    types: { getStateCalls: 1 },
  })
})
