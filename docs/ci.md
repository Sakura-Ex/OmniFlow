# 持续集成

[CI 工作流](../.github/workflows/ci.yml)在 push 和 pull request 时运行。前端与后端作业均使用 Ubuntu、Node.js 24、Python 3.13 和完整 Git 历史，仓库权限为只读。两者都安装 `backend/requirements-dev.txt`，前端另外执行 `npm ci`。前端的 Node 覆盖率契约会调用真实 Python 覆盖率工具。

## 阻断检查

| 作业 | 按运行顺序执行 | 本地复现 |
|---|---|---|
| 前端 | 先运行提交预算 `diff:budget` 和质量门禁 `quality:check`，然后依次运行 `typecheck`、`typecheck:compat`、`build`、`coverage:gate`、`test:compat` 和 `test:e2e`。 | [提交规模](testing/review.md#检查提交和区间) · [质量门禁](testing/quality.md#质量检查的步骤) · [覆盖率](testing/coverage.md) · [转换夹具](testing/fixtures.md) · [Chromium 旅程](testing/browser.md#运行-chromium-工作区旅程) |
| 后端 | 先运行 `python -m ruff check backend`，然后运行求解器与改动文件的 mypy 检查，最后运行 `coverage:gate:backend`，覆盖完整 pytest 套件。 | [覆盖率](testing/coverage.md) · [Python 类型检查](testing/coverage.md#python-类型检查) |

Chromium 步骤用 `npx playwright install --with-deps chromium` 安装浏览器和系统依赖，再执行 `npm run test:e2e`，总超时 10 分钟。

全仓 ESLint 由 `quality:check` 的 `source-lint` 步骤执行一次，扫描范围和规则与 `npm run lint` 一致。

## 比较基准

`QUALITY_BASE_REF` 用于提交预算、诊断与结构基线，以及后端改动文件类型检查。`COVERAGE_BASE_REF` 用于覆盖率门禁。两者在 PR 中使用 PR 基准 SHA，普通推送使用上次推送 SHA，初始推送回退到 `HEAD^`。

前端显式检出实际 PR head 或推送 SHA，提交预算以真实的提交及其末端 trailer 为准。后端采用 checkout 的默认事件引用。使用缺失引用时，对应检查会失败。工作流沿用选定的比较基准，对诊断或结构基线首次引入不另外传入引导哈希。迁移或裁剪时查阅[诊断基线](testing/quality.md#typescript-诊断基线)与[结构基线](testing/structure.md)。

## 提示性检查

后端的全量 `python -m mypy` 以提示方式报告求解器及改动文件之外的类型问题，配置了 `continue-on-error`。前端提示性的 `audit:types` 步骤已由阻断式 `typecheck` 接替，后者覆盖同一应用严格项目及 Node 配置项目。评审测量在构建和覆盖率步骤之后尝试读取现有产物，即使前序步骤失败也会执行。输入缺失时报告不可用项，测量步骤本身为提示性。[评审报告](testing/review.md#生成评审数据)

国际化扫描、变异测试和后端性能比较可在本地独立执行。维护中的基础设施契约校验扫描和性能比较工具。[国际化清单](testing/i18n.md) · [变异测试](testing/mutation.md) · [性能比较](testing/browser.md#比较求解耗时)

## 查看运行产物

| 产物名 | 来源 |
|---|---|
| `diff-budget-evidence` | `artifacts/diff-budget/latest.json` |
| `quality-gate-evidence` | `artifacts/quality/latest` |
| `frontend-coverage` | `artifacts/coverage-gate/latest` |
| `backend-coverage` | `artifacts/coverage-gate/backend-latest` |
| `review-metrics` | `artifacts/metrics/latest.json` |
| `playwright-traces` | 失败时上传 `artifacts/playwright/test-results/**/trace.zip` 中已有的归档。 |

除 Playwright trace 外，上传步骤始终尝试执行。某个检查在生成报告之前失败时，优先查看该步骤的日志。
