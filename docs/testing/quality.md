# 本地质量检查与诊断基线

运行 `npm run quality:check` 检查当前工作树。完整产品测试用 `npm test`，覆盖率要求见[覆盖率与改动行归属](coverage.md)。托管流程见 [CI](../ci.md)。

## 选择测试项目

`npm test`、`npm run test:coverage` 和 `npm run test:watch` 使用相同的 Vitest 5 项目。测试按文件隔离，先运行源码项目，再运行基础设施项目。

| 项目 | 文件范围 | 单项测试 / hook 超时 | 最大并发 |
|---|---|---|---|
| `source` | `src/` | 5 秒 / 10 秒 | 4 |
| `infrastructure` | `tests/config/`、`tests/coverage-contracts/` | 60 秒 / 30 秒 | 2 |

并发数受可用 CPU 限制。分别用 `npm run test:source` 和 `npm run test:infra` 排查单个项目。基础设施契约运行真实的 Git、TypeScript、ESLint、PowerShell 和 Python 工具，部分用例运行嵌套覆盖率检查。合跑时直接使用项目预算，命令行的全局 `--maxWorkers` 和 `--testTimeout` 会覆盖两个项目。Windows 将 `COVERAGE_TEST_PYTHON` 指向仓库的 `.venv/Scripts/python.exe`。macOS/Linux 默认使用 PATH 中的 `python`，也可用同一环境变量指定。

单位换算和正分流权重归一化使用固定 `seed` 和次数的 `fast-check` 性质测试。运行下列命令复测，失败时把报告中的 `seed` 和 `path` 填入相应 `fc.assert` 选项，重放最小反例。

```sh
npm run test:source -- src/common/units/UnitSystem.test.ts src/features/canvas/splitterWeights.test.ts
```

## 默认和严格 ESLint

`npm run lint` 使用 `eslint.config.js`。所有 `src/**/*.{ts,tsx}`，包括同目录测试，套用 `recommendedTypeChecked` 和 `tsconfig.audit.json` 中的 `strict`、`noUncheckedIndexedAccess`。其他路径使用无需类型信息的规则。源码规则由配置统一管理，禁止行内禁用。兼容命令 `npm run audit:lint` 单独运行同一配置的 `src/` 范围。

| 场景 | 默认规则与改法 |
|---|---|
| 多余类型或转换 | 删除多余的 `void` 操作符、显式默认泛型参数及重复的原始类型转换（`no-meaningless-void-operator`、`no-unnecessary-type-arguments`、`no-unnecessary-type-conversion`）。 |
| Promise 拒绝参数 | 在 `.catch` 和 `.then` 的拒绝回调中使用 `unknown` 并缩窄（`use-unknown-in-catch-callback-variable`）。 |
| `+` 与 `+=` | 运算使用兼容的数字操作数，拼接使用字符串。显示数字时显式转换或使用插值。先缩窄可选值，避免混入布尔、空值、正则或 `any` 导致隐式转换（`restrict-plus-operands`）。 |
| 模板字符串 | 插值接受字符串、数字和布尔值。先处理缺值，再显示文本。组合 CSS 类使用 `classNames`（`restrict-template-expressions`）。 |
| 删除记录属性 | 动态键使用 `Reflect.deleteProperty(record, key)`，静态键可使用 `delete`（`no-dynamic-delete`）。 |
| `void` 表达式 | 单独调用或使用箭头函数简写。确需显式 `void` 操作符时同时遵守冗余检查（`no-confusing-void-expression`）。 |
| 布尔比较 | 直接使用布尔值表达条件。可空布尔值与字面量比较可以区分具体值和缺值（`no-unnecessary-boolean-literal-compare`）。 |
| 类与返回类型 | 移除多余的类（`no-extraneous-class`）。用 `undefined` 表达缺值，回调返回 `void`、泛型 `Promise<void>` 和回调 `() => void \| Promise<void>` 仍有效（`no-invalid-void-type`）。 |

`npm run lint:strict` 对 `src/` 叠加 `strictTypeChecked`，沿用上表规则选项，`restrict-template-expressions` 允许数字和布尔值。质量门禁的 `source-lint` 用同一配置扫描全仓一次。源码出现超出已登记额度的违规时，门禁和 CI 前端作业都会失败。

