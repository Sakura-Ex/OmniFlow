# 运行回归测试

在仓库根目录使用 Node.js 24 和 Python 3.13。首次检出时安装依赖，之后按改动选择测试。启动前后端和完成第一次计算见[项目说明](../README.md)。

```powershell
npm ci
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r backend/requirements-dev.txt
```

## 本地检查

```powershell
$env:COVERAGE_TEST_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
npm run lint
npm test
npm run build
.venv/Scripts/python.exe -m mypy backend/solver
.venv/Scripts/python.exe -m pytest backend/tests -q
git diff --check
```

在 macOS 或 Linux 上用 `python3` 建立环境，将 Python 可执行文件路径换成 `.venv/bin/python`。如果 PATH 指向其他解释器，可以先执行 `export COVERAGE_TEST_PYTHON="$PWD/.venv/bin/python"`，让工具测试使用已安装依赖的环境。

<a id="coverage-ownership"></a>

日常开发用 `npm run quality:check` 按改动选测。要单独复现计算契约可运行 `npm test -- src/features/calculation/networkCompiler.contract.test.ts`。参见[自动选测规则](testing/quality.md#质量检查的步骤)和[功能与回归测试对照表](testing/README.md)。

## 按任务选择验证方式

| 要做什么 | 从哪里开始 |
| --- | --- |
| <a id="test-runner-and-local-gates"></a><a id="source-formatting"></a>检查编译、运行完整测试或排查本地门禁失败 | [测试项目、ESLint、TypeScript 与格式](testing/quality.md) |
| <a id="structure-ratchet"></a>判断生产代码规模是否增长，核查或收紧基线 | [源码结构检查](testing/structure.md) |
| 检查变更行是否被测试覆盖 | [覆盖率与改动行归属](testing/coverage.md) |
| <a id="chromium-workspace-journeys"></a><a id="manual-and-performance-checks"></a><a id="verification-boundary"></a>验证原生浏览器行为、画布几何或求解性能 | [Chromium、手工验收与基准测试](testing/browser.md) |
| <a id="shared-fixtures"></a>重现编译、求解和文件兼容性问题 | [共享夹具](testing/fixtures.md) |
| <a id="frontend-mutation-testing"></a><a id="backend-mutation-testing"></a>检查测试能否发现对算法的破坏 | [前端和后端变异测试](testing/mutation.md) |
| <a id="i18n-inventory"></a>查找需要核实的界面文字 | [国际化清单](testing/i18n.md) |
| <a id="review-metrics"></a><a id="change-budgets"></a>生成评审指标，检查提交和 PR 改动规模 | [评审测量与提交规模](testing/review.md) |
| 对照托管流水线的验证范围和输出 | [CI 流程](ci.md) |
