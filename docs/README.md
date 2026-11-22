# Documentation index

| Need | Reference |
|---|---|
| First use | [English README](../README.md), [中文 README](README_CN.md), [Windows launcher](starting.md) |
| Development | [Contributing](../CONTRIBUTING.md), [repository guidelines](../AGENTS.md), [docstring conventions](DOCSTRING_GUIDELINES.md) |
| Interaction and next-stage plans | [Interaction handbook](interaction-design-handbook.md) |
| Workspace implementation and future recipe-page boundaries | [Workspace layout plan](workspace-layout-implementation.md) |
| Calculation architecture | [Technical design handbook](technical-design-handbook.md), [solver contract](solver-lp.md) |
| Current implementation limits | [Gap assessment](v2-code-gap-assessment.md) |
| Verification | [Testing](testing.md), [CI](ci.md), [manual browser harness](../tests/browser/README.md) |

Application shell code belongs in `src/app/`, domain code in `src/features/`, and shared controls, schemas and utilities in `src/common/`. Automated tests live beside the behavior they protect; configuration tests live in `tests/config/`. Shared mathematical inputs and migration documents belong in `fixtures/`, not in documentation folders.

The technical handbook owns architecture and domain semantics; the solver contract owns wire formats and execution policy. Interaction behavior, implementation gaps and verification methods remain in their respective references. Historical designs are available in Git.

Keep documentation focused on usage, contracts, decisions and unresolved limits. Update the owning document instead of adding a report per change. Store disposable screenshots, benchmark output and local reports under ignored `artifacts/`; retain a fixture only when a maintained test or reproduction tool uses it.

## 专题文档

- [验证工作区交互与新增入口](workspace/verification.md)
- [工作区的设计判断与研究依据](workspace/design-evidence.md)
- [查找对象、追踪网络与整理产线](workspace/navigation.md)
- [节点显示、端口与容量](workspace/node-presentation.md)

- [选择与更新共享夹具](testing/fixtures.md)
- [浏览器验收和性能测量](testing/browser.md)
- [评审测量与提交规模](testing/review.md)
- [检查界面文本的国际化清单](testing/i18n.md)
- [源码结构检查](testing/structure.md)
- [变异测试](testing/mutation.md)

- [覆盖率与改动行归属](testing/coverage.md)
- [本地质量检查与诊断基线](testing/quality.md)
- [网络编译、求解与结果回归](testing/calculation.md)
- [文件、剪贴板、恢复与配方库的回归测试](testing/documents.md)
- [工作区命令、编辑和视图的回归测试](testing/workspace.md)
- [按功能选择回归测试](testing/README.md)

- [1.0.0 文档保存与重建](architecture/document-format.md)
- [配方包与本机库](architecture/recipe-library.md)
- [系统分层与数据流](architecture/system-overview.md)

- [导入配方库、生成节点与查找供应](workspace/recipe-library.md)
- [新建、保存、复制与恢复文档](workspace/documents.md)
- [编辑配方、供应与机器约束](workspace/editing.md)
- [查看结果、定位问题与比较方案](workspace/results.md)
- [工作区开发入口](workspace/README.md)

- [文档状态与事务](architecture/document-lifecycle.md)
- [守恒约束与优化目标](architecture/optimization-model.md)
- [网络建模与编译](architecture/network-compilation.md)
- [结果投影与分析](architecture/results-and-diagnostics.md)
- [配方、机器与修饰器](architecture/recipes-and-modifiers.md)

- [资源、单位与运行环境](architecture/resources-and-units.md)
- [性能、扩展与验证](architecture/performance-and-validation.md)
- [架构决策记录](architecture/design-decisions.md)

- [工作区布局、菜单与键盘操作](workspace/layout-and-controls.md)
- [工作区组件与状态归属](workspace/state-and-components.md)

- [实施风险与验收](architecture/implementation-risks.md)
- [能力路线图](architecture/capability-roadmap.md)
- [当前实现与限制](architecture/implementation-status.md)
- [工作区入口状态](architecture/workspace-entry-points.md)
- [计算与文档架构](architecture/README.md)
