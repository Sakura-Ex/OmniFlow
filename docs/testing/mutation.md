# 变异测试

变异测试逐次引入一个故意错误，用现有测试确认对应断言能发现它。前端和后端检查分别运行，结果独立于本地质量门禁和 CI。

## 前端编译与计算

在仓库根目录使用 Node.js 24，先运行 `npm ci`，再执行：

```powershell
npm install --prefix scripts/validation/mutation
npm run test:mutation -- --dryRunOnly
npm run test:mutation
```

Stryker 使用现有 Vitest 配置，选取编译、诊断、安装、单位转换和修饰器流水线的九套测试。变异目标见 `scripts/validation/mutation/stryker.config.mjs`。按测试收集覆盖，两个并行 worker，单项基础超时 60 秒。报告阈值为 70 和 50，分数低于 40 时命令失败。

单位定义校验和展开移入 `UnitRegistry.ts`，诊断来源及单位标签的呈现逻辑移入 `diagnosticPresentation.ts`。变异目标同时包含这些文件及其原调用模块。对比重构前后的分数时，同时核对报告的目标文件、变异总数、存活数和未覆盖数。

试运行校验配置和用例选择。完整运行写入 `artifacts/mutation/frontend/report.json`，再次运行前保留当前报告。记录基线时保存 Node／npm 版本、源代码修订、JSON 报告，以及被忽略的 `scripts/validation/mutation/package-lock.json` 和 SHA-256。复现同一工具依赖时，恢复该锁文件并使用 `npm ci --prefix scripts/validation/mutation`。

## 后端数值求解

在临时副本上逐项检查 `backend/solver/numerics.py`。脚本复制当前工作树中 Git 跟踪的后端、项目配置和共享模型；运行记录应注明源修订与相对它的改动。日志保存在忽略的 `artifacts/mutation/backend/` 下。

### 建立副本并运行对照

从仓库根目录执行以下命令。`$python` 应指向安装了锁定的后端开发依赖的解释器，按实际位置修改。

```powershell
$solver = $null
$python = (Resolve-Path -LiteralPath .venv/Scripts/python.exe -ErrorAction Stop).Path
$repo = (Get-Location).Path
$revision = git rev-parse HEAD
$solverPath = 'backend/solver/numerics.py'
$maintainedSolver = (Resolve-Path -LiteralPath (Join-Path $repo $solverPath) -ErrorAction Stop).Path
$maintainedHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $maintainedSolver -ErrorAction Stop).Hash
$run = 'artifacts/mutation/backend/' + [guid]::NewGuid().ToString('N')
if (-not (git check-ignore -- $run)) { throw 'Mutation run must be ignored' }
$snapshot = Join-Path $repo "$run/snapshot"
$inputs = git ls-files -- backend pyproject.toml fixtures/lp/models.json
foreach ($inputPath in $inputs) {
    $target = Join-Path $snapshot $inputPath
    [void][IO.Directory]::CreateDirectory((Split-Path $target -Parent))
    [IO.File]::Copy((Join-Path $repo $inputPath), $target)
}
$copiedSolver = (Resolve-Path -LiteralPath (Join-Path $snapshot $solverPath) -ErrorAction Stop).Path
if ($copiedSolver -eq $maintainedSolver) { throw 'Expected a separate solver copy' }
Set-Location -LiteralPath $snapshot -ErrorAction Stop
$imported = & $python -E -B -c 'from pathlib import Path; from backend.solver import numerics; print(Path(numerics.__file__).resolve())'
if ($LASTEXITCODE -ne 0 -or $imported -ne $copiedSolver) { throw 'Expected the copied solver' }
$original = [IO.File]::ReadAllBytes($copiedSolver)
$originalHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $copiedSolver -ErrorAction Stop).Hash
if ($originalHash -ne $maintainedHash) { throw 'The copy differs from the maintained solver' }
$testFile = 'backend/tests/test_solver_numerics.py'
& $python -E -B -m pytest -p no:cacheprovider -q $testFile
if ($LASTEXITCODE -ne 0) { throw 'Full-module control failed' }
$solver = $copiedSolver
```

### 逐项运行

