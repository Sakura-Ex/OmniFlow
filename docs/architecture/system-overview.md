# 系统分层与数据流

理解稳态模型的适用范围，找到应用组合、领域状态和求解服务的责任方。

[返回技术设计手册](../technical-design-handbook.md)

## 1. 范围与基本概念

OmniFlow 进行固定工况下的稳态产线规划。用户指定配方、机器档位、修饰器、连接和边界，系统求解等效满负荷运行量与资源速率。

- 内部物流网络必须守恒。外部供应、产品交付和允许排放必须显式配置。
- 连续运行量是线性规划（LP）的变量；整数安装数量是按条件推导的设备建议。
- 固定工况中的温度、电压等级等条件在编译时校验，不由连续线性规划自动选择。
- 稳态可行、整数安装建议、启动条件和求解最优性分别表达。

库存随时间变化、启动过程、最优整数建厂成本、逐边运输能力和概率产量的短期保证不属于此模型。扩展这些能力必须先定义相应变量与约束，不能通过显示文案或隐含假设加入。

| 概念 | 定义 |
|---|---|
| 配方 | 输入、输出和周期构成的资源转换定义；专属规则由引用的配方类型提供 |
| 配方类型 | 固定结构、专属参数、可配置范围和默认修饰器的严格定义 |
| 机器实例 | 图中绑定配方、配方类型、修饰器和运行约束的对象；一个节点可代表多台同配置设备 |
| 资源 | 被引用的物料、能量、服务能力或工况对象；类别不单独决定其数学含义 |
| 端口 | 某节点中具有用途、方向、数量和持久身份的资源引用 |
| 网络（Net） | 由连接或显式总线组成的共享资源池 |
| 边界 | 网络与外部之间的供应、交付或排放条件 |
| 运行量 | 等效满负荷运行台数，可为非负实数 |
| 安装量 | 整数设备数量，与运行量分别保存和解释 |

## 2. 系统架构与数据流

### 2.1 职责边界

| 层 | 责任 | 主要入口 |
|---|---|---|
| 应用组合 | 连接页面、领域编辑入口、文档会话和全局交互 | `src/App.tsx`、`src/app/` |
| 领域模型 | 配方、修饰器、网络、文件和结果派生 | `src/features/` |
| 共用基础设施 | 单位系统、公共类型、运行时 schema、通用控件与文案 | `src/common/` |
| HTTP 服务 | 请求解析、资源限制、排队和响应封装 | `backend/main.py`、`backend/solver/runtime.py` |
| 数学求解 | 稀疏连续 LP、分层优化、回代验证 | `backend/solver/` |

应用层可以组合多个领域；领域计算不得依赖页面或 React 编辑控件。共用目录只接收跨领域基础设施，不承载某个功能的编排。依赖方向由 `eslint.config.js` 检查。

#### 画布场景与通知

`src/app/workspace/CanvasScene.tsx` 组合七个画布 feature provider、ReactFlow 固定配置及其加载适应视野、测量更新、背景、组框和本地化控件。App 保留图呈现派生、全部领域 owner、renderer／测量更新 refs 与待适应图状态，通过明确的图数据、事件和 provider value 接入场景；场景沿用同一 ReactFlow 子树和原回调生命周期。`LocalizedFlowControls` 与 `UpdateInternalsBridge` 继续位于 `src/features/canvas/components/`，分别提供本地化缩放控件及当前 renderer 的节点测量更新能力。

`src/app/workspace/WorkspaceNotices.tsx` 组合画布通知与真实问题浏览器，保留通知区 DOM、顺序、可访问性及事件时几何测量。App 提供反馈数据与显式能力，各原 owner 继续管理状态；同一问题浏览请求保留筛选与折叠，递增请求通过原 key 重新展开并聚焦。

#### 命令、快捷键与授权