严格审计读取 `eslint.strict-suppressions.json`。现有测试例外是 `src/app/`、`src/common/`、`src/features/` 同目录测试中的 `@typescript-eslint/no-non-null-assertion`。ESLint 按文件和规则计数，超过额度时报告该文件内此规则的所有命中。同文件同规则替换命中可能维持原计数，评审基线与测试修改时需要同时查看。新文件和新规则的初始额度为零。

生产代码保留一处 `@typescript-eslint/no-deprecated` 例外。文档、编辑器和设置草稿统一调用 `src/app/document/requestUnloadConfirmation.ts`，在 `preventDefault()` 后写入 `BeforeUnloadEvent.returnValue`，用于仍依赖该属性触发离开确认的浏览器。确认所有受支持浏览器仅调用 `preventDefault()` 即可保护未保存内容后，删除兼容写入、该文件的单次额度及对应范围断言。

修复已有例外后，在仓库根目录运行 `npm run lint:prune` 并检查基线收缩。其余问题仍存在时，写入可能成功但命令返回 1。普通严格审计发现未用例外时返回 2。默认 lint 和 `audit:lint` 使用自己的配置。

`tests/config/eslint-boundaries.test.ts` 直接验证默认与严格 CLI 的 TS/TSX 规则、JSON 赋值、空值及索引约束、路径解析和作用域。类型规则和边界探针使用 `artifacts/` 下各自的临时项目，可与源码扫描同时运行。修改 ESLint 后可单独运行该套件。

```sh
node node_modules/vitest/vitest.mjs run tests/config/eslint-boundaries.test.ts
```

## 质量检查的步骤

`npm run quality:check` 每次都运行类型检查、全仓 ESLint、格式和结构检查。Vitest 的范围按当前工作树相对 Git 基准的差异选择，包含未跟踪文件。本地默认对比 `HEAD`，检查整个分支时用 `--base <提交>`，CI 使用工作流提供的基准。

| 改动 | 自动执行的测试 |
| --- | --- |
| 仅新增或编辑 README、AGENTS.md、docs 下的 Markdown，或工作树无改动 | 跳过 Vitest，报告列出四项静态检查。 |
| 已登记的验证工具或单个测试文件 | 运行工具对应的契约或改动的测试本身。例如修改 `diff-budget.mjs` 会运行变更预算套件。 |
| 前端 TS/TSX 实现 | 用 Vitest 导入关系寻找受影响的源码和浏览器几何测试。图节点类型与端口依赖测试会在运行时读取源码，也会执行。修改中文消息目录时额外执行 i18n 扫描契约。 |
| 公共配置、未登记路径或删除文件 | 执行全部 `tests/config` 契约，同时保留已识别的源码和覆盖率测试。测试助手和 TS 夹具也沿依赖图选测。依赖清单、Vite/Vitest 或 TypeScript 配置、删除源码等会影响整个源码测试项目，门禁执行整个项目。 |

运行 `npm run quality:check -- --full` 强制执行全部配置契约，`npm test` 执行全部 Vitest 产品与基础设施测试。门禁的 `summary.json` 在 `testSelection` 中记录比较提交、改动路径、选择模式及点名的测试，`steps` 列出实际执行的命令和报告。

在至少有 12 个可用逻辑处理器、16 GiB 总内存的机器上，默认门禁同时启动这两组测试。ESLint 使用 3 个工作线程，第一组测试最多使用 6 个工作进程。较小的机器分两批运行，采用默认的 ESLint 和测试并发度。用 `--test <path>` 显式加入测试时，门禁等源码扫描结束再运行第二组；这个选项可重复使用。

门禁的严格 lint 关闭按文件缓存，以覆盖依赖和 tsconfig 变动引起的类型问题。单独做增量检查可运行 `node scripts/validation/changed-file-check.mjs --scope frontend`，可传 `--base <ref>`。包或相关配置变化时，这个入口会检查完整源码范围。

## 默认 TypeScript 检查

`npm run typecheck` 与 `npm run build` 都先通过 `tsc -b` 读取根 `tsconfig.json` 的项目引用。应用项目使用 `tsconfig.audit.json`，继承 `tsconfig.app.json` 的范围（`src`、`tests/browser` 和 TypeScript 夹具），启用 `strict` 和 `noUncheckedIndexedAccess`。Vite 与 Vitest 的 Node 配置项目使用启用 `strict` 的 `tsconfig.node.json`。任一项目报错都会使命令失败，生产构建会在调用 Vite 前停止。