每次从下表设置 `$oldText`、`$newText` 和 `$case`，运行以下命令。脚本要求原文本只出现一次，打印变异文件的 SHA-256，并在测试结束后恢复副本。

```powershell
if (-not $solver -or $solver -ne $copiedSolver -or $solver -eq $maintainedSolver -or (Get-Location).Path -ne $snapshot) {
    throw 'Complete setup in the solver copy before applying a mutation'
}
$sourceText = [Text.Encoding]::UTF8.GetString($original)
if ([regex]::Matches($sourceText, [regex]::Escape($oldText)).Count -ne 1) {
    throw "Expected one literal match for $case"
}
try {
    $changed = [Text.Encoding]::UTF8.GetBytes($sourceText.Replace($oldText, $newText))
    [IO.File]::WriteAllBytes($solver, $changed)
    Get-FileHash -Algorithm SHA256 -LiteralPath $solver -ErrorAction Stop
    & $python -E -B -m pytest -p no:cacheprovider -q --tb=short "${testFile}::${case}"
    "pytest exit $LASTEXITCODE"
} finally {
    [IO.File]::WriteAllBytes($solver, $original)
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $solver -ErrorAction Stop).Hash -ne $originalHash) { throw 'Restore failed' }
}
```

| 变异 | 原文 | 替换 | pytest 用例 | 预期断言失败 |
| --- | --- | --- | --- | --- |
| 矩阵截断阈值 | `np.abs(values) <= SMALL_MATRIX` | `np.abs(values) < 0` | `test_matrix_native_drop_threshold_is_screened` | 被截断的系数导致返回成功，预期求解错误。 |
| 归一化后右端项 | `abs(bounds[row]) >= INFINITE_BOUND` | `False` | `test_conditioned_rhs_overflow_or_native_infinity_is_unsupported` | 达到原生无穷阈值的 RHS 返回 `unbounded`，预期求解错误。 |
| 目标系数下溢 | `or np.any(values == 0)` | `or False` | `test_objective_conditioning_underflow_is_unsupported` | 归一化丢失目标系数后仍返回成功。 |
| 显式原生界限 | `abs(value) >= INFINITE_BOUND` | `False` | `test_native_infinite_bound_threshold` | 达到或超过原生无穷阈值的界限仍返回成功。 |
| 不等式原始可行性 | `and np.all(inequality <= PRIMAL_PRECISION)` | `and True` | `test_conditioned_primal_rejects_tiny_lock_violation` | 违反优先级锁却返回 `unverified_optimality`，预期 `invalid_solution`。 |
| 推导端点需已知其余最小值 | `if len(missing) > 1:` | `if len(missing) > 2:` | `test_implied_endpoints_require_all_other_term_minima` | 自由变量错误获得有限上端点。 |
| 边际值形状与有限性 | `values.shape != (length,) or not np.all(np.isfinite(values))` | `False` | `test_malformed_marginals_cannot_claim_optimality` | 下界向量形状错误或上界边际值为 NaN，正目标在零点错误返回成功。 |
| 精确零候选 | `np.all(x == 0)` | `np.all(np.abs(x) <= PRIMAL_PRECISION)` | `test_zero_candidate_must_satisfy_constraints_exactly_to_prove_optimality[nonzero_candidate]` | 零点证明错误接受小的非零候选。 |

### 判定并记录

pytest 返回 1 且出现预期断言失败，算作检出。测试通过表示变异存活。收集、导入、运行错误和超时单独记录。需要同时显示和保存输出时，在 pytest 命令末尾添加 `2>&1 | Tee-Object -FilePath (Join-Path (Split-Path $snapshot -Parent) 'unique-row-name.log')`，每项使用不同文件名。

最后在副本中重新运行整模块对照，确认通过数量与变异前一致，并将副本和仓库源文件的哈希分别与 `$originalHash`、`$maintainedHash` 对照。记录修订、输入改动、解释器和依赖版本、导入路径、哈希、两次对照数量及每项退出码和断言，最后用 `Set-Location -LiteralPath $repo` 返回仓库根目录。

历史复现在 `4e57716` 检出表中八项，两次对照各通过 70 项。边际值用例专门覆盖正成本原点处的错误向量形状或 NaN，因为此处仍可能按零点证据接受结果。
