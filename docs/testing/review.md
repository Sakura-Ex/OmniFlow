# 评审测量与提交规模

## 生成评审数据

先准备目标构建和覆盖率报告，再读取现有产物生成评审数据：

```sh
npm run metrics:review -- --root . --dist dist --tests artifacts/coverage-gate/latest/coverage/tests.json --test-summary artifacts/coverage-gate/latest/summary.json --test-origin existing-report --stage local --budget scripts/validation/bundle-budget.json --output artifacts/metrics/latest.json
```

显式指定 `--tests` 路径。测试文件数来自 `testResults.length`，用时从运行开始计到最后一项结束，排除最后的报告与覆盖率处理。传入的摘要必须与测试 JSON 的哈希和通过数一致。工具直接读产物，无需再构建或测试。

报告记录阶段、HEAD、源码字节摘要、输入路径及哈希和时间，以及调用者给出的测试来源。使用冻结历史报告时将来源设为 `--test-origin historical-frozen`，并保留历史日期。缺失或无效的测量记录为 `null`，同时给出原因。

生产 TS/TSX 分类和超过 300 行的文件数来自所测 checkout 的结构检查。比较 `files.over300` 时先核对报告中的 `source.structureSchemaVersion`：旧版计算物理行，schema 3 使用去注释后的规范布局；跨版本趋势应用同一口径重新测量。`getState` 次数按语法树识别命名调用，含可选访问或字面量访问。MenuBar props 通过 TypeScript 类型检查器统计，包括继承、别名属性。

包体测量从构建后 HTML 读取单个 Vite 模块入口和直接链接的 CSS，递归跟踪 JavaScript 静态导入及再导出。每个实际文件按固定参数 gzip 一次，合计压缩字节数。动态导入和只有惰性入口使用的资源在范围外。每个 `modulepreload` 必须能从入口的静态导入到达。外部地址、越出构建目录的引用、缺失文件及无法关联到入口的预加载会使测量不可用。

报告记录 gzip 配置、Node 和 zlib 版本。初始预算使用 gzip 级别 9，上限为 `floor(初始字节数 × 1.02)`，并记录资产哈希与运行时。早期级别 6 的数字需在同一参数下重测后才能比较。超预算发出提示并返回 0，参数或输出错误返回非零。更新预算前重新测量并评审。

修改测量逻辑后运行以下契约。它们在系统临时目录中使用独立夹具：

```sh
node node_modules/vitest/vitest.mjs run tests/config/source-metrics.test.ts tests/config/review-metrics.test.ts tests/config/review-metrics-wiring.test.ts tests/config/bundle-size.test.ts --project infrastructure
```

## 检查提交和区间

| 目标 | 命令与比较范围 |
|---|---|
| 暂存区 | `npm run diff:budget -- --staged` 对照 HEAD 检查已暂存改动。提交前的例外通过实际待提交消息提供。 |
| 单个提交 | `npm run diff:budget -- --commit <sha>` 对照第一父提交，根提交比较空树。合并提交也用第一父提交。 |
| 提交区间 | `npm run diff:budget -- --range <base>..<head>` 检查从 head 可达而从 base 不可达的每个提交，包括合入分支，再独立检查两端净改动。中间提交超限会单独报告，即便净改动满足限制。 |

| 范围 | 新增与删除行数合计上限 | 文件上限 |
|---|---:|---:|
| 暂存区或单个提交 | 500 | 12 |
| 区间净改动 | 1,500 | 无独立上限 |
| 纯文档区间净改动 | 1,200 | 无独立上限 |

纯文档指参与计数的所有新旧路径都属于 `docs/` 或根目录的 `README*`、`AGENTS.md`。排除根目录的 `package-lock.json`、`fixtures/`、`artifacts/`、`dist/`、`docs/validation/`，任意 `__snapshots__/` 目录，以及 Git numstat 识别的二进制文件。文本 SVG 计入。重命名计一个文件，包括零行改动。只有新旧路径均在排除范围内时，才排除该重命名。工具按 NUL 分隔解析 Git 路径。

超限提交须在实际 Git trailer 块中填写两个非空字段：

```text
Large-Commit-Reason: Explain the scope and why it cannot be split
Large-Commit-Approved-By: Record the reviewer
```

有效例外输出警告并写入 JSON，用于记录理由与评审人。区间净改动的例外必须写在实际末端提交中。每个超限提交还需各自的例外。空字段、普通正文和 PR 标签均不提供例外。

执行 `npm run hooks:install` 会把仓库本地 `core.hooksPath` 设置为 `.githooks`，覆盖原值，并为 LF 格式的 `commit-msg` 设置执行权限。依赖安装和 CI 不安装 hook。hook 使用 `--staged --message-file "$1"` 读取待提交消息，手动运行 `--staged` 仍可按普通限额检查。CI 以实际提交为准，覆盖本地跳过 hook、amend 或 merge 等场景。

使用完整 Git 历史。退出码 0 表示通过，可能带有效例外警告。1 表示超限，2 表示用法或引用错误，3 表示 Git、I/O 或工具失败。加 `--output artifacts/remediation/diff-budget/result.json` 可写 JSON，其路径必须被当前仓库 Git 忽略。运行 `npx vitest run tests/config/diff-budget.test.ts` 验证临时仓库、hook 和 CI 契约。脚本改动还应检查相关配置契约、lint 和类型。

CI 按所选完整区间检查，已有历史与新提交采用同一规则。接入时如果历史超限，按报告核对提交和例外，不改比较基准。托管执行结果以相应的 CI 运行记录为准。
