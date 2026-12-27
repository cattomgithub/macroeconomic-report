# 美国财政部日度收益率

[采集器](../../server/collection/treasury.ts)按纽约交易日期读取财政部的[名义收益率](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve&field_tdr_date_value_month=202604)和[实际收益率](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_real_yield_curve&field_tdr_date_value_month=202604)。同一天两张表分别记载采集时刻、下载地址和列名。个人研究仅摘录三项公开数值，保留 U.S. Department of the Treasury 署名。本次未启动报告生成或审阅任务，未对外分发或使用付费接口。

名义值是财政部平价曲线上的固定期限年化收益率，实际值来自通胀保值国债的实际收益率曲线。依据[方法说明](https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/treasury-yield-curve-methodology)与[口径问答](https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/interest-rates-frequently-asked-questions)，名义曲线采用每个交易日约 15:30 的指示性买价。该时刻无法证明具体发布时间。按日比较不得推断数据公布后几分钟内的市场反应。

| 指标 | 2026 年 4 月 CSV 与 XML 对应列 | 4 月 9 日 | 4 月 10 日 | 4 月 13 日 |
| --- | --- | ---: | ---: | ---: |
| `us.ust.2y` | [名义表](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/all/202604?type=daily_treasury_yield_curve&page=&_format=csv&field_tdr_date_value_month=202604) `2 Yr` / `BC_2YEAR` | 3.78% | 3.81% | 3.78% |
| `us.ust.10y` | 名义表 `10 Yr` / `BC_10YEAR` | 4.29% | 4.31% | 4.30% |
| `us.tips.10y` | [实际表](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/all/202604?type=daily_treasury_real_yield_curve&page=&_format=csv&field_tdr_date_value_month=202604) `10 YR` / `TC_10YEAR` | 1.95% | 1.95% | 1.92% |

2026 年 12 月 28 日（北京时间）以 Python 标准库读取上述两份 CSV，与财政部[月度 XML](https://home.treasury.gov/treasury-daily-interest-rate-xml-feed)按日交叉核对。4 月 22 个交易日、66 项一致，两种格式来自同一机构。离线样本 `treasurySample` 只保留表中 9 项。名义表于 `2026-12-27T18:30:40.369Z` 读完，实际表于 `2026-12-27T18:30:42.548Z` 读完。用各自的 UTC 时间填写 `firstSeenAt` 与 `knownAt`，计划和实际发布时间均留空。样本无法还原 4 月当时看到的历史版本。

Node.js 采集器另行读取 2026 年 4 月，6 条样本发布的数值和定位均匹配。还读取了 2025 年 12 月和 2026 年 12 月，分别返回 22 天及截至 24 日的 18 天。两个请求串行执行，HTTP 失败或格式异常即停止，未在适配器内重试。按列名取数，缺列、空值及 `N/A` 不补零，不用上个交易日填补缺口。来源标识不符、日期重复、非本月或晚于纽约采集日的行均转人工核查。

第一阶段 FRED 脚本针对固定表头和无引号数列。财政部 CSV 列名带引号，使用 [csv-parse 同步接口](https://csv.js.org/parse/api/sync/)读取小型月表。npm 元数据核对为 7.0.3、MIT、无运行依赖、2026-09-25 更新，解包 1,610,302 字节。仅用于 Node 后台，浏览器包体、键盘与辅助技术不受影响。

在根目录执行第一条做离线复测。第二条联网只读，输出三个月的数据量，不写库。

```sh
node_modules/.bin/vitest run tests/phase-3/treasury.test.ts --reporter=verbose
node --input-type=module -e "import {fetchTreasury} from './server/collection/treasury.ts'; for (const m of ['2026-04','2026-12','2025-12']) { const rows = await fetchTreasury(m); console.log(m, rows.length, rows.flatMap(r => r.observations).length) }"
```
