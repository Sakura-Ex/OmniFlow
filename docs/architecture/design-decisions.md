# 架构决策记录

查阅稳定身份、显式单位、编译分工、文档格式、修饰器与回滚的设计理由。

[返回技术设计手册](../technical-design-handbook.md)

## 附录　架构决策记录

### D-01 资源、端口与节点的三层身份

- 旧版为网络名称拼接 `Net_` 等前缀，前后端分别解释字符串，命名变化可能改变网络归属。同一节点还可以有多个引用同种资源的端口。
- 资源使用 `category:id`，图节点使用文档内唯一 ID，端口使用节点内持久 ID。连线和端口策略引用节点与端口组成的地址。拓扑由有效连线或共享总线配置推导，同种资源可以分属多个网络。[资源键](../../src/common/utils/resourceId.ts)、[端口地址](../../src/common/utils/portAddress.ts)、[网络拓扑](../../src/features/calculation/networkTopology.ts)
- 延续前缀约定或把网络解释交给后端，会让画布检查和模型编译分别维护归属规则。两者现共用前端的端口网络解析。
- 删除、复制及加载都要处理图、配方、分组和网络策略中的引用。端口地址按字符串元组编解码。文档入口校验节点身份、分组归属和配方引用，保留待修复的连线。拓扑检查和编译负责诊断连线及端口策略。[地址测试](../../src/common/utils/portAddress.test.ts)、[文档身份测试](../../src/features/file-io/documentIdentity.test.ts)、[拓扑测试](../../src/features/calculation/networkTopology.test.ts)

### D-02 前端编译，后端求解

- 画布要把约束和结果定位回实际节点、端口及边界。全局网络、显式供给和交付规则需要和画布使用同一份输入。
- 前端捕获当前的图、配方、策略和单位环境，编译为稀疏 LP 请求，并在计算会话中保留模型来源映射。后端校验数学模型，逐层优化并回代验证。[输入捕获](../../src/features/canvas/networkInput.ts)、[网络编译器](../../src/features/calculation/networkCompiler.ts)、[后端协议](../../backend/solver/schema.py)、[求解服务](../../backend/solver/service.py)
- 由后端直接解释图会重复维护资源、端口和边界规则。通用求解服务接收变量、约束与目标，领域含义由前端维护。[求解器契约](../solver-lp.md)
- 前后端须同步维护协议。客户端按实际提交的请求校验响应的身份、模型尺寸和数值证据。请求解析失败的 HTTP 422 响应按专用格式校验，返回请求体诊断，身份与模型证据留空。[计算传输](../../src/features/calculation/calculationTransport.ts)、[响应解析](../../src/features/calculation/calculationClient.ts)、[证据校验](../../src/features/calculation/verifyCalculationEvidence.ts)
- 现有用例覆盖模型稳定性、稀疏求解和响应证据。[编译契约测试](../../src/features/calculation/networkCompiler.contract.test.ts)、[稀疏求解测试](../../backend/tests/test_sparse_solver.py)、[证据测试](../../src/features/calculation/verifyCalculationEvidence.test.ts)

### D-03 显式单位和时间基准

- 同一数量可以按周期、秒或 tick 声明。W、EU/tick 等表达式已经包含时间分母，再按时间基准折算会重复引入时间因子。
- 文档提供单位定义、前缀和 TPS，端口使用结构化单位表达式与时间基准。`UnitSystem` 校验量纲和倍率，统一处理数量与速率间的转换。编译和显示使用各自输入绑定的单位环境。[单位系统](../../src/common/units/UnitSystem.ts)
- 根据显示标签或资源类别猜测换算关系会把同类资源的不同量纲混在一起。例如 EU 与 RF 之间的转换需要显式声明。
- 自定义单位须携带完整定义及依赖。跨环境操作要确定使用的定义和 TPS。转换用例覆盖前缀、派生单位、TPS、每周期流量和内含时间分母的速率。[单位转换测试](../../src/common/units/UnitSystem.test.ts)

### D-04 1.0.0 精简文档

