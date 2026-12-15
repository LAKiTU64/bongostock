# 客户端构建与验证

BongoStock 客户端使用 Tauri 2、Rust、Vue 3 和 TypeScript。Windows 使用 NSIS 安装器，macOS 使用包含应用的 DMG。请在目标平台构建并验证安装包。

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

需要按优化后的性能测试时，运行 `pnpm build:preview`。macOS 输出 `target/release/bundle/macos/BongoStock.app`，不生成 DMG；Windows 输出本地可执行文件。

调试构建与带 `preview` 特性的构建共用单独的网关配置 `market-preview`。首次使用时在「连接」填写测试网关与测试 token。测试 token 以明文存放在应用本地数据目录的 `preview/gateway-token`（macOS 文件权限 0600），不读取、迁移或清空正式版的系统凭据。清除测试 token 可在「连接」中操作。请勿分发预览构建或凭据文件。下文的标准发布命令不启用该特性，自动使用系统凭据库。

在 Windows 上测试高权限应用的键鼠输入时，可在「通用 → 权限设置」以管理员身份重新启动客户端。

## 检查

```sh
pnpm exec tsc --noEmit
pnpm exec tsx --test test/*.test.ts
pnpm check:docs
pnpm run build:vite
pnpm audit:release
cargo test --locked --workspace
```

在目标系统用完整客户端检查授权和计数、皮肤导入与工坊应用、多屏拖动与找回、浮窗隐藏和恢复、桌宠与浮窗配色，以及网关连通后的视频播放和耳机断开保护。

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
