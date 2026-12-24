# AGENTS.md

本文件面向参与本仓库开发/维护的 AI 编码代理与协作者，约定项目关键事实、代码边界与工作流程。更详细的知识库见 `doc/`。

## 项目是什么

- **基金做 T 助手**：长周期持有场外基金，通过择时做 T 稀释持仓成本，并把申购费、每日持有费、赎回费完整摊开。
- 全栈 TypeScript + Vue 3 + Vite，**没有后端服务**。行情/费率由应用直接抓取天天基金、新浪财经，所有数据保存在本机（浏览器 localStorage / Tauri 文件 / Capacitor Preferences）。
- 一份代码三种形态：网页（Vite 开发服务器）、Windows 桌面（Tauri v2）、安卓 App（Capacitor 8）。

## 常用命令

```bash
npm install
npm run dev             # 网页开发服务器 127.0.0.1:5180
npm test                # 单元测试 + 渲染测试（vitest，不联网）
npm run test:coverage   # 带覆盖率
npm run smoke           # 冒烟测试（真实网络，末尾出现 SMOKE_OK 即通过）
npm run lint            # oxlint
npm run build           # vue-tsc -b && vite build

npm run desktop:dev     # Tauri 桌面开发
npm run desktop:build   # 打桌面包
npm run cap:sync        # 构建前端并同步到 android/
npm run cap:apk         # 出 debug apk
```

## 代码地图

- `src/pages/`：6 个页面（总览 / 持仓 / 基金详情 / 流水 / 成本 / 设置），路由在 `src/router.ts`。
- `src/components/`：布局与通用 UI；`ui/` 为通用基础组件，`bits/` 为页面级小组件；`TradeLedger.vue`、`TradeFormModal.vue`、`FundFormModal.vue` 为复用业务组件。
- `src/lib/calc.ts`：**唯一一份计算口径**（移动加权平均成本、FIFO 批次、赎回费分段、持仓与盈亏推导、成本曲线）。页面与服务层都调用它。
- `src/lib/services.ts`：服务层（账本 CRUD、行情/费率获取、导入导出、待确认流水结算）。
- `src/lib/ledger.ts`：账本读写与类型守卫（`ledger:funds` / 流水按基金分片 `ledger:trades:{code}` + 索引 / `ledger:settings`）。
- `src/lib/platform.ts`：平台适配层，对外只暴露 `getHttp()` / `getKv()`；原生插件用动态 import 按需加载。
- `src/lib/datasources/`：天天基金、新浪财经抓取与解析，统一“先缓存、再抓取、失败回退旧值”。
- `src/lib/store.ts`：Vue 侧的响应式状态封装。
- `src/lib/__tests__/` 与 `src/test/`：vitest 测试与夹具。
- `scripts/smoke.ts`：真实网络冒烟脚本。
- `android/`、`src-tauri/`：Capacitor / Tauri 壳工程。
- `doc/`：项目知识库（架构、计算口径、数据源、开发约定）。
- `data/`：被 `.gitignore` 忽略的本地数据/备份目录（如 `fund-t-backup-*.json`），不要提交。
- `.screenshots/`：本地截图目录，同样已被忽略，不要提交。

## 必须遵守的约束

1. **不引入后端**：新增能力只能走 `platform.ts` 的平台能力，不要在源码里直接使用 `window.localStorage` / `fetch` / Tauri / Capacitor API。
2. **计算口径集中**：涉及成本、盈亏、赎回费、持有天数、持有费的逻辑一律放在 `src/lib/calc.ts`，页面不得自行实现一套；成本按移动加权平均（摊薄成本），赎回费档位、持有天数、持有费按 FIFO 批次，不要混用两套口径。
3. **金额与收益恒等式**：`持仓盈亏 + 已实现盈亏 = 市值 + 净现金流 − 持有费`，改动计算后必须由 `src/lib/__tests__/calc.test.ts` 验证。
4. **测试不碰外网**：单元测试通过夹具替换数据源；需要联网的验证只放在 `npm run smoke`。
5. **数据源解析按真实页面结构做夹具**：上游改版时测试先红，不要用过于宽松的断言掩盖解析失败。
6. **导入校验不可放松**：缺 `amount` / `fee` / `feeRate` 等的流水必须被拒绝，避免整本账变 NaN。
7. **待确认流水不参与成本与批次推导**：净值未公布时份额/金额为空，待结算后再进入成本池与批次。
8. 手工添加的基金费率标记为 `manual`，任何自动流程不得覆盖。
9. 浏览器形态依赖 Vite 的 `/ext` 代理绕 CORS（见 `vite.config.ts`）；`dist/` 静态部署拉不到行情是已知限制，不是 bug。
10. 不新增注释/文档文件除非任务需要；保持与现有代码风格一致（Vue SFC + TypeScript，Tailwind 样式）。

## 验证清单

提交前按改动范围执行：

- 改计算/服务/账本/解析器：`npm test`（必要时 `npm run test:coverage`）
- 改 UI：`npm test` + `npm run build`，必要时 `npm run dev` 人工走查
- 改数据源抓取：`npm run smoke`
- 统一执行 `npm run lint`

## 知识库

- [doc/README.md](doc/README.md)：知识库索引
- [doc/architecture.md](doc/architecture.md)：架构与三种运行形态
- [doc/calculation.md](doc/calculation.md)：移动加权平均成本、FIFO 批次与盈亏口径、待确认流水
- [doc/datasources.md](doc/datasources.md)：数据源、缓存与降级
- [doc/development.md](doc/development.md)：开发、测试、打包与常见问题