- 保存完整运行时对象会让同一事实以输入和派生结果重复出现，加载后还需要判断哪个值有效。
- 保存、导出和恢复使用同一当前内容格式。配方定义按规范内容去重，实例另外保存自己的端口身份、修饰器和覆盖。重开时根据权威输入重建运行时端口，求解结果另行计算。[文档捕获](../../src/features/file-io/captureDocument.ts)、[精简编解码](../../src/features/file-io/compactDocument.ts)、[读取及验证](../../src/features/file-io/canvasDocument.ts)
- 直接序列化运行时数据容易留下失效的派生字段。按应用当前默认值补全省略的内置定义，则会改写旧文件的含义。1.0.0 内置短 ID 由固定目录解释，同 ID 定义改变时编码器内联差异。[格式内置目录](../../src/features/file-io/compactBuiltinCatalog.ts)
- 每次变更都要验证重建后的编辑内容和编译含义。主程序读取 1.0.0，`main` 整数版本 2 通过独立 CLI 转换。[精简往返测试](../../src/features/file-io/compactDocument.test.ts)、[内置目录测试](../../src/features/file-io/compactBuiltinCatalog.test.ts)、[转换命令](../../scripts/compat/main-v2.mjs)、[转换测试](../../scripts/compat/convertMainV2.test.ts)

### D-05 修饰器按顺序求值

- 并行、超频和概率规则会共同改变一份配方。若各编辑器直接改运行结果，重复编辑和重新加载可能得到不同的求值顺序或重复加权。
- 以基础配方和单位环境构造求值上下文，按修饰器实例顺序验证并应用效果，生成最终端口、占用、运行资格和步骤记录。概率在速率归一化时计入一次。[修饰器管线](../../src/features/modifier/modifier.pipeline.ts)、[修饰器验证](../../src/features/modifier/modifier.validation.ts)
- 将效果合并为无序参数会丢失规则之间的先后依赖。例如并行结果是后续超频计算的输入。
- 维护规则时须校验实例顺序和允许的配置，新增端口须使用由修饰器实例和稳定局部键组成的身份。测试覆盖顺序、确定性、概率只计一次，以及领域入口可独立于界面和 store 运行。[管线测试](../../src/features/modifier/modifier.pipeline.test.ts)、[概率性质测试](../../src/features/modifier/modifier.pipeline.property.test.ts)、[依赖隔离测试](../../src/features/modifier/modifier.isolation.test.ts)

### D-06 文档事务、草稿、身份与恢复

- 异步读取期间可能出现新草稿或切换文档。旧请求晚到时，需要区分它所属的文档、实际保存的内容，以及当前可撤销的编辑。
- 延迟授权后重新读取相关来源，提交前再次校验文档身份。文件替换、粘贴和恢复经同步历史事务执行，失败时按快照回滚。成功的粘贴和恢复可一次撤销，普通文件替换成功后清空旧历史。[草稿授权入口](../../src/app/document/authorizedDocumentOperation.ts)、[画布历史](../../src/features/canvas/hooks/useUndoRedo.ts)、[历史事务](../../src/common/utils/history.ts)
- 让各入口独立写 store，容易在失败后留下半笔编辑。用一个标记同时表示草稿、已保存内容和恢复进度，也会把异步写入后的新编辑误判为已保存。文档会话依实际写入快照更新保存基准，普通加载成功后建立新身份。[文档会话](../../src/app/document/useDocumentSession.ts)、[应用文件入口](../../src/app/document/useDocumentFacade.ts)
- 恢复写入按会话去抖，并在数据库事务内检查写入次序，保留该会话的最新快照。恢复前先备份当前内容，再通过可撤销的整体编辑应用，保留恢复前的手动保存基准。自动快照的等待窗口和本机存储失败仍会影响可恢复内容。[恢复写入器](../../src/app/document/recoveryWriter.ts)、[恢复存储](../../src/features/file-io/documentRecovery.ts)
- App 接入同一文档会话、草稿授权与历史。授权集成测试覆盖迟到请求、回滚及备份失败。App 测试覆盖导入和历史重置，Chromium 用例覆盖打开命名文档、导入后的历史重置及方案撤销重做。[App 入口](../../src/App.tsx)、[授权集成测试](../../src/app/document/authorizedDocumentOperation.integration.test.tsx)、[App 测试](../../src/app/App.test.tsx)、[Chromium 用例](../../tests/e2e/workspace.spec.ts)
