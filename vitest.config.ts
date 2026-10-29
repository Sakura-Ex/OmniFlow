import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'
import { testExecutionBudget } from './scripts/validation/test-execution-budget.mts'

const budget = testExecutionBudget()

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    projects: [
      {
        extends: true,
        test: {
          name: 'source',
          include: ['src/**/*.test.{ts,tsx}'],
          maxWorkers: budget.sourceMaxWorkers,
          testTimeout: 5_000,
          hookTimeout: 10_000,
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'infrastructure',
          include: ['tests/config/**/*.test.ts', 'tests/coverage-contracts/**/*.test.ts'],
          maxWorkers: budget.infrastructureMaxWorkers,
          testTimeout: 60_000,
          hookTimeout: 30_000,
          // Finish source tests before spawning nested compiler/Git/Python tools.
          sequence: { groupOrder: 1 },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts'],
      reportsDirectory: 'artifacts/coverage/frontend',
      reporter: ['text', 'json', 'json-summary', 'html', 'lcov'],
    },
  },
})
