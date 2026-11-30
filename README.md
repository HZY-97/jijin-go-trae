# 基金做 T 助手

长周期持有场外基金，通过择时做 T 稀释持仓成本，并把**买入费、每日持有费、卖出费**这些隐性成本完整摊开。

全栈 TypeScript，**没有后端服务**：行情与费率由应用直接抓自天天基金 / 新浪财经，数据全部存在本机。
同一份代码可以跑成网页、Windows 桌面程序（exe）、安卓 App（apk），手机上装好后离线可用（仅行情需要联网）。

```
frontend/
├── src/
│   ├── pages/          6 个页面（总览 / 持仓 / 流水 / 成本 / 设置 / 基金详情）
│   ├── components/     布局与通用 UI
│   ├── lib/
│   │   ├── calc.ts     全部计算逻辑：配对做 T、推导持仓、汇总、成本曲线
│   │   ├── services.ts 服务层（原后端 API 的等价物：账本 CRUD、行情、费率、导入导出）
│   │   ├── ledger.ts   账本：基金档案 / 流水 / 设置，读写 KV 存储
│   │   ├── platform.ts 平台适配层：HTTP 传输 + KV 存储，按运行环境自动切换
│   │   └── datasources/ 天天基金 / 新浪财经抓取与解析，带磁盘缓存
│   └── data/seed.ts    首次启动播种的演示数据
├── scripts/smoke.ts    冒烟测试（解析器、账本、真实网络抓取）
├── vite.config.ts      开发服务器 + 浏览器环境用的第三方接口代理（/ext）
├── capacitor.config.ts 安卓壳配置
├── android/            Capacitor 生成的安卓工程
└── src-tauri/          Tauri 桌面壳（Rust）配置与权限
```

---

## 三种运行形态

| 形态 | 壳 | 第三方请求怎么发 | 数据存哪 |
|------|----|------------------|----------|
| 网页（开发 / 浏览器） | Vite 开发服务器 | 经 Vite 的 `/ext` 代理绕过 CORS | 浏览器 `localStorage` |
| Windows 桌面 exe | Tauri v2 | `plugin-http` 原生发请求，无 CORS | 应用数据目录下的 JSON 文件（`%APPDATA%/com.huizeyu.jijinhelper/`） |
| 安卓 App | Capacitor | `CapacitorHttp` 原生发请求，无 CORS | 应用私有存储 `Preferences`（卸载即清除） |

上层代码只依赖 `platform.ts` 暴露的 `getHttp()` / `getKv()` 两个接口，不感知具体平台。

---

## 环境要求

只是改代码 / 在浏览器里跑，只需要 Node.js。打桌面包和安卓包才需要额外工具链：

