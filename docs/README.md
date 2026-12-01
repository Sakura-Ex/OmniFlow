# OmniFlow 文档导航

| 我想做什么 | 阅读入口 |
| --- | --- |
| 启动项目、完成第一次计算 | [English README](../README.md)、[中文使用说明](README_CN.md)、[Windows 启动器](starting.md) |
| 了解某个操作的行为或规划 | [工作区开发入口](workspace/README.md)、[交互手册](interaction-design-handbook.md) |
| 修改领域规则、存储格式或计算流程 | [架构文档入口](architecture/README.md)、[技术设计手册](technical-design-handbook.md)、[求解器契约](solver-lp.md) |
| 确认已经实现的能力和限制 | [实现差距](v2-code-gap-assessment.md) |
| 选择回归测试或排查门禁 | [本地检查](testing.md)、[按功能选测试](testing/README.md)、[CI 流程](ci.md) |
| 贡献代码或补充接口说明 | [贡献指南](CONTRIBUTING.zh-CN.md)、[仓库约定](../AGENTS.md)、[docstring 写作规范](DOCSTRING_GUIDELINES.md) |

<a id="find-the-implementation-and-its-tests"></a>

## 按修改任务找代码和测试

| 修改任务 | 先读实现 | 验证行为 |
| --- | --- | --- |
| 菜单命令或快捷键 | [命令组合](../src/app/commands/useApplicationCommands.ts)、[命令注册表](../src/app/commands/registry.ts) | [文件命令集成](../src/app/commands/fileCommands.integration.test.tsx)、[画布选择集成](../src/app/commands/canvasSelection.integration.test.tsx) |
| 打开、保存或应用文档 | [文档会话、草稿与历史](../src/app/document/useDocumentFacade.ts)、[文档格式读取](../src/features/file-io/canvasDocument.ts) | [文件生命周期](../src/features/file-io/hooks/useFileIO.lifecycle.test.tsx)、[快照应用](../src/features/file-io/applyDocumentSnapshot.test.ts) |
| 跨 store 撤销和重做 | [捕获与恢复画布历史](../src/features/canvas/hooks/useUndoRedo.ts) | [撤销和重做](../src/features/canvas/hooks/useUndoRedo.test.tsx) |
| 资源定义或默认单位 | [资源登记表](../src/features/resource-registry/registry.store.ts)、[内置定义](../src/features/resource-registry/registry.defaults.ts) | [登记表操作](../src/features/resource-registry/registry.store.test.ts)、[资源依赖](../src/features/resource-registry/resourceDependencies.test.ts) |
| 端点资源、供应上限或交付目标 | [端口编辑器](../src/features/endpoint/components/EndpointEditor.tsx)、[画布端点控件](../src/features/canvas/components/nodes/EndpointNode.tsx)、[边界规则](../src/features/calculation/endpointBoundary.ts) | [端点模式与数量](../src/features/calculation/endpointBoundary.test.ts)、[批量编辑](../src/features/calculation/batchEndpointModes.test.ts) |
| 导入配方或从库创建节点 | [配方包读取](../src/features/recipe-library/recipePackage.ts)、[实例化](../src/features/recipe-library/instantiation.ts) | [配方包校验](../src/features/recipe-library/recipePackage.test.ts)、[实例化行为](../src/features/recipe-library/instantiation.test.ts) |
| 产量、修饰器或单位 | [修饰器管线](../src/features/modifier/modifier.pipeline.ts)、[单位系统](../src/common/units/UnitSystem.ts) | [修饰器组合](../src/features/modifier/modifier.pipeline.test.ts)、[单位换算](../src/common/units/UnitSystem.test.ts) |
| 从连线编译求解约束 | [网络编译器](../src/features/calculation/networkCompiler.ts) | [编译契约](../src/features/calculation/networkCompiler.contract.test.ts)、[跨语言夹具](../fixtures/compiler/) |
| 求解失败或修改后仍显示旧结果 | [请求生命周期](../src/features/calculation/hooks/useCalculation.ts)、[结果投影](../src/features/calculation/results/calculationResult.ts)、[求解器契约](solver-lp.md) | [传输与取消](../src/features/calculation/calculationTransport.test.ts)、[结果投影](../src/features/calculation/calculationResult.test.ts)、[后端 API](../backend/tests/test_calculate_api.py) |

前端单套件可用 `npm test -- <测试文件路径>` 运行。领域规则更新到对应手册，可复现的输入放在 `fixtures/`，临时测量和运行记录放在忽略的 `artifacts/`。
