# 工作区命令、编辑和视图的回归测试

先运行改动涉及的组件或 hook 测试，再通过 App 命令入口检查草稿、历史和计算状态。交互验收任务见[工作区交互验收](../workspace/verification.md)，浏览器运行方式见[浏览器检查](browser.md)。

## 菜单、命令与弹窗

| 改动 | 测试入口与核对点 |
| --- | --- |
| App 组合和画布挂载 | `App.test.tsx`、`CanvasScene.test.tsx`。挂载真实 App 或 ReactFlow，覆盖起始图、节点 renderer 与测量、计算结果和视口生命周期、侧栏与主题、同一文件输入和加载后的历史清理。 |
| 菜单和快捷键 | `fileCommands.integration.test.tsx`、`canvasSelection.integration.test.tsx`、`useKeyboardShortcuts.test.ts`、`MenuBar.keyboard.test.tsx`。核对菜单、快捷键和帮助共用命令元数据、可用状态与动作。覆盖选区删除、补全、清空、历史恢复、输入框或弹窗抑制画布键，以及回调故障后能重试。 |
| 菜单关闭 | 真实命令夹具、MenuBar 键盘夹具和 CanvasScene 共用 `useMenuController`。测试内外点击、portal、节点和空白画布 click、Escape／Tab、关闭后 Delete／Undo 以及 StrictMode 清理。 |
| 模态与草稿 | `useModalDialog.test.tsx`、`useEditorGuard.test.tsx`、`SettingsPage.test.tsx`、`RecipeEditorSurface.test.tsx`。覆盖持久表单、更新后的回调、拒绝离开、保存失败与重试、浮窗和侧栏切换时保留输入和光标、关闭后恢复焦点。`fileCommands.integration.test.tsx` 还检查设置页在同一历史事务中提交 TPS 并可撤销、重做，延迟导入期间保留同一个文件输入。 |
| 工作区各对话框 | 恢复、情景、试算、参数扫描、追踪、供给配方、剪贴板、示例与建设清单各自的组件套件覆盖并发保护、关闭时取消、拒绝迟到结果、当前回调与失败重试。涉及真实事务的行为同时通过命令或领域套件核对。 |
| 帮助与详情 | `ProductHelpDialog.test.tsx` 核对八节指南、真实包版本、仓库链接及关闭。节点详情测试核对 Esc／按钮关闭、入口焦点、画布事件隔离及关闭后转入网络检查。 |

`tests/helpers/reactDom.ts` 提供受控尺寸和弹窗桩，适合观察 DOM 调用、事务、挂载与清理。原生窗口层级、焦点限制、文件选择器、窄屏几何和跨文档真实粘贴需通过浏览器核对。既有浏览器检查覆盖中文帮助和关于页、Escape／按钮关闭及焦点返回帮助入口。

## 节点编辑与批量操作

| 改动 | 自动回归入口与核对点 |
| --- | --- |
| 内联边界、分流和资源字典 | `inlineBoundaryEditing.test.tsx` 覆盖真实节点、事务与计算订阅，检查单资源提交、整节点模式、非法数量与 Escape、失败回滚和迟到结果。 `SplitterNode.test.tsx` 核对分支新增连线、权重与归一化、删除和撤销。 `ResourceRegistryPanel.test.tsx` 核对类别、单位覆盖、草稿及内置类别删除后的撤销。 |
| 属性草稿与工作区 | `editorCommit.test.ts`、`planningDraft.test.ts`、`editorGuard.test.ts`、`useWorkspace.test.ts` 验证基线冲突、原子提交、拒绝后焦点和本机侧栏偏好。 |
| 批量机器运行上限 | `batchMachineLimits.test.ts`、`BatchMachineLimitsEditor.test.tsx` 和 `useWorkspace.batchSelection.test.ts` 检查零／不限、固定安装、未知库存、混合值、已接受选区、新鲜读取、过期请求、空提交与整批回滚。 |
| 批量端点模式 | `batchEndpointModes.test.ts`、`BatchEndpointModesEditor.test.tsx` 检查资源数量保留、不适用对象跳过、同模式保留高级参数、过期环境和一次撤销。复现用例为需求 2 → 排放 → 精确需求，最后读取原始端口量 1000。 |
| 批量修饰器 | `batchModifierAddition.test.ts`、`modifierActions.test.ts` 和 `BatchModifiersEditor.test.tsx` 检查前后插入位置、GT 并行顺序、不兼容与重复类型、全部输出、单位和选区基线、迟发错误及一次撤销。 |

既有浏览器检查在起始产线中一次更新三台机器，在切换对象取消时保留原选区和草稿。三类目标端点一次转为精确交付，保留七条选中连线和钢 10 个/min。批量添加 GT 并行曾验证先拒绝插在超频后，再明确插到前面，预览三条适用配方和五条排除理由，整次撤销恢复。插件修饰器卡与窄屏批量布局仍需验收。

## 搜索、分组与画布几何

| 改动 | 自动回归入口与核对点 |
| --- | --- |
| 筛选和工作区标签 | `objectBrowser.test.ts`、`ObjectBrowser.test.tsx`、`WorkspaceBrowser.test.tsx`。按完整资源 ID 区分同名资源，组合名称和运行状态，保留选择，区分可见匹配与整组选择；文档替换重置对象筛选，保留配方库标签与输入。 |
| 定位、选择与追踪 | `inspectionViewport.test.ts`、`workspaceViewportBindings.test.tsx`、`traceSelection.test.ts`。取事件时测量值，校验缺失与溢出尺寸，连续定位保留最初返回视野，定位与选择分开，追踪应用先通过草稿与基线校验。 |
| 分组和布局 | `nodeGroups.test.ts`、`groupActions.test.ts`、`groupFrames.test.ts`、`GroupFrames.test.tsx` 覆盖独占归属、同名组、组框随拖动、选择与事务；`manualLayout.test.ts`、`productionLayout.test.ts` 覆盖对齐、等距、双轴产线排名、循环、实测端口、分组和避障。 |
| 显示模式与图标 | `RecipeNodePresentation.test.tsx`、`recipePortPresentation.test.ts`、`ModifierBadges.test.ts`、`nodeGeometry.test.ts` 检查三种显示模式下端口元素稳定、四个直接徽标和第五个溢出项，类型分区／端口顺序变化时刷新几何。 |
| 连线文字 | 连线组件和本机显示偏好测试覆盖方向、缺失或歧义端口、资源显示名和设置隔离。已有浏览器检查覆盖切换、刷新恢复及保持有效计算结果。 |

已验浏览器样例包括两个同名组、组框边界定位与原视野恢复、组内成员拖动与撤销、两个方向整理避开五个未选中节点，以及名称／资源／运行状态组合筛选。按[浏览器检查](browser.md#手动检查画布与几何)复查长名称、两行资源组、固定锚点和布局写入。窄屏分组、触控、框选及原生组名提示仍需按受影响场景检查。
