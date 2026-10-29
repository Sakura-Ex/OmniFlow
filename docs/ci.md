# Continuous integration

`.github/workflows/ci.yml` runs on pushes and pull requests with read-only repository permissions and full Git history for trusted-base checks.

- The frontend job uses Node.js 24 and Python 3.13, installs the committed dependency lockfile with `npm ci` and pinned `backend/requirements-dev.txt` dependencies, and runs `quality:check`, `typecheck`, `typecheck:compat`, `build`, `coverage:gate` and `test:compat` as blocking checks. Real Python instrumentation is required by the Node coverage contracts.
- The backend job uses Python 3.13 and Node.js 24. Ruff, changed-file mypy and `coverage:gate:backend` are blocking; the coverage gate runs the full pytest suite.
- Full strict TypeScript, type-aware ESLint and Python mypy audits remain advisory through `continue-on-error`. That does not weaken the blocking changed-file checks or diagnostic ratchet. A package/configuration change can trigger a full source type-aware check inside `quality:check`.

CI runs the full frontend test inventory through `coverage:gate`. Local `npm test` and `test:coverage` use the same Vitest 5 projects: source tests first (5s per test, at most four workers), then infrastructure contracts (60s per test, at most two workers), with both caps limited by available CPUs. Isolation remains enabled. The coverage launcher does not supply global worker/timeout overrides. The standalone compatibility suite retains its own configuration.

The quality gate runs configuration guardrails and explicitly selected related tests, rather than the full product suite. Infrastructure contracts run separately from boundary tests that create temporary source fixtures. `tests/config/eslint-boundaries.test.ts` exercises the actual ESLint configuration with alias imports, relative extensionless imports, explicit TypeScript extensions and TSX files. The resolver reads `tsconfig.app.json`, so `@/` and extensionless dependencies participate in architecture rules.

Feature patterns capture their internal paths. Additional permissions apply to specific editor components, orchestration hooks and integration tests; calculation domain modules and shared utilities still reject canvas dependencies. Recipe resources are flattened by a shared utility, avoiding a reverse dependency from the recipe store to the canvas feature.

The workflow supplies `QUALITY_BASE_REF` and `COVERAGE_BASE_REF` from the pull-request base, the previous push commit, or `HEAD^` for an initial push. The diagnostic baseline uses Git trust, rejecting new/replaced allowances while permitting strict monotonic pruning. The removed quality package-script hash only applied to first-introduction bootstrap; explicit bootstrap hashes remain supported when the trusted commit has no baseline. Coverage baseline and policy hash checks remain in place.

Quality evidence and frontend/backend coverage evidence are uploaded with `if: always()` from `artifacts/quality/latest`, `artifacts/coverage-gate/latest` and `artifacts/coverage-gate/backend-latest` respectively. Browser interaction checks remain manual. See [testing](testing.md) for local setup, budgets and regression coverage.
