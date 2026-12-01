# 文件、剪贴板、恢复与配方库的回归测试

文档替换、异步保存和库写入至少覆盖成功、过期请求和事务失败。用[共享夹具](fixtures.md)重建真实文档。采集历史快照时，一次读取画布的 `nodes`、`edges`、`groups` 和 `networkConfiguration`，再传给 `captureDocumentSnapshot`。当前图可直接使用 `captureDocumentSnapshot(useCanvasStore.getState())`，候选图显式传入这四个字段。

## 打开、保存、快照和恢复

| 改动 | 测试入口与核对点 |
| --- | --- |
| App 文档命令 | `fileCommands.integration.test.tsx` 与 App 共用 `useDocumentFacade.ts`，通过真实工作区事务和 fake-indexeddb 中的 Dexie 验证授权后读取、草稿变化后重取来源、并发仅替换一次，以及成功时清理工作区。故障用例让命名文档替换在写入后失败，检查正文、保存基线、文档身份、历史与工作区重置代次均已保留，再验证重试成功。 |
| 保存与本地文档 | `useFileIO.test.ts`、`useFileIO.lifecycle.test.tsx`、`useDocumentSession.test.ts`、`localDocuments.test.ts` 检查同名副本、乐观冲突与拒绝覆盖、异步保存只确认写入快照、撤销回到保存基线、移出最近列表但保留原稿。复现迟到保存时，从已保存 A 保存编辑后的 B，待写入期间恢复 A。完成后存储为 B，当前 A 应提示未保存。 |
| 文档格式 | `compactDocument.test.ts`、`compactBuiltinCatalog.test.ts` 核对当前格式往返、共享定义与独立 ID、用户声明、布局、本机设置隔离、1.0.0 短引用固定含义及保存 TPS 对 tick 的解释。局部未应用或损坏数据应保留原图。 |
| 情景快照 | `scenarioSnapshots.test.ts`、`scenarioComparison.test.ts`、`ScenarioDialog.test.tsx` 检查保存数据隔离、当前格式重建、数据库升级、损坏项隔离、基线／候选证据签名、单位变化、缺失／未知／不可比较，以及申请替换后的事务回滚和撤销。应用快照保持已绑定的保存目标，可一次撤销并恢复历史中的原输入。 |
| 恢复与草稿 | `documentRecovery.test.ts`、`recoveryWriter.test.ts`、`RecoverySnapshotsDialog.test.tsx` 和真实命令套件覆盖防抖、迟到写入、历史会话、记录损坏、备份、延迟草稿授权和原子恢复。备份后若源记录已删除，保留备份并取消应用。选择继续编辑、保存失败或校验失败时，恢复窗口让出焦点给原草稿字段。 |
| 新建与示例 | `useDocumentSession.test.ts`、`ExampleDialog.test.tsx`、`FitLoadedGraph.test.tsx` 覆盖独立默认值、空文档往返、新会话、拒绝替换、失败保留原稿及测量完成后适配视野。 |

既有浏览器检查覆盖命名文档 A／B 的保存、重开和移出最近列表，情景中把电解机上限改为 3、独立重算和撤销，恢复旧会话分组并保留恢复前备份，以及两份示例重算（钢锭 10 个/min、13 台；铁粉 10 个/min、2 台）。恢复时选择继续编辑已观察到原字段与草稿保留。真实进程崩溃、存储配额不足、跨窗口延迟写入和新文档编排的完整原生焦点仍需单独验收。

## 跨文档粘贴

`ClipboardPasteDialog.test.tsx`、`useClipboard.test.ts`、`useClipboard.lifecycle.test.tsx` 和真实命令集成测试核对剪贴板读取、授权、审查、重试、提交及一次撤销／重做。

- 对不同的单位定义分别验证沿用当前、覆盖或重命名。检查单位依赖、前缀、派生表达式、双语定义和符号。跨 TPS 确认后按目标 TPS 解释，保留原输入数值。
- 检查分组、端口、资源与网络重映射，保留目标资源显示配置，并按本次选择补入依赖。
- 在审查期间新增草稿、修改相关单位或替换文档，确认重读、重新授权或拒绝陈旧请求。无关选择、位置与计算显示变化独立处理。失败回滚整次粘贴，草稿独立保存可单独撤销。
- 模拟延迟读取和失败写入以核对竞态。真实跨文档粘贴、操作系统剪贴板和原生焦点按[浏览器检查](browser.md)补验。

## 配方库、备份与供应连接

| 改动 | 测试入口与核对点 |
| --- | --- |
| 配方包与导入 | `recipePackage.test.ts`、`library.test.ts`、`RecipeLibraryPanel.test.tsx` 检查严格解析、推导字段、依赖、冲突、过期预览、重试和写入后刷新失败。 |
| 备份 | `libraryBackup.test.ts`、`LibraryBackupControls.test.tsx`、`libraryRecovery.test.tsx` 检查版本历史、精简往返、ID 冲突重映射、保留本机独有记录、损坏项拒绝、写入原子性和并发操作互斥。 |
| 节点生成 | `instantiation.test.ts`、`instantiateLibrarySelection.test.ts`、`resourceDependencies.test.ts` 检查预览隔离、来源和文档基线复核、TPS 采纳、边界不变、过期计划拒绝和整次撤销。已保存的节点实例在库删除后仍可打开。 |
| 按产出查找和供应连接 | `recipeProducers.test.ts`、`recipeSupply.test.ts`、`RecipeSupplyDialog.test.tsx` 检查完整资源身份、正产出、修饰器影响、同类多输出显式选择、单位冲突、供应资格与原子插入。 |

浏览器已使用 `basic-library` 样例验证导入、重复识别、刷新、备份下载和恢复。查找粉末仅返回粉碎机，独立生成使节点从 8 增至 9，保持 7 条边；可一次撤销。为电力冶炼机的未接粉末输入生成并连接时，从 9 节点／7 条边增至 10 节点／8 条边，新网络保持无外供，可一次撤销并重新查找。多输出与异单位路径有自动回归；原生文件选择器、损坏库恢复和这些路径的完整浏览器操作仍需验收。