`src/app/commands/useApplicationCommands.ts` 是应用命令的唯一组装入口，App 与真实集成夹具调用同一组合。各组绑定元数据、可用性和原有入口授权；`registry.ts` 按既有顺序为菜单、帮助和键盘投影同一批命令对象，并提供直接设置／计算命令。组合结果只额外暴露窗口状态、关闭操作与确有独立语义的 owner 操作，不另暴露组级命令表。`command.ts` 只判断可用性并调用，不重复授权。
快捷键文字与按键规则共用 `shortcutMetadata.ts`，`useKeyboardShortcuts.ts` 通用匹配注册表投影，保留输入控件、原生对话框和编辑中抑制、既有匹配优先级及禁用命令的按键消费；仅取消选择保留不阻止 Escape 默认行为。帮助显示当前绑定的文字、键位和可用性，不再单独组装静态命令。所有既有键位不变。
`useFileCommands.ts` 拥有 File 窗口状态，`useSelectCommands.ts` 拥有追踪预览模式、入口视口与总线选项；视口仅在入口授权通过后的事件中读取。全选／取消选择保留草稿授权，反选和总线开关直接执行；追踪预览入口与确认应用是独立授权阶段，最终应用及过期预览检查仍由 `NetworkTraceDialog`／`traceSelection.ts` 管理。
`NetworkTraceDialog` 通过 selector 捕获 view slice 的稳定 `setSelection`，显式传给 `applyTraceSelection`；授权通过后重新捕获输入、检查预览身份和有效成员，成功提交才关闭窗口。动作在执行时读取当前图并原子更新节点与边的选择。
`useArrangeCommands.ts` 拥有布局反馈和执行编排，在原有授权通过后重读画布及测量信息，成功只提交一次可撤销编辑。菜单和侧栏共用同一个 `createGroupActions` 请求入口，保留目标捕获、文档身份复验及授权后命名的时序；完整选组规则同时用于菜单可用性和点击目标解析。
Add 的节点／配方创建与快照历史继续由 `useCanvasOperations` 管理，入口保留直接调用政策。
单条边的追加与按 ID 删除由 Canvas document slice 的 `addEdge`／`removeEdge` 在 mutation 时读取当前 edges；整图替换继续使用 `setEdges`。`useCanvasOperations` 每次连边先读取当前节点、配方和单位校验端口，有效时按快照、构造边与 ID、领域动作的顺序执行；双击按快照、按 ID 删除的顺序执行。动作仅更新 edges，沿用 React Flow 去重及通知规则；快照中的同步写入会保留到本次 mutation，历史和 refs 仍由原 hook 管理。
`useViewCommands.ts` 拥有结果可见性、视图窗口和问题浏览请求，导航通过事件能力调用 flow，返回视野继续由 workspace 管理。建设清单／参数扫描保留入口授权和直接关闭；显示偏好调用原 store action，结果摘要的显示详情入口复用同一可见性 owner。菜单仅呈现绑定的 checkbox／radio 状态与翻译后的分组标题。
#### 定位、侧栏与工作区设置

`useWorkspace` 的单节点与多节点定位共用同步摄像机动作：事件时读取当前 flow 与 Canvas 成员，保存连续定位前的首次视口并维护返回状态；单节点取首个匹配、padding 为 0.6，多节点按 Canvas 顺序匹配、padding 为 0.3，fitView 的 maxZoom 均为 1。有匹配成员时优先应用显式 viewport；无 flow 或无成员时保留原视图。返回动作使用当前 flow 恢复记录并清空记录，文档替换继续由 reset 清理；选择与属性编辑授权保持各自入口。
`workspaceViewportBindings.ts` 负责工作区 UI 几何接线：`useViewportCenter` 的稳定回调在插入请求执行时读取当前 renderer 和 DOM；`useWorkspaceViewportBindings` 通过稳定的事件读取回调获取 renderer 测量，每次渲染新建三个定位动作，按实际遮挡区域调用 `inspectionViewport`，再交给 workspace 导航。整组定位在事件时读取测量节点和 Canvas groups，纳入完整组框；问题与网络定位沿用本次渲染的节点及通知区／检查器旁的可用空间。问题定位保持先关闭网络检查、解析高亮证据，再测量和导航的同步顺序；无法构造有效视口时沿用 workspace 的节点适应视图。App 创建各 owner 并连接所有调用方，返回视野记录仍由 workspace 独立管理。
`WorkspaceBrowser.tsx` 组合左侧原有 aside、标签和两个常驻浏览页，侧栏与页签通过 hidden 控制显示；本地标签选择与配方库状态跨隐藏及文档切换保持，generation key 仅重置对象浏览器。App 连接窄操作能力，分组授权、视口定位与库实例化继续由原 owner 执行。
`useShellCommands.ts` 拥有帮助／设置窗口状态，菜单与规划链接共用设置授权入口。侧栏命令保留 workspace 的条件授权和属性目标解析；计算直接调用原 owner，仅运行中禁用，保持先请求关闭菜单再执行及原状态展示。
`src/app/components/useMenuController.ts` 为 App、真实命令夹具和菜单键盘夹具共享菜单可见状态、根 DOM ref、稳定的动作后关闭与画布关闭能力，并复用原 capture mousedown 外点击订阅。MenuBar 继续接显式受控 props，管理 trigger／项目焦点与方向键；普通动作同步运行后关闭，抛错时保留菜单，计算仍先关闭再执行。App 的画布点击和键盘编辑中判断使用同一 controller，命令可用性、授权与异步生命周期继续归原 owner。
#### 文件操作与文档会话

