# 客户端构建与验证

BongoStock 客户端使用 Tauri 2、Rust、Vue 3 和 TypeScript。Windows 使用 NSIS 安装器，macOS 使用包含应用的 DMG。请在目标平台构建并验证安装包。

版本号以 `package.json` 为准，`src-tauri/tauri.conf.json` 直接引用它。更新版本时同步修改 `src-tauri/Cargo.toml`、`Cargo.lock` 中的 `bongo-stock` 条目、README 和更新日志，再运行 `pnpm check:docs`。网关单独维护版本，客户端按接口能力接入。

## 从源码运行

准备 Git、Node.js 22 或更新版本、pnpm 和 Rust stable。

| 平台 | 本机依赖 |
| --- | --- |
| Windows x64 | WebView2 Runtime、Visual Studio Build Tools 的「使用 C++ 的桌面开发」工作负载、Windows SDK 与 MSVC Rust 工具链 |
| macOS | Xcode Command Line Tools（可用 `xcode-select --install` 安装） |

在仓库根目录安装依赖并启动客户端。

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

`pnpm dev` 用于单独运行 Vite 前端。全局输入、系统权限、托盘和窗口行为使用 `pnpm tauri dev` 验证。

macOS 全局输入使用「辅助功能」和「输入监控」权限。授权后完全退出再启动客户端。开发中反复重建时，可用以下命令生成具有固定 ad-hoc 签名身份的调试包。

```sh
CARGO_TARGET_DIR="$PWD/target" pnpm mac:build-debug
```

需要按优化后的性能测试时，运行 `pnpm build:preview`。预览前端输出到 `target/preview/frontend`，应用输出到 Cargo 构建目录下的 `preview/release/`。macOS 默认生成 `target/preview/release/bundle/macos/BongoStock.app`，不生成 DMG；Windows 输出本地可执行文件。

### 预览与正式版

调试构建与带 `preview` 特性的构建共用单独的网关配置 `market-preview`。首次使用时在「连接」填写测试网关与测试 token。测试 token 以明文存放在应用本地数据目录的 `preview/gateway-token`（macOS 文件权限 0600），不读取、迁移或清空正式版的系统凭据。清除测试 token 可在「连接」中操作。请勿分发预览构建或凭据文件。下文的标准发布命令不启用该特性，自动使用系统凭据库。

本机凭据分开保存，不等于服务端账号隔离。使用独立的测试账号可隔离数据；接到共享账号的 `/preview` 网关时，自选和 B 站操作会写入主账号，只有盯盘状态单独保存。预览地址需保留路径前缀，不要自行追加 `/v1`。涉及写入的测试请使用独立测试账号。

在 Windows 上测试高权限应用的键鼠输入时，可在「通用 → 权限设置」以管理员身份重新启动客户端。

## 检查

`pnpm typecheck` 使用 `vue-tsc` 同时检查 TypeScript 源码和 Vue 模板，不生成构建产物。

```sh
pnpm typecheck
pnpm exec tsx --test test/*.test.ts
pnpm check:docs
pnpm run build:vite
pnpm audit:release
cargo test --locked --workspace
```

### 目标平台验收

升级到 1.5.1 前先核对[网关能力](EXTERNAL_MARKET_API_V1.md#连接客户端)。从 1.4.1 覆盖安装时，使用原账号核对自选分组、星标、到价规则、盯盘历史和 B 站登录状态。共享账号预览的盯盘记录独立保存，不作为正式版的验收基准。

| 场景 | 预期结果 |
| --- | --- |
| 外观和输入 | 在普通文本框连续输入并回车，核对智能尾巴开关、计数和按键反馈。用测试字符进入系统可识别的密码框，确认闭眼、暂停键盘反馈和计数，退出后恢复。 |
| 皮肤与窗口 | 导入猫咪和键鼠配色，在工坊保存并应用；验证多屏拖动、找回、浮窗四角缩放、隐藏与恢复，计数框与浮窗配色互不覆盖。 |
| 自选与行情 | 在测试账号中核对分组排序、首个可见分组和跨组星标。检查分时和 5 日的参考价、日 K 及三种周期的量柱。沪深指数不显示均价线和悬停均价，个股和 ETF 在数据可用时保留。 |
| 资讯 | 确认网关支持 `newsFeed.security`。「资讯」只有要闻和快讯，验证要闻分类、代码搜索和重复报道展开。从行情详情进入个股资讯，检查切换证券不串数据、下滑加载更早的报道、短讯原地展开并保留标题、配图放大。正文不可用时可重试或打开原文，切换账号后不沿用前一账号的已读标记。 |
| 资讯阅读 | 在滚动过的列表中打开长文，每次应从标题开始。选一篇正文靠后才提到当前证券的报道，确认该段高亮但不自动跳转。返回时应保留列表位置和图表周期，重新打开同一篇仍从标题开始。 |
| 资讯翻页 | 在列表底部继续下滑，确认一次滑动只加载一页，阅读位置不跳动。资讯列表不足一屏且有下一页时也能下滑加载。3 秒内连续翻页应自动等候，不显示操作频繁。等待中向上滑或切换筛选会取消翻页；打开列表或从正文返回时不自行翻页。 |
| 个股分析 | 打开沪深 A 股的「近期走势」「基本面」，检查数据概览和依据。刷新、重开和查看依据不应请求生成。用模拟响应核对思考中切换页面、报告时间、过时提示及重新分析失败后保留完整报告。指数和 ETF 不显示分析标签。 |
| 盯盘 | 在「行情 → 盯盘」预览桌宠动作，检查结束后原皮肤恢复。另用测试行情核对盘中加星、同向异动和震荡分段、逐条跳转。使用老板键后，不打开浮窗也应继续刷新未读黄点。段内静默更新不应再次点亮已清除的黄点；到价与当日涨跌幅新档位仍单列。检查「仅记录」不触发桌宠提示。 |
| 视频 | 核对扫码状态、稍后再看的增删、分 P 续播、耳机断开保护和退出登录后的列表清理。播放和暂停时分别打开、关闭视频信息，确认状态不变；简介加载失败时仍能继续播放。 |
| 关于 | 切换中英文，核对版本号、MIT 文本、两个 KuroCat 项目的链接、BongoCat 链接和第三方声明。 |

正式打包时，Tauri 调用 `pnpm build` 生成前端和图标，不执行 `build:preview`。只分发本次正式构建生成的安装包，不要用版本号判断构建类型。用正式包验证系统凭据库读写、重启后恢复连接，以及预览配置未被改写。

## 构建安装包

**Windows x64**

```powershell
pnpm tauri build --bundles nsis
```

安装器位于 Cargo 构建目录下的 `release/bundle/nsis/`。

**macOS**

```sh
pnpm tauri build --bundles dmg
```

DMG 界面依赖 macOS 工具，产物位于 Cargo 构建目录下的 `release/bundle/dmg/`。默认构建本机架构。挂载最终 DMG，确认同时包含 `BongoStock.app` 和 `Applications` 链接，并实际拖入「应用程序」验证启动。

分发前确认目标架构、签名与可安装性。macOS 签名与公证需要配置 Apple Developer ID，Windows 对外分发时可配置 Authenticode 签名。

连接客户端见[网关连接与接口](EXTERNAL_MARKET_API_V1.md)。迁移个人数据见[设备迁移](DEVICE_TRANSFER_CHECKLIST.md)。
