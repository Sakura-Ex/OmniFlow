# 选择与更新共享夹具

| 要验证的行为 | 使用的夹具与命令 |
|---|---|
| 编译、诊断或跨语言求解协议 | 使用 `fixtures/compiler/`、`fixtures/diagnostics/` 和 `fixtures/lp/` 中的输入及求解响应。 |
| 独立转换器兼容 main 分支整数版本 2 | 使用 `fixtures/compat/main-v2-starter.json`。运行 `npm run test:compat`，验证转换、拒绝不支持的输入和真实 CLI 的防覆盖。应用套件另行检查文件、剪贴板和方案读取器拒绝整数版本 2–8。 |
| 画布保存、重开与编译 | 使用 `fixtures/canvas/` 和[文档夹具](../../fixtures/documents/README.md)。运行 `npm run test:source -- src/features/file-io/documentCorpus.test.ts`。[手动画布验证](../../tests/browser/README.md)也使用画布夹具。 |

每个受维护的 JSON 案例都要保留保存字段、归一化文档和字节稳定的再次导出。成功编译的案例核对 LP 指纹及变量、约束行、非零项、目标层数量。端点容量示例、缺少端点边界的全局端口几何示例和未连接的配方输入，在重开后保留各自原有的精确编译诊断。

更新夹具时，先确定预期行为，再同步评审夹具和期望变化。编译与诊断的请求生成器通过 Vite 加载 TypeScript：

```sh
node fixtures/compiler/generate.mjs
node fixtures/diagnostics/generate.mjs
```

Python 响应生成器使用已安装的后端。生成后检查实际差异，再运行受影响的前后端套件。
