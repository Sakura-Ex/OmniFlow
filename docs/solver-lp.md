# 稀疏 LP 契约与执行服务

`backend/solver/` 求解标准连续线性规划（LP）。`/api/calculate` 与 `/api/debug` 通过有界运行池调用该模块。前端负责将节点、配方和资源编译为数学模型，领域语义见[技术设计手册](technical-design-handbook.md)，实现限制见[实现差距](v2-code-gap-assessment.md)。

## 调用和契约

```python
from backend.solver import LPRequest, SolverLimits, solve_lp

request = LPRequest.model_validate(payload)
response = solve_lp(request, limits=SolverLimits(max_variables=10_000))
wire_data = response.model_dump(mode="json")
```

也可以将字典直接传给 `solve_lp`，由入口统一校验。上例中的 `LPRequest.model_validate` 会在结构有误时抛出 Pydantic `ValidationError`。即使传入 Pydantic 对象，`solve_lp` 也会再次校验其数据，结构、语义或资源限额错误以 `invalid_model` 返回。

- Python 线格式与求解入口见 [schema.py](../backend/solver/schema.py) 和 [service.py](../backend/solver/service.py)。
- HTTP 路由、接收字节限制和运行池分别见 [main.py](../backend/main.py)、[http_policy.py](../backend/http_policy.py) 和 [runtime.py](../backend/solver/runtime.py)。
- 前端类型与 Zod 校验、HTTP 传输和控制旧响应的会话见 [lp.ts](../src/common/types/lp.ts)、[calculationTransport.ts](../src/features/calculation/calculationTransport.ts) 和 [calculationSession.ts](../src/features/calculation/calculationSession.ts)。
- 共享数学模型：[`fixtures/lp/models.json`](../fixtures/lp/models.json)，由 pytest 真实求解、由 Vitest 校验契约。
- 六状态响应：[`fixtures/lp/responses.json`](../fixtures/lp/responses.json)。真实模型使用 SciPy，T21 超时和执行异常使用确定性替身，计时归零。运行 `python -m fixtures.lp.generate_responses` 可刷新。

线格式版本遵循 `omniflow.<domain>.<artifact>.v<major>`，当前 LP 接口接受 `omniflow.solver.lp.v2`。旧文档中的 `omniflow.lp.v1` 和 `v2` 需要更新版本字段并满足当前 schema。

每次请求显式携带 `request_id`、`document_revision` 和 `compiler_fingerprint`。HTTP 接纳阶段先校验身份，规模超限、重复 ID 和队列已满的响应会回传已解析的身份。接纳身份或完整请求结构校验失败时，这三个身份字段为 `null`。前端校验响应结构，核对请求 ID、修订号、编译指纹和变量身份。编辑或新请求使原计算失效时，`CalculationSession` 丢弃随后到达的旧响应。

变量必须提供 `lower`、`upper`，无界端为 JSON `null`；支持负下界、自由变量和小数。没有隐含巨大上界。等式为 `A_eq x = rhs`，不等式为 `A_ub x <= rhs`，稀疏索引从 0 开始。

调用方决定各变量和行的单位。变量值与边界沿用变量单位，同一行的系数乘以变量值后应与该行 `rhs` 的单位相同。原始行的活动量和残差沿用该行单位，目标锁的活动量和残差采用归一化目标单位。

变量 ID、跨等式及不等式的行 ID、目标 ID 分别唯一。不同身份类别可重名，残差 `kind` 区分原始行和目标锁。重复矩阵坐标及目标列**相加**，Python 使用 `math.fsum`，只移除合并后严格为零的系数。零系数等式的 rhs 非零、或零系数不等式 rhs 为负，直接返回带 row_id 的 `infeasible`，微小矛盾也不会被删掉。

数值必须有限，索引和修订号须为 JavaScript 安全整数。数值字段拒绝字符串、布尔值、NaN 和 Infinity。协议也会拒绝未知字段和未知版本。重复项合并溢出返回 `invalid_model`，目标归一化溢出或把非零系数舍入为零时返回 `solver_error`，诊断为 `unsupported_numerical_range`。可表示的次正规输入值原样保留。前端批量求和使用补偿求和（FastTwoSum）并在末尾执行一次 ties-to-even，后端重复项合并使用 `math.fsum`。

