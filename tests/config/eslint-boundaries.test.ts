import { ESLint } from 'eslint'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import config from '../../eslint.config.js'
import auditConfig from '../../eslint.audit.config.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const strictBaseline = 'eslint.strict-suppressions.json'
const nonNullRule = '@typescript-eslint/no-non-null-assertion'
const strictCommand = `eslint src --config eslint.strict.config.js --suppressions-location ${strictBaseline}`
// Load the real configuration once through the test module graph rather than
// starting a second, dynamic config-loader graph inside the first sentinel.
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config })

/** Create an isolated on-disk project with the production lint configuration. */
async function createLintProject() {
  const artifacts = join(root, 'artifacts')
  await mkdir(artifacts, { recursive: true })
  const fixture = await mkdtemp(join(artifacts, 'eslint-cli-contract-'))
  if (!fixture.startsWith(artifacts + sep)) throw new Error('Unexpected lint fixture path')
  try {
    // Relative project/resolver paths bind to the isolated project.
    for (const file of [
      'eslint.config.js',
      'eslint.audit.config.js',
      'eslint.strict.config.js',
      'tsconfig.app.json',
      'tsconfig.audit.json',
      'package.json',
    ]) {
      await copyFile(join(root, file), join(fixture, file))
    }
    return fixture
  } catch (error) {
    await rm(fixture, { recursive: true, force: true })
    throw error
  }
}

/** Run the callback against an isolated on-disk lint project. */
async function withLintProject(check: (fixture: string) => Promise<void>) {
  const fixture = await createLintProject()
  try {
    await check(fixture)
  } finally {
    await rm(fixture, { recursive: true, force: true })
  }
}

/** Run the selected ESLint script against real fixture files. */
function runLintScript(fixture: string, script: string) {
  // Real disk files are required: the CLI's single-run typed program can ignore stdin edits.
  return spawnSync(
    process.execPath,
    [
      join(root, 'node_modules/eslint/bin/eslint.js'),
      ...script.split(' ').slice(1),
      '--format',
      'json',
    ],
    { cwd: fixture, encoding: 'utf8' },
  )
}

