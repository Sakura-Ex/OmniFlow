# Current v2 implementation and remaining gaps

The active calculation path compiles explicit resource networks in the frontend and sends a versioned sparse LP to the backend. Old graph-node solver requests are rejected. This page records current scope; historical implementation stages are available in Git.

## Implemented boundaries

- Persistent ports separate resource identity from graph identity. Wired connections and explicit scoped buses determine networks; supply and disposal are explicit.
- Recipe types own strict fixed-port structure, editable fields and configuration validation. Modifiers declare compatible types and placement limits, and compute read-only Context → Effect without importing their React cards. Units and operating environment are explicit inputs.
- Canvas document 1.0.0 stores shared recipe definitions, instance settings and stable port identities, reconstructing type-owned utility ports. It retains groups and accepts only the current file format. A disposable standalone converter supports main-branch integer version 2; intermediate development versions are unsupported. Type implementation revisions affect frontend caches only; recipe instances and LP requests carry no recipe version. Minimal persistence and the library workflow are undergoing stage 1B acceptance.
- The solver validates conservation, bounds and objective layers, uses bounded workers and queue admission, and returns request/model identity with verified result evidence.
- Installation/BOM projections, fixed-ratio splitters and separate infeasibility diagnostics use the compiled model. Continuous operation is distinct from installed quantities.
- Save identity, replacement protection, import rollback, synchronous history, batch completion and system-clipboard precedence have regression coverage.

## Remaining work and limits

