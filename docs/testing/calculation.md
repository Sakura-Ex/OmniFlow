# 网络编译、求解与结果回归

先用同一输入核对前端编译与后端响应，再检查应用如何接收、展示和保留结果。参见[共享夹具](fixtures.md)和[求解器契约](../solver-lp.md)。

## 编译、求解和请求身份

| 改动 | 测试入口与核对点 |
| --- | --- |
| 守恒、显式外供／排放、容量、分流和优先级 | `networkCompiler.test.ts` 与 `backend/tests/test_network_compiler.py` 编译并求解同一组共享用例。容量 T05 含 10 秒周期下 2.5 台机器的上限和超出容量的不可行固定负载。 |
| 单位、修饰器、端口与数值尺度 | `UnitSystem.test.ts`、`recipe.environment.test.ts`、`modifier.pipeline.test.ts`、`modifier.isolation.test.ts`、[计算端口测试](../../src/features/calculation/ports.test.ts) 与 `backend/tests/test_sparse_solver.py`。覆盖 TPS、概率产出、占用与消耗、不可行／无界及确定性的超时与错误替身。 |
| 请求、身份和过期结果 | `backend/tests/test_calculate_api.py`、`test_solver_status.py`、`calculationClient.test.ts`、`calculationTransport.test.ts` 及计算 hook 测试。它们覆盖排队取消、超时、响应体读取阶段的取消、定时器清理、错误证据和连续请求身份，以及编辑或拖动期间迟到结果的拒绝。 |
| 后端边界 | `backend/tests/test_solver_runtime.py`、`test_http_policy.py` 检查队列、截止时间、取消、请求体大小、来源策略与错误日志。 |
| 起始图 | `canvas.initialState.test.ts` 验证起始产线可编译，并给出达到标示目标的可行输入。 |

浏览器已通过正常求解和分流容量 0–2.5 个/s 的五点扫描检查公共传输，关闭分析后保留正式结果。真实服务器队列的取消竞态仍需单独验证。

## 网络检查、约束与诊断

- `networkTopology.test.ts`、`networkTrace.test.ts`、`networkOverview.test.ts` 核对端口和网络身份、有线／全局隔离、环路和定向路径、断开的同名资源、零容量供应、无边界、局部错误与跨组成员。已在浏览器打开三输入无物理连线的 GT 全局网络，以及显示交付 10 个/min 的有线网络，验证定位、选择保留和返回。
- `NetworkMemberPolicy.test.tsx`、`NetworkNodeLimitDetails.test.tsx` 对比配置与编译后的有效上限，区分机器运行当量、流量和容量数量。浏览器已检查运行上限 2、撤销至不限、重做到 2，以及分流约束和 7.5 个/s 的供应余量。
- `diagnostics.test.ts`、`backend/tests/test_diagnostics.py`、`ProblemBrowser.test.tsx`、`WorkspaceNotices.test.tsx`、`problemLocation.test.ts` 核对证据中的资源 ID、标准单位、精确端点、无定位错误、过期高亮和问题筛选。浏览器已检查问题浏览器定位涉及的两个节点和一条连线，保留当前选择，并在输入变化后清除高亮；完整属性草稿和窄屏待验。
- `translateDiagnostic.test.ts`、`useFileIO.lifecycle.test.tsx` 核对领域诊断与文件修复提示的双语转换、原始详情与边 ID 保留。详见[国际化检查](i18n.md)。

## 试算与参数扫描

`constraintTrial.test.ts`、`constraintTrialChoices.test.ts`、`trialDocument.test.ts` 验证独立基准、共享预算与取消、可调整上限的适用性、目标层与固定比例、相同容量池去重、局部完成和陈旧响应拒绝。应用时校验当前基准，成功只写入明确选定的上限并能一次撤销，失败整体回滚。

| 已验样例 | 核对结果 |
| --- | --- |
| 分流容量 2.5 → 5 | 交付翻倍，40:60 比例保留；关闭保留原结果，应用后结果过期，一次撤销恢复 2.5。 |
| 起始线与最大交付 | 电解机上限 2 → 3，探索结果 0.4 → 0.6 个/s；应用保留原最低交付 10 个/min。两个机器上限联合应用可一次撤销。 |
| 固定交付成本 | 交付固定 10 个/s，供应权重 1 和 10，便宜供应上限 5 → 10，成本 55 → 10；应用只更改上限。 |
| 联合条件与组合 | 本地 HTTP 样例对供应和运行上限 10 → 15，两个单项无改进，联合交付达 15。组合自动测试覆盖五项的 31 个非空子集；浏览器验证联合方案 0.4 → 0.6 个/s，并能选择和撤销该方案。 |
| 参数扫描 | `parameterScan.test.ts` 和 `ParameterScanDialog.test.tsx` 检查采样独立、单位、截止、取消和迟到响应。已有浏览器检查固定安装五台的 0–10 运行上限扫描，正式结果保留。 |

完整草稿流程下应用试算、窄屏布局及更多浏览器组合仍需验收。

## 结果列表、启动条件与建设清单

- `installation.test.ts`、`capEx.test.ts`、`resultLists.test.ts`、`SystemHUD.test.tsx` 和 `CoreResultSummary.test.tsx` 核对安装与运行量、启动占用、捕获的单位证据、流量与安装占用分区及同量纲排序。浏览器使用起始产线查找氢气、筛选一台机器，仍显示整体 13 台；关开详情和重算保留查询与排序。跨单位排序由自动化覆盖。
- `constructionReport.test.ts` 和 `ConstructionReportDialog.test.tsx` 检查结果来源、当前分组归属、未知库存、筛选、JSON／CSV 单位和防止过期导出。浏览器检查运行 1.2、安装 2、占用催化剂 2、库存未知及输入修改后禁用导出。已检视原生下载的 JSON，新增分组字段和 CSV 由序列化与组件测试覆盖。