`src/app/document/useDocumentFacade.ts` 组合普通文件生命周期：借用 App 唯一的 session、guard 和 history，普通加载成功才建立打开身份／保存基准、清空历史并重置工作区与定位；New 成功才通知视口复位。文件选择事件同步保留 input，草稿授权后开始读取，读取完成后的再次授权与身份复核仍由 `useFileIO` 执行。File 的同步请求与异步操作共用取消适配，继续调用 `runAuthorizedDocumentOperation` 并组合当前 guard 信号；仅取消、草稿保存失败或放弃失败时经注入的事件时回调关闭本地文档窗口，原因原样传递。facade 不创建 session、窗口状态或命令；App 与真实集成夹具仍把文件动作交给唯一 `useApplicationCommands` 组装，关闭回调延迟读取其 File owner，不引入模块循环或关闭锁。
`useFileIO` 保留命名目标、保存冲突／基准、读取代次及每次异步后的身份复核；剪贴板异步授权、保存基准与历史仍由各自 owner 管理。情景／恢复的最终同步应用由同一 facade 的 `applySavedDocument` 组合：复用领域 `applyDocumentSnapshot` 与既有历史事务，成功后同步节点／连接 refs、使文档身份失效并清理工作区、网络检查与问题定位。该入口保留命名目标、手动保存基准、已有历史和自动恢复会话，不调用普通加载后处理、重置 guard 或复位视口；校验和事务失败继续由原 owner 回滚。草稿授权、恢复备份、来源重读及比较仍归原对话框，facade 不再追加授权或异步接口。菜单和键盘已删除组级 legacy 接线；规划链接的无目标入口也派发注册表中的设置命令。

文档、编辑器和设置草稿各自维护脏态，触发浏览器离开保护时共用 `requestUnloadConfirmation()`，调用 `BeforeUnloadEvent.preventDefault()`。

#### 窗口组合与焦点

`src/common/components/useModalDialog.ts` 同步受控的原生 modal 生命周期，帮助、草稿离开确认、示例、建设清单、参数扫描、情景、恢复、本地文档、约束试算、网络追踪、配方补齐和粘贴审查窗口已复用。`modal` 只决定原生打开／释放，不决定内容挂载或表单状态；cancel 阻止默认关闭后调用当前 owner 请求，是否允许离开及异步操作仍由 owner 决定。hook 不设置 busy、关闭锁、遮罩关闭或原生 close 业务回调。初始焦点可指定，清理时默认同步恢复仍连接的原焦点，也可由当前恢复策略选择目标或返回 null；回调变化不重开窗口。草稿确认清理显式释放 modal 后保持同步焦点恢复，`useEditorGuard` 原有后续 RAF 再决定字段焦点。粘贴审查打开后将焦点放在首个 footer 按钮；选择和回调更新不重新打开或抢回焦点，规划、确认时重读及异步授权仍由 `useClipboard` 负责。

`src/app/workspace/dialogs/WorkspaceDialogs.tsx` 为 App 与真实命令集成夹具组合顶层窗口与常驻文件 input，依次呈现设置、DocumentDialogs、帮助、建设清单、配方补齐、示例、参数扫描、约束试算、网络追踪和快捷键帮助。fragment 保留原 DOM 层级和分支顺序，通过窄 UI 状态及实际 child props 连接既有 owner；App 保留全部状态、refs、领域动作，以及示例成功后读取当前图并请求适应视野的事件。夹具使用自己的同一 history transaction 提供 DocumentEditProvider，并接入真实主题 owner。

