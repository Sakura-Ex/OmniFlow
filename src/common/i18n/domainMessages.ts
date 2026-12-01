/** Known domain diagnostics translated only at presentation boundaries. */
const messages = {
  'domain.powerInsufficient': [
    '供电不足，请提高能源仓电压或数量。',
    'Insufficient power. Increase the energy hatch voltage or quantity.',
  ],
  'domain.invalidJson': ['HTTP {value}: JSON 响应无效', 'HTTP {value}: Invalid JSON response'],
  'domain.incompatibleResponse': [
    '计算服务返回格式不兼容（HTTP {value}），请从当前项目重新启动后端。',
    'The calculation service returned an incompatible response (HTTP {value}). Restart the backend from the current project.',
  ],
  'domain.unexpectedSuccess': [
    'HTTP {value}: 意外的成功响应',
    'HTTP {value}: Unexpected success response',
  ],
  'domain.responseIdentity': [
    '计算响应身份与请求的文档不匹配',
    'Calculation response identity does not match the requested document',
  ],
  'domain.responseDimensions': [
    '计算响应的模型维度不匹配',
    'Calculation response model dimensions do not match',
  ],
  'domain.responseVariables': [
    '计算响应的变量身份不匹配',
    'Calculation response variable identities do not match',
  ],
  'domain.responseObjectives': [
    '计算响应的目标身份不匹配',
    'Calculation response objective identities do not match',
  ],
  'domain.solutionBound': ['方案违反变量边界：{value}', 'Solution violates bound: {value}'],
  'domain.solutionRow': ['方案违反或遗漏约束：{value}', 'Solution violates or omits row: {value}'],
  'domain.failed': ['计算失败。', 'Calculation failed.'],
  'domain.success': ['成功', 'Success'],
  'domain.infeasible': ['不可行', 'Infeasible'],
  'domain.unbounded': ['无界', 'Unbounded'],
  'domain.limitReached': ['达到求解限制', 'Solver limit reached'],
  'domain.solverError': ['求解服务错误', 'Solver error'],
  'domain.invalidModel': ['模型无效', 'Invalid model'],
  'domain.duplicateNode': ['节点标识重复', 'Duplicate node identity'],
  'domain.missingRecipe': ['缺少配方：{value}', 'Missing recipe: {value}'],
  'domain.unknownProject': ['未知项目：{value}', 'Unknown project: {value}'],
  'domain.fixedInstallationCount': [
    '需要固定安装数量：{value}',
    'Fixed installation count required: {value}',
  ],
  'domain.endpointNoPorts': ['端点 {value} 没有端口', 'Endpoint {value} has no ports'],
  'domain.unsupportedNode': ['不支持的节点类型：{value}', 'Unsupported node type: {value}'],
  'domain.duplicatePort': ['端口标识重复：{value}', 'Duplicate port identity: {value}'],
  'domain.invalidQuantity': ['无效的数量或资源：{value}', 'Invalid quantity/resource: {value}'],
  'domain.splitterPolicy': [
    '分流器端口必须使用流量语义，且仅输出端口可配置排放策略：{value}',
    'Splitter allocation ports require flow semantics and only output spill policies: {value}',
  ],
  'domain.fixedLoad': [
    '固定负载需要固定安装数量：{value}',
    'Fixed installation required for fixed load: {value}',
  ],
  'domain.invalidState': ['无效的工况策略', 'Invalid state policy'],
  'domain.fixedState': ['固定工况不满足要求：{value}', 'Fixed state requirement failed: {value}'],
  'domain.missingConfiguredPort': [
    '配置引用了不存在的端口：{value}',
    'Configuration references missing port: {value}',
  ],
  'domain.missingConfiguredMachine': [
    '配置引用了不存在的机器：{value}',
    'Configuration references missing machine: {value}',
  ],
  'domain.mixedSemantics': ['数学语义不一致：{value}', 'Mixed mathematical semantics: {value}'],
  'domain.incompatiblePortUnits': ['端口单位不兼容：{value}', 'Incompatible units: {value}'],
  'domain.splitterLoop': [
    '分流器输入和输出不能属于同一网络：{value}',
    'Splitter input and output cannot share a Net: {value}',
  ],
  'domain.splitterMerge': [
    '分流器输出不能合并到同一网络：{value}',
    'Splitter outputs cannot merge into one Net: {value}',
  ],
  'domain.stateFlow': [
    '工况端口不能设置流量边界：{value}',
    'State ports cannot have flow boundaries: {value}',
  ],
  'domain.conflictingCapacity': [
    '共享容量池的容量设置冲突：{value}',
    'Conflicting capacity on shared pool: {value}',
  ],
  'domain.capacityPool': [
    '容量池使用固定可用容量：{value}',
    'Capacity pools use fixed available capacity: {value}',
  ],
  'domain.endpointBoundary': [
    '端点需要明确设置外供、交付或排放：{value}',
    'Endpoint requires explicit source/delivery/spill: {value}',
  ],
  'domain.sourceBoundary': [
    '原料端点需要明确的外供设置：{value}',
    'Source endpoint requires explicit source: {value}',
  ],
  'domain.sourceDirection': [
    '外供需要输出端口或配方流量输入：{value}',
    'Source requires an output port or a recipe flow input: {value}',
  ],
  'domain.deliveryDirection': [
    '交付需要输入端口：{value}',
    'Delivery requires input port: {value}',
  ],
  'domain.deliveryCapacity': [
    '固定交付量超过配置容量：{value}',
    'Exact delivery exceeds configured capacity: {value}',
  ],
  'domain.maximizeObjective': [
    '最大化需要明确的优先级与尺度：{value}',
    'Maximize requires explicit priority and scale: {value}',
  ],
  'domain.missingSupply': ['缺少正流量来源：{value}', 'Missing positive flow source: {value}'],
  'domain.conflictingSpill': [
    '共享网络的排放策略冲突：{value}',
    'Conflicting spill policies on shared Net: {value}',
  ],
  'domain.ratioMembers': [
    '固定比例组至少需要两个成员：{value}',
    'Fixed-ratio group requires at least two members: {value}',
  ],
  'domain.ratioObjective': [
    '固定比例组必须使用相同的优先级和优化方向：{value}',
    'Fixed-ratio group must share priority and objective direction: {value}',
  ],
  'domain.priority': [
    '请在用户目标之后为最小化机器数量保留安全的优先级',
    'Reserve a safe priority after user objectives for machine minimization',
  ],
  'domain.missingOutput': ['缺少输出端口：{value}', 'Missing output port: {value}'],
  'domain.missingInput': ['缺少输入端口：{value}', 'Missing input port: {value}'],
  'domain.incompatibleResources': ['资源不兼容：{value}', 'Incompatible resources: {value}'],
  'domain.globalEdge': ['全局端口不能连接物理线', 'Global ports cannot have physical edges'],
  'domain.unitLocation': [
    '资源 {resource} 在 {value} 的单位不兼容',
    'Incompatible units at {value} for {resource}',
  ],
  'domain.ambiguousPort': ['{value}：端口身份不明确', '{value}: ambiguous port'],
  'domain.missingPort': ['{value}：端口不存在', '{value}: missing port'],
  'domain.edgeIssue': ['连线 {value}：{detail}', 'Edge {value}: {detail}'],
  'domain.unknownModifier': ['未知修饰器：{value}', 'Unknown modifier: {value}'],
  'domain.incompatibleModifier': [
    '修饰器与配方类型不兼容：{value}',
    'Incompatible modifier: {value}',
  ],
  'domain.modifierPlacements': [
    '修饰器放置次数过多：{value}',
    'Too many modifier placements: {value}',
  ],
  'domain.invalidResource': ['资源数量或概率无效', 'Invalid resource amount/probability'],
  'domain.duplicateModifier': ['修饰器实例标识重复', 'Duplicate modifier instance identity'],
  'domain.parallel': ['并行数量无效', 'Invalid parallel count'],
  'domain.emptyResource': ['资源类别与 ID 不能为空', 'Resource category and ID must not be blank'],
  'domain.duplicateFinalPort': ['最终端口重复：{value}', 'Duplicate final port: {value}'],
  'domain.unsupportedModifier': ['不支持的修饰器：{value}', 'Unsupported modifier: {value}'],
  'domain.modifierRequires': ['{value} 需要 {dependency}', '{value} requires {dependency}'],
  'domain.unknownDependency': ['未知修饰器依赖：{value}', 'Unknown modifier dependency: {value}'],
  'domain.modifierOrder': [
    '{value} 必须在 {dependency} 之后运行',
    '{value} must run after {dependency}',
  ],
  'domain.invalidEffect': ['修饰器 {value} 返回了无效效果', 'Invalid effect from {value}'],
  'domain.dynamicPort': [
    '新端口 {value} 必须使用 dynamic:{instance}:<stable-local-key>',
    'New port {value} must use dynamic:{instance}:<stable-local-key>',
  ],
  'domain.machineStopped': ['{value}：机器已停止', '{value}: machine stopped'],
  'domain.finite': ['数量必须为有限数值', 'Quantity must be finite'],
  'domain.positive': ['数值必须大于零', 'Value must be positive'],
  'domain.duplicateUnit': ['单位或前缀标识重复', 'Duplicate unit/prefix identity'],
  'domain.emptyUnit': ['单位或前缀标识不能为空', 'Empty unit/prefix identity'],
  'domain.unitPowers': ['单位指数必须为整数', 'Unit powers must be integers'],
  'domain.unknownUnit': ['未知单位：{value}', 'Unknown unit: {value}'],
  'domain.cyclicUnit': ['单位定义存在循环：{value}', 'Cyclic unit definition: {value}'],
  'domain.affineUnit': [
    '带偏移的绝对单位不能用于线性运算',
    'Affine absolute units cannot participate in linear algebra',
  ],
  'domain.unknownPrefix': ['未知前缀：{value}', 'Unknown prefix: {value}'],
  'domain.unitOverflow': ['单位指数溢出', 'Unit power overflow'],
  'domain.singleUnit': ['前缀需要单个单位', 'Prefix requires a single unit'],
  'domain.unitEnvironment': [
    '单位来自不同的环境快照',
    'Units belong to different environment snapshots',
  ],
  'domain.incompatibleUnits': ['单位不兼容', 'Incompatible units'],
  'domain.divisionByZero': ['不能除以零', 'Division by zero'],
  'domain.canonicalSecond': ['秒必须是规范时间基本单位', 'Second must be the canonical time atom'],
  'domain.linearTick': [
    '游戏刻必须是线性的环境时间单位',
    'Tick must be a linear environment time unit',
  ],
  'domain.unknownTimeBase': ['未知时间基准：{value}', 'Unknown time base: {value}'],
  'domain.duplicateGraph': ['图形标识重复', 'Duplicate graph identity'],
  'domain.missingEnvironment': ['缺少已保存的单位环境', 'Missing saved environment'],
  'domain.unsupportedPlugin': ['不支持的修饰器插件 API', 'Unsupported modifier plugin API'],
  'domain.missingNetwork': ['缺少网络配置', 'Missing network configuration'],
  'domain.missingPortIdentity': ['缺少持久化端口标识', 'Missing persisted port identity'],
  'domain.clipboardEnvironment': [
    '剪贴板单位环境与当前画布不同，请使用文件导入以保留原始单位和 TPS。',
    'The clipboard unit environment differs from this canvas. Import the file to preserve its original units and TPS.',
  ],
  'domain.migrationNetwork': [
    '已迁移可见 Source/Target。旧隐式 Global/Void 供给及自动排放不再生效：未连接输入需显式来源，未连接输出默认禁排。最大化目标按参考速率归一化加权；请检查边界与目标配置。',
    'Visible source/target nodes were migrated. Legacy implicit global/void supply and automatic disposal no longer apply: unconnected inputs need explicit supply, and unconnected outputs forbid disposal by default. Maximize objectives use reference-rate normalization; review boundaries and objectives.',
  ],
  'domain.migrationEnvironment': [
    '旧文件未保存环境，已采用默认 20 TPS。',
    'The legacy file has no saved environment; the default 20 TPS was applied.',
  ],
  'domain.migrationPlugin': [
    '修饰器接口已升级至 v2；已按现有配置重新编译预览。',
    'The modifier interface was upgraded to v2; previews were recompiled from the existing configuration.',
  ],
  'domain.migrationEdge': ['连线 {value} 待修复：{detail}', 'Edge {value} needs repair: {detail}'],
  'domain.copyRatio': [
    '请一起复制固定比例组的全部成员：{value}',
    'Copy all fixed-ratio group members together: {value}',
  ],
  'domain.installed': [
    '配方节点 {value} 缺少有效的计划安装数量',
    'Missing or invalid planned_installed for recipe node {value}',
  ],
  'domain.occupancyUnits': [
    '占用量单位不兼容：{value}',
    'Incompatible occupancy units for {value}',
  ],
  'domain.boundaryOrigin': [
    '边界变量没有编译后的网络来源',
    'Boundary variable has no compiled Net origin',
  ],
  'domain.splitterSum': ['分流比例合计必须为 100%', 'Splitter ratios must sum to one'],
  'domain.splitterIdentities': [
    '分流器端口标识必须唯一',
    'Splitter port identities must be unique',
  ],
  'domain.splitterResource': [
    '分流器的所有分支必须使用输入资源',
    'All splitter branches must carry the input resource',
  ],
  'domain.boundaryEdit': [
    '此模式不支持直接编辑数量',
    'This mode does not support editing the quantity directly',
  ],
  'domain.advancedSemantics': [
    '容量与状态请在高级设置中编辑',
    'Edit capacity and state in advanced settings',
  ],
  'domain.totalBudget': [
    '请求总预算已用尽，尚未取得已验证方案。',
    'The total request budget has expired without a verified solution.',
  ],
  'domain.verifiedLimit': [
    '已验证可行方案；达到求解限制，尚未证明最优。',
    'A feasible solution was verified; the solver limit was reached before optimality was proven.',
  ],
  'domain.diagnosticRelaxation': [
    '没有允许放松的资源或容量约束。',
    'No resource or capacity constraints may be relaxed.',
  ],
  'domain.diagnosticOnlyInfeasible': [
    '仅对原始不可行模型进行缺口诊断。',
    'Deficit diagnostics are available only for the original infeasible model.',
  ],
  'domain.diagnosticStale': [
    '图已改变，诊断已丢弃。',
    'The graph changed; diagnostics were discarded.',
  ],
  'domain.diagnosticBudget': [
    '总预算已用尽，原模型仍为不可行。',
    'The total budget expired; the original model remains infeasible.',
  ],
  'domain.diagnosticTimeout': [
    '诊断超过总预算，原模型仍为不可行。',
    'Diagnostics exceeded the total budget; the original model remains infeasible.',
  ],
  'domain.diagnosticIdentity': [
    '诊断响应与当前请求不匹配。',
    'The diagnostic response does not match the current request.',
  ],
  'domain.diagnosticUnavailable': [
    '在允许的假设和预算内未得到诊断；原模型仍为不可行。',
    'No diagnosis was found within the permitted assumptions and budget; the original model remains infeasible.',
  ],
  'domain.diagnosticVariables': [
    '诊断变量身份不匹配。',
    'Diagnostic variable identities do not match.',
  ],
  'domain.diagnosticExplained': [
    '以下是假设缺口的一种解释，原模型仍不可行。',
    'The following is one hypothetical deficit explanation; the original model remains infeasible.',
  ],
  'domain.diagnosticLimited': [
    '诊断达到限制，缺口尚未证明最小；原模型仍不可行。',
    'Diagnostics reached a limit before the deficit was proven minimal; the original model remains infeasible.',
  ],
  'domain.diagnosticIncomplete': [
    '诊断未完成，原模型仍为不可行。',
    'Diagnostics did not complete; the original model remains infeasible.',
  ],
  'domain.assumptionScope': [
    '仅诊断显式外供网络的供给缺口、配方及分流器产出网络的出口缺口，以及已识别容量约束；不会凭空补充内部制造的成品。',
    'Diagnostics cover supply deficits on explicit external-supply networks, outlet deficits on recipe/splitter output networks, and identified capacity constraints; they do not invent internally manufactured products.',
  ],
  'domain.assumptionBounds': [
    '比例、工况、未知约束及原变量上下界保持不变；诊断可能无法解释范围外的冲突。',
    'Ratios, states, unknown constraints, and original variable bounds remain unchanged; conflicts outside this scope may remain unexplained.',
  ],
  'domain.assumptionScale': [
    '缺口按每行尺度归一化后等权惩罚，每项最多为该尺度的一百万倍；此上限仅用于诊断。',
    'Deficits receive equal penalties after row-scale normalization, capped at one million times each scale; this cap is diagnostic only.',
  ],
  'domain.assumptionAlternatives': [
    '可能存在多个冲突或同样代价的解释；这不是唯一原因或最小冲突集合，也不是可运行方案。',
    'Multiple conflicts or equally costly explanations may exist; this is neither a unique cause nor a minimal conflict set, and it is not an operating plan.',
  ],
  'domain.solverUnique': [
    '标识与目标优先级必须唯一',
    'Identities and objective priorities must be unique',
  ],
  'domain.coefficientOverflow': ['重复系数相加时溢出', 'Duplicate coefficients overflowed'],
  'domain.coefficientFinite': [
    '重复系数之和必须为有限数值',
    'Duplicate coefficients must sum to a finite value',
  ],
  'domain.rowDimensions': [
    '约束标识与右端项必须对应',
    'Row identities and right-hand sides must align',
  ],
  'domain.sparseIndex': ['稀疏系数索引超出范围', 'Sparse coefficient index is out of range'],
  'domain.modelSize': ['模型超过服务端资源限制', 'The model exceeds a server-owned resource limit'],
  'domain.serverBudget': [
    '请求预算超过服务端限制',
    'The requested budget exceeds the server limit',
  ],
  'domain.invertedBounds': ['下界超过上界', 'The lower bound exceeds the upper bound'],
  'domain.objectiveIndex': ['目标系数索引超出范围', 'Objective coefficient index is out of range'],
  'domain.normalization': [
    '目标归一化必须保留有限的非零系数',
    'Objective normalization must preserve finite nonzero coefficients',
  ],
  'domain.constantRow': [
    '零系数约束存在不兼容的非零右端项',
    'A zero-coefficient row has an incompatible nonzero right-hand side',
  ],
  'domain.solverBudgetStage': [
    '总请求预算在下一阶段前已用尽',
    'The total request budget expired before the next stage',
  ],
  'domain.solverInvalidSolution': [
    '求解器方案未通过有限值、残差或边界校验',
    "The optimizer's solution failed finite, residual or bound validation",
  ],
  'domain.solverException': [
    '求解器无法执行或返回了无效数据',
    'The optimizer failed to execute or returned malformed data',
  ],
  'domain.nonfiniteObjective': [
    '目标值或锁定值无法表示为有限数值',
    'The objective value or lock could not be represented finitely',
  ],
  'domain.lockInfeasible': [
    '后续阶段与已验证的可行方案矛盾',
    'A later stage contradicted an already verified feasible solution',
  ],
  'domain.solverStopped': ['求解停止，状态为 {status}', 'Optimization stopped with {status}'],
  'domain.invalidLock': [
    '已验证的最优解不满足其目标锁定约束',
    'The verified optimum did not satisfy its objective lock',
  ],
  'domain.finalBudget': [
    '总请求预算在最终校验中已用尽',
    'The total request budget expired during final validation',
  ],
  'domain.deadline': ['请求超过时限', 'Request deadline exceeded'],
  'domain.serverBusy': ['计算服务繁忙', 'server busy'],
  'domain.cancelled': ['请求已取消', 'cancelled'],
  'domain.duplicateRequest': ['请求标识重复', 'duplicate request'],
  'domain.invalidCategory': ['无效的类别标识', 'Invalid category identity'],
  'domain.invalidResourceId': ['无效的资源标识', 'Invalid resource identity'],
  'domain.required': ['必填', 'Required'],
  'domain.expectedType': [
    '应为 {expected}，实际为 {received}',
    'Expected {expected}, received {received}',
  ],
  'domain.numberMin': [
    '数值必须大于或等于 {value}',
    'Number must be greater than or equal to {value}',
  ],
  'domain.numberPositive': ['数值必须大于 {value}', 'Number must be greater than {value}'],
  'domain.numberMax': [
    '数值必须小于或等于 {value}',
    'Number must be less than or equal to {value}',
  ],
  'domain.numberLess': ['数值必须小于 {value}', 'Number must be less than {value}'],
  'domain.numberFinite': ['数值必须为有限值', 'Number must be finite'],
  'domain.identityBlank': ['标识不能为空', 'Identity must not be blank'],
} as const

/** Stable presentation keys; calculation and protocol identities remain unchanged. */
export type DomainMessageKey = keyof typeof messages

/** Chinese diagnostic templates, including placeholders for unchanged domain identities. */
export const domainZhCN = Object.fromEntries(
  Object.entries(messages).map(([key, value]) => [key, value[0]]),
) as Record<DomainMessageKey, string>

/** English diagnostic templates with the same placeholders as the Chinese catalog. */
export const domainEn = Object.fromEntries(
  Object.entries(messages).map(([key, value]) => [key, value[1]]),
) as Record<DomainMessageKey, string>
