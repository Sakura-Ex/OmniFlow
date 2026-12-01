import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import boundaries from 'eslint-plugin-boundaries'
import tseslint from 'typescript-eslint'
import jsdoc from 'eslint-plugin-jsdoc'
import { defineConfig, globalIgnores } from 'eslint/config'
import { fileURLToPath } from 'node:url'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))

export const templateExpressionOptions = {
  allowAny: false,
  allowBoolean: true,
  allowNever: false,
  allowNullish: false,
  allowNumber: true,
  allowRegExp: false,
}

export default defineConfig([
  globalIgnores(['dist', 'artifacts/**', 'coverage/**', '.pytest_cache/**', '.venv/**']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    plugins: { jsdoc },
    settings: {
      jsdoc: {
        tagNamePreference: {
          param: 'param',
          returns: 'returns',
          example: 'example',
        },
        preferredTypes: {
          Object: 'Record<string, unknown>',
          object: 'Record<string, unknown>',
        },
      },
    },
    languageOptions: {
      globals: globals.browser,
      parserOptions: { tsconfigRootDir: projectRoot },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // Match the diagnostic ratchet's nullability and indexed-access assumptions.
        project: './tsconfig.audit.json',
      },
    },
    linterOptions: { noInlineConfig: true },
    plugins: { boundaries, jsdoc },
    settings: {
      'boundaries/root-path': projectRoot,
      'boundaries/dependency-nodes': ['import', 'dynamic-import', 'export', 'require'],
      'boundaries/additional-dependency-nodes': [
        { selector: 'TSImportType > Literal', kind: 'type' },
      ],
      // Styles and image assets carry no domain dependencies; code in these folders still must be classified.
      'boundaries/ignore': ['src/**/*.css', 'src/assets/*.{svg,png}'],
      'import/resolver': {
        typescript: { project: fileURLToPath(new URL('./tsconfig.app.json', import.meta.url)) },
      },
      'boundaries/elements': [
          { pattern: 'src/{App,main}.tsx', mode: 'full', type: 'app-shell' },
          { pattern: 'src/app/**', mode: 'full', capture: ['path'], type: 'app-shell' },
          // Ambient declarations describe the application's build environment and import nothing.
          { pattern: 'src/*.d.ts', mode: 'full', type: 'app-shell' },
          { pattern: 'fixtures/**/*.{ts,json}', mode: 'full', type: 'test-fixtures' },
          { pattern: 'tests/helpers/**/*.ts', mode: 'full', type: 'test-fixtures' },
          { pattern: 'package.json', mode: 'full', type: 'package-metadata' },
          { pattern: 'src/common/components/**', mode: 'full', capture: ['path'], type: 'common-components' },
          { pattern: 'src/common/i18n/**', mode: 'full', capture: ['path'], type: 'common-i18n' },
          { pattern: 'src/common/numeric/**', mode: 'full', type: 'common-numeric' },
          { pattern: 'src/common/units/**', mode: 'full', capture: ['path'], type: 'common-units' },
          { pattern: 'src/common/types/**', mode: 'full', capture: ['path'], type: 'common-types' },
          { pattern: 'src/common/utils/**', mode: 'full', capture: ['path'], type: 'common-utils' },
          { pattern: 'src/common/db/**', mode: 'full', type: 'common-db' },
          { pattern: 'src/common/schemas/**', mode: 'full', type: 'common-schemas' },
          { pattern: 'src/data/**', mode: 'full', capture: ['path'], type: 'data' },
          { pattern: 'src/features/calculation/**', mode: 'full', capture: ['path'], type: 'feature-calculation' },
          { pattern: 'src/features/modifier/**', mode: 'full', capture: ['path'], type: 'feature-modifier' },
          { pattern: 'src/features/recipe/**', mode: 'full', capture: ['path'], type: 'feature-recipe' },
          { pattern: 'src/features/recipe-library/**', mode: 'full', capture: ['path'], type: 'feature-recipe-library' },
          { pattern: 'src/features/canvas/**', mode: 'full', capture: ['path'], type: 'feature-canvas' },
          { pattern: 'src/features/resource-registry/**', mode: 'full', capture: ['path'], type: 'feature-resource-registry' },
          { pattern: 'src/features/settings/**', mode: 'full', capture: ['path'], type: 'feature-settings' },
          { pattern: 'src/features/file-io/**', mode: 'full', capture: ['path'], type: 'feature-file-io' },
          { pattern: 'src/features/endpoint/**', mode: 'full', capture: ['path'], type: 'feature-endpoint' },
          { pattern: 'src/hooks/**', mode: 'full', capture: ['path'], type: 'global-hooks' },
        ],
      jsdoc: {
        tagNamePreference: {
          param: 'param',
          returns: 'returns',
          example: 'example',
        },
        preferredTypes: {
          Object: 'Record<string, unknown>',
          object: 'Record<string, unknown>',
        },
      },
    },
    rules: {
      '@typescript-eslint/no-confusing-void-expression': [
        'error',
        { ignoreArrowShorthand: true, ignoreVoidOperator: true },
      ],
      '@typescript-eslint/no-dynamic-delete': 'error',
      '@typescript-eslint/no-extraneous-class': 'error',
      '@typescript-eslint/no-invalid-void-type': 'error',
      '@typescript-eslint/no-meaningless-void-operator': 'error',
      '@typescript-eslint/no-unnecessary-boolean-literal-compare': 'error',
      '@typescript-eslint/no-unnecessary-type-arguments': 'error',
      '@typescript-eslint/no-unnecessary-type-conversion': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', templateExpressionOptions],
      '@typescript-eslint/restrict-template-expressions': ['error', templateExpressionOptions],
      '@typescript-eslint/restrict-plus-operands': ['error', {
        allowAny: false,
        allowBoolean: false,
        allowNullish: false,
        allowNumberAndString: false,
        allowRegExp: false,
      }],
      '@typescript-eslint/use-unknown-in-catch-callback-variable': 'error',
      'boundaries/no-unknown': 'error',
      'boundaries/no-unknown-files': 'error',
      // The boundary resolver requires literal specifiers, including for lazy dependencies.
      'no-restricted-syntax': ['error',
        { selector: 'ImportExpression:not([source.type="Literal"])', message: 'Use a string literal import specifier so architecture boundaries can be checked.' },
        { selector: 'CallExpression[callee.name="require"]:not([arguments.0.type="Literal"])', message: 'Use a string literal require specifier so architecture boundaries can be checked.' },
      ],
      'boundaries/element-types': ['error', {
        default: 'disallow',
        rules: [
          { from: 'common-components', allow: ['common-components', 'common-i18n', 'common-types', 'common-utils'] },
          { from: 'app-shell', allow: ['feature-modifier', 'common-components', 'common-i18n', 'common-types', 'common-utils', 'global-hooks', 'feature-calculation', 'feature-canvas', 'feature-recipe', 'feature-recipe-library', 'feature-settings', 'feature-endpoint', 'feature-resource-registry', 'feature-file-io', 'app-shell'] },
          { from: ['feature-calculation', 'feature-canvas', 'feature-modifier', 'feature-recipe', 'feature-resource-registry', 'feature-endpoint', 'feature-settings'], allow: ['common-components'] },
          { from: 'common-i18n', allow: ['common-i18n'] },
          { from: 'common-numeric', allow: ['common-numeric'] },
          { from: ['common-types', 'common-units', 'feature-modifier', 'feature-calculation'], allow: ['common-numeric'] },
          { from: 'common-units', allow: ['common-types', 'common-units'] },
          { from: 'common-types', allow: ['common-types'] },
          // LP validation shares only the diagnostic message conversion utility.
          { from: [['common-types', { path: 'lp.ts' }]], allow: [['common-utils', { path: 'errorMessage.ts' }]] },
          { from: 'common-utils', allow: ['common-units', 'common-types', 'common-utils'] },
          { from: 'common-db', allow: ['common-types', 'common-schemas', 'common-db'] },
          { from: 'common-schemas', allow: ['common-types', 'common-schemas', 'common-utils'] },
          { from: 'data', allow: ['common-types', 'common-utils', 'data'] },
          { from: [['common-types', { path: 'resource.ts' }]], allow: [['common-units', { path: 'UnitSystem.ts' }]], importKind: 'type' },
          { from: [['data', { path: 'recipeTypes/gtUnits.ts' }]], allow: [['common-units', { path: '{UnitSystem,defaults}.ts' }]] },
          { from: [['data', { path: 'recipeTypes/gtPower.ts' }]], allow: ['common-numeric'] },
          { from: 'global-hooks', allow: ['common-i18n', 'common-units', 'common-types', 'common-utils', 'global-hooks'] },
          { from: 'feature-modifier', allow: ['common-i18n', 'common-units', 'common-types', 'common-utils', 'data', 'feature-modifier'] },
          { from: 'feature-calculation', allow: ['common-i18n', 'common-schemas', 'common-units', 'common-types', 'common-utils', 'feature-modifier', 'feature-settings', 'feature-calculation'] },
          { from: 'feature-recipe', allow: ['data', 'feature-resource-registry', 'common-i18n', 'common-units', 'common-types', 'common-utils', 'feature-modifier', 'feature-settings', 'feature-recipe'] },
          { from: 'feature-recipe-library', allow: ['common-components', 'common-i18n', 'common-schemas', 'common-units', 'common-types', 'common-utils', 'common-db', 'data', 'feature-modifier', 'feature-resource-registry', 'feature-settings', 'feature-canvas', 'feature-recipe', 'feature-file-io', 'feature-recipe-library'] },
          { from: 'feature-resource-registry', allow: ['common-i18n', 'common-units', 'common-types', 'common-utils', 'feature-settings', 'feature-resource-registry'] },
          { from: 'feature-settings', allow: ['common-i18n', 'common-units', 'common-types', 'feature-settings'] },
          { from: 'feature-endpoint', allow: ['feature-settings', 'common-i18n', 'common-units', 'common-types', 'common-utils', 'feature-endpoint'] },
          { from: 'feature-canvas', allow: ['common-i18n', 'common-schemas', 'common-units', 'common-types', 'common-utils', 'common-db', 'feature-calculation', 'feature-recipe', 'feature-modifier', 'feature-resource-registry', 'feature-settings', 'feature-endpoint', 'feature-canvas'] },
          { from: 'feature-file-io', allow: ['common-db', 'common-i18n', 'common-units', 'common-types', 'common-utils', 'common-schemas', 'data', 'feature-recipe', 'feature-canvas', 'feature-modifier', 'feature-settings', 'feature-resource-registry', 'feature-calculation', 'feature-file-io'] },
          // Editors may compose the stores they present; computation retains stricter domain rules.
          { from: [['feature-calculation', { path: 'components/**' }]], allow: ['feature-canvas', 'feature-recipe', 'feature-resource-registry'] },
          { from: [['feature-endpoint', { path: 'components/**' }]], allow: ['feature-canvas', 'feature-recipe', 'feature-resource-registry'] },
          { from: [['feature-recipe', { path: 'components/**' }]], allow: ['global-hooks'] },
          { from: [['feature-modifier', { path: 'modifiers/**/*Card.tsx' }]], allow: ['feature-resource-registry'] },
          // These hooks orchestrate document editing and calculation across existing feature stores.
          { from: [['feature-calculation', { path: 'hooks/useCalculation.ts' }]], allow: ['feature-canvas', 'feature-recipe'] },
          { from: [['feature-recipe', { path: 'hooks/useNode{Editor,Operations}.ts' }]], allow: ['feature-canvas', 'feature-calculation'] },
          // Integration regressions may compose features without broadening production dependencies.
          // Library insertion uses the same port and connection contracts as canvas editing.
          { from: [['feature-recipe-library', { path: '{recipeSupply,instantiation}.ts' }]], allow: [['feature-calculation', { path: 'graphPorts.ts' }]] },
          { from: [['feature-*', { path: '**/*.test.ts' }]], allow: ['feature-*', 'data'] },
          { from: [['feature-*', { path: '**/*.test.{ts,tsx}' }], ['app-shell', { path: '**/*.test.{ts,tsx}' }], ['common-types', { path: '**/*.test.{ts,tsx}' }], ['common-components', { path: '**/*.test.{ts,tsx}' }], ['common-i18n', { path: '**/*.test.{ts,tsx}' }], ['global-hooks', { path: '**/*.test.{ts,tsx}' }]], allow: ['test-fixtures'] },
          // Only the product information dialog reads package version metadata.
          { from: [['app-shell', { path: 'components/ProductHelpDialog{,.test}.tsx' }]], allow: ['package-metadata'] },
        ],
      }],
      'jsdoc/require-jsdoc': ['warn', {
        require: {
          FunctionDeclaration: true,
          ClassDeclaration: true,
          MethodDefinition: true,
          ArrowFunctionExpression: false,
        },
        checkConstructors: true,
        checkGetters: true,
        checkSetters: true,
        contexts: ['TSInterfaceDeclaration', 'TSTypeAliasDeclaration'],
      }],
      'jsdoc/check-param-names': 'warn',
      'jsdoc/check-types': 'warn',
      'jsdoc/require-returns': 'warn',
      'jsdoc/require-param': 'warn',
    },
  },
])