`src/app/document/DocumentDialogs.tsx` 在该组合内按粘贴审查、草稿离开确认、情景、恢复、本地文档的顺序连接相邻窗口。fragment 直接使用已有剪贴板审查 props、guard 的窄 UI 状态与动作，以及原 File 状态、facade 动作和 session 身份读取；各 owner 继续管理决策、异步生命周期与提交。Recovery 信号仅在窗口条件成立的渲染阶段读取，情景快照解包后调用同一同步应用入口；本地文档按任务 mode 使用 key 重挂载并中止旧任务。

参数扫描、情景、恢复、本地文档、约束试算和配方补齐的异步状态与取消仍归组件 owner，其 effect 在 modal hook 前建立，清理先使请求失效并中止／取消订阅，再释放 modal 和恢复焦点。扫描、情景比较和约束试算保留运行中直接关闭；情景仅持久写入 busy 拒绝关闭，本地文档、恢复与配方补齐保留同步 busy 检查，补齐的初始加载仍允许关闭。约束试算保留运行与应用的独立信号；它与恢复在草稿取消、保存失败或放弃失败时立即原生关闭，并通过事件时读取的恢复策略让清理不抢回入口焦点。此释放与后续 guard 焦点处理属于不同阶段。

示例拒绝／加载失败仍保留选择与窗口，建设清单保留导出时的实时证据复核。网络追踪的预览入口与最终应用继续独立授权，过期预览、种子与视口仍由原选择 owner 管理；配方补齐的异步读库、单位／ticks 选择与受保护实例化仍由原 owner 管理。设置页也复用公共 hook，草稿聚合、关闭确认及 beforeunload 保护仍由设置页负责；拒绝关闭后可重试，分区切换保持各编辑器挂载，清理恢复仍连接的入口焦点。RecipeEditorSurface 以 floating 控制公共 hook，浮动／停靠保持同一 dialog、编辑器输入和草稿登记；Escape 与停靠按钮只改变呈现，编辑器关闭仍经 workspace guard。其恢复策略返回 null，不新增手动焦点覆盖，字段与入口焦点继续由 guard／workspace 决定。NodeDetails 保持常驻 dialog，由显式触发按钮控制公共 hook 的 modal 状态；原生 close 事件同步状态并保留原触发按钮焦点恢复，hook 本身不额外恢复焦点。InspectNetworkButton 仍先原生 close 再导航到网络面板，重复打开详情无需重挂载内容。

#### 领域规则的代码入口

前端拥有资源、端口、网络和配方的含义。后端只处理通用变量、约束和目标，不根据节点类型补建供应、排放或目标。

| 修改任务 | 领域入口 |
|---|---|
| 资源类别、覆盖与单位 | `src/features/resource-registry/registry.store.ts`、`registry.defaults.ts`；单位运算在 `src/common/units/UnitSystem.ts` |
| 配方求值与修饰器效果 | `src/features/modifier/modifier.pipeline.ts`、`modifier.types.ts` |
| 端口、路由与数学编译 | `src/features/calculation/graphPorts.ts`、`topology.ts`、`networkCompiler.ts` |
| 请求与旧响应隔离 | `src/features/calculation/calculationClient.ts`、`calculationSession.ts` |
| 结果、设备与诊断 | `src/features/calculation/results/calculationResult.ts`、`src/features/calculation/installation.ts`、`src/features/calculation/capEx.ts`、`src/features/calculation/diagnostics.ts` |
| 文档读取与原子替换 | `src/features/file-io/canvasDocument.ts`、`captureDocument.ts`、`replaceDocument.ts` |
| 保存身份与退出保护 | `src/app/document/useDocumentSession.ts` |

表中简写文件名与同一行前面的完整路径文件位于同一目录。

### 2.2 数据流

```text
文档快照：图、配方、边界、单位环境
  → 校验数据及引用
  → 按配方类型校验参数与实例配置，展开固定端口及默认修饰器
  → 创建配方上下文并执行修饰器
  → 得到最终端口、周期与固定工况
  → 归一化单位和时间基准
  → 校验连线、路由与边界
  → 编译网络及变量、约束、目标
  → 稀疏 LP 请求 + 留在前端的来源映射
  → 后端分层求解与回代校验
  → 前端核对请求身份
  → 投影端口流量、交付、安装数量与 BOM
```

编译输入必须是自洽快照。求解期间的编辑不得改变已发请求的来源映射或单位解释。渲染层使用派生数据，不反向写入计算输入。
