# Third-Party Notices

本文件说明 BongoStock 源码仓库和本地皮肤功能涉及的第三方项目与素材边界。公开仓库：<https://github.com/LAKiTU64/bongostock>。

## BongoCat

- Project: <https://github.com/ayangweb/BongoCat>
- Author: ayangweb
- License: MIT

BongoStock 的桌宠实现、模型目录兼容和交互方式参考了 BongoCat。BongoCat 的许可证文本及署名要求以其上游仓库为准。

## MMmmmoko / Awesome-BongoCat

- Model repository: <https://github.com/ayangweb/Awesome-BongoCat>
- Illustrated/model assets credited to: MMmmmoko

MMmmmoko 的模型由 BongoStock 旧版使用。旧模型的相关素材和发布许可依其作者附带说明。

## KuroCat Workshop

- Project: <https://github.com/chanke17/KuroCat-Workshop>
- Author: chanke17
- License: MIT。原文见 `public/vendor/kurocat/LICENSE`。
- Source revision: `254f18feccb049cc70c8613f31ac9c3411916b6c`

桌宠使用该版本的 `renderer.js`、`spec.js`、四款 `skins/*.kurocat` 内置猫咪和 `assets/special/` 渲染素材。同步上游时成组更新这些文件，并核对素材依赖。

## 行情数据与资讯接口

行情数据由用户配置的 HTTP/HTTPS 云端服务（BongoStock API v1 / Gateway）提供，客户端不内置任何本地行情数据源。资讯中心只访问用户配置的 BongoStock Gateway，由 Gateway 对接其配置的资讯提供方。数据接口、字段、可用性和许可可能变化，使用者应遵守数据提供方条款。BongoStock 不保证行情或资讯的完整性、实时性或交易适用性。

## 应用依赖

JavaScript、Rust 和系统依赖的完整版本以 `pnpm-lock.yaml`、`Cargo.lock` 和各依赖自带许可证为准。发布构建前应运行许可证与资产审计，并保留适用的第三方声明。
