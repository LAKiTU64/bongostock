# Third-Party Notices

本文件记录 BongoStock 当前使用的第三方代码、素材和接口。

## BongoCat

- Project: <https://github.com/ayangweb/BongoCat>
- Author: ayangweb
- License: MIT（沿用的代码版本）

BongoStock 以 BongoCat 桌面应用为基础开发。沿用的 MIT 许可原文与署名见 [LICENSE](LICENSE)。

## KuroCat Workshop

- Project: <https://github.com/chanke17/KuroCat-Workshop>
- Author: chanke17
- License: MIT。原文见 `public/vendor/kurocat/LICENSE`。
- Source revision: `254f18feccb049cc70c8613f31ac9c3411916b6c`

桌宠使用该版本的 `renderer.js`、`spec.js`、四款 `skins/*.kurocat` 内置猫咪和 `assets/special/` 渲染素材。内嵌工坊由同一版本的编辑器和社区广场改编，复用客户端的皮肤导入与应用流程。同步上游时核对渲染和编辑器的素材依赖。

BongoStock 的本地 MCP 使用工坊的皮肤规范。部分桌宠设置参照 [KuroCat v1.6.2](https://github.com/chanke17/KuroCat/tree/v1.6.2) 的行为实现。社区作品的署名和许可由各作品作者提供。

## Allo

- Project: <https://github.com/joshpuckett/allo>
- Copyright: 2026 Josh Puckett and 2016 The Inter Project Authors
- License: [SIL Open Font License 1.1](https://github.com/joshpuckett/allo/blob/main/OFL.txt)

BongoStock 字标使用 Allo 字形转换的 SVG 路径。

## 行情数据与资讯接口

行情数据由用户配置的 HTTP/HTTPS 云端服务（BongoStock API v1 / Gateway）提供，客户端不内置任何本地行情数据源。资讯中心只访问用户配置的 BongoStock Gateway，由 Gateway 对接其配置的资讯提供方。数据接口、字段、可用性和许可可能变化，使用者应遵守数据提供方条款。BongoStock 不保证行情或资讯的完整性、实时性或交易适用性。

## 应用依赖

JavaScript、Rust 和系统依赖的完整版本以 `pnpm-lock.yaml`、`Cargo.lock` 和各依赖自带许可证为准。发布构建前应运行许可证与资产审计，并保留适用的第三方声明。
