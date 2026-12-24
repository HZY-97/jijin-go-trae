# 架构

## 总体结构

全栈 TypeScript + Vue 3，**没有后端服务**：行情与费率由应用直接抓自天天基金 / 新浪财经，账本数据保存在本机。同一份前端代码可运行在三种壳中。

```
src/
├── pages/          6 个页面：总览 / 持仓 / 基金详情 / 流水 / 成本 / 设置
├── components/     布局与通用 UI
│   ├── ui/         基础组件（Card / Button / Badge / StatTile …）
│   ├── bits/       页面级小组件
│   ├── TradeLedger.vue      流水区块（全局流水页与基金详情流水标签页共用）
│   ├── TradeFormModal.vue   记一笔 / 编辑流水弹窗
│   └── FundFormModal.vue    添加 / 编辑基金费率弹窗
├── lib/
│   ├── calc.ts      全部计算逻辑（移动加权平均成本、FIFO 批次、持仓推导、汇总、成本曲线）
│   ├── services.ts  服务层（账本 CRUD、行情、费率、导入导出、待确认结算）
│   ├── ledger.ts    账本模型与 KV 读写、类型守卫
│   ├── platform.ts  平台适配层：HTTP 传输 + KV 存储，按环境自动切换
│   ├── store.ts     Vue 响应式状态封装
│   ├── format.ts    金额 / 百分比 / 份额等格式化
│   ├── theme.ts     图表与主题配置
│   └── datasources/ 天天基金 / 新浪财经抓取与解析，带缓存
├── lib/__tests__/   单元测试（vitest）
├── test/            渲染冒烟测试与夹具
├── router.ts        路由定义
└── data/mockSeries.ts 演示用序列数据
```

壳工程：`src-tauri/`（Tauri v2 桌面壳）、`android/`（Capacitor 8 安卓工程）。冒烟脚本：`scripts/smoke.ts`。

## 三种运行形态

| 形态 | 壳 | 第三方请求 | 数据存储 |
|------|----|------------|----------|
| 网页（开发 / 浏览器） | Vite 开发服务器 | 经 Vite `/ext` 代理绕 CORS | 浏览器 IndexedDB（旧 localStorage 数据首次访问自动迁移） |
| Windows 桌面 exe | Tauri v2 | `plugin-http` 原生请求，无 CORS | 应用数据目录下每键一个 JSON 文件（写入前留 `.bak`） |
| 安卓 App | Capacitor 8 | `CapacitorHttp` 原生请求，无 CORS | 应用私有存储 `Preferences` |

上层代码不感知具体平台，只依赖 `platform.ts` 暴露的 `getHttp()` / `getKv()`。

## 平台适配层

- 环境识别：`globalThis.__TAURI_INTERNALS__` → 桌面；`Capacitor.isNativePlatform()` → 安卓；否则浏览器。
- 原生插件通过动态 `import()` 按需加载，网页包不会打入 Tauri / Capacitor 代码。
- `detectPlatform()` 可单独测试，相关测试在 `src/lib/__tests__/platform*.test.ts`。

## 状态与数据流

1. 页面通过 `src/lib/store.ts` 获取响应式组合数据、基金详情与操作入口。
2. `store` 调用 `services.ts`；`services` 调用 `calc.ts` 计算、`datasources` 取数、`ledger.ts` 读写。
3. `ledger.ts` 通过 `platform.getKv()` 持久化：

| KV 键 | 内容 |
|-------|------|
| `ledger:funds` | 基金档案与费率档案 |
| `ledger:trades:index` | 流水分片索引：有哪些基金有流水 |
| `ledger:trades:{code}` | 该基金的交易流水（按基金分片，记一笔只读写这一片） |
| `ledger:trades` | 旧版本的整块流水，首次访问时自动拆片并清空 |
| `ledger:settings` | 应用设置（刷新间隔、提醒开关等） |
| `cache:*` | 行情与费率缓存，可安全删除并自动重建 |

## 模块职责边界

- **计算逻辑只有一份**：`calc.ts`。服务层和页面都调用它，不存在前后端两套实现对拍的问题。
- **服务层是原后端 API 的等价物**：页面不直接触碰数据源或账本读写细节。
- **数据源与解析隔离在 `datasources/`**：统一缓存与降级语义，便于上游改版时只改解析层并补夹具测试。

## 备份与迁移

界面「设置 → 数据管理」提供导出 / 导入 / 清空，导出为标准 JSON。跨平台迁移统一走导出/导入，不要手工拷贝各平台的物理存储文件。
