# 网关连接与接口

BongoStock Gateway 为客户端提供行情、资讯、自选同步和 B 站功能。服务端配置见 [Gateway 部署指南](https://github.com/LAKiTU64/bongostock-gateway/blob/main/docs/SERVER_DEPLOYMENT.md)，接口请求和响应字段见 [Gateway API](https://github.com/LAKiTU64/bongostock-gateway/blob/main/API.md)。

## 连接客户端

在「设置 → 连接」填入服务地址和网关 token。默认地址为 `https://123.57.156.148`，自建网关使用自己的 HTTP 或 HTTPS 地址。请求超时默认 8,000 ms，可设为 1,000～30,000 ms。跨设备连接使用 HTTPS。

点击「测试连接」会请求 `GET /v1/capabilities`。连接成功后，可在「设置 → 行情」同步自选或打开 Web 自选管理页，或在「设置 → 视频」扫码登录 B 站。资讯是否可用取决于网关的资讯配置。

正式构建将 token 存入系统凭据库（macOS 钥匙串、Windows 凭据管理器）。调试与预览构建使用独立的本地文件保存测试 token，见[构建指南](CLIENT_DEPLOYMENT.md)。

## 客户端使用的接口

| 功能 | API |
| --- | --- |
| 测试连接 | `GET /v1/capabilities` |
| 证券搜索与报价 | `POST /v1/search`、`POST /v1/quotes` |
| 图表 | `POST /v1/trends`（分时、5 日）、`POST /v1/klines`（前复权日 K） |
| 资讯 | `POST /v1/news/search` |
| 自选同步 | `GET /v1/watchlist`、`POST /v1/watchlist/replace-all` |
| 星标、盯盘规则与记录 | `GET /v1/watchlist/monitor`、`POST /v1/watchlist/monitor` |
| B 站账号与播放进度 | `/v1/bili/*` |
| 视频列表与每周必看期数 | `GET /v1/feeds`、`GET /v1/feeds/weekly/issues` |
| 封面与播放流 | `/v1/media/cover`、`/v1/media/stream` |

客户端的 JSON 请求使用 `Authorization: Bearer`，请求限制在所配置网关的 `/v1/` 下。原生请求层支持 GET、POST 和 DELETE，禁止自动跟随重定向，单次 JSON 响应上限为 2 MiB。封面与视频由媒体元素直接从网关加载。Web 自选管理页通过客户端打开时由网关建立浏览器会话，入口为 `/watchlist`。

网关按用户 token 隔离自选股、盯盘状态、备份和 B 站登录状态。在同一台设备更换连接或 token 时，客户端会切换本地自选列表，未上传的修改会保留在原连接。

每个用户最多可创建 50 个自选分组，各组合计最多保存 300 只不同证券。客户端自选列表使用 `SH`、`SZ` 开头的沪深证券代码。同步以服务端时间戳检测并发修改，遇到冲突时可在「行情 → 云端同步」核对差异，再选择拉取或推送。
