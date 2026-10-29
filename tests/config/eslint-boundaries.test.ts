import { ESLint } from 'eslint'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import config from '../../eslint.config.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
// Load the real configuration once through the test module graph rather than
// starting a second, dynamic config-loader graph inside the first sentinel.
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config })

describe('ESLint architecture boundaries', () => {
  it.each([
    ['src/common/types/lp.ts', '@/common/utils/errorMessage', false],
    ['src/common/types/lp.ts', '@/common/utils/id', true],
    ['src/common/types/lp.ts', '@/common/utils/resourceId', true],
    ['src/common/types/resource.ts', '@/common/utils/errorMessage', true],
    ['src/common/types/recipe.ts', '@/common/utils/errorMessage', true],
  ])('limits LP diagnostic conversion to its exact dependency: %s → %s', async (filePath, specifier, forbidden) => {
    const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
    expect(result?.messages.some(message => message.fatal)).toBe(false)
    const boundaryRules = result?.messages.map(message => message.ruleId).filter(ruleId => ruleId?.startsWith('boundaries/'))
    if (forbidden) expect(boundaryRules).toContain('boundaries/element-types')
    else expect(boundaryRules).toEqual([])
  })

  it.each([
    ['src/common/types/resource.ts', "import type { UnitSystem } from '@/common/units/UnitSystem'; export type Allowed = UnitSystem", false],
    ['src/common/types/resource.ts', "import '@/common/units/UnitSystem'", true],
    ['src/common/types/recipe.ts', "import type { UnitSystem } from '@/common/units/UnitSystem'; export type Allowed = UnitSystem", true],
    ['src/data/recipeTypes/gtUnits.ts', "import '@/common/units/defaults'", false],
    ['src/data/recipeTypes/gtUnits.ts', "import type { UnitSystem } from '@/common/units/UnitSystem'; export type Allowed = UnitSystem", false],
    ['src/data/recipeTypes/gtElectric.ts', "import '@/common/units/defaults'", true],
    ['src/data/recipeTypes/gtPower.ts', "import '@/common/numeric/finiteArithmetic'", false],
    ['src/data/recipeTypes/gtElectric.ts', "import '@/features/modifier/modifier.pipeline'", true],
    ['src/data/recipeTypes/gtUnits.ts', "import '@/features/settings/settings.store'", true],
    ['src/data/recipeTypes/gtPower.ts', "import '@/features/recipe/recipeTypes/gtElectric/EnergyHatchesEditor'", true],
  ])('limits recipe type infrastructure dependencies for %s: %s', async (filePath, source, forbidden) => {
    const [result] = await eslint.lintText(source, { filePath })
    expect(result!.messages.some(message => message.fatal)).toBe(false)
    expect(result!.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(forbidden)
  })
  let unknownDirectory: string
  let unknownModule: string

  beforeAll(async () => {
    // Resolution must see a real local file: an unresolved import can be treated as external.
    unknownDirectory = await mkdtemp(join(root, 'src', 'boundary-probe-'))
    await writeFile(join(unknownDirectory, 'module.ts'), 'export const value = 1\n')
    unknownModule = relative(join(root, 'src'), join(unknownDirectory, 'module.ts')).replaceAll('\\', '/')
  })

  afterAll(async () => {
    if (unknownDirectory) await rm(unknownDirectory, { recursive: true, force: true })
  })

  it.each([
    "import 'TARGET'",
    "void import('TARGET')",
    "export * from 'TARGET'",
    "export type * from 'TARGET'",
    "require('TARGET')",
    "export type Dependency = typeof import('TARGET')",
    "export type Dependency = import('TARGET').Recipe",
  ])('enforces the same dependency contract for %s', async syntax => {
    for (const [specifier, rule] of [
      ['@/features/canvas/canvas.store', 'boundaries/element-types'],
      [`@/${unknownModule}`, 'boundaries/no-unknown'],
      ['@/common/types/recipe', null],
      ['@/assets/react.svg', null],
    ] as const) {
      const [result] = await eslint.lintText(`${syntax.replace('TARGET', specifier)}\n`, { filePath: 'src/common/utils/id.ts' })
      expect(result.messages.some(message => message.fatal), specifier).toBe(false)
      expect(result.messages.map(message => message.ruleId), specifier).not.toContain('no-restricted-syntax')
      const boundaryRules = result.messages.map(message => message.ruleId).filter(ruleId => ruleId?.startsWith('boundaries/'))
      if (rule) expect(boundaryRules, specifier).toContain(rule)
      else expect(boundaryRules, specifier).toEqual([])
    }
  })

  it('does not allow source comments to disable architecture enforcement', async () => {
    const [result] = await eslint.lintText("/* eslint-disable */\nimport '@/features/canvas/canvas.store'\n", {
      filePath: 'src/common/utils/id.ts',
    })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.map(message => message.ruleId)).toContain('boundaries/element-types')
  })

  it.each([
    'void import(`@/features/canvas/canvas.store`)',
    "const target = '@/features/canvas/canvas.store'; void import(target)",
    'require(`@/features/canvas/canvas.store`)',
    "const target = '@/features/canvas/canvas.store'; require(target)",
  ])('rejects nonliteral dependency specifiers that cannot be checked: %s', async source => {
    const [result] = await eslint.lintText(source, { filePath: 'src/common/utils/id.ts' })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.map(message => message.ruleId)).toContain('no-restricted-syntax')
  })

  it.each([
    'src/unclassified.ts',
    'src/features/unregistered/domain.ts',
    'src/common/unregistered/helper.ts',
    'src/assets/hidden-code.ts',
  ])('rejects unclassified source code at %s even without imports', async filePath => {
    const [result] = await eslint.lintText('export const value = 1\n', { filePath })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.map(message => message.ruleId)).toContain('boundaries/no-unknown-files')
  })

  it.each(['alias', 'relative', 'extensionless'])('rejects a resolved unclassified target via %s', async form => {
    const specifier = form === 'relative' ? `../../${unknownModule}`
      : `@/${form === 'extensionless' ? unknownModule.replace(/\.ts$/, '') : unknownModule}`
    const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath: 'src/common/utils/id.ts' })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.map(message => message.ruleId)).toContain('boundaries/no-unknown')
  })

  it.each(['src/App.tsx', 'src/main.tsx'])('applies app-shell restrictions to %s', async filePath => {
    const [result] = await eslint.lintText("import '@/common/db/omniflowDb'\n", { filePath })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.map(message => message.ruleId)).toContain('boundaries/element-types')
    expect(result.messages.map(message => message.ruleId)).not.toContain('boundaries/no-unknown-files')
  })

  it.each(['@/App.tsx', '@/main.tsx'])('prevents shared code importing shell entry point %s', async specifier => {
    const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath: 'src/common/utils/id.ts' })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.map(message => message.ruleId)).toContain('boundaries/element-types')
  })

  it.each([
    ['src/main.tsx', './App.tsx'],
    ['src/App.tsx', '@/app/workspace/modifierActions'],
    ['src/main.tsx', './index.css'],
    ['src/App.tsx', '@/app/workspace/Workspace.module.css'],
    ['src/App.tsx', './assets/react.svg'],
    ['src/App.tsx', './assets/hero.png'],
    ['src/main.tsx', 'reactflow/dist/style.css'],
    ['src/common/utils/id.ts', 'react'],
  ])('allows legitimate shell, asset and package dependency %s → %s', async (filePath, specifier) => {
    const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
    expect(result.messages.filter(message => message.severity === 2)).toEqual([])
  })

  it.each([
    ['src/features/calculation/networkCompiler.test.ts', '../../../fixtures/compiler/cases', false],
    ['src/app/workspace/traceSelection.test.ts', '../../../fixtures/compiler/splitterCases', false],
    ['src/app/workspace/ParameterScanDialog.test.tsx', '../../../fixtures/compiler/splitterCases', false],
    ['src/common/types/lp.test.ts', '../../../fixtures/lp/models.json', false],
    ['src/features/recipe-library/library.test.ts', '../../../fixtures/recipes/basic-library.json?raw', false],
    ['src/features/calculation/networkCompiler.ts', '../../../fixtures/compiler/cases', true],
    ['src/app/workspace/modifierActions.ts', '../../../fixtures/compiler/cases', true],
    ['src/common/components/Combobox.test.tsx', '../../../tests/helpers/reactDom', false],
    ['src/common/components/Combobox.tsx', '../../../tests/helpers/reactDom', true],
    ['src/hooks/useTheme.test.tsx', '../../tests/helpers/reactDom', false],
    ['src/hooks/useTheme.ts', '../../tests/helpers/reactDom', true],
    ['src/common/i18n/i18n.dom.test.tsx', '../../../tests/helpers/reactDom', false],
    ['src/common/i18n/index.ts', '../../../tests/helpers/reactDom', true],
    ['src/app/components/ProductHelpDialog.tsx', '../../../package.json', false],
    ['src/app/workspace/modifierActions.ts', '../../../package.json', true],
    ['src/common/utils/id.ts', '../../../package.json', true],
  ])('limits fixtures to tests and package metadata to the shell: %s → %s', async (filePath, specifier, forbidden) => {
    const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    if (forbidden) expect(result.messages.map(message => message.ruleId)).toContain('boundaries/element-types')
    else expect(result.messages.filter(message => message.severity === 2)).toEqual([])
  })

  it.each([
    ['src/app/workspace/modifierActions.ts', '@/features/modifier/batchModifierAddition', false],
    ['src/features/modifier/batchModifierAddition.ts', '@/app/workspace/modifierActions', true],
    ['src/features/modifier/batchModifierAddition.ts', '@/features/recipe/recipe.store', true],
  ])('keeps modifier domain and application composition separate for %s', async (filePath, specifier, forbidden) => {
    const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(forbidden)
    expect(result.messages.some(message => message.fatal)).toBe(false)
  })

  it.each([
    ['recipeSupply.ts', 'graphPorts', false],
    ['recipeSupply.ts', 'topology', true],
    ['instantiation.ts', 'graphPorts', false],
    ['instantiation.ts', 'topology', true],
    ['instantiation.ts', 'networkCompiler', true],
    ['recipeProducers.ts', 'graphPorts', true],
  ])('limits library connection dependencies for %s → %s', async (source, target, forbidden) => {
    const [result] = await eslint.lintText(`import '@/features/calculation/${target}'\n`, {
      filePath: `src/features/recipe-library/${source}`,
    })
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(forbidden)
    expect(result.messages.some(message => message.fatal)).toBe(false)
  })

  it.each(['src/features/recipe-library/recipeSupply.ts', 'src/features/recipe-library/instantiation.ts', 'src/features/calculation/graphPorts.ts'])('allows the shared port address primitive from %s', async filePath => {
    const [result] = await eslint.lintText("import '@/common/utils/portAddress'\n", { filePath })
    expect(result.messages.filter(message => message.severity === 2)).toEqual([])
  })

  it.each([
    '@/features/canvas/canvas.store',
    '../../features/canvas/canvas.store',
    '@/features/canvas/canvas.store.ts',
  ])('rejects common utilities importing %s', async specifier => {
    const [result] = await eslint.lintText(`import '${specifier}'\n`, {
      filePath: 'src/common/utils/id.ts',
    })
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(true)
    expect(result.messages.some(message => message.fatal)).toBe(false)
  })

  it('allows shared utilities importing common types with an alias', async () => {
    const [result] = await eslint.lintText("import type { Recipe } from '@/common/types/recipe'\nexport type Allowed = Recipe\n", {
      filePath: 'src/common/utils/id.ts',
    })
    expect(result.messages.filter(message => message.severity === 2)).toEqual([])
  })

  it('parses TSX and enforces boundaries for aliased TSX imports', async () => {
    const [result] = await eslint.lintText("import '@/features/canvas/components/RecipeNode'\nexport const Shared = () => <span />\n", {
      filePath: 'src/common/components/BoundarySentinel.tsx',
    })
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(true)
  })

  it.each([
    ['src/features/calculation/networkCompiler.ts', true],
    ['src/features/calculation/hooks/useCalculation.ts', false],
    ['src/features/calculation/components/NetworkConfigurationEditor.tsx', false],
    ['src/features/calculation/calculationResult.test.ts', false],
    ['src/features/recipe/recipe.store.ts', true],
    ['src/features/recipe/hooks/useNodeOperations.ts', false],
  ])('preserves the canvas dependency policy for %s', async (filePath, forbidden) => {
    const [result] = await eslint.lintText("import '@/features/canvas/canvas.store'\n", { filePath })
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(forbidden)
    expect(result.messages.some(message => message.fatal)).toBe(false)
  })
})
