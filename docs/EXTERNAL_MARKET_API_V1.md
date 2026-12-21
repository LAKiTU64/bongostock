# 网关连接与接口

BongoStock Gateway 为客户端提供行情、盯盘、资讯、自选同步和 B 站功能。服务端配置见 [Gateway 部署指南](https://github.com/LAKiTU64/bongostock-gateway/blob/main/docs/SERVER_DEPLOYMENT.md)，接口请求和响应字段见 [Gateway API](https://github.com/LAKiTU64/bongostock-gateway/blob/main/API.md)。

## 连接客户端

在「设置 → 连接」填入服务地址和网关 token。默认地址为 `https://123.57.156.148`，自建网关使用自己的 HTTP 或 HTTPS 地址。请求超时默认 8,000 ms，可设为 1,000～30,000 ms。跨设备连接使用 HTTPS。

服务地址填写网关根地址，包含实际挂载路径但不含 `/v1`。例如，网关挂在 `/preview` 时，客户端会在此前缀下请求 `/preview/v1/capabilities`。

「测试连接」请求 `GET /v1/capabilities`。成功表示网关可达且此请求通过鉴权，不代表每个上游都可用。可检查响应中的 `watchlist`（自选）、`monitor`（盯盘）和 `newsFeed`（要闻、快讯与正文，`newsFeed.security` 表示支持个股资讯）。`news.enabled` 只表示旧版妙想检索是否启用。B 站登录与稍后再看需分别验证，不能从测试连接推断。

正式构建将 token 存入系统凭据库（macOS 钥匙串、Windows 凭据管理器）。调试与预览构建使用独立的本地文件保存测试 token，见[构建指南](CLIENT_DEPLOYMENT.md)。

## 客户端使用的接口

| 功能 | API |
| --- | --- |
| 测试连接 | `GET /v1/capabilities` |
| 证券搜索与报价 | `POST /v1/search`、`POST /v1/quotes` |
| 图表 | `POST /v1/trends`（分时、5 日）、`POST /v1/klines`（请求前复权日 K；部分 ETF 返回标有 `adjust: "none"` 的不复权日线） |
| 资讯 | `GET /v1/news/feed?section=headlines` 或 `section=wire`；个股 `GET /v1/news/security?code=SZ002428`；正文 `GET /v1/news/article`；配图 `GET /v1/news/image` |
| 自选同步 | `GET /v1/watchlist`、`POST /v1/watchlist/replace-all` |
| 星标、盯盘规则与记录 | `GET /v1/watchlist/monitor`、`POST /v1/watchlist/monitor` |
| B 站账号 | `GET /v1/bili/status`、`GET /v1/bili/qrcode`、`GET /v1/bili/qrcode/poll`、`DELETE /v1/bili/session` |
| 稍后再看 | `GET /v1/bili/watch-later`（列表）、`POST /v1/bili/watch-later`（添加或移除单个视频） |
| 历史、进度与分 P | `GET /v1/bili/history`、`POST /v1/bili/progress`、`GET /v1/bili/parts` |
| 视频信息 | `GET /v1/bili/info?bvid=…`，点开信息时读取完整标题、UP 主、发布时间和简介。接口不可用不影响播放。 |
| 收藏 | `GET /v1/bili/favorites/folders`、`GET /v1/bili/favorites/videos`（只读） |
| 视频列表与每周必看期数 | `GET /v1/feeds`、`GET /v1/feeds/weekly/issues` |
| 封面与播放流 | `/v1/media/cover`、`/v1/media/stream` |

「资讯」只展示要闻和快讯。要闻的 `topics` 是可选的多值标签；没有对应标签的要闻仍在「全部分类」中。搜索在客户端匹配已加载的标题、摘要和证券代码，不向资讯源发送搜索词或自选列表。

只有打开证券详情页的资讯时才请求 `/v1/news/security`。传入一个带 `SH` 或 `SZ` 前缀的六位证券代码，不按名称检索，不遍历自选。返回结构与市场列表相同，每条的 `codes` 只包含当前代码。无报道时允许 `items: []` 和 `more: ""`；接口不可用或网关过旧时显示错误而非空列表。

列表返回的 `more` 非空时，客户端将其原样传回同一栏目或证券，请求更早的内容。响应为合并去重后的完整列表。网关对同一栏目或同一只证券的连续翻页设有 3 秒间隔。客户端在列表底部检测到向下滚动时，等待剩余时间再请求；如果其他客户端刚翻过页，收到 `429 请稍后再试` 时最多再等一次。账号级 `429 rate_limited` 不自动重试。

点击快讯或个股报道后，客户端根据实际正文决定就地展开还是进入阅读页，不依据摘要长度截断正文。阅读页始终从标题开始。个股长文标题未提到当前证券时，客户端按证券名称或带市场标识的代码高亮首个匹配段落，不自动跳转。正文获取失败时保留已有摘要，提供重试和原文入口。列表部分可用或刷新失败时界面会提示。旧网关不提供上述接口时，需先升级网关。

客户端的 JSON 请求使用 `Authorization: Bearer`，请求限制在所配置网关的 `/v1/` 下。原生请求层支持 GET、POST 和 DELETE，禁止自动跟随重定向，单次 JSON 响应上限为 2 MiB。封面与视频由媒体元素直接从网关加载。Web 自选管理页通过客户端打开时由网关建立浏览器会话，入口为 `/watchlist`。

## 账号与同步

网关按用户 token 隔离自选股、盯盘状态、备份和 B 站登录状态。在同一台设备更换连接或 token 时，客户端会切换本地自选列表，未上传的修改会保留在原连接。

每个用户最多可创建 50 个自选分组，各组合计最多保存 300 只不同证券。客户端自选列表使用 `SH`、`SZ` 开头的沪深证券代码。同步以服务端时间戳检测并发修改，遇到冲突时可在「行情 → 自选管理 → 云端同步」核对差异，再选择拉取或推送。

星标是云端标记，不计入 50 个普通分组，也不随普通分组整表上传。`/v1/watchlist` 的 `updatedAt` 只表示自选表的版本。盯盘另用 `seq` 和 `read` 跟踪事件与已读位置；桌宠只需通过 `?brief=1` 获取摘要，不必下载完整事件。取消星标会删除该证券的到价规则，隐藏星标入口则不会。

如部署了**共享账号预览网关**，预览 token 与正式 token 不同，但自选、快照和视频请求会转交正式网关的主账号。预览端增删自选、扫码换号、上报进度和修改稍后再看都会影响正式账号。星标、盯盘规则、记录与已读位置由预览进程单独维护。不要把这种预览 token 分配给其他用户。

## 数据口径和故障排查

- **图表**：`days=1` 或 `5` 的 `volumeMode: "minute"` 表示每分钟成交量（手）和成交额（元）。腾讯的 `sessionTotals` 是该交易日截至该点的累计值，不能叠加到分钟量上。`null` 是缺失，`0` 才是零成交。分时同期倍数由客户端用相同来源的历史分钟数据计算，不是盯盘触发条件。
- **自选冲突**：上传时携带 `baseUpdatedAt`。遇到 `409` 请核对云端与本机数据再同步。超过 8 组时，若 `replace-all` 不可用，客户端会中止上传，避免丢失分组。检查网关是否支持 50 组。
- **B 站**：从 `/v1/bili/status` 取得 `mid` 和 `revision` 后再访问账号列表。`403` 时检查登录状态，`409` 时重新获取账号状态并刷新列表。写入超时后先确认结果，不要盲目重发。
- **接口不可用**：`404` 先检查地址前缀和路由，`501` 检查相应服务是否配置，`502` 检查网关与上游。共享预览的稍后再看依赖正式网关也支持该接口。