describe('ESLint architecture boundaries', () => {
  let fixture: string | undefined
  let eslint: ESLint
  const unknownModule = 'boundary-probe/module.ts'
  const unclassifiedFiles: Record<string, string> = {}
  // CI exports CI=true, which makes typescript-estree infer single-run mode.
  // The single-run AOT program then serves the disk SourceFile on the first
  // lintText parse per file path, so the probes would silently lint the
  // repository copy instead of the probe content. Watch programs patch
  // readFile to return the linted code instead, which is the semantics these
  // probes require, so pin it for this suite and restore it before the
  // CLI-based contract tests spawn real single-run processes.
  const previousSingleRun = process.env.TSESTREE_SINGLE_RUN

  beforeAll(async () => {
    process.env.TSESTREE_SINGLE_RUN = 'false'
    const project = await createLintProject()
    fixture = project
    // Real paths are required for typed parsing and for the dependency resolver.
    // Copy the source and test dependencies so probes never enter repository scans.
    await Promise.all(
      ['src', 'fixtures', 'tests/helpers'].map(directory =>
        cp(join(root, directory), join(project, directory), { recursive: true }),
      ),
    )
    for (const location of ['', 'features', 'common', 'assets']) {
      const file = join('src', location, unknownModule)
      const target = join(project, file)
      await mkdir(dirname(target), { recursive: false })
      await writeFile(target, 'export const value = 1\n', { flag: 'wx' })
      unclassifiedFiles[location] = file
    }
    eslint = new ESLint({ cwd: project })
  })

  afterAll(async () => {
    if (previousSingleRun === undefined) delete process.env.TSESTREE_SINGLE_RUN
    else process.env.TSESTREE_SINGLE_RUN = previousSingleRun
    if (fixture) await rm(fixture, { recursive: true, force: true })
  })

  it.each([
    ['src/common/types/lp.ts', '@/common/utils/errorMessage', false],
    ['src/common/types/lp.ts', '@/common/utils/id', true],
    ['src/common/types/lp.ts', '@/common/utils/resourceId', true],
    ['src/common/types/resource.ts', '@/common/utils/errorMessage', true],
    ['src/common/types/recipe.ts', '@/common/utils/errorMessage', true],
  ])(
    'limits LP diagnostic conversion to its exact dependency: %s → %s',
    async (filePath, specifier, forbidden) => {
      const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
      expect(result?.messages.some(message => message.fatal)).toBe(false)
      const boundaryRules = result?.messages
        .map(message => message.ruleId)
        .filter(ruleId => ruleId?.startsWith('boundaries/'))
      if (forbidden) expect(boundaryRules).toContain('boundaries/element-types')
      else expect(boundaryRules).toEqual([])
    },
  )

  it.each([
    [
      'src/common/types/resource.ts',
      "import type { UnitSystem } from '@/common/units/UnitSystem'; export type Allowed = UnitSystem",
      false,
    ],
    ['src/common/types/resource.ts', "import '@/common/units/UnitSystem'", true],
    [
      'src/common/types/recipe.ts',
      "import type { UnitSystem } from '@/common/units/UnitSystem'; export type Allowed = UnitSystem",
      true,
    ],
    ['src/data/recipeTypes/gtUnits.ts', "import '@/common/units/defaults'", false],
    [
      'src/data/recipeTypes/gtUnits.ts',
      "import type { UnitSystem } from '@/common/units/UnitSystem'; export type Allowed = UnitSystem",
      false,
    ],
    ['src/data/recipeTypes/gtElectric.ts', "import '@/common/units/defaults'", true],
    ['src/data/recipeTypes/gtPower.ts', "import '@/common/numeric/finiteArithmetic'", false],
    ['src/data/recipeTypes/gtElectric.ts', "import '@/features/modifier/modifier.pipeline'", true],
    ['src/data/recipeTypes/gtUnits.ts', "import '@/features/settings/settings.store'", true],
    [
      'src/data/recipeTypes/gtPower.ts',
      "import '@/features/recipe/recipeTypes/gtElectric/EnergyHatchesEditor'",
      true,
    ],
  ])(
    'limits recipe type infrastructure dependencies for %s: %s',
    async (filePath, source, forbidden) => {
      const [result] = await eslint.lintText(source, { filePath })
      expect(result!.messages.some(message => message.fatal)).toBe(false)
      expect(result!.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(
        forbidden,
      )
    },
  )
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
      const [result] = await eslint.lintText(`${syntax.replace('TARGET', specifier)}\n`, {
        filePath: 'src/common/utils/id.ts',
      })
      expect(
        result.messages.some(message => message.fatal),
        specifier,
      ).toBe(false)
      expect(
        result.messages.map(message => message.ruleId),
        specifier,
      ).not.toContain('no-restricted-syntax')
      const boundaryRules = result.messages
        .map(message => message.ruleId)
        .filter(ruleId => ruleId?.startsWith('boundaries/'))
      if (rule) expect(boundaryRules, specifier).toContain(rule)
      else expect(boundaryRules, specifier).toEqual([])
    }
  })

  it('does not allow source comments to disable architecture enforcement', async () => {
    const [result] = await eslint.lintText(
      "/* eslint-disable */\nimport '@/features/canvas/canvas.store'\n",
      {
        filePath: 'src/common/utils/id.ts',
      },
    )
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

  it.each(['', 'features', 'common', 'assets'])(
    'rejects unclassified source code under src/%s even without imports',
    async location => {
      const [result] = await eslint.lintText('export const value = 1\n', {
        filePath: unclassifiedFiles[location],
      })
      expect(result.messages.some(message => message.fatal)).toBe(false)
      expect(result.messages.map(message => message.ruleId)).toContain(
        'boundaries/no-unknown-files',
      )
    },
  )

  it.each(['alias', 'relative', 'extensionless'])(
    'rejects a resolved unclassified target via %s',
    async form => {
      const specifier =
        form === 'relative'
          ? `../../${unknownModule}`
          : `@/${form === 'extensionless' ? unknownModule.replace(/\.ts$/, '') : unknownModule}`
      const [result] = await eslint.lintText(`import '${specifier}'\n`, {
        filePath: 'src/common/utils/id.ts',
      })
      expect(result.messages.some(message => message.fatal)).toBe(false)
      expect(result.messages.map(message => message.ruleId)).toContain('boundaries/no-unknown')
    },
  )

  it.each(['src/App.tsx', 'src/main.tsx'])(
    'applies app-shell restrictions to %s',
    async filePath => {
      const [result] = await eslint.lintText("import '@/common/db/omniflowDb'\n", { filePath })
      expect(result.messages.some(message => message.fatal)).toBe(false)
      expect(result.messages.map(message => message.ruleId)).toContain('boundaries/element-types')
      expect(result.messages.map(message => message.ruleId)).not.toContain(
        'boundaries/no-unknown-files',
      )
    },
  )

  it.each(['@/App.tsx', '@/main.tsx'])(
    'prevents shared code importing shell entry point %s',
    async specifier => {
      const [result] = await eslint.lintText(`import '${specifier}'\n`, {
        filePath: 'src/common/utils/id.ts',
      })
      expect(result.messages.some(message => message.fatal)).toBe(false)
      expect(result.messages.map(message => message.ruleId)).toContain('boundaries/element-types')
    },
  )

  it.each([
    ['src/main.tsx', './App.tsx'],
    ['src/App.tsx', '@/app/workspace/modifierActions'],
    ['src/main.tsx', './index.css'],
    ['src/App.tsx', '@/app/workspace/Workspace.module.css'],
    ['src/App.tsx', './assets/react.svg'],
    ['src/App.tsx', './assets/hero.png'],
    ['src/main.tsx', 'reactflow/dist/style.css'],
    ['src/common/utils/id.ts', 'react'],
  ])(
    'allows legitimate shell, asset and package dependency %s → %s',
    async (filePath, specifier) => {
      const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
      expect(result.messages.filter(message => message.severity === 2)).toEqual([])
    },
  )

  it.each([
    ['src/features/calculation/networkCompiler.test.ts', '../../../fixtures/compiler/cases', false],
    ['src/app/workspace/traceSelection.test.ts', '../../../fixtures/compiler/splitterCases', false],
    [
      'src/app/workspace/ParameterScanDialog.test.tsx',
      '../../../fixtures/compiler/splitterCases',
      false,
    ],
    ['src/common/types/lp.test.ts', '../../../fixtures/lp/models.json', false],
    [
      'src/features/recipe-library/library.test.ts',
      '../../../fixtures/recipes/basic-library.json?raw',
      false,
    ],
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
  ])(
    'limits fixtures to tests and package metadata to the shell: %s → %s',
    async (filePath, specifier, forbidden) => {
      const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
      expect(result.messages.some(message => message.fatal)).toBe(false)
      if (forbidden)
        expect(result.messages.map(message => message.ruleId)).toContain('boundaries/element-types')
      else expect(result.messages.filter(message => message.severity === 2)).toEqual([])
    },
  )

  it.each([
    ['src/app/workspace/modifierActions.ts', '@/features/modifier/batchModifierAddition', false],
    ['src/features/modifier/batchModifierAddition.ts', '@/app/workspace/modifierActions', true],
    ['src/features/modifier/batchModifierAddition.ts', '@/features/recipe/recipe.store', true],
  ])(
    'keeps modifier domain and application composition separate for %s',
    async (filePath, specifier, forbidden) => {
      const [result] = await eslint.lintText(`import '${specifier}'\n`, { filePath })
      expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(
        forbidden,
      )
      expect(result.messages.some(message => message.fatal)).toBe(false)
    },
  )

  it.each([
    ['recipeSupply.ts', 'graphPorts', false],
    ['recipeSupply.ts', 'networkTopology', true],
    ['instantiation.ts', 'graphPorts', false],
    ['instantiation.ts', 'networkTopology', true],
    ['instantiation.ts', 'networkCompiler', true],
    ['recipeProducers.ts', 'graphPorts', true],
  ])('limits library connection dependencies for %s → %s', async (source, target, forbidden) => {
    const [result] = await eslint.lintText(`import '@/features/calculation/${target}'\n`, {
      filePath: `src/features/recipe-library/${source}`,
    })
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(
      forbidden,
    )
    expect(result.messages.some(message => message.fatal)).toBe(false)
  })

  it.each([
    'src/features/recipe-library/recipeSupply.ts',
    'src/features/recipe-library/instantiation.ts',
    'src/features/calculation/graphPorts.ts',
  ])('allows the shared port address primitive from %s', async filePath => {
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
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(
      true,
    )
    expect(result.messages.some(message => message.fatal)).toBe(false)
  })

  it('allows shared utilities importing common types with an alias', async () => {
    const [result] = await eslint.lintText(
      "import type { Recipe } from '@/common/types/recipe'\nexport type Allowed = Recipe\n",
      {
        filePath: 'src/common/utils/id.ts',
      },
    )
    expect(result.messages.filter(message => message.severity === 2)).toEqual([])
  })

  it('parses TSX and enforces boundaries for aliased TSX imports', async () => {
    const [result] = await eslint.lintText(
      "import '@/features/canvas/components/nodes/RecipeNode'\nexport const Shared = () => <span />\n",
      {
        filePath: 'src/common/components/Combobox.tsx',
      },
    )
    expect(result.messages.some(message => message.fatal)).toBe(false)
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(
      true,
    )
  })

  it.each([
    ['src/features/calculation/networkCompiler.ts', true],
    ['src/features/calculation/hooks/useCalculation.ts', false],
    ['src/features/calculation/components/NetworkConfigurationEditor.tsx', false],
    ['src/features/calculation/calculationResult.test.ts', false],
    ['src/features/recipe/recipe.store.ts', true],
    ['src/features/recipe/hooks/useNodeOperations.ts', false],
  ])('preserves the canvas dependency policy for %s', async (filePath, forbidden) => {
    const [result] = await eslint.lintText("import '@/features/canvas/canvas.store'\n", {
      filePath,
    })
    expect(result.messages.some(message => message.ruleId === 'boundaries/element-types')).toBe(
      forbidden,
    )
    expect(result.messages.some(message => message.fatal)).toBe(false)
  })
})

