# Wind Alice 跨资产日频核验

[适配器](../../server/collection/commercial/wind.ts)通过已安装并配置的 [Wind 官方技能](https://github.com/Wind-Alice/AliceMarket/tree/main/skills/wind-mcp-skill)调用 `economic_get_indicator_series`。只保留指标、序列代码、样本数、首尾日期、核验限制和接收时刻。原始行情、响应正文、账户和错误详情均不写入采集库。使用范围见[第一阶段来源说明](../phase-1/sources.md)。[经济日历](../phase-1/wind-calendar.md)和[发布前预测](../phase-1/pmi-forecast.md)继续使用独立流程。

以下三条均会联网并可能消耗账号额度。只在新获授权后按需选一条执行。每次启动官方 CLI 一次，含首尾至多七个自然日，结束日期须早于当前 UTC 日期。缺省取十项跨资产序列，`market` 仅取波动率、外汇和铜四项，`equity` 取八项权益指数。没有自动重试、追加查询或后台轮询。

```sh
node server/collect.ts commercial .local/observed.sqlite wind edb 2026-12-21 2026-12-23
node server/collect.ts commercial .local/observed.sqlite wind edb 2026-12-21 2026-12-23 market
node server/collect.ts commercial .local/observed.sqlite wind edb 2026-12-21 2026-12-23 equity
```

## 映射及边界

数据来源于 Wind Alice 万得金融数据服务。以下为 2026 年 12 月 28 日核查的 EDB 日频元数据。序列名称、来源、频率及单位须与[映射表](../../server/collection/commercial/wind.ts)一致。铜另核美元币种。

| 研究指标 | Wind EDB | 识别依据及限制 | 查询组 |
| --- | --- | --- | --- |
| `vol.vix` | G0003892 | 芝加哥期权交易所标普 500 波动率指数，未明示单位 | 缺省、market |
| `fx.dxy` | M0000271 | 美元指数，1973 年 3 月为 100，来源仅标为行情，ICE 收盘口径待核 | 缺省、market |
| `fx.usdcnh` | M0290205 | 洲际交易所美元兑离岸人民币即期，未明示单位与报价时点，排除在岸人民币及中间价 | 缺省、market |
| `metals.copper` | S0029751 | LME 现货结算价，美元/吨，排除场内收盘和三月期铜，官方定价时点待核 | 缺省、market |
| `equity.sp500` | G0001672 | 标普 500，点 | 缺省、equity |
| `equity.nasdaq` | G0001677 | 纳斯达克综合指数，点 | 缺省、equity |
| `equity.hsi` | G0001693 | 恒生指数，点 | 缺省、equity |
| `equity.eurostoxx50` | N6784178 | 欧元区 STOXX 50 价格指数，欧元计价，点，排除泛欧和净收益口径 | 缺省、equity |
| `equity.nikkei225` | G0001665 | 日经 225，点 | 缺省、equity |
| `equity.topix` | F8702096 | 东证 TOPIX，点 | 缺省、equity |
| `equity.csi300` | M0020209 | 沪深 300，点 | equity |
| `equity.sse` | M0020188 | 上证综合指数，点 | equity |

每个序列均检查日期合法、唯一、在请求范围内，与数值数组等长。这 12 个品种只接受有限正数。返回未请求代码或重复代码时拒绝整批。缺项、空序列或校验失败且仍有其他合格序列时标记 `partial`，仅记录合格项。无有效结果时区分 `empty` 与 `invalid`。遇授权、权限或额度错误停止调用。

`ok` 表示每个请求代码均有通过上述检查的样本。交易日连续性、实际收盘时刻、传输延迟和历史留存范围均须另核。EDB 的更新日期不能作为行情估值时刻。未标明的单位保持未知，不进行换算。该渠道的核验记录不进入原始观测、派生公式或正式研究指标直连统计。

通过统一入口查询 `equity` 时，程序在内存对照同一交易日的上证和沪深 300 与请求开始前本机已核的同花顺收盘。只保留整条样本的核对结论。逐项数值完全相同标为 `sample_equals_local_closes`，任一不相同标为 `sample_differs_from_local_closes` 并记录 `different_index_closes`，缺少本机输入且未发现其他差异标为 `local_closes_incomplete`。保留原有同花顺版本，精度差异也交由复核。数值相同不能证明估值时刻相同。本次 Wind 额度在同花顺日线入库前已用完，该比较仅用合成数据测试。

## 本次实测

2026 年 12 月 28 日在开发机上使用 10 次授权查询，已停止。一次工具搜索、七次指标检索和两次批量取数均计入次数。指标检索中有一次超时、一次返回业务错误 422，分别缩小范围后继续。未取得实际扣费或积分账单。

- 第一次批量请求 12 个代码，只见前十个返回，含上证综合和沪深 300。没有据此推断接口或账号上限。该次仅用于开发核对，未独立留存接收时刻。
- 北京时间 14:47:08，运行 `readWind(['edb', '2026-12-21', '2026-12-23'])`，十个代码均返回 12 月 21、22、23 日三天样本。仅这次留下结构化核验回执。两次合计观察到 12 个不同序列。
- 黄金检索仅见美元上午定盘，无法代替下午定盘。未取得金铜同一估值时刻的可比输入，未复算铜金比。MOVE、美国高收益债 OAS 等未获得可确认的映射。未验证长期归档、无人值守额度或跨日历连续性。

`node_modules/.bin/vitest run tests/phase-3/commercial-wind.test.ts` 覆盖离线合成样本、日期边界、固定代码、口径混淆、无效数值、部分返回、权限与限额、敏感字段隔离。类型检查用 `npm run build`。仅改动后端，没有浏览器、辅助技术或 WCAG 验收结论。
