import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'
import base from './eslint.config.js'

// Use the same nullability and indexed-access assumptions as the diagnostic ratchet.
export default defineConfig([
  ...base,
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.audit.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
])
