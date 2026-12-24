# 基金做 T 助手 · 项目知识库

本目录沉淀项目的架构、口径与开发约定，供开发者与 AI 编码代理快速上手。新人请先读根目录 `README.md`（面向使用的完整说明），再按需查阅下列文档。

## 文档索引

| 文档 | 内容 |
|------|------|
| [architecture.md](architecture.md) | 全栈结构、三种运行形态、平台适配层、模块职责边界 |
| [calculation.md](calculation.md) | 移动加权平均成本、FIFO 批次、成本与盈亏公式、赎回费分段、持有费、待确认流水 |
| [datasources.md](datasources.md) | 天天基金 / 新浪财经接口、缓存有效期、降级策略、CORS 处理 |
| [development.md](development.md) | 开发环境、常用命令、测试分层、打包流程、常见问题 |

## 一页速览

- **产品目标**：长周期持有场外基金，择时做 T 稀释成本，完整呈现申购费 / 每日持有费 / 赎回费。
- **技术栈**：TypeScript + Vue 3 + Vite + Tailwind CSS 4 + ECharts；无后端、无数据库，数据全部存本机。
- **三端同源**：网页（localStorage）、Windows 桌面 Tauri v2（JSON 文件）、安卓 Capacitor 8（Preferences）。
- **核心计算**：`src/lib/calc.ts` — 成本按移动加权平均；卖出按 FIFO 批次分段计赎回费；持有费按存活区间计提。
- **核心服务**：`src/lib/services.ts` — 账本 CRUD、行情与费率获取、导入导出、待确认流水自动结算。
- **数据边界**：`src/lib/platform.ts` — 上层只依赖 `getHttp()` / `getKv()`。

## 维护约定

1. 改动架构、口径或数据源时同步更新本目录对应文档，避免文档与实现漂移。
2. 知识库只记录稳定结论与规则，不记录临时排查过程、任务进度或环境私密信息。
3. `data/`、`.screenshots/` 为本地忽略目录，不要写进文档引用为仓库资产。
