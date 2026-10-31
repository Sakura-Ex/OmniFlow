import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const launcher = fileURLToPath(new URL('../../scripts/start.ps1', import.meta.url))
const harness = fileURLToPath(new URL('./start-launcher.ps1', import.meta.url))

const cases = [
  {
    scenario: 'normal',
    port: 5173,
    policy: 'absent',
    previousUrl: 'absent',
    code: 0,
    launches: 2,
    stops: [1, 2],
  },
  {
    scenario: 'normal',
    port: 5174,
    policy: 'absent',
    previousUrl: 'https://prior.example',
    code: 0,
    launches: 2,
    stops: [1, 2],
  },
  {
    scenario: 'normal',
    port: 15173,
    policy: 'absent',
    previousUrl: 'absent',
    code: 0,
    launches: 2,
    stops: [1, 2],
  },
  {
    scenario: 'normal',
    port: 5174,
    policy: 'http://127.0.0.1:5174, https://trusted.example',
    previousUrl: 'https://prior.example',
    code: 0,
    launches: 2,
    stops: [1, 2],
  },
  {
    scenario: 'normal',
    port: 5174,
    policy: 'https://trusted.example',
    previousUrl: 'absent',
    code: 1,
    launches: 1,
    stops: [1],
  },
  {
    scenario: 'normal',
    port: 5174,
    policy: ' ',
    previousUrl: 'https://prior.example',
    code: 1,
    launches: 1,
    stops: [1],
  },
  {
    scenario: 'backend-failure',
    port: 5174,
    policy: 'absent',
    previousUrl: 'absent',
    code: 1,
    launches: 1,
    stops: [],
  },
  {
    scenario: 'frontend-failure',
    port: 5174,
    policy: 'absent',
    previousUrl: 'https://prior.example',
    code: 1,
    launches: 2,
    stops: [1],
  },
  {
    scenario: 'input-failure',
    port: 5174,
    policy: 'absent',
    previousUrl: 'https://prior.example',
    code: 1,
    launches: 2,
    stops: [1, 2],
  },
  {
    scenario: 'cleanup-failure',
    port: 5174,
    policy: 'absent',
    previousUrl: 'https://prior.example',
    code: 1,
    launches: 2,
    stops: [2],
  },
]

it.skipIf(process.platform !== 'win32').each(cases)(
  'preserves launcher policy and cleanup: $scenario / $port / $policy',
  testCase => {
    const result = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        harness,
        '-Launcher',
        launcher,
        '-Scenario',
        testCase.scenario,
        '-FrontendPort',
        String(testCase.port),
        '-Policy',
        testCase.policy,
        '-PreviousUrl',
        testCase.previousUrl,
      ],
      { encoding: 'utf8' },
    )
    expect(result.status, result.stderr).toBe(0)
    const line = result.stdout.split(/\r?\n/).find(value => value.startsWith('LAUNCHER_RESULT='))
    expect(line, result.stdout).toBeDefined()
    const report = JSON.parse(line!.slice('LAUNCHER_RESULT='.length))
    expect(report).toMatchObject({
      exitCode: testCase.code,
      restoredUrl: true,
      restoredPolicy: true,
      restoredLocation: true,
      stops: testCase.stops,
    })
    expect(report.launches).toHaveLength(testCase.launches)
    expect(report.launches[0].origins).toBe(
      testCase.policy === 'absent' ? `http://127.0.0.1:${testCase.port}` : testCase.policy,
    )
    if (testCase.launches === 2) {
      expect(report.launches[1].backendUrl).toBe('http://127.0.0.1:17998')
      expect(report.launches[1].arguments).toContain(String(testCase.port))
    }
    expect(report.disposed).toEqual(
      testCase.scenario === 'backend-failure'
        ? []
        : testCase.scenario === 'frontend-failure' || testCase.launches === 1
          ? [1]
          : [1, 2],
    )
  },
)
