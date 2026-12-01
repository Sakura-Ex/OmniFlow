import { defineConfig, devices } from '@playwright/test'

const host = '127.0.0.1'
const frontendPort = 4183
const backendPort = 7999
const frontend = `http://${host}:${frontendPort}`
const backend = `http://${host}:${backendPort}`
const buildDir = 'artifacts/playwright/app'
const windows = process.platform === 'win32'
const python =
  process.env.PLAYWRIGHT_PYTHON ?? (windows ? '.venv/Scripts/python.exe' : '.venv/bin/python')
const pythonCommand = windows ? '"%PLAYWRIGHT_PYTHON%"' : '"$PLAYWRIGHT_PYTHON"'

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'artifacts/playwright/test-results',
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: frontend, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: `${pythonCommand} -m uvicorn backend.main:app --host ${host} --port ${backendPort}`,
      url: `${backend}/api/health`,
      env: { OMNIFLOW_ALLOWED_ORIGINS: frontend, PLAYWRIGHT_PYTHON: python },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command:
        `npm exec -- vite build --outDir ${buildDir} --emptyOutDir && ` +
        `npm run preview -- --outDir ${buildDir} --host ${host} --port ${frontendPort} --strictPort`,
      url: frontend,
      env: { VITE_BACKEND_URL: backend },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
