# 同花顺金融数据 API · 指数日线

2026 年 12 月 28 日，北京时间。使用已有账号，按用户确认的本人研究用途，通过 [A 股交易日历](https://fuyao.aicubes.cn/docs/api-reference/calendar/)和[批量历史日线](https://fuyao.aicubes.cn/docs/api-reference/a-share-index/)核对上证综合指数与沪深 300。官方 [Python 工作流](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/python/README.md)包含本地行情研究和增量更新。这里只保留两个指数的少量日线，未核实长期全量归档、对外分发及账户实际扣费。不得从技术可用性推定相应用途已经获准。

## 真实取数

北京时间 14:47:14.184 收到完整结果。先查 2026 年 12 月 21 至 25 日的交易日历，再用一条批量请求读取两个指数，合计 2 次。12 月 21、22、23、24、25 日各有两个收盘。详见[脱敏回执](fuyao-receipt.json)。同花顺金融数据 API 是本节行情数据来源，按日核验及窗口计算由本项目完成。

| 代码 | 本机 ID | 字段 | 日线数 |
| --- | --- | --- | ---: |
| 000001.SH | `equity.sse` | 历史日线 close_price，点 | 5 |
| 000300.SH | `equity.csi300` | 历史日线 close_price，点 | 5 |

- [Mac mini 助手](../../scripts/phase-3/fuyao-daily.swift)只接受已结束的上海日期，同月、含首尾最多 7 个自然日。先读日历的 `date_ms` 及 `date`，核对上海零点、区间、升序和唯一性。合法空日历不查行情。非空时再查固定的两个代码，要求 `interval=1d`、`adjust=null`，按代码匹配组并逐行校验收盘在当日高低范围内。仅传出交易日、日期、代码、收盘和请求状态。认证、权限和限流错误即时停止。
- [接收端](../../server/collection/commercial/fuyao.ts)逐日校验。拒绝错误日期、重复、不在日历的记录、错标的、非有限或非正的收盘。少一个代码或少一天记作 `partial`，保留诊断，整批价格不入库。日历观察从收到时起生效，后来核实的开市可以更正早先的空日历。若已有收盘的日期在后续日历消失，保留旧版并报告冲突。
- 每日两条观测同版保存。仅使用实际接收时间作为可知时点。未推定交易所的精确发布时间。原始收盘不进回放样本、Git 或阅读 API。后续更正保留原版和修订前值。趋势及分位还需覆盖首尾之间所有自然日的交易日历，缺交易日或日历不明都停算。
- 这两笔读取不涉及快照、期货、快讯、宏观预测或其他指数。第一阶段核过的期货商品指数不能代替特定交易所原油、铜或黄金的指定合约及结算口径。

## cts4 的一次性调用

已新增用户专属可执行文件 `~/.local/libexec/macroeconomic-report/fuyao-daily`，权限 0700，与旧版快照助手并存。在目标 Mac 用 `swiftc -suppress-warnings` 编译，安装前确认同名目标不存在，源码与开发机逐字节摘要一致。重新编译或更换程序后，钥匙串可能再次要求确认。交互提示仅在显式选择 `confirm` 时允许。未申请新密钥，没有更改原助手、注册新常驻任务或改动默认定时计划。

[SSH 启动器](../../scripts/phase-1/mac-source.sh)校验主机密钥，并通过临时 Aqua 任务在已登录用户的会话中执行助手。只取登录钥匙串内当前用户的 `local.macroeconomic-report.fuyao`。密钥只用于固定域名的请求头，不出现在参数、输出、数据库或源码中。临时目录在任务结束时清理。助手使用系统 Security 框架和临时 URLSession，拒绝重定向。应用限制可调用的操作，未改变账户原有的授权范围。

以下两行仅供后续获得授权后按需选用，每条命令最多消耗两次查询。第一条禁止钥匙串弹窗。仅当本机认证未通过且业务请求为零时，才需要考虑第二条。首次取数使用了第二种方法。助手一旦查到交易日就会继续读日线，不提供仅查日历的选项。

```sh
node server/collect.ts commercial .local/observed.sqlite fuyao cts4 query 2026-12-21 2026-12-25
node server/collect.ts commercial .local/observed.sqlite fuyao cts4 confirm 2026-12-21 2026-12-25
```

[后续核验](p2-verification.md)于北京时间 16:39:42.384 收到静默查询结果。使用原助手的 `query`，日期为 12 月 21 至 27 日。日历与日线各一次。5 日、10 个收盘与既有版本一致，另核 26、27 日休市。新增 7 条日历证据，其中 5 条是同一日期的新回执。没有新增收盘版本、密钥授权或弹窗。只确认当次静默访问成功，未核当时锁屏状态、重启及长期无人值守访问。

程序仅供个人研究，勿将本机行情输出复制到仓库。已核对的本机收盘可以离线查看。

```sh
node server/collect.ts market .local/observed.sqlite 2026-12-23
node server/collect.ts derive .local/observed.sqlite trend.equity.csi300 2026-12-25 2026-12-28T07:02:00.000Z 5
```
