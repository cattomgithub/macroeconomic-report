# 德国、法国和意大利 10 年期国债收益率

P3 已增加[分来源日历](history-calendar.md#欧洲国债报价和交易日)。2024 年起德法分别核过 748 个报价日，意大利 741 个可核交易日中有 737 条收益率，四个缺报日保留空值。以下旧样本和早期验收结论按原时点记录。

按来源交易日读取年收益率，单位为 %。每日观测与数据对外发布的频率分开记录。两家机构都未在这些数据行中标明精确估值时刻，`releasedAt`、`plannedAt` 留空，`knownAt` 和 `firstSeenAt` 使用本地读取时刻。回填值只能用于该时刻之后的查询。

## 德国和法国

Source: Sveriges Riksbank。[SWEA 目录](https://api.riksbank.se/swea/v1/Series?language=en)将 `DEGVB10Y`、`FRGVB10Y` 列为 Refinitiv 提供的德、法 10 年国债利率。[瑞典央行说明](https://www.riksbank.se/en-gb/statistics/interest-rates-and-exchange-rates/explanations--interest-rates-and-exchange-rates/international-market-rates/)给出的通常可用时间为次日斯德哥尔摩时间约 09:10。[采集器](../../server/collection/euBonds.ts)按月单次请求第 100 组，只保留这两个序列。同日数据归为同一版本，遇缺列只保存可核项，不用其他国家、欧元区平均或前日值补齐。

[官方 API 说明](https://www.riksbank.se/en-gb/statistics/interest-rates-and-exchange-rates/retrieving-interest-rates-and-exchange-rates-via-api/faq--the-api-for-interest-rates-and-exchange-rates/)允许自动读取和加工，原值注明来源。匿名访问每 IP 每分钟 5 次、每日最多 1,000 次。采集器在同一进程内对真实请求实行滚动限速。多个进程或其他共用出口的应用仍需合并控制请求量。默认每天北京时间 17:30 检查当月，月初前 5 天回查上月。

## 意大利

数据来自 Banca d’Italia。[统计数据库数据表 BMK0200](https://a2a.bancaditalia.it/infostat/dataservices/export/EN/CSV/ALL/CUBE/BANKITALIA/DIFF/BMK0200)按[官方 A2A 导出指南第 5.2 节](https://www.bancaditalia.it/statistiche/basi-dati/bds/manuale_BDS_en.pdf?language_id=1#page=19)取数。[采集器](../../server/collection/euBondsItaly.ts)复用 fflate 和 csv-parse，仅读取压缩包中的结构及数据表，核对日频、欧元、10 年原始期限、BTP、毛收益率及单位后读取 `MFN_BMK.D.020.922.0.EUR.210`。周末、假日及其他空行不计入观测。文件限 1 MiB，数据表解压前核对声明大小不超过 2 MiB，不写入磁盘。

[意大利央行方法说明第 12、15 页](https://www.bancaditalia.it/pubblicazioni/metodi-e-fonti-note/metodi-note-2026/MFN_note-met_en_20260515.pdf?language_id=1#page=12)说明，基准券取新发行并已成为交易最活跃的对应 MTS 券种。BMK0200 记录基准券每日毛到期收益率，BMK0100 公布月度算术均值。观察日按罗马日历，以表中日期及有效报价为准。2026 年 12 月 28 日取到的最新一行为 11 月 30 日。默认在每月 15、20、25 日北京时间 17:30 回查上月，具体发布日期仍取决于来源更新。

本项目按[统计数据使用说明](https://www.bancaditalia.it/footer/copyright/index.html?com.dotmarketing.htmlpage.language=1)摘录统计事实，保留原始定位。摘译、汇总和利差复算由本项目完成，未嵌入该机构网页或标识。

## 利差及实际复核

- 法德利差 `fr.de.10y` 取同一 SWEA 版本中的法国减德国，再乘 100 得基点。
- 意德利差 `it.de.10y` 取同一交易日意大利减德国，再乘 100 得基点。这项跨源历史对照在两侧均可见后才可查询。`alignment` 保留来源及两侧可知时刻，`simultaneous` 为 false。两项利差都不用于推断盘中反应。

2026 年 12 月 28 日实测了 [SWEA 4 月](https://api.riksbank.se/swea/v1/Observations/ByGroup/100/2026-04-01/2026-04-30)、[11 月](https://api.riksbank.se/swea/v1/Observations/ByGroup/100/2026-11-01/2026-11-30)和 BMK0200 同期数据。4 月 20 个和 11 月 21 个观测日全部对齐，共 123 条原始观测。德法两份月表读取时间分别为 `2026-12-28T06:08:09.181Z` 和 `2026-12-28T06:12:53.590Z`。意大利两期复用同一归档，读取时刻分别为 `2026-12-28T06:13:56.911Z` 和 `2026-12-28T06:13:56.981Z`。冻结样本保留较早一次核对的时刻。

| 交易日 | 德国 % | 法国 % | 意大利 % | 法德利差（基点） | 意德利差（基点） |
| --- | --- | --- | --- | --- | --- |
| 2026-04-10 | 3.0666 | 3.7081 | 3.80158 | 64.15 | 73.498 |
| 2026-11-30 | 3.2546 | 4.6142 | 4.41662 | 135.96 | 116.202 |

将意大利日观测按月取算术平均，4 月为 3.818203%，与[意大利央行 11 月简报表 38](https://www.bancaditalia.it/pubblicazioni/economia-italiana-in-breve/2026/eib_Novembre_2026_en.pdf?language_id=1#page=19)中 3.82% 的舍入值一致。11 月为 4.497373…%，与 [ECB 意大利月均序列](https://data-api.ecb.europa.eu/service/data/IRS/M.IT.L.L40.CI.0000.EUR.N.Z?startPeriod=2026-11&endPeriod=2026-11&format=csvdata)的 4.497% 相符。上述月均只用于复核。Eurostat 旧日表 `irt_lt_mcby_d` 在本轮返回不可分发，未使用旧镜像。未逐日验证完整市场假期、基准券切换、长期运行或数据商更正后的实际到达时间。

## 复测

运行 `node_modules/.bin/vitest run tests/phase-3/euBonds.test.ts tests/phase-3/euBondsItaly.test.ts` 和 `npm run build`，9 项离线测试及类型检查通过。覆盖日期、非交易日、缺项、元数据错误、压缩包限制、限流、跨源截点、同版校验及修订。另用隔离回放库先导入意债，再导入德法日表，产生 123 条原始观测与两组各 41 条利差，重复导入未新增记录。下列回填命令会访问官方接口并写入指定库。

```sh
npm run collect -- backfill .local/observed.sqlite eu-bonds 2026-11
npm run collect -- backfill .local/observed.sqlite it-bonds 2026-11
npm run collect -- derive .local/observed.sqlite fr.de.10y 2026-11-30
npm run collect -- derive .local/observed.sqlite it.de.10y 2026-11-30
```
