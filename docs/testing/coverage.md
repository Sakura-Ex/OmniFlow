# 覆盖率与改动行归属

## 运行与查看

- `npm run coverage:gate` 为完整的前端源码和基础设施测试启用覆盖率采集，然后对照可信基线和增量策略检查。它沿用[测试项目预算](quality.md#选择测试项目)。前端覆盖 `src/**/*.{ts,tsx}`，排除测试与声明文件。
- `npm run test:coverage` 只生成覆盖率报告。核对基线与策略时运行 `coverage:gate`。
- `npm run coverage:gate:backend` 运行完整 pytest 套件并采集覆盖率。Windows 用 `npm run coverage:gate:backend -- --python .venv/Scripts/python.exe` 指定解释器。
- 查看 `artifacts/quality/`、`artifacts/coverage/` 和 `artifacts/coverage-gate/` 中的对应报告。增量策略要求核心改动行 100%、普通改动行 85%，整体降幅最多 0.5 个百分点。分类、基线、策略文件及比较提交均按现有信任规则验证。

## 前端改动行的比较方式

两套门禁都按锁定的 SHA-256 校验[覆盖率策略文件](../../scripts/validation/coverage-policy.mjs)。下面四个函数的说明集中在这里，更新说明时可保留受信文件的原始字节。

| 函数 | 调用约定 |
| --- | --- |
| `freeze(value)` | 递归冻结配置对象的子对象，再冻结并返回原对象，防止运行期间修改阈值或分类清单。 |
| `isSource(file)` | 接收使用正斜杠的仓库相对路径，选取 `src/` 下的 TS/TSX 实现文件，排除 `.test`、`.spec` 和 `.d.ts`。 |
| `isBackendSource(file)` | 选取 `backend/` 下的 Python 文件，排除 `backend/tests/` 与 `backend/benchmarks/`。 |
| `layerFor(file)` | 给被测文件分层。后端实现属于核心层，前端依次检查显式展示清单、数据库与传输等集成路径、组件与状态等应用路径，剩余领域实现归核心层。 |

### 怎样选择比较方式

| 文件情况 | 比较方法 |
|---|---|
| 已存在，当前内容符合锁定的 Prettier 3.9.10 格式 | 使用根 `.prettierrc.json`（含覆盖配置，禁用 EditorConfig）格式化可信基准，再和当前内容比较。只删行的区段将一定范围内相邻的保留行计入，以覆盖删除保护条件或 return 的影响。空文件仍无可计入行。 |
| 当前格式不一致、被 Prettier 忽略或隔离契约仓库无配置 | 使用原始 Git diff。只删行的区段沿用新增行数为零的规则。 |
| 新增文件与重命名目标 | 对当前文件的全部行检查。 |
| 已删除文件 | 当前路径无可执行代码。 |

如果尝试格式化时遇到解析、配置或 Prettier 版本错误，门禁报告工具失败。查看 `summary.json` 的 `changes.<path>.comparison` 了解各文件的方式、回退原因及适用的源码、配置和选项哈希。这些记录与 `inputs`、`inputsSha256` 的输入快照绑定。后端继续使用原始 Git diff。规则由 `tests/coverage-contracts/coverage-gate.test.ts` 验证。

## Python 类型检查

CI 每次运行 `python -m mypy backend/solver`，这一步须通过。CI 还运行 `node scripts/validation/changed-file-check.mjs --scope backend` 检查改动的 Python 文件，此步骤失败会阻断 CI。修改 `pyproject.toml` 或后端 requirements 文件会选中整个 `backend/`。本地可加 `--base <ref>` 选择比较提交（默认 `HEAD`），加 `--python <path>` 选择解释器。运行 `python -m mypy` 可复现 CI 的提示性检查，其范围由 `pyproject.toml` 指定。
