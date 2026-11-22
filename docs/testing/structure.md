# 源码结构检查

在仓库根目录运行以下命令，检查前端生产代码的规模、行宽及直接读取 store 的次数。退出码为 0 且 `status` 为 `pass` 表示通过。`regressions` 中的 `file`、`metric`、`actual`、`allowed` 指出超出额度的位置和数值。

```powershell
node scripts/validation/structure-ratchet.mjs check
```

## 哪些改动会计数

| 指标 | 计算方式 | 常规限额 |
| --- | --- | --- |
| `lines` | 用 TypeScript 6.0.3 解析并输出去除注释的 TS/TSX，再用 Prettier 3.9.10 统一布局，统计非空代码行。自动分号插入按源码的语法解析。补 JSDoc 时对象可能被编辑器展开，统一布局后仍能与原代码比较。 | 每文件 300 行 |
| `maxLineLength`、`longLines` | 在实际源码布局上，去掉注释和尾随空白后计算最宽代码行及超过 120 字符的行数。字符串、模板文本、正则和 JSX 文本中的内容按语法处理。 | 最宽 120 字符，超长行 0 条 |
| `getStateCalls` | 在同一批文件的语法树中统计名为 `getState` 的调用，包含可选链和字符串字面量属性访问。 | 全仓共享已审核的调用次数上限 |

检查范围为 `src/` 下的生产 TS/TSX，包含尚未加入 Git 的新源文件。测试、声明文件、生成目录、夹具和 `src/common/i18n/` 使用共享的路径规则排除。超过常规限额的指标由[结构基线](../../scripts/validation/structure-baseline.json)逐项记录。同一文件的其他指标仍使用常规限额。

## 基线如何迁移和收紧

`check` 比较当前工作树与可信 Git 基准。CI 使用实际 PR base 或推送前的提交，本地默认使用 `HEAD`。从旧版物理行数迁移时，工具读取旧基准提交中的源码重算已有额度，并保留已收紧的限制。工作树新写的代码参与本次检查。

| 场景 | 操作 |
| --- | --- |
| 日常验证 | 运行 `check`。通过以后再运行 `npm run quality:check` 检查其余质量规则。 |
| 旧基线仍在当前提交中，需要生成新版 | 用 `migration-candidate` 查看根据 Git 原文生成的候选值和 SHA-256；`migrate` 要求工作树基线与 `HEAD` 原文一致。审核后执行 `migrate --expected-baseline-sha256 <审核的哈希>`。 |
| 可信提交已经包含新版，确实消除了旧超限项 | 先检查回归，再执行 `prune` 并评审基线差异。至少一项须严格下降，各项均不得上升。 |
| 首次引入，可信提交和目标位置都没有基线 | 用 `candidate` 生成候选，审核后执行 `bootstrap --expected-baseline-sha256 <审核的哈希>`。首次检查通过相同的哈希建立信任。 |

上述子命令均接在 `node scripts/validation/structure-ratchet.mjs` 后。可加 `--report artifacts/structure-check.json` 保存证据。旧基线迁移核验、实际代码增长及注释布局的回归用例见[结构检查测试](../../tests/config/structure-ratchet.test.ts)；CI 的比较基准与报告位置见[CI 流程](../ci.md)。