## 分层目标

每个 `objectives` 元素代表**一个已聚合目标层**。`priority` 为显式非负整数，越小越优先，输入数组顺序不决定优先级。重复优先级被拒绝；调用方必须先决定同级语义，归一化加权生成一层，或增加固定配比变量和约束。

每层统一最小化，最大化由负系数表达：

```text
g(x) = Σ coefficients[col] × x[col] / normalization_scale
g(x) <= z + abs_tolerance + rel_tolerance × |z|
```

第二行在该层获得已验证最优值 z 后作为稀疏锁加入。`normalization_scale` 必须有限且为正。`abs_tolerance` 使用归一化目标单位，`rel_tolerance` 是无量纲的比例，两项都须显式提供且非负。原始系数和 `normalization_scale` 同乘一个正数时，归一化目标及目标锁在精确算术下等价。结果记录原始 `value`、`normalized_value`、归一化比例、两项容差、`lock_upper`、每层最优性和残差。

无目标时执行一次零目标可行性阶段，`objective_id=null`，`model_stats.objective_layers=0`。无变量的常数模型通过同一残差校验器处理，不调用不支持零变量的 SciPy。

## 可行性与状态

每个候选解须通过维度、有限性、全部等式、不等式、变量边界和先前所有目标锁的回代。每个接受阶段携带当时完整 feasibility；最终解再次验证全部锁。

[numerics.py](../backend/solver/numerics.py) 为 HiGHS 单独缩放系数。每个非空约束行（含目标锁）及其右端项除以该行最大系数绝对值，当前目标系数除以它们的最大绝对值。原始行残差和目标证据仍按协议单位计算。条件化后的非零行系数绝对值须大于 `1e-9`，右端项及有限变量边界的绝对值须小于 `1e20`。非零右端项缩放后仍须非零。阶段内数值范围检查失败返回 `solver_error`，并携带 `unsupported_numerical_range` 诊断。

原始模型回代使用绝对容差 `1e-7` 和相对容差 `1e-9`。行阈值为 `absTol + relTol × max(|rhs|, |activity|)`，其中 `activity = Σ a_i x_i`。变量的每个有限边界 `b` 给出一个阈值 `absTol + relTol × max(|x|, |b|)`，上下界同时存在时取较小值。没有有限边界时按 `|x|` 计算阈值，越界量为零。响应分别记录行残差、边界余量、阈值和是否通过。每层目标锁允许的退让由该层的目标容差单独决定。

| 状态 | 含义 | solution |
|---|---|---|
| success | 全部层证明最优且回代通过 | 已验证解 |
| infeasible | 原始硬约束不可行 | null |
| unbounded | 当前层没有有限最优值，停止后续层 | null |
| limit_reached | 总预算耗尽或优化器达到限制 | 可选的已验证解 |
| invalid_model | 请求或服务器限制校验失败 | null |
| solver_error | 数值范围不受支持，或执行、残差、最优性证据校验失败 | null |

顶层 `success` 仅在全部层 `proven_optimal=true` 且回代通过时返回；单层最优状态使用 `optimal`。

当优化器返回全零候选解时，求解器可用显式变量边界证明该层最优。四组边际向量仍须通过长度和有限性校验。全零解须精确满足各行、先前目标锁和变量边界；正目标系数对应的变量下界须为 0，负系数对应的变量上界须为 0。这样每项成本的下界均为 0，全零解达到总成本下界。其余候选解使用边际值和保守的目标差距检验。驻点条件的非零残差需要对应方向的有限端点，可取自显式变量边界，也可由条件化约束推导。差距的绝对容差为 `1e-7`，按 HiGHS 使用的条件化目标单位计。

后层若报不可行，但先前已经有满足全部当前锁的验证方案，则返回 solver_error/objective_lock_infeasible，不能声称原始模型不可行。任何层无界都会停止，不加隐含上界。