| Area | Boundary / next decision |
|---|---|
| Node display | Compact, standard and detailed modes, document display preferences and a persistent core result summary are implemented; category folding and semantic zoom remain separate planned work. See the [interaction handbook](interaction-design-handbook.md). |
| Workspace | Object search, explicit locate/return, contextual properties and compact result lists are implemented. The recipe tab supports validated package import, local library search, conflict review, complete library backup/merge restore and independent node insertion. Broader generation workflows and damaged-database recovery remain unfinished. |
| Large graphs | Single-level groups, browser filters and selection, outline alignment/distribution, wired production layout, network tracing and resource/equipment result-list filtering are implemented. Broader batch actions remain planned. Full-document snapshot and serialization costs need measurement before architectural changes. |
| Recovery | Named local documents and an unnamed save slot are separate from automatic recovery snapshots and pre-restore originals. Storage upgrades preserve existing tables; damaged records are reported individually. Retention management, viewport persistence and damaged-database repair remain unfinished. |
| Diagnostics | Legacy text matching remains in translation compatibility. Prefer stable diagnostic codes and parameters when extending the protocol. A diagnostic is not a unique/minimal conflict proof. |
| Feature integration | Async import/paste recheck document identity and drafts; analysis quantities share formatting. Clipboard and recipe insertion share dependency-registry merging and document transactions. All four calculation entry points share validated transport and best-effort queued cancellation. Grouping entries share guarded commands; trials/scans share bound-edit primitives while retaining their own allowed ranges. Startup quantities are canonical at projection time; 1.0.0 short references use a format-specific catalog independent of new-document defaults. Browser and external-service acceptance gaps remain listed in testing. |
| Runtime | Running native solves cannot be forcibly cancelled. JSON decoding runs on the event loop under the body cap. Public hosting needs authentication and deployment controls. |
| Model | Continuous steady-state LP, not integer installation optimization, inventory simulation, dynamic startup proof or automatic operating-condition selection. |
| UI verification | Five workspace journeys passed locally in headless Chromium. The CI workflow requires the same journeys. Hosted execution, native OS file dialogs, broader accessibility, and wider cross-browser and narrow-screen coverage still need verification. [Workspace journeys](testing.md#chromium-workspace-journeys) · [CI workflow](ci.md) |
| Delivery | The main bundle still emits a size warning. Split by measured usage needs rather than hiding the warning. SciPy forwards the explicit native thread option to HiGHS with a documented warning. |

See [testing](testing.md) for executable coverage and [Technical design handbook](technical-design-handbook.md) / [solver contract](solver-lp.md) for semantics. Passing tests do not imply every planned feature or untested browser workflow is complete.

## 风险登记

| 编号 | 风险 | 已采取的措施 | 剩余风险 |
| --- | --- | --- | --- |
| R-01 | 删除或替换节点后，连线、配方、分组成员及端口和机器配置可能残留旧引用。 | `setNodes` 与 `deleteSelected` 的回归测试核对配置和分组清理，以及单次 Canvas 通知。命令集成测试核对连线和配方清理，历史事务测试核对回滚及跨单位撤销和重做的通知顺序。 [Canvas 状态测试](../src/features/canvas/canvas.networkConfiguration.test.ts) · [命令集成测试](../src/app/commands/fileCommands.integration.test.tsx) · [历史事务测试](../src/features/canvas/hooks/useUndoRedo.test.tsx) | 跨 store 写入依赖调用方按事务顺序更新。新增写入路径仍可能在清理完成前通知订阅者。 |
| R-02 | 迁移或重开文档时可能丢失输入、端口身份或计算含义。 | 1.0.0 夹具覆盖 14 份画布示例和 4 份文档案例，验证保存重开、字节稳定及编译模型或诊断。独立转换器用两份 main 整数版本 2 源文件验证迁移。 [文档往返测试](../src/features/file-io/documentCorpus.test.ts) · [文档夹具](../fixtures/documents/README.md) · [转换测试](../scripts/compat/convertMainV2.test.ts) | 开发中间版仍会被拒绝。迁移后需按工具提示复核隐式供给、排放及无法解析的端口。 |
| R-03 | 系数尺度和约束耦合可能影响最优解、优先级锁定及求解耗时。 | 本地完整后端套件通过 365 项，独立复验捕获 8 项数值变异。合成 LP 用真实求解器验证两层目标的系数以 10⁻¹² 至 10¹² 的九个正倍率同步缩放后，最优解与按倍率换算的锁定值仍正确。 [缩放测试](../backend/tests/test_solver_numerics.py) · [数值变异复验](testing.md#backend-mutation-testing) | 仍需用代表性产线实测目标和约束系数跨极端数量级且约束高度耦合时的数值稳定性及耗时。 |
| R-04 | 工作区外壳调整可能破坏菜单、焦点或文档操作。 | 直接挂载 App 的 6 项测试覆盖画布和菜单操作。首次引入的 5 条 Chromium 旅程在本地运行 10 轮，50 次均通过。补上跨单位撤销与重做和零需求断言后，5 条旅程再次通过。 [App 测试](../src/app/App.test.tsx) · [Chromium 旅程](testing.md#chromium-workspace-journeys) | JSON 导入的系统文件选择器、浏览器提示保存下载文件时的系统对话框，以及其余文档工作流仍待人工验收。更广的窄屏和跨浏览器覆盖、辅助技术及托管 CI 运行结果也待核验。 |
| R-05 | 历史大改动缺少逐行评审，失败路径可能遗漏。 | 变更预算检查单个提交和累计范围，各批实施有独立评审。首次接入记录了 22 个超限提交和累计范围超限，后续累计超限记录也继续保留。 [变更预算](testing.md#change-budgets) · [CI 范围检查](ci.md) | 十个模块的独立复核确认，拖动节点期间，待写的自动恢复任务仍可能写出中间位置。该问题已在本地复现，待登记到 GitHub issue。 |

## Approved capability roadmap

用户已批准以下范围逐步实施。按阶段验证并更新状态；实现中和待实现条目不表示已交付。

| 编号／能力 | 状态 | 首个有用版本 | 后续扩展与依赖 |
|---|---|---|---|
| D1 文档生命周期 | 新建、示例、命名副本和最近打开已接入 | 另存为建立独立本地身份，后续保存更新当前副本；全部列表和最近列表可打开，移出最近不删内容；草稿及未保存保护，成功清旧结果和历史 | 多窗口保存冲突拒绝覆盖；文件系统另存为、云同步及损坏存储修复未实现 |
| D2 恢复与备份 | 自动快照与预览恢复已实现 | 已应用内容约 1 秒后自动写入独立快照；文件菜单预览恢复，先保留原稿，一次撤销返回；失败可重试 | 已验证新页面读取和数据库升级保留原数据；保留策略、损坏库修复与真实异常退出验收待推进 |
| D3 精简保存与重建 | 实现中，1.0.0 主路径已接通 | 权威输入与派生内容分离，定义去重，类型固定端口重建 | main 文件由独立工具转换；已验证重复节点身份、保存稳定与计算等价；其余验收见下表 |
| R0 配方类型契约与解耦 | 已实现 | 配方引用配方类型，专属参数由配方类型验证，编辑器与计算分别注册 | 统一默认值、数量规则、端口身份与版本迁移；见技术手册 §5.1 |
| R1 配方导入与库浏览 | 实现中，基础流程与备份恢复已贯通 | 本机库、搜索、来源、严格校验与冲突比较；原子提交、重复复用、全库备份、合并恢复及历史内容恢复 | 损坏库恢复、旧项目转库和剩余验收待推进；外部格式适配、集合、显式升级另阶段处理 |
| R2 所选配方加入画布 | 首版已贯通，继续验收 | 独立节点预览；一次提交／撤销，明确采用目标 TPS，展示默认总线影响 | 已验证无自动连线／外供、文档及库来源过期拒绝、回滚、库更新不改实例、无库独立重开；新产线生成与其他环境适配待扩展 |
| R3 配方候选与供应链补全 | 已接入库内精确产出查找及单输入供应预览 | 从未连接的配方或目标输入查找库候选，在当前工况下复核单位与输出，预览后一次添加一个节点和一条连线，可整体撤销 | 目标反推、多层展开、循环与停止条件 |
| O1 分组与左侧树 | 单层分组及画布组框已实现 | 单层分组、未分组区、命名、归属、组选择／定位／移动；组框随真实成员尺寸与位置更新，显示成员数和选择状态 | 嵌套与画布折叠另阶段处理 |
| O2 筛选、排序与批量选择 | 产线与资源／设备结果筛选已实现 | 产线按类型、精确资源与运行状态筛选并显式选择；结果明细按捕获名称／身份和资源类别筛选，资源按同量纲数量排序、设备按安装需求排序 | 筛选保持选择集、组归属和完整摘要；结果明细关闭重开与计算更新保留条件 |
| O3 批量编辑 | 机器运行上限、端点模式与添加修饰器已接入 | 多选范围与跳过原因、草稿保护、原子提交与一次撤销；端点模式按角色适用并保留每资源数量；修饰器共享参数、显式前后插入、跳过已有同类及不兼容对象，严格复核全部候选 | 单节点、批量和试算复用规则；其他批量动作逐类验证 |
| L1 手动整理 | 首版已实现 | 六向对齐、水平／垂直等距、整批撤销 | 分组选择与固定节点处理 |
| L2 按生产方向整理 | 双向有线整理及按组分区已实现 | 左右／上下排布选区，支持回路、变尺寸节点、端口朝向及未选中节点避让；按当前组序分区，未分组最后 | 双向分组局部避让、重复整理与撤销已通过浏览器验收；总线关系布局待扩展 |
| N1 上下游与链路追踪 | 首版已实现 | 一跳／递归、连通产线、两点链路、总线选项 | 菜单、范围预览、草稿保护和提交前复核已接入；浏览器验证下游与两点正反向查询，回归覆盖循环及总线身份隔离 |
| N2 资源网络总览 | 端口查看首版已实现 | 实际网络成员、供给、消耗、交付、排放、限制与定位 | 已接入端口入口、独立边界与单位、跨组成员摘要、诊断、高亮和定位返回；设备安装／运行上限及分流共享容量按节点汇总，配置约束与已达限制分别表达 |
| A1 问题中心与结果解释 | 部分实现 | 已接入临时高亮定位、旧证据失效、缺口类型筛选与已达上限筛选；统一分类浏览入口已接入，完整交互验收待完成 | 数量推导、修饰器影响、修改前的影响范围预览 |
| A2 瓶颈与扩容试算 | 单项与联合交互已接入 | 独立快照、有限上限选择、原目标各层对比、取消与总预算、基准复核和可撤销应用；浏览器验证原结果隔离与应用撤销 | 已补齐安装需求、已建、新增和利用率对比；已支持单交付最大产能探索；已支持手动联合试算与整组撤销；已支持已配置加权成本组的优先优化；已支持最多 5 项调整的自动组合比较；局部敏感性与完整交互验收仍待完成 |
| A3 方案对比 | 命名保存、输入概览与数值重算已接入 | 精简独立输入、不可变命名保存；文件菜单可浏览方案、比较目标／资源／运行量／安装数量；不同目标或单位环境不判优劣，缺项与未知分别表达；候选可作为一次可撤销文档操作应用 | 已支持逐字段差异；浏览器验证保存前取消回到草稿、应用前提交草稿；保存失败回退与刷新竞态有回归覆盖 |
| A4 参数扫描 | 单参数扫描已接入 | 四类有限上限、2–31 个均匀采样点；逐点隔离、身份校验、取消与总预算；保留无效输入和求解状态 | 已支持参数选择、跨点数量表和逐点安装明细；浏览器验证供应变化与固定安装平台；多参数和拐点搜索仍待实现 |
| B1 建设输出 | 设备与占用清单、按组输出已接入 | 结果快照中的计划／已有／新增／运行量，名称、数量状态与当前分组组合筛选，JSON/CSV 导出；未知保持未知，旧结果禁导出 | 设备建造材料数据；分组只组织机器行，占用汇总保留整份产线范围 |
| X1 提取独立产线 | 占位 | 选择子图、检查跨界网络、声明新边界、导出 | 不能保持耦合时阻止或要求扩大选择范围 |
| X2 可复用模块 | 待实现 | 保存一组配方实例、内部连接与明确边界的模板 | 与普通分组分开；模板版本及实例升级 |
| V1 大图阅读辅助 | 连线标签与问题高亮首版已接入 | 标签使用注册资源名，双端身份核对，完整连接信息保留于详情；开关仅存本机偏好 | 画布组折叠、类别折叠、语义缩放需独立交互验证 |
| V2 修饰器图标 | 已实现 | 为每种修饰器定义图标，在节点上直观表示所配置的修饰器；替换详尽模式中“GT 超频”等单独占行的文字 | 三模式共用固定区域，顺序和重复实例可查看，超过四项通过详情展开；见交互手册 §5.4 |
| H1 指南与关于 | 已实现八节任务指南与关于弹窗 | 指南覆盖现有入口，关于读取包版本与项目仓库 | 随已交付能力维护；中英文内容与菜单保持一致 |

“无用节点／支路检查”归 A1：只能报告与所选目标无结构关联、当前解未运行等具体事实；不能把备用产线、零流量替代方案直接称为错误。修改影响预览也只证明结构或参数影响范围，数值影响须重算验证。

## 待评估想法

开发中发现的想法记录在这里，供后续选择；不自动加入已批准的实施范围。

| 想法 | 使用场景与价值 | 需要先明确的边界 |
|---|---|---|
| 解释配方为何未成为候选 | 用户知道某配方含有目标产物，却在查找中看不到它；可逐项说明零概率、修饰器停机、资源身份或工况不匹配，帮助修正配置 | 解释应来自实际计算与匹配证据，区分未匹配、无法判断和配置错误 |
| 比较已有机器与库配方 | 补充一种资源时，同时查看画布上已有生产者和库中的新设备候选，减少重复建设 | 已有生产能力需考虑当前负载、网络隔离和余量，不能把同资源机器直接视为可供给 |
| 恢复点的变更摘要 | 多份快照时间接近、节点数量相同时，显示新增节点、改过的配方或条件，帮助找到要恢复的内容 | 复用已有文档输入差异比较；明确比较基准，摘要只解释变化，不推断哪份更正确 |
| 保存冲突的差异预览 | 两个窗口修改同一命名产线时，对比当前内容与已保存内容，帮助决定重新打开或另存副本 | 复用方案输入差异；明确各自保存时间和比较基准，自动合并需另行定义冲突规则 |
| 修饰器前后效果预览 | 批量添加前，对照各配方的周期、端口数量与执行顺序，帮助判断同一参数在不同工况下的效果 | 复用真实 pipeline 的计算证据；配方局部变化与整条产线重算结果分别展示 |

## Delivery order

| 阶段 | 建议范围 | 完成标准 |
|---|---|---|
| 0：契约评审 | 已批准并归入交互／技术手册 | 通过；实现验证逐项进行 |
| 1A：组织闭环 | O1、O2、L1、L2 首版 | 从侧栏组织、选择、定位、整理一组节点，保存重开与撤销均完整 |
| 1B：配方闭环 | R0、D3、R1、R2 | 完成导入、校验、库保存、选择和画布生成；不以“上传文件成功”作为完成 |
| 2：理解网络 | N1、N2、A1、V1 基础标签 | 有线／总线／循环／分组场景下，追踪与证据定位一致 |
| 3：改善方案 | A3 基础快照与对比、A2 单项试算，随后联合分析及 A4 | 试算隔离、明确目标、响应不过期、方案可复现和显式应用 |
| 4：生成与交付 | R3、X1、X2、B1 增强 | 候选与停止条件明确；提取不弱化约束；输出可追溯到结果 |
| 配套推进 | D1、D2、O3、H1 | 按依赖逐项交付，不将所有功能绑在一次大改中 |

1A 与 1B 是逻辑上可独立实施的两条线，并不要求同时开发。最近打开／另存为依赖文档存储决策；配方库不必等待完整项目管理。完整建设材料表依赖设备材料数据；资源网络总览不依赖分组，而按组汇总依赖分组与网络边界两者。

## Acceptance requirements

| 范围 | 必须验证的场景 |
|---|---|
| 分组 | 未分组迁移、同名组、跨组连接、移动归属、复制身份、取消分组保留内容、保存重开、删除与撤销 |
| 浏览与整理 | 过滤时隐藏的已选项、长名称、不同高度、回路、全局总线、局部未选区不动、无足够间距、键盘焦点 |
| 网络查询 | 同名不同网、一跳与递归、循环终止、多生产者／消费者、两点无路径、总线开关、结构与流量的区分 |
| 导入结构 | 正常示例、未知版本／字段、非法 JSON、缺字段、重复身份、非有限数、超限、空包、不支持语义 |
| 导入环境 | 依赖缺失／版本不符、未定义单位、循环单位依赖、量纲冲突、tick 换算、资源显示名差异、配方类型耗用与覆盖重建 |
| 库事务 | 首次入库、重复导入、更新修订、排除错误项、基线冲突、空间不足、失败回滚、重复点击与幂等重试 |
| 实例化 | 依赖齐全时无本机库亦可重开画布、库更新不改实例、生成失败无残留、一次撤销、环境变化后拒绝旧预览 |
| 精简保存 | 定义去重、显式默认覆盖、禁用默认修饰器、重复资源端口、依赖缺失、版本迁移、保存加载再保存稳定、保留未使用的用户自定义内容 |
| 配方类型边界 | 新配方类型接入无需修改通用类型／表单、专属字段校验、同时间基准不同缩放规则、容量与状态的单位路径 |
| 分析 | 满载但无收益、共同瓶颈、固定交付与最大化区别、多目标、不可行／无界／限时、取消与过期响应 |
| 提取／建设 | 双向跨界耦合、不能等价提取、占用与建造材料区别、已有／新增／运行量分别呈现 |

各项以当前实现及对应测试证据确认完成。扩展已有契约测试，并做实际浏览器任务验证；文档审核或构建通过均不等于这些功能已经交付。

## Current entry points

以下按 `MenuBar.tsx` 的命令定义与 `App.tsx` 的实际传参记录当前入口；能力范围与待完成验收见上表。仅存在可选回调类型不算已实现。

| 当前入口 | 当前状态 | 后续归属及关键边界 |
|---|---|---|
| 文件 → 新建 | 已接入 | 独立默认空白文档；草稿与未保存保护，成功清理旧结果和历史，保留本地保存 |
| 文件 → 打开、保存 | 已接入命名副本 | 打开全部命名副本或单份未命名保存；保存更新当前绑定副本，冲突拒绝覆盖 |
| 文件 → 最近打开 | 已接入 | 按访问时间排序，预览后打开；移出列表保留内容，全部列表仍可找到 |
| 文件 → 另存为 | 已接入 | 创建独立命名的本地副本并成为当前保存目标；文件下载继续由导出负责 |
| 文件 → 方案管理 | 已接入 | 命名保存、输入差异与重算比较；候选可作为一次可撤销修改应用 |
| 文件 → 恢复快照 | 已接入 | 自动快照独立于手动保存；预览后恢复，先备份原稿，可一次撤销 |
| 文件 → 导入、导出 | 现有 | 完整画布 JSON 文档；与配方库导入分开 |
| 文件 → 提取独立产线 | 占位 | 预览跨界网络和新边界条件；原文档不变 |
| 文件 → 示例 | 已接入 | 钢铁生产链与基础粉碎示例；处理草稿与未保存内容后替换并适应视图 |
| 编辑 → 撤销、重做 | 现有 | 新的分组、整理、生成等必须接入统一事务 |
| 编辑 → 剪切、复制、粘贴、副本 | 现有 | 携带所选成员的分组信息；粘贴重建节点、端口与分组身份，并接入统一事务 |
| 编辑 → 删除、删除节点、删除连线 | 现有 | 按当前节点／连线选择删除；取消分组通过分组命令处理并保留节点 |
| 编辑 → 补全端口 | 现有 | 不等于搜索配方并递归生成上游供应链 |
| 编辑 → 清空画布 | 现有 | 不等同于新建完整文档或清空配方库 |
| 选择 → 全选、取消选择、反选 | 现有 | 新增树视图后继续共用画布选择状态 |
| 选择 → 全部上游、全部下游 | 现有 | 沿真实网络关系追踪；循环去重，多起点取并集 |
| 选择 → 直接上游、直接下游 | 现有 | 一跳依赖及对应连线，预览后替换选择 |
| 选择 → 整条产线 | 现有 | 所选种子所在关系图的连通部分，不按组归属截断 |
| 选择 → 两节点间链路 | 现有 | 恰好两个节点；明确起终点，无路径保持原选择 |
| 选择 → 包含全局总线 | 现有 | 默认关闭，预览中可调整，按实际网络身份扩展 |
| 整理 → 从左到右／从上到下 | 已接入 | 按有线生产关系排布选区，处理循环并避让未选节点；一次撤销 |
| 整理 → 按组从左到右／从上到下 | 已接入 | 同一生产层级按当前分组分区，未分组最后；不改变归属或网络 |
| 整理 → 左／中／右／上／中线／下对齐 | 已接入（六向） | 按节点外框对齐；至少两个适用节点 |
| 整理 → 水平／垂直等距 | 已接入 | 按外框间隙分配，至少三个适用节点；空间不足拒绝并说明 |
| 整理 → 分组、重命名、取消分组 | 已接入 | 与侧栏共用分组命令、草稿保护和历史事务 |
| 添加 → 配方、原料、目标、分流、自定义配方 | 现有 | 配方库选用是新的来源，不替代手工添加 |
| 视图 → 适应视图、聚焦选中、返回原视野、100% 缩放 | 现有 | 树视图和分析定位复用此导航语义 |
| 视图 → 定位问题节点 | 已接入 | 打开问题与约束浏览，分类筛选与逐项定位；保留选择和编辑草稿 |
| 视图 → 建设清单 | 已接入 | 计划／已有／新增设备及占用清单，分组筛选与 JSON／CSV 导出；旧结果禁止导出 |
| 视图 → 参数扫描 | 已接入 | 单参数范围与逐点结果；独立计算、取消、过期保护，不替换正式结果 |
| 视图 → 结果显隐 | 现有 | 保留核心摘要和结果数据 |
| 视图 → 连线标签 | 已接入 | 使用注册资源名，完整连接信息在详情保留；开关仅存本机偏好 |
| 视图 → 简洁／标准／详尽 | 现有 | 语义缩放和画布分组折叠属于独立后续能力 |
| 布局 → 左侧栏、右侧栏 | 现有 | 只控制界面开合 |
| 设置 | 现有 | 直接进入完整设置页，继续复用现有配置入口 |
| 帮助 → 快捷键 | 现有 | 随新命令更新，未实现动作不启用快捷键 |
| 帮助 → 指南、关于 | 已实现 | 八节任务指南；关于显示包版本与项目仓库 |
| 左侧 → 产线 | 已接入分组与筛选 | 单层分组树、名称／身份／资源／运行状态筛选、显式选择、组定位与返回；画布显示组框 |
| 左侧 → 配方 | 已接入基础流程 | 导入与冲突预览、库浏览、精确产出查找、备份恢复及独立节点生成；网络输入端口可查找供应候选并预览连接 |

文档新建、另存为、最近打开和恢复逐步接入：另存为生成独立命名的本地副本，导出负责文件下载。配方库采用本机跨画布独立库；库提交与画布生成分别提交。用户工作流为管理文档 → 准备配方 → 建立产线 → 组织与追踪 → 计算与解释 → 比较和改进 → 建设与复用。菜单、侧栏与属性区复用命令和事务。
