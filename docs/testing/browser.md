# 浏览器验收和性能测量

## 运行 Chromium 工作区旅程

安装[测试环境](../testing.md)中的 Node 和 Python 依赖后，在仓库根目录运行：

```powershell
npx playwright install chromium
npm run test:e2e
```

Linux 缺少浏览器系统依赖时使用 `npx playwright install --with-deps chromium`。使用仓库 `.venv` 之外的 Python 时设置 `PLAYWRIGHT_PYTHON`。套件将应用构建到 `artifacts/playwright/app`，启动本地预览服务和 FastAPI 后端，分别使用 `127.0.0.1:4183` 和 `127.0.0.1:7999`。每次运行前确保两个端口空闲。

每条旅程使用全新的无头 Chromium 上下文，覆盖起始产线自动计算、需求变化后的重算、命名保存／新建／打开、原生弹窗 Escape 与焦点恢复，以及 JSON 导入与情景撤销／重做。编辑后先核对结果已标记过期，原结果仍可见；显式重算后再核对新值。需求从 10 改为 5、再改为 0 个/min 时，建议安装量依次为 13、7、0 台。普通导入清除历史；情景应用可撤销，测试包含共享单位环境和导入文档不含 `min` 的场景。

旅程通过独立的 `tsconfig.e2e.json` 检查类型。失败记录在 `artifacts/playwright/test-results/`，用 `npx playwright show-trace <trace.zip>` 打开。原生系统文件窗口、下载、细节几何、辅助功能和其他浏览器仍按改动执行手动验收。

## 手动检查画布与几何

从[浏览器夹具指南](../../tests/browser/README.md)选择场景。按改动核对数量输入、设置草稿、撤销／重做、导入、真实剪贴板、过期结果、语言和主题、键盘焦点、宽窄窗口及原生确认。

- 对比三种显示模式的节点宽高、坐标与端口偏移。在起始产线及 41 节点压力夹具中检查 5 个修饰器、14 个资源、长中文和英文，切换、重算和打开详情均应保持连线与节点几何。资源组包含一条主行和最多一条辅助行。配方组 44px、端点组 48px、分流输入组 56px、分流输出组 44px；端点宽 440px。端点实际结果与 72×28px 输入共用 28px 主行，非法输入复用辅助行。
- 详情应能通过键盘查阅截断内容，Escape 恢复焦点。既有 Chrome 检查覆盖端点无效草稿、有效提交、撤销、分流编辑、Delete、点击端口连线、720px／480px 屏幕和显示模式保存重开。触控、完整键盘路径、屏幕阅读器与跨浏览器仍需按场景验证。
- 用浏览器夹具比较显示模式变化时的用时和节点数组写入，模式切换应保持尺寸。真实改动端口顺序、路由和分区时允许几何刷新。
- `geometry-report.test.ts` 检查几何报告与文档、完整节点／端口／边列表一致，`geometry-input.test.ts` 检查两类比较、原始文件哈希、诊断、过期结果和下载内容，`node-geometry-observation.test.ts` 用受控 DOM 矩形检查真实 ReactFlow 节点与锚点。像素、原生文件窗口和下载用真实浏览器确认。

## 比较求解耗时

将当前与基线数据保存在忽略目录 `artifacts/benchmarks/`。从仓库根目录运行：

```powershell
$datasets = @('chain:100', 'chain:1000', 'fan:100', 'fan:1000', 'ratio:100', 'ratio:1000')
.venv/Scripts/python.exe -m backend.benchmarks.run --repeats 20 --datasets @datasets --output artifacts/benchmarks/current/in-process.json
.venv/Scripts/python.exe -m backend.benchmarks.http_run --repeats 20 --concurrency 4 --datasets @datasets --output artifacts/benchmarks/current/http.json
node scripts/validation/benchmark-compare.mjs artifacts/benchmarks/baseline/in-process.json artifacts/benchmarks/current/in-process.json
node scripts/validation/benchmark-compare.mjs artifacts/benchmarks/baseline/http.json artifacts/benchmarks/current/http.json
```

两份报告需匹配运行模式、硬件、Python 与依赖版本、原生线程、数据集、每组样本与并发量。HTTP 测量自行启动临时端口后端，记录服务所有者、worker 数、队列容量及每次求解的原生线程。新旧报告须同时提供且匹配这组元数据，或同时省略。每个数据集的基线中位数须大于零。

比较器打印 `milliseconds.solve_ms.p50` 的前后值，中位数增加超过 30% 时向 stderr 输出警告。有效报告返回 0；无法读取、格式损坏或不可比较时返回 2，并停止比较。浏览器编译与渲染性能在浏览器夹具中单独测量。
