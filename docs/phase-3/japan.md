# 日本全国物价、东京都区部物价、工资与贸易

本项目摘编自日本总务省统计局、政府统计门户 e-Stat、厚生劳动省和财务省海关。以下为本机 2026 年 12 月 28 日（北京时间）从公开原表读取的统计事实。没有登录或使用付费服务。

## 实测结果

| 统计期与口径 | 当期同比 | 上月同版同比 | 本机取得时刻（2026-12-27 UTC） |
| --- | --- | --- | --- |
| 全国 11 月，剔除生鲜食品 | 2.6% | 2.2% | 19:11:14.443 |
| 全国 11 月，剔除生鲜食品及能源 | 2.2% | 2.2% | 19:11:14.443 |
| 全国 11 月，能源 | 7.7% | 2.2% | 19:11:14.443 |
| 全国 11 月，服务 | 1.4% | 1.4% | 19:11:14.443 |
| 东京都区部 12 月中旬速報，综合与剔除生鲜食品 | 两项均为 3.1% | 两项均为 2.8% | 19:11:15.522 |
| 10 月名义、实际工资初报 | 3.6%、0.9% | 4.4%、2.0% | 19:11:16.592 |
| 10 月名义、实际工资确报 | 3.5%、0.7% | 4.4%、2.0% | 19:11:17.244 |

