# OmniFlow v2 实现状态与差距

当前计算路径在前端编译显式资源网络，向后端发送带版本的稀疏 LP。服务通过协议校验拒绝旧版图节点请求。

| 查询任务 | 内容 |
|---|---|
| [当前实现与限制](architecture/implementation-status.md) | 核对正式计算、文档和工作区当前覆盖的行为及仍待验证的限制。 |
| [实施风险与验收](architecture/implementation-risks.md) | 查看已登记的风险、已有验证和各功能的验收条件。 |
| [能力路线图](architecture/capability-roadmap.md) | 查看已批准的能力、交付顺序和待评估想法。 |
| [工作区入口状态](architecture/workspace-entry-points.md) | 按实际菜单与侧栏核对已接入能力和预留入口。 |

领域行为见[技术设计手册](technical-design-handbook.md)，数学协议见[求解器契约](solver-lp.md)，测试入口与已覆盖场景见[测试指南](testing.md)。