/** Generate a generic field-array typing probe with the requested key. */
const typingProbe = (fieldType: string, rejectionParameter: string) => [
  '/** Fields use id unless a different key is requested. */',
  "type Field<T, Key extends string = 'id'> = Record<Key, T>",
  `export const field: ${fieldType} = { id: 1 }`,
  "export const customField: Field<number, 'name'> = { name: 1 }",
  `export const caught = Promise.resolve(1).catch(${rejectionParameter} => String(reason))`,
  `export const handled = Promise.resolve(1).then(value => value, ${rejectionParameter} => String(reason))`,
]

describe('Default type-aware lint', () => {
  it('keeps the source audit as an alias of the default rule owner', () => {
    expect(auditConfig).toBe(config)
  })

  it('checks blocking rules and the strict advisory through the real CLI', async () => {
    await withLintProject(async fixture => {
      const scripts = JSON.parse(await readFile(join(fixture, 'package.json'), 'utf8')).scripts
      expect(scripts.lint).toBe('eslint .')
      expect(scripts['audit:lint']).toBe('eslint src --config eslint.audit.config.js')
      expect(scripts['lint:strict']).toBe(strictCommand)
      expect(scripts['lint:prune']).toBe(`${strictCommand} --prune-suppressions`)
      await writeFile(join(fixture, strictBaseline), '{}')
      const cases = [
        { file: 'src/common/utils/unsafe.ts', unsafe: true },
        { file: 'src/common/components/Unsafe.tsx', unsafe: true },
        { file: 'src/common/utils/safe.ts', unsafe: false },
        { file: 'src/common/components/Safe.tsx', unsafe: false },
      ]
      const unsafeAdditions = [
        'export const mixedAdd = (value: number) => "count-" + value',
        'export const missingAdd = (values: string[]) => "value-" + values[0]',
        'export const booleanAdd = (value: boolean) => "ready-" + value',
        'export const regexAdd = (value: RegExp) => "pattern-" + value',
        'export const untypedAdd = () => "value-" + JSON.parse("{}")',
        'export const appendMissing = (text: string, values: string[]) => { text += values[0]; return text }',
      ]
      const unsafeDelete =
        'export const removeDynamic = (value: Record<string, string>, key: string) => delete value[key]'
      const unsafeRuleCases = [
        [
          'restrict-template-expressions',
          'export const missingLabel = (value: string | null) => `${value}`',
        ],
        [
          'restrict-template-expressions',
          'export const patternLabel = (value: RegExp) => `${value}`',
        ],
        ['restrict-template-expressions', 'export const untypedLabel = () => `${JSON.parse("1")}`'],
        [
          'no-confusing-void-expression',
          'export const nested = () => Promise.resolve(console.log("nested"))',
        ],
        [
          'no-invalid-void-type',
          'export const readResult = (): void | { ok: boolean } => undefined',
        ],
        ['no-invalid-void-type', 'export const accept = (value: void) => String(value)'],
        [
          'no-unnecessary-boolean-literal-compare',
          'export const testTrue = (ready: boolean) => ready === true',
        ],
        [
          'no-unnecessary-boolean-literal-compare',
          'export const testFalse = (ready: boolean) => ready === false',
        ],
        ['no-extraneous-class', 'export class Empty {}'],
      ] as const
      const unsafeRuleSource = unsafeRuleCases.map(([, source]) => source)
      const unsafeSource =
        [
          'export const parsed: { name: string } = JSON.parse("{}")',
          'void console.log(parsed)',
          ...typingProbe("Field<number, 'id'>", 'reason'),
          'export const knownName = String(parsed.name)',
          unsafeDelete,
          ...unsafeAdditions,
          ...unsafeRuleSource,
        ].join('\n') + '\n'
      const safeSource =
        [
          'export const parsed: unknown = JSON.parse("{}")',
          // Both assertions are necessary under the audit assumptions; L2 would reject them.
          'export const read = (value: string | null, items: string[]) => [value!, items[0]!]',
          ...typingProbe('Field<number>', '(reason: unknown)'),
          "export const formatCount = (value: unknown) => typeof value === 'number' ? String(value) : ''",
          'export const numberAdd = (left: number, right: number) => left + right',
          'export const textAdd = (left: string, right: string) => left + right',
          'export const appendText = (left: string, right: string) => { left += right; return left }',
          'export const countLabel = (value: number) => `count-${value}`',
          'export const flagLabel = (value: boolean) => `ready-${value}`',
          'export const removeDynamic = (value: Record<string, string>, key: string) => Reflect.deleteProperty(value, key)',
          'export const removeFixed = (value: { fixed?: string }) => delete value["fixed"]',
          'export const print = () => console.log("shorthand")',
          '/** Returns control to the caller without a result. */',
          'export type Callback = () => void',
          '/** Signals when asynchronous work completes. */',
          'export type Pending = Promise<void>',
          '/** A result may be absent. */',
          'export type MaybeResult = { ok: boolean } | undefined',
          '/** A command can complete synchronously or asynchronously. */',
          'export type Command = () => void | Promise<void>',
          'export const testTrue = (ready: boolean | undefined) => ready === true',
          'export const testFalse = (ready: boolean | undefined) => ready === false',
          'export const negate = (ready: boolean) => !ready',
          '/** Stores a readiness value. */',
          'export class Status { readonly ready = true }',
        ].join('\n') + '\n'
      for (const item of cases) {
        const target = join(fixture, item.file)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, item.unsafe ? unsafeSource : safeSource)
      }
      const outside = join(fixture, 'outside.ts')
      await writeFile(
        outside,
        [...unsafeAdditions, unsafeDelete, ...unsafeRuleSource].join('\n') + '\n',
      )
      /** Execute the selected lint check for the active fixture. */
      const lint = (script: string) => runLintScript(fixture, script)
      const mixed = lint(scripts.lint)
      expect(mixed.error).toBeUndefined()
      expect(mixed.status, mixed.stderr || mixed.stdout).toBe(1)
      const results = JSON.parse(mixed.stdout)
      expect(results.filter((result: { filePath: string }) => result.filePath === outside)).toEqual(
        [expect.objectContaining({ messages: [] })],
      )
      for (const item of cases) {
        const matches = results.filter(
          (result: { filePath: string }) => result.filePath === join(fixture, item.file),
        )
        expect(matches, item.file).toHaveLength(1)
        const [result] = matches
        expect(result.fatalErrorCount, item.file).toBe(0)
        if (item.unsafe) {
          expect(result.messages, item.file).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                ruleId: '@typescript-eslint/no-unsafe-assignment',
                severity: 2,
              }),
              expect.objectContaining({
                ruleId: '@typescript-eslint/no-meaningless-void-operator',
                severity: 2,
              }),
            ]),
          )
          const typingRules = [
            '@typescript-eslint/no-unnecessary-type-arguments',
            '@typescript-eslint/use-unknown-in-catch-callback-variable',
            '@typescript-eslint/use-unknown-in-catch-callback-variable',
            '@typescript-eslint/no-unnecessary-type-conversion',
          ]
          const reportedTypingRules = result.messages
            .filter(
              (message: { ruleId: string; severity: number }) =>
                message.severity === 2 && typingRules.includes(message.ruleId),
            )
            .map((message: { ruleId: string }) => message.ruleId)
          expect(reportedTypingRules, item.file).toEqual(typingRules)
          const additionRule = '@typescript-eslint/restrict-plus-operands'
          const lines = unsafeSource.split('\n')
          expect(
            result.messages.filter(
              (message: { ruleId: string }) => message.ruleId === additionRule,
            ),
            item.file,
          ).toEqual(
            unsafeAdditions.map(source =>
              expect.objectContaining({ line: lines.indexOf(source) + 1, severity: 2 }),
            ),
          )
          expect(
            result.messages.filter(
              (message: { ruleId: string }) =>
                message.ruleId === '@typescript-eslint/no-dynamic-delete',
            ),
            item.file,
          ).toEqual([
            expect.objectContaining({
              line: lines.indexOf(unsafeDelete) + 1,
              severity: 2,
            }),
          ])
          const ruleIds = unsafeRuleCases.map(([rule]) => `@typescript-eslint/${rule}`)
          const ruleMessages = result.messages.filter((message: { ruleId: string }) =>
            ruleIds.some(ruleId => ruleId === message.ruleId),
          )
          expect(ruleMessages, item.file).toEqual(
            unsafeRuleCases.map(([rule, source]) =>
              expect.objectContaining({
                ruleId: `@typescript-eslint/${rule}`,
                line: lines.indexOf(source) + 1,
                severity: 2,
              }),
            ),
          )
        } else {
          expect(result.messages, item.file).toEqual([])
        }
      }
      for (const item of cases.filter(item => item.unsafe))
        await writeFile(join(fixture, item.file), safeSource)
      const safe = lint(scripts.lint)
      expect(safe.error).toBeUndefined()
      expect(safe.status, safe.stderr || safe.stdout).toBe(0)
      const safeResults = JSON.parse(safe.stdout)
      for (const item of cases) {
        const matches = safeResults.filter(
          (result: { filePath: string }) => result.filePath === join(fixture, item.file),
        )
        expect(matches, item.file).toEqual([
          expect.objectContaining({ errorCount: 0, warningCount: 0, fatalErrorCount: 0 }),
        ])
      }

      const strictProbe = 'src/common/utils/strict.ts'
      const strictSource = [
        'export const allowed = (count: number, ready: boolean) => `${count}:${ready}`',
        'export const shorthand = () => console.log("allowed")',
        'export const ignored = void console.log("redundant")',
        'export const nullish = (value: string | undefined) => `${value}`',
        'export const regex = (value: RegExp) => `${value}`',
        'export const untyped = () => `${JSON.parse("{}")}`',
      ].join('\n')
      await writeFile(join(fixture, strictProbe), strictSource + '\n')
      await writeFile(outside, strictSource + '\n')
      const strict = lint(scripts['lint:strict'])
      expect(strict.error).toBeUndefined()
      expect(strict.status, strict.stderr || strict.stdout).toBe(1)
      const strictResults = JSON.parse(strict.stdout)
      expect(strictResults.map((result: { filePath: string }) => result.filePath).sort()).toEqual(
        [...cases.map(item => item.file), strictProbe].map(file => join(fixture, file)).sort(),
      )
      expect(
        strictResults.every((result: { fatalErrorCount: number }) => result.fatalErrorCount === 0),
      ).toBe(true)
      for (const item of cases) {
        const result = strictResults.find(
          (result: { filePath: string }) => result.filePath === join(fixture, item.file),
        )
        expect(result.messages, item.file).toContainEqual(
          expect.objectContaining({
            ruleId: nonNullRule,
            severity: 2,
          }),
        )
      }
      const strictMessages = strictResults.find(
        (result: { filePath: string }) => result.filePath === join(fixture, strictProbe),
      ).messages
      expect(
        strictMessages.map(({ line, ruleId }: { line: number; ruleId: string }) => [line, ruleId]),
      ).toEqual([
        [3, '@typescript-eslint/no-meaningless-void-operator'],
        [4, '@typescript-eslint/restrict-template-expressions'],
        [5, '@typescript-eslint/restrict-template-expressions'],
        [6, '@typescript-eslint/restrict-template-expressions'],
      ])
    })
  })

  it('limits strict suppressions to source test assertions and one unload compatibility write', async () => {
    await expect(stat(join(root, 'eslint-suppressions.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    const baseline = JSON.parse(await readFile(join(root, strictBaseline), 'utf8')) as Record<
      string,
      Record<string, { count: number }>
    >
    const unload = 'src/app/document/requestUnloadConfirmation.ts'
    expect(baseline[unload]).toEqual({ '@typescript-eslint/no-deprecated': { count: 1 } })
    for (const [file, rules] of Object.entries(baseline)) {
      expect((await stat(join(root, file))).isFile(), file).toBe(true)
      if (file === unload) continue
      expect(file).toMatch(/^src\/(?:[^/\\]+\/)*[^/\\]+\.test\.tsx?$/)
      expect(file.split('/')).not.toContain('.')
      expect(file.split('/')).not.toContain('..')
      expect(Object.keys(rules), file).toEqual([nonNullRule])
      expect(Object.keys(rules[nonNullRule]), file).toEqual(['count'])
      const { count } = rules[nonNullRule]
      expect(Number.isSafeInteger(count), file).toBe(true)
      expect(count, file).toBeGreaterThan(0)
    }
  })

  it('reports an exceeded count and prunes a stale count through the real strict CLI', async () => {
    await withLintProject(async fixture => {
      const scripts = JSON.parse(await readFile(join(fixture, 'package.json'), 'utf8')).scripts
      const file = 'src/common/utils/strict.test.ts'
      const target = join(fixture, file)
      const baselineFile = join(fixture, strictBaseline)
      const baseline = { [file]: { [nonNullRule]: { count: 2 } } }
      const first = 'export const read = (value: string | null): string => value!\n'
      const second = 'export const readOther = (value: string | null): string => value!\n'
      const third = 'export const readThird = (value: string | null): string => value!\n'
      const suppressedError = expect.objectContaining({
        ruleId: nonNullRule,
        severity: 2,
        suppressions: [expect.objectContaining({ kind: 'file' })],
      })
      await mkdir(dirname(target), { recursive: true })
      await writeFile(baselineFile, JSON.stringify(baseline))
      await writeFile(target, first + second)

      const matched = runLintScript(fixture, scripts['lint:strict'])
      expect(matched.status, matched.stderr || matched.stdout).toBe(0)
      expect(JSON.parse(matched.stdout)).toEqual([
        expect.objectContaining({
          filePath: target,
          messages: [],
          fatalErrorCount: 0,
          suppressedMessages: [suppressedError, suppressedError],
        }),
      ])

      await writeFile(target, first + second + third)
      const exceeded = runLintScript(fixture, scripts['lint:strict'])
      expect(exceeded.status, exceeded.stderr || exceeded.stdout).toBe(1)
      expect(JSON.parse(exceeded.stdout)).toEqual([
        expect.objectContaining({
          filePath: target,
          fatalErrorCount: 0,
          messages: [1, 2, 3].map(line =>
            expect.objectContaining({ line, severity: 2, ruleId: nonNullRule }),
          ),
          suppressedMessages: [],
        }),
      ])

      await writeFile(target, first)
      const stale = runLintScript(fixture, scripts['lint:strict'])
      expect(stale.status, stale.stderr || stale.stdout).toBe(2)
      expect(stale.stderr).toContain('suppressions left that do not occur anymore')
      expect(JSON.parse(await readFile(baselineFile, 'utf8'))).toEqual(baseline)

      const pruned = runLintScript(fixture, scripts['lint:prune'])
      expect(pruned.status, pruned.stderr || pruned.stdout).toBe(0)
      expect(JSON.parse(pruned.stdout)).toEqual([
        expect.objectContaining({
          filePath: target,
          messages: [],
          suppressedMessages: [suppressedError],
        }),
      ])
      expect(JSON.parse(await readFile(baselineFile, 'utf8'))).toEqual({
        [file]: { [nonNullRule]: { count: 1 } },
      })
    })
  })

  it.each([
    'tests/config/quality-gate.test.ts',
    'scripts/compat/convertMainV2.ts',
    'vite.config.ts',
  ])('keeps non-source TypeScript usable without a typed project: %s', async filePath => {
    const [result] = await eslint.lintText(
      [
        'export const parsed: { name: string } = JSON.parse("{}")',
        ...typingProbe("Field<number, 'id'>", 'reason'),
        'export const knownName = String(parsed.name)',
      ].join('\n'),
      { filePath },
    )
    expect(result.messages).toEqual([])
  })
})