| 目标 | 需要 |
|------|------|
| 开发 / 网页 | Node.js ≥ 20 |
| Windows exe（Tauri） | [Rust（MSVC 工具链）](https://www.rust-lang.org/tools/install) + Visual Studio Build Tools（含"使用 C++ 的桌面开发"）；运行机器需要 WebView2（Win10/11 一般自带，安装包会自动装） |
| 安卓 apk（Capacitor） | JDK 21 + [Android Studio](https://developer.android.com/studio)（提供 SDK；在 SDK Manager 里装 API 36） |

---

## 快速开始（开发模式）

```bash
cd frontend
npm install
npm run dev
```

打开 <http://127.0.0.1:5180>。首次启动会自动播种 6 只基金 + 20 笔演示流水，并**从天天基金抓取真实费率**替换演示值（需要联网；没网就用演示费率）。

开发服务器默认只监听 `127.0.0.1`。想在手机浏览器上通过局域网访问：
`npm run dev -- --host 0.0.0.0`，然后手机打开 `http://<电脑IP>:5180`。网页形态没有鉴权，不要暴露到公网。

改完代码跑一遍冒烟测试（覆盖解析器、账本读写、真实网络抓取、导入导出）：

```bash
npm run smoke        # 末尾打印 SMOKE_OK 即通过
npm run lint
npm run build
```

---

## 打包

### Windows 桌面程序（exe / msi）

```bash
cd frontend
npm run desktop:dev      # 开发模式启动桌面窗口（热更新）
npm run desktop:build    # 产物在 src-tauri/target/release/bundle/{nsis,msi}/
```

首次编译会下载 Rust 依赖，比较慢。`productName` 是 `JijinHelper`，所以 exe 叫 `JijinHelper.exe`，窗口标题是「基金做T助手」。

### 安卓 App（apk）

```bash
cd frontend
npm run cap:sync         # 构建前端 + 同步到 android/ 工程
npm run cap:android      # 用 Android Studio 打开工程，点 Run 即可安装到手机
# 或者不开 IDE，直接出 debug apk：
npm run cap:apk          # 产物在 android/app/build/outputs/apk/debug/
```

改了前端代码必须先 `npm run cap:sync`，否则 apk 里还是旧页面。发布正式签名包请在 Android Studio 里 `Build → Generate Signed Bundle / APK`。

---

## 数据存放位置

| 内容 | 说明 |
|------|------|
| `ledger:funds` | 基金档案与费率档案 |
| `ledger:trades` | 交易流水 |
| `ledger:settings` | 应用设置（配对窗口、刷新间隔等） |
| `cache:*` | 行情与费率缓存，可安全删除，会自动重建 |

物理位置取决于运行形态：浏览器在 `localStorage`（键前缀 `jijin:`，清浏览器数据会丢）；桌面在应用数据目录下每个 key 一个 JSON 文件（`funds.json`、`trades.json`、`settings.json`……写入前留 `.bak`）；安卓在应用私有存储。「设置 → 数据管理」会显示当前平台的实际存储位置。

### 备份与迁移

界面里「设置 → 数据管理」有导出 / 导入 / 清空三个按钮，导出的是标准 JSON，网页 ↔ 桌面 ↔ 手机之间迁移直接用这个，不要手工拷文件（各平台存储方式不同）。

---

## 工作原理

- **计算逻辑只有一份**：`src/lib/calc.ts`。服务层和页面都调它，不存在前后端两套实现需要对拍的问题。

- **平台适配层** `src/lib/platform.ts`：按 `globalThis.__TAURI_INTERNALS__` / `Capacitor.isNativePlatform()` / `typeof window` 识别运行环境，原生插件通过动态 `import()` 按需加载（网页包里不会打进 Tauri / Capacitor 的代码）。

- **数据源与缓存**（`src/lib/datasources/`）
  - 基金基本信息、最新净值 → 天天基金 `fundmobapi.eastmoney.com`
  - 费率档案 → 解析 `fundf10.eastmoney.com/jjfl_{code}.html`（用 `DOMParser`，Node 下用 linkedom 替代）
  - 历史净值 → `fund.eastmoney.com/pingzhongdata/{code}.js`
  - 大盘指数 → 新浪财经 `hq.sinajs.cn`（GBK）

  全部走"先读缓存 → 再抓网络 → 失败就用旧值"的策略，并带有效期：指数 60 秒、最新净值 10 分钟、历史净值 6 小时、费率 7 天。抓取失败时页面顶部会出现「部分数据源降级」提示条，点重试会强制刷新。

- **浏览器开发时的 CORS**：天天基金 / 新浪不允许跨域，所以 `webHttp` 把请求发给 Vite 的 `/ext?url=...` 中间件（`vite.config.ts` 里的 `extProxy()`），由开发服务器代为请求。桌面 / 安卓走原生 HTTP，不经过这里。

- **演示费率的替换规则**：只有 `feeSource === 'seed'` 的记录会在联网时被真实费率替换；你在界面上手改过的会标记为 `manual`，不会被覆盖。

---

## 常见问题

**页面顶部显示「部分数据源降级」或「本地数据加载失败」**
行情源偶尔会限流或超时，应用会自动回退缓存（净值 / 费率可能不是最新值）。点条上的「重试」强制刷新；浏览器开发模式下还要确认 Vite 开发服务器在跑（网页形态的请求要经过 `/ext` 代理）。

**`npm run build` 出来的 dist/ 用静态服务器打开，行情拉不到**
浏览器形态只能在 `npm run dev` 下用。天天基金 / 新浪有 CORS 限制，网页的请求要靠 Vite 开发服务器的 `/ext` 代理转发，`dist/` 直接用 nginx / `vite preview` 打开没有这个代理。想在浏览器外用，请打桌面包（`npm run desktop:build`）或安卓包（`npm run cap:apk`），它们走原生 HTTP，没有这个问题。

**净值日期停在昨天**
场外基金每个交易日晚间公布净值，这是正常现象。盘中实时估值接口（`fundgz.1234567.com.cn`）已经下线，本应用展示的是最近一个已公布净值。

**赎回费档位算得不对**
当前是简化模型：按**最早买入日**计算持有天数，不是每笔买入单独计。需要精确到每笔，可在「添加基金」里手工调整费率档位。

**想清空演示数据重来**
「设置 → 数据管理 → 清空所有数据」，下次启动会自动重新播种。

**安卓 App 卸载后数据没了**
安卓形态数据在应用私有存储里，卸载即清除。请定期用「导出」备份。

**`npm run desktop:build` 报找不到 cargo / link.exe**
Rust（MSVC）或 Visual Studio Build Tools 没装好，见上面「环境要求」。

**`npm run cap:apk` 报 JDK 版本不对**
Capacitor 8 的安卓工程需要 JDK 21，`java -version` 确认一下；Android Studio 自带的 JDK 可以在 `File → Settings → Build Tools → Gradle → Gradle JDK` 里选。

**端口被占用**
```bash
lsof -i :5180     # 开发服务器
```

---

## 常用命令

```bash
cd frontend
npm run dev             # 网页开发服务器 (127.0.0.1:5180)
npm run smoke           # 冒烟测试
npm run lint            # oxlint
npm run build           # 构建到 dist/

npm run desktop:dev     # Tauri 桌面开发
npm run desktop:build   # 打桌面包 → src-tauri/target/release/bundle/

npm run cap:sync        # 构建并同步到 android/
npm run cap:android     # Android Studio 打开安卓工程
npm run cap:apk         # 直接出 debug apk
```
