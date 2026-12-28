# 富途 MCP 跨资产只读核验

[适配器](../../server/collection/commercial/futu.ts)复用[第一阶段 SSH 和 Aqua 启动器](../../scripts/phase-1/mac-session.sh)及[只读 MCP 传输](../../scripts/phase-1/futunn.mjs)。目标机是已通过 OAuth 登录的 `cts4`。每次临时会话只允许一个指定的行情工具，须通过 OAuth 状态及工具范围检查。每条命令最多调用一次业务接口，不订阅、不轮询、不重试，不调用交易、资金或持仓工具。参见[富途 MCP 授权说明](https://open.futunn.com/zh-cn/mcp-docs/authentication)和[项目来源约定](../phase-1/sources.md)。

下列示例会联网，可能消耗账号额度。**本轮已因日经 225 的权限错误停止。** 仅在后续获得相应授权后按需执行单条命令。权限核对命令在 MCP 未列出候选工具时不发送业务请求。

```sh
node server/collect.ts commercial .local/observed.sqlite futu cts4 permission
node server/collect.ts commercial .local/observed.sqlite futu cts4 state equity.hsi equity.sp500 fx.usdcnh
node server/collect.ts commercial .local/observed.sqlite futu cts4 snapshot equity.hsi equity.sp500 fx.usdcnh
node server/collect.ts commercial .local/observed.sqlite futu cts4 daily equity.hsi
```

## 口径及核验

- [行情权限](https://open.futunn.com/zh-cn/api/quote/basic-data/permissions)有独立 REST 接口。本次未在受限 MCP 会话中找到 `quote_permissions`，未切换凭据或走其他接口。若该工具可用，适配器只提取美国指数、日本日经指数和环球指数的分类权限。分类等级和交易所到终端的实际延迟须分别核对。账户标识及配额详情不输出。
- [市场状态](https://open.futunn.com/zh-cn/api/quote/basic-data/market-state)按 `code` 对应各市场，记录状态和原始交易日 `time_date`，仅用于解释市场时段。不能据此判断单个标的的交易状态或报价权限。
- [行情快照](https://open.futunn.com/zh-cn/api/quote/realtime/market-snapshot)使用毫秒时间戳 `update_time` 和当地日期 `data_date`。声明时区的指数会按当地日历复核时间。未提供日期时，指数按该时区换算，离岸人民币只保留更新时间。快照更新可能涉及盘前、盘后或夜盘，也可能沿用前收价。快照日期只作更新日期。仅显式的布尔延时标记参与分类，时间差不能证明行情链路延迟。应答有部分标的跳过时逐项记录原因，出现权限拒绝则整次状态记为 `permission`。
- [当前 K 线](https://open.futunn.com/zh-cn/api/quote/realtime/cur-kline)按单标的获取至多五根未复权日 K，固定 `ktype=2`、`autype=0`。逐根检查代码、有限正数、日期、毫秒时间戳、顺序和是否重复。只统计早于当地当前日期的日线，排除可能尚未结束的当日。未以营业日历证明无缺口，未核对指数公司最终收盘发布时间。外汇暂缺统一的日切定义，禁用日线入口。
- [目标机脚本](../../scripts/phase-3/futu.mjs)在返回 SSH 前完成筛选，只传核验状态、标的、计数和时间信息。传输中断时按最多一次计入调用。商业回执只供本人核对，不进入原始观测和派生计算，不留原始价格、账户信息、响应正文及令牌。

## 2026 年 12 月 28 日首轮实测

北京时间 14:45:14 至 14:47:08，检查工具目录后发起 **9 次业务查询**。其中市场状态和行情快照各批量查询一次，另有七次单标的日线查询。最后一次日经 225 日线返回 `permission`，立即停止。未使用剩余的一次额度。实际扣量未查。所有快照延迟标记均为 `unknown`。

| 研究指标 | 富途代码 | 市场状态与当地交易日 | 快照当地更新日期 | 早于当地当日的日 K |
| --- | --- | --- | --- | --- |
| 恒生指数 `equity.hsi` | `HK.800000` | 午市，12 月 28 日 | 12 月 28 日 | 12 月 21 至 24 日，4 根 |
| 上证综合指数 `equity.sse` | `SH.000001` | 午市，12 月 28 日 | 12 月 28 日 | 12 月 22 至 25 日，4 根 |
| 沪深 300 `equity.csi300` | `SH.000300` | 午市，12 月 28 日 | 12 月 28 日 | 12 月 22 至 25 日，4 根 |
| 标普 500 `equity.sp500` | `US..SPX` | 盘后结束，12 月 24 日 | 12 月 24 日 | 12 月 18 至 24 日，5 根 |
| 纳斯达克综合指数 `equity.nasdaq` | `US..IXIC` | 盘后结束，12 月 24 日 | 12 月 24 日 | 12 月 18 至 24 日，5 根 |
| VIX `vol.vix` | `US..VIX` | 盘后结束，12 月 24 日 | 12 月 24 日 | 12 月 18 至 24 日，5 根 |
| 美元兑离岸人民币 `fx.usdcnh` | `FX.USDCNH` | 早市，12 月 28 日 | 12 月 28 日 | 不取日 K |
| 日经 225 `equity.nikkei225` | `JP..N225` | 未查 | 未查 | 权限受限 |
| TOPIX `equity.topix` | `JP..TOPIX` | 未查 | 未查 | 遇到权限错误后停止，未查 |

实测使用 `sh scripts/phase-1/mac-session.sh cts4 futunn-p2` 加上动作及逗号分隔的指标 ID。七条日线回执的动作名在本地补入所请求的指标 ID，其余字段不变。通过 `readFutu` 回放全部十条脱敏结果，包括一次工具目录检查，逐条比对一致。港股和沪市各标的排除了 12 月 28 日盘中日线。六个品种共核到 27 根以往交易日的日线，未验证长期行情存档权限、OAuth 长期自动续期、交易所传输延时或无人值守采集。

离线验收使用 `node_modules/.bin/vitest run tests/phase-3/commercial-futu.test.ts`、`node --test scripts/phase-1/futunn.test.mjs scripts/phase-1/mac-session.test.mjs scripts/phase-1/calendar.test.mjs`、`npm run build`、`sh -n scripts/phase-1/mac-session.sh` 和 `git diff --check`。10 项新增测试和 27 项关联测试通过，覆盖参数白名单、敏感信息过滤、市场时区、快照与日线区分、权限、业务限流和断连。仅变更后台接入，没有执行浏览器、辅助技术或 WCAG 验收。

## 同日手动复核

用户单独允许最多 5 次，只查已有会话和原先可读品种。通过固定动作的 `readFutu` 手动执行，保留原库权限暂停和先前拒绝记录。下表为北京时间，未复测日经或 TOPIX。

| 次序 | 时间 | 结果 |
| --- | --- | --- |
| 1 | 16:39:40 | 权限目录检查返回 `unavailable`，未发起业务请求。不能据此判断所有产品的授权 |
| 2 | 16:40:42 | 批量状态未通过校验，保留 `invalid`，无品种状态入库 |
| 3 | 16:41:38 | 上表前七个品种全部有快照，延时标志仍未知 |
| 4 | 16:44:11 | 补齐[官方市场状态字典](https://open.futunn.com/zh-cn/api/quote/naming-dictionary)后，七项状态均可识别。两条沪市指数返回 `STIB_AFTER_HOURS_END`，仅作为市场级别的盘后状态 |
| 5 | 16:45:18 | 标普 500 返回 12 月 18、21、22、23、24 日五根日线。只留确切日期，不留收盘价 |

实测共 4 次业务调用。第一次状态响应没有保存原文，不能追溯断定失败的唯一原因。[当日复测](p2-verification.md)证明此前登录会话可用。两轮成功读取相隔接近两小时，没有观察到实际令牌轮换，不能认定[自动续期与默认期限](https://open.futunn.com/zh-cn/mcp-docs/authentication)已经过验证。

新版日线保存实际返回的本地交易日。未结束的当地日期仍被剔除，旧回执不补日期。状态日超过当地日或缺少日期时，标记 `state_unavailable`，避免用夜盘交易日认定次日上午已经开市。明确权限拒绝即使出现在跳过标的列表中，也会触发项目当日暂停。以上拒绝路径只用合成样本测试。
