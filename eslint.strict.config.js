import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'
import base, { templateExpressionOptions } from './eslint.config.js'

export default defineConfig([
  ...base,
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked],
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', templateExpressionOptions],
    },
  },
])
