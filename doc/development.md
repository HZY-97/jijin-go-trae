# 开发、测试与打包

## 环境要求

| 目标 | 需要 |
|------|------|
| 开发 / 网页 | Node.js ≥ 20 |
| Windows exe（Tauri） | Rust（MSVC 工具链）+ Visual Studio Build Tools（含「使用 C++ 的桌面开发」）；运行机器需 WebView2 |
| 安卓 apk（Capacitor） | JDK 21 + Android Studio（SDK Manager 安装 API 36） |

## 快速开始

```bash
npm install
npm run dev      # http://127.0.0.1:5180
```

应用不预置模拟数据，从空白账本开始：到「持仓 → 添加基金」填代码并「自动获取费率」，再到「流水 → 记一笔」录入交易。开发服务器默认监听 `127.0.0.1`；局域网访问用 `npm run dev -- --host 0.0.0.0`。网页形态无鉴权，不要暴露公网。

## 命令一览

```bash
npm run dev             # 网页开发服务器 (127.0.0.1:5180)
npm test                # vitest 单元 + 渲染测试（不联网）
npm run test:watch      # 监听模式
npm run test:coverage   # 覆盖率报告（coverage/）
npm run smoke           # 冒烟测试（真实网络，末尾输出 SMOKE_OK 即通过）
npm run lint            # oxlint
npm run build           # vue-tsc -b && vite build

npm run desktop:dev     # Tauri 桌面开发
npm run desktop:build   # 打桌面包 → src-tauri/target/release/bundle/
npm run cap:sync        # 构建并同步到 android/
npm run cap:android     # Android Studio 打开工程
npm run cap:apk         # 直接出 debug apk → android/app/build/outputs/apk/debug/
```

## 测试分层

| 层 | 命令 | 覆盖 | 联网 |
|----|------|------|------|
| 单元测试 | `npm test` | `src/lib/**`、`src/data/**` 纯逻辑：FIFO、赎回费分段、持仓推导、缓存语义、解析器、类型守卫 | 否 |
| 渲染测试 | `npm test` | jsdom 挂载整个应用，验证 6 个页面渲染与记一笔 FIFO 分段明细 | 否 |
| 冒烟测试 | `npm run smoke` | 真实抓费率、拉净值、读写账本、导入导出 | 是 |

测试文件在 `src/lib/__tests__/` 与 `src/test/`，夹具在 `src/test/fixtures.ts`。当前 `src/lib` + `src/data` 覆盖率约 97.4% 语句 / 98.1% 函数。

易回归点（已有测试保护）：

- FIFO 批次：持有天数顺延、跨批次赎回费分段、加权平均费率、赎回后停止计提持有费
- 恒等式：`持仓盈亏 + 已实现盈亏 = 市值 + 净现金流 − 持有费`
- 缓存语义：命中 / 过期 / `force` / 失败回落 / 无缓存返回 `null`
- 导入守卫：缺 `amount` / `fee` / `feeRate` 的流水必须被拒绝
- 解析器：夹具按真实页面结构，上游改版时测试先红

## 打包要点

### Windows 桌面

`productName` 为 `JijinHelper`，exe 名 `JijinHelper.exe`，窗口标题「基金做T助手」。首次编译需下载 Rust 依赖。

### 安卓

改了前端代码必须先 `npm run cap:sync`，否则 apk 仍是旧页面。正式签名包在 Android Studio `Build → Generate Signed Bundle / APK` 生成。

## 常见问题

- **「部分数据源降级」/「本地数据加载失败」**：行情源限流或超时，应用回退缓存；点「重试」强制刷新，浏览器模式确认 Vite 开发服务器在跑。
- **`dist/` 静态部署拉不到行情**：CORS 依赖 Vite `/ext` 代理，网页形态仅开发服务器可用；外部分发请打桌面或安卓包。
- **净值日期停在昨天**：场外基金每个交易日晚间公布净值，属正常。
- **赎回费档位不对**：按 FIFO 分段计算，一笔跨多批次时存加权平均费率；档位抓错可在「添加基金」手工调整。
- **成本价与券商 App 不一致**：成本按移动加权平均核算，与券商摊薄成本口径一致；剩余差异通常来自持有费（本应用不把持有费摊进成本价）。
- **清空数据**：「设置 → 数据管理 → 清空所有数据」，之后为干净空账本。
- **安卓卸载后数据丢失**：数据在应用私有存储，卸载即清，请定期导出备份。
- **`desktop:build` 报找不到 cargo / link.exe**：Rust MSVC 或 VS Build Tools 未装好。
- **`cap:apk` 报 JDK 版本不对**：需要 JDK 21，可在 Android Studio 的 Gradle JDK 设置中确认。
- **端口占用**：`lsof -i :5180`。