`npm run audit:types` 可单独检查应用项目。`npm run typecheck:compat` 继续使用兼容项目配置。

## TypeScript 诊断基线

基线根据 `QUALITY_BASE_REF` 指定的 Git 提交验证，本机默认 `HEAD`。允许严格减少既有诊断及下文指定的身份迁移。新增或替换例外会失败。可信提交还没有基线时，可用 `--expected-baseline-sha256` 显式引入基线，后续继续使用真实比较基准。

诊断收集、校验、检查、裁剪和首次引入都使用指纹 v3。它根据 TypeScript 语法识别上下文、声明及回调作用域和诊断跨度。改格式保留身份，表达式、类型、字面量变化或同一诊断次数增加会触发回归。生产代码中的 v2 计算器与候选接口已经移除。

### v2 基线到 v3 的一次性迁移

获准迁移按已评审的候选文件重标同一批 923 个诊断实例，得到 893 个 v3 键。Git 信任只接受以下顺序的 SHA-256，计算时只把 CRLF 归一化为 LF：

- 可信 v2：`a0c671e1de0f2999af4102d52eb40e90e3975b68676dd7e98dfa736c8b1feef9`
- 提交的 v3：`2b434d8f308a1846664564eb4ccf8d27b23b4249ac68af687444558e1b70ba32`

这个过渡仅用于检查，成功时报告 `baselineChange.status: fingerprint-migration` 且移除诊断数为零。哈希不授权增加例外、修改元数据、重序列化 JSON 或转换其他 v2 基线。当前工作文件必须是 v3。需要复验迁移时可引用已有的 Git 提交，长期套件无需携带大历史夹具或绑定某个历史提交。

运行 `npm run quality:prune` 前，确认实际可信提交已含 v3 基线。裁剪后的文件必须和 v3 比较，已移除诊断再次出现时会失败。CI 始终使用实际 PR 基准、上次推送或初始推送的 `HEAD^`。仍含 v2 的基准只接受上述原始 v3 文件，其他 v2 基准和后续裁剪版均会显式失败。所有受支持的可信引用都含 v3 后，可移除这项历史过渡。

### 配置哈希的路径归一化

配置指纹归一化工作区根路径和其下路径。TypeScript 6.0.3 的 v3 元数据允许一次 `05acd280…` → `bfdd43b7…` 的正向配置哈希比较，其他元数据字段保持一致。现有基线文件继续按原字节验证，下一次实际裁剪会写入可移植哈希。所有受支持的可信引用经实际裁剪获得新哈希后，可移除这项过渡。其他配置、内容、TypeScript 版本或指纹规则变更需要单独评审。

## 源码格式

执行 `npm run format:check` 检查，执行 `npm run format` 写入。两者使用本地锁定的 Prettier 3.9.10，范围为 `src/**/*.{ts,tsx}`、`tests/**/*.{ts,tsx}`、`scripts/**/*.{mjs,mts,ts}`。样式由 `.prettierrc.json` 定义：两空格、单引号、无分号、行宽 100、必要的箭头参数括号、尾逗号和 LF。对应路径由 `.gitattributes` 维持 LF，包含启用 `core.autocrlf=true` 的 Windows 检出。

`scripts/format-source.mjs` 连跑官方 CLI 两次，覆盖 3.9.10 第二遍仍会改变部分方法链的情况。可信基准的覆盖率归一化也执行两遍，`format:check` 直接使用官方检查。升级时复验非幂等样例、CLI 契约和代表性源码，再根据单遍输出稳定性决定是否移除两处第二遍。

`.prettierignore` 排除夹具、文档、产物、依赖、构建和覆盖率输出、快照与生成内容。CSS、HTML、图片、Python、PowerShell、JSON 和根配置在命令范围之外。预期按字节信任的 `scripts/validation/coverage-policy.mjs` 单独排除，修改其阈值、分类或校验须单独评审。

格式检查已经通过本地质量门禁和 CI 强制执行。证据包含格式配置、两遍包装脚本、诊断身份辅助代码、测试预算和无常规扩展名的保护文件，包括 `.prettierignore`、`.gitattributes` 和用于 `--exclude-standard` 的 `.gitignore`。运行期间输入发生变更时门禁失败。
