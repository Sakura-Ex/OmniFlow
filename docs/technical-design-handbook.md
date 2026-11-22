# OmniFlow 技术设计手册

本文规定系统分层、领域数据、编译与求解语义，以及文档和结果的生命周期。

接手具体修改时，可以先按任务找到[实现入口与对应测试](README.md#按修改任务找代码和测试)，再按下表查阅领域规则。

交互行为由[交互设计手册](interaction-design-handbook.md)定义；数学服务的字段、状态和执行限制由[求解器契约](solver-lp.md)定义；未实现能力及偏差记录在[实现差距](v2-code-gap-assessment.md)；测试命令和覆盖范围见[测试指南](testing.md)。工作区布局另有[实施方案](workspace-layout-implementation.md)。

“必须／不得”表示硬性约束，“应当／不应”表示通常遵循的要求，“可以”表示允许。规范与代码不一致时，必须判断是实现缺陷还是设计需要修订，并更新对应文档；规范要求本身不代表能力已经交付。

## 按修改任务查阅

| 页面 | 内容 |
|---|---|
| [系统分层与数据流](architecture/system-overview.md) | 理解稳态模型的适用范围，找到应用组合、领域状态和求解服务的责任方。 |
| [资源、单位与运行环境](architecture/resources-and-units.md) | 查阅资源身份、注册表、端口用途、概率和单位换算规则。 |
| [配方、机器与修饰器](architecture/recipes-and-modifiers.md) | 配置配方类型、数量缩放、修饰器执行顺序及动态端口。 |
| [网络建模与编译](architecture/network-compilation.md) | 判断端口如何组成网络，跟踪边界、约束和目标编译到 LP 的来源映射。 |
| [守恒约束与优化目标](architecture/optimization-model.md) | 查阅量纲统一后的守恒、交付、固定负荷、分流及分层目标。 |
| [结果投影与分析](architecture/results-and-diagnostics.md) | 追踪结果证据、安装建议、建设清单、瓶颈诊断、方案和扫描。 |
| [文档状态与事务](architecture/document-lifecycle.md) | 处理权威输入、草稿、撤销、复制及响应过期。 |
| [1.0.0 文档保存与重建](architecture/document-format.md) | 确定文件必须保存的字段、重建来源和兼容性边界。 |
| [配方包与本机库](architecture/recipe-library.md) | 维护配方包、导入校验、冲突处理、实例化和迁移。 |
| [性能、扩展与验证](architecture/performance-and-validation.md) | 安排各阶段的性能测量，按修改类型选择验证场景。 |
| [架构决策记录](architecture/design-decisions.md) | 查阅稳定身份、显式单位、编译分工、文档格式、修饰器与回滚的设计理由。 |

## 3.2 资源身份与命名

查阅[资源身份与命名](architecture/resources-and-units.md#32-资源身份与命名)中的资源键、显示名称和回退规则。
