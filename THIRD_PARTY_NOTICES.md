# Third-Party Notices

本文件列出 BongoStock 使用的第三方代码、素材与接口，并注明交互设计的参考来源。

## BongoCat

- Project: <https://github.com/ayangweb/BongoCat>
- Author: ayangweb
- License: MIT（沿用的代码版本）

BongoStock 以 BongoCat 桌面应用为基础开发。沿用的 MIT 许可原文与署名见 [LICENSE](LICENSE)。

## KuroCat Workshop

- Project: <https://github.com/chanke17/KuroCat-Workshop>
- Author: chanke17
- License: MIT。原文见 [随附的许可证](public/vendor/kurocat/LICENSE)。
- Source revision: `254f18feccb049cc70c8613f31ac9c3411916b6c`

桌宠使用该版本的 `renderer.js`、`spec.js`、四款 `skins/*.kurocat` 内置猫咪和 `assets/special/` 渲染素材。内嵌工坊由同一版本的编辑器和社区广场改编，复用客户端的皮肤导入与应用流程。同步上游时核对渲染和编辑器的素材依赖。

BongoStock 的本地 MCP 使用工坊的皮肤规范。部分桌宠设置参照 [KuroCat v1.6.2](https://github.com/chanke17/KuroCat/tree/v1.6.2) 的行为实现。社区作品的署名和许可由各作品作者提供。

## KuroCat（设计参考）

- Project: [KuroCat · qianyiai](https://github.com/qianyiai/KuroCat)
- Copyright (c) 2026 KuroCat Contributors
- License: [MIT](https://github.com/qianyiai/KuroCat/blob/94a5bf3aed06ff6572327677be5d441b43ccc869/LICENSE)

智能尾巴如何配合前爪、多个动作同时发生时如何取舍，以及盯盘提醒中陌生猫来访哈气的互动，参考了 qianyiai 的 KuroCat。BongoStock 自行实现这些行为，桌宠渲染器和内置皮肤来自上文的 KuroCat Workshop。

## Allo

- Project: <https://github.com/joshpuckett/allo>
- Copyright: 2026 Josh Puckett and 2016 The Inter Project Authors
- License: [SIL Open Font License 1.1](https://github.com/joshpuckett/allo/blob/main/OFL.txt)

BongoStock 字标使用 Allo 字形转换的 SVG 路径。

## 行情数据与资讯接口

行情数据由用户配置的 HTTP/HTTPS 云端服务（BongoStock API v1 / Gateway）提供，客户端不内置任何本地行情数据源。资讯列表、正文和配图由 Gateway 按需读取东方财富的证券聚焦、股市直播、全球快讯、证券详情页关联资讯及相应原文。点击「打开原文」会在系统浏览器中打开东方财富网页。文字和图片的权利归各自权利人所有。数据接口、字段、可用性和许可可能变化，使用者应遵守数据提供方条款。BongoStock 不保证行情或资讯的完整性、实时性或交易适用性。

## 个股分析

个股数据和依据由网关从行情、公开财报及公司公告等资料中整理。配置 DeepSeek 后，用户可手动请求 AI 解读。报告中的推算与判断由模型生成，可通过「查看依据」核对原始数据与来源。网关不向模型发送用户的自选组合、盯盘记录或登录凭据。

## 哔哩哔哩（B 站）

「刷视频」通过网关访问哔哩哔哩提供的列表、封面、视频和账号服务。扫码登录后，稍后再看、收藏和播放历史等操作使用所登录的 B 站账号。视频和封面等内容的权利归各自权利人所有。

## 应用依赖

JavaScript、Rust 和系统依赖的完整版本以 `pnpm-lock.yaml`、`Cargo.lock` 和各依赖自带许可证为准。发布构建前应运行许可证与资产审计，并保留适用的第三方声明。