四个时刻对应[冻结样本](../../server/collection/japan.ts)。e-Stat 日程分别记录了[全国 12 月 18 日](https://www.e-stat.go.jp/release-calendar/detail/00200573/202612180830)、[东京 12 月 25 日](https://www.e-stat.go.jp/release-calendar/detail/00200573/202612250830)、[工资初报 12 月 8 日](https://www.e-stat.go.jp/release-calendar/detail/00450071/202612080830)和[确报 12 月 23 日](https://www.e-stat.go.jp/release-calendar/detail/00450071/202612230830)的计划时间，均为东京 08:30、北京 07:30。只把单独核对过的日程写入 `plannedAt`。实际首次可下载时刻未知，`releasedAt` 保留为空，`knownAt` 取本次取得并核验数据的 UTC 时刻。

## 原表与核验

- **全国 CPI**。从[总务省统计局全国概览](https://www.stat.go.jp/data/cpi/sokuhou/tsuki/index-z.html)定位最新月报目录。本期 [e-Stat 发布版](https://www.e-stat.go.jp/stat-search/files?page=1&layout=datalist&lid=000001497209)的 [1-1 表](https://www.e-stat.go.jp/stat-search/file-download?statInfId=000040541438&fileKind=0)提供两项核心和能源，[2-1 表](https://www.e-stat.go.jp/stat-search/file-download?statInfId=000040541444&fileKind=0)提供服务总项。只读月度同比页，用全国地区码 `00000`、项目代码及名称定位，排除指数点位和月环比。核心口径与美国不同。
- **东京 CPI**。从[东京都区部概览](https://www.stat.go.jp/data/cpi/sokuhou/tsuki/index-t.html)进入同一目录，读取 [1-2 表](https://www.e-stat.go.jp/stat-search/file-download?statInfId=000040541441&fileKind=0)，核对地区码 `13100`。按[统计局说明](https://www.stat.go.jp/data/cpi/4-1.htm)及表内标记，最新统计月的中旬速報与此前月份的确报分开保存。全国和东京均取 2025 年基准表中实际列出的同比。历史回填取当前表中的版本，不能还原当时尚未保存的初值。未来换基或表头变化时需重新核对。
- **工资**。从厚生劳动省[每月勤劳统计调查](https://www.mhlw.go.jp/toukei/list/30-1a.html)的[10 月初报](https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/r08/2610p/2610p.html)和[10 月确报](https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/r08/2610r/2610r.html)分别读取时序第 1 表。限定 5 人以上单位、调查行业合计、现金工资总额。实际工资采用原表公布的同比，平减指数为剔除自有住房估算租金的综合 CPI。确报 `before` 保存同月初报，`previous` 保存同一版的上月同比。只见一种版本时不补造另一版。

另实测 2026 年 4 月历史回填，全国两项核心分别为 1.4%、1.9%，能源 −4.0%，服务 1.2%。东京综合和核心均为 1.4%。工资从[初报的 3.5%、1.9%](https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/r08/2604p/2604p.html)修订至[确报的 3.6%、2.0%](https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/r08/2604r/2604r.html)。尚未连续观察新一期发布、延迟和改期。

## 2024 至 2025 年工资原稿补核

北京时间 2026 年 12 月 28 日 18:49 核验 24 个月、48 份原稿、76 张工作表，新增名义与实际工资共 96 个观测。连同已有记录，两项均覆盖 2024 年 1 月至 2026 年 10 月，共 34 个月，逐月均有初报与确报。按[厚生劳动省档案说明](https://www.mhlw.go.jp/toukei/list/30-1a.html)，抽样调整等可能引起更晚修订。这里保留的是各期定日稿。

- 2024 年 1 月至 2025 年 2 月，名义工资读时序第 1 表，实际工资读第 6 表。两张表均核对同月和初报标记，只取 5 人以上单位的现金工资总额。第 6 表并列 30 人以上单位时仍按 5 人以上列取值。[2024 年 1 月初报](https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/r06/2401p/2401p.html)为 2.0%、−0.6%，注明属 4 月 2 日更正前原稿。[4 月 8 日确报](https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/r06/2401r/2401r.html)为 1.5%、−1.1%。
- 从 [2025 年 3 月](https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/r07/2503p/2503p.html)起，实际工资同比也在时序第 1 表，第 6 表改为各国对比。两种版式均核对剔除自有住房估算租金的综合 CPI 平减说明。2025 年 8 月及以前按令和年号识别日期，跨年后重新定位年份。

## 2024 至 2026 年商品贸易版本

本项目摘编自 [Trade Statistics of Japan, Ministry of Finance](https://www.customs.go.jp/toukei/shinbun/happyou_e.htm)。[采集器](../../server/collection/trade.ts)按月读取货物出口金额同比、进口金额同比与未季调差额。2024 年 1 月至 2026 年 11 月各有 35 期、122 版。此次补入 2024 和 2025 年的 90 份月报及 2026 年 1 至 10 月的 10 份中间稿，原有 20 份同期月报复核一致。下列版本按[日本海关的发布说明](https://www.customs.go.jp/toukei/sankou/howto/faq.htm)和原始文件标题区分。

| 版本 | 可核份数 | 定义及限制 |
| --- | ---: | --- |
| `initial` | 35 | 进出口初报。2024 年 1 至 5 月用日文原稿，其他月份用英文 XML |
| `second` | 31 | 出口详报、进口按商品编码的初报。2024 年 1 至 4 月未取得 |
| `full` | 32 | 进出口详报。2024、2025 年的 12 月未取得独立文件，2026 年 11 月截至核验时只见前两版 |
| `fixed` | 24 | 2024 和 2025 年的年度确定版，均为逐月表。已核发布日分别为 2025 年 11 月 13 日和 2026 年 11 月 12 日 |

英文 XML 逐版核对表名、版次、两年同月、原始金额、同比和差额，差额由百万日元除以 100 后得到亿日元。2024 年 1 至 5 月的初报 XML 返回 404，从[日文目录](https://www.customs.go.jp/toukei/shinbun/happyou.htm)核对当月速報概要的第一页总额，剔除数量指数和季调段。初报差额按原稿保留到整数亿日元。以 [2024 年 1 月初报](https://www.customs.go.jp/toukei/shinbun/trade-st/gaiyo2024_01.pdf#page=1)为例，出口与进口同比为 11.9%、−9.6%，差额为 −17,583 亿日元。[详报](https://www.customs.go.jp/toukei/shinbun/trade-st_e/2024/2024016e.xml)与[年度确定版](https://www.customs.go.jp/toukei/shinbun/trade-st_e/2024/2024017e.xml)的差额分别为 −17,665.41、−17,922.26 亿日元。未独立还原年度确定前全部确々报，缺失的中间版本保留为空。

工资、贸易和[日本 GDP](jpGdp.md)历史补录均按本机核完公开原稿的实际时间确定可见性。对同一批 185 版在隔离库重复写入及按原始响应刷新，两种复查均未追加多余版本。只读查询可运行以下命令。

```sh
npm run collect -- history-series .local/observed.sqlite jp.wages.real 2024-01 2026-10
npm run collect -- history-series .local/observed.sqlite jp.trade.balance 2024-01 2026-11
```

## 复测与使用范围

在仓库根目录运行 `node_modules/.bin/vitest run tests/phase-3/japan.test.ts tests/phase-3/trade.test.ts tests/phase-3/jpGdp.test.ts`。离线测试用模拟页面和表格单元格核对月份、地区、口径、缺项、负值、零值、版本、错链和限流。使用[共用工作簿读取器](../../server/collection/workbook.ts)、[分项校验](../../server/collection/japanTables.ts)和[共用 PDF 读取器](../../server/collection/pdfText.ts)。2024 年前五个月贸易初报的 PDF 需要本机 Python 及 pdfplumber。以下命令会访问公开来源并写入指定采集库。

```sh
npm run collect -- backfill .local/observed.sqlite jp-cpi 2026-11
npm run collect -- backfill .local/observed.sqlite jp-tokyo 2026-12
npm run collect -- backfill .local/observed.sqlite jp-wages 2026-10
```

本页为项目自行选取、翻译和整理的数据，保留原发布链接及用途说明。相关条款见[日本总务省统计局](https://www.stat.go.jp/info/riyou.html)、[e-Stat](https://www.e-stat.go.jp/terms-of-use)和[厚生劳动省](https://www.mhlw.go.jp/chosakuken/index.html)。仅取公开统计数字与定位信息，不归档整份工作簿、标识或其他第三方内容。