超时阶段的候选值须通过全部原始约束及先前锁；无有效新解时保留先前解，返回前再次验证。未完成层 proven_optimal=false 或尚未执行，不能展示为全部最优。Pydantic 和 Zod 响应校验都拒绝非有限响应、错误状态附带解、成功阶段缺失、矛盾最优标记、错位变量证据或伪造汇总 passed。

## 预算与资源

默认上限为 50,000 变量、100,000 总行、1,000,000 个提交矩阵及目标项、32 层、60,000 ms。重复项也计入提交规模。服务器 SolverLimits 可进一步降低限额，请求无权改写；Pydantic 还有固定 wire 上限。SolverLimits 的 max_threads 默认为 1，并显式传给 HiGHS 的 threads 选项；SciPy 提示该选项将原样转发，不仅依赖环境变量。

直接调用 `solve_lp` 时，计时从模型解析前开始，覆盖校验、稀疏构造、全部层和回代，`queue_ms` 为 0。每次 HiGHS 使用剩余秒数，`solve_ms` 累加优化器耗时。HTTP 总预算从开始接收请求体时计起。对已派发请求，`queue_ms` 记录请求开始到派发，含接收、解析和入队检查。专用工作线程随后完成完整 LP 校验，并将剩余预算交给求解核心。`total_ms` 记录请求开始到结果完成或等待超时，终点在响应序列化之前。

COO 直接转 CSR，目标锁通过稀疏 vstack 添加，无稠密矩阵中间态。SciPy 必需的一维目标向量及右端向量为稠密向量，长度随变量或行数线性增长。

数学核心 `solve_lp` 同步执行。HTTP 运行池默认有 2 个专用工作线程和 8 个排队名额，每次求解使用 1 个 HiGHS 原生线程。队列满返回 HTTP 503 和 `queue_full`，重复活动 `request_id` 返回 HTTP 409 和 `duplicate_request_id`。客户端使用 `DELETE /api/calculate?request_id=<URL 编码后的 ID>` 取消任务。成功移除排队任务时，DELETE 返回 `{"cancelled":true}`，对应 POST 返回 `limit_reached` 和 `queued_request_cancelled`。已派发或不存在的任务返回 `{"cancelled":false}`。旧的 `DELETE /api/calculate/{request_id}` 路径仍兼容单段 ID。

HTTP 等待超时可先返回 `limit_reached`，已派发任务在工作线程实际结束时才释放槽位。HiGHS 使用剩余预算，Python 通过各阶段的时间检查停止后续工作。`/api/health` 用于检查事件循环是否响应。

## 验证

在项目根目录运行以下命令，环境配置见[测试指南](testing.md)。

```powershell
.venv/Scripts/python.exe -m pytest backend/tests/test_sparse_solver.py backend/tests/test_solver_numerics.py backend/tests/test_calculate_api.py backend/tests/test_solver_runtime.py backend/tests/test_cancel_http.py backend/tests/test_http_policy.py -q
npm run test:source -- src/common/types/lp.test.ts src/features/calculation/calculationTransport.test.ts
```

pytest 验证真实求解、解证据、HTTP 契约、取消和预算。Vitest 使用 [共享 LP 数据](../fixtures/lp/) 校验线格式，并检查前端请求与取消行为。

## HTTP 与领域调用边界

- 前后端使用 `omniflow.solver.lp.v2`。`{nodes, edges}` 不是合法 LP 请求。文件格式、插件 API 和 LP 线格式独立校验版本，不能互换。
- 两条 POST 路由使用同一 `LPResponse` 结构。求解结果通常为 HTTP 200，`invalid_model` 为 422，`solver_error` 为 500。接收请求体超过服务端字节上限时返回 HTTP 413，诊断为 `request_body_too_large`。HTTP 413、503 和 409 沿用 `LPResponse`。JSON 解析错误返回诊断，不回显输入内容。
- `/api/debug` 当前执行同一次求解并返回阶段/残差证据，不是独立矩阵构建器，也不是无求解成本的 inspect 接口。
- 同级目标聚合、领域诊断、来源映射、安装与 BOM、启动检查由前端领域模块负责，遵守[技术设计手册](technical-design-handbook.md)。后端不解释端口或资源身份。
