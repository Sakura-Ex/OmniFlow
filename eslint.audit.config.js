import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'
import base from './eslint.config.js'

// Run separately until the existing type-safety findings have been resolved.
export default defineConfig([
  ...base,
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.app.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
])
