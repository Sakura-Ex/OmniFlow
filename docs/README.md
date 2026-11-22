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
