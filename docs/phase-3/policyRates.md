# 美联储、欧洲央行和日本银行政策利率

[采集器](../../server/collection/policyRates.ts)按决议所在月份查询各央行目录，按当地决议日保存每次会议的利率。公告另列的执行日或生效日写入 `locator`。查询决议日取得的是会议公布的目标，追溯交易当天实际执行的利率时还需核对生效日。没有决议的月份留空。

## 2026 年实测范围

北京时间 2026 年 12 月 28 日 14:08 至 14:12，开发机联网核对三家央行各 8 次会议，共 24 份决议、40 条原始观测。下表为 12 月的[回放样本](../../server/collection/policyRates.ts)，以百分数列示。

| 命令中的来源名 | 决议原稿 | 目标利率 | 执行或生效日 |
| --- | --- | --- | --- |
| `fed-rates` | [美联储 12 月 9 日声明](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm)和[实施说明](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a1.htm) | 联邦基金目标区间 4.00% 至 4.25% | 12 月 10 日 |
| `ecb-rates` | [欧洲央行 12 月 17 日决定](https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261217~97b834c192.en.html) | 存款便利 2.75%，主要再融资 2.90% | 12 月 23 日 |
| `boj-rates` | [日本银行 12 月 18 日决议第 1 页](https://www.boj.or.jp/en/mopo/mpmdeci/mpr_2026/k261218a.pdf) | 无担保隔夜拆借利率目标在 1.50% 附近 | 12 月 21 日 |

- **美国**。以 [FOMC 会议日历](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm)定位定日声明，核对美东解禁时刻、夏令时和同日实施说明中对交易台的指令。分数利率转换成十进制，目标上下限必须在两份文件中一致。准备金利率、贴现率、异议委员提出的数值均不入目标区间。
- **欧元区**。从[年度目录](https://www.ecb.europa.eu/press/govcdec/mopo/2026/html/index_include.en.html)定位原稿，按公告中三项政策利率的顺序取前两项。发生调整时使用原稿明示的生效日。维持不变时从[官方利率表](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/key_ecb_interest_rates/html/index.en.html)取当时已生效的最近一行，核对三项利率。例如 [10 月 29 日决议](https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261029~9a493adf17.en.html)对应 9 月 16 日生效的利率。项目按同一份决议中主要再融资利率减存款便利利率，再乘 100，得到 12 月利差 15 基点。
- **日本**。从[日本银行年度目录](https://www.boj.or.jp/en/mopo/mpmdeci/state_2026/index.htm)取得决议 PDF。1 月和 3 月先核对 HTML 入口中的同日 PDF 链接。只读[首页](../../server/collection/pdfText.ts)的政策委员会通过条款，利率调整取新操作指引的生效日，排除补充存款、贷款工具和其他资产操作日期。声明未单列生效日时原样注明。

欧洲央行和日本银行原稿没有在已核字段中给出精确发布时间，`releasedAt` 留空。回填统一以本次核验时刻为可知截点，尚未实测真实发布时间延迟、临时会议、网站版式变化及 2026 年以前的完整历史。网站访问受限时遵循[采集调度](../../server/collection/schedule.ts)的暂停规则。

来源为[美联储理事会](https://www.federalreserve.gov/disclaimer.htm)、[欧洲中央银行](https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html)和[日本银行](https://www.boj.or.jp/en/copyright.htm)。本项目摘录统计事实、出处和时间供个人研究，派生利差由项目计算。没有保存原文全文、图像或标识，未核实大规模自动抓取和商业再分发许可。

## 复核

开发机使用 Node.js 26、已有的 jsdom 和 pdfplumber。离线执行 `node_modules/.bin/vitest run tests/phase-3/policyRates.test.ts` 和 `npm run build`。10 项测试在本地及纽约时区通过，覆盖目标区间冲突、旧版日期、变更与维持、错期、限流、重复入库、历史截点和跨版利差拦截。另将 24 份实测记录写入隔离测试库并重复导入，5 个指标各保留 8 个决议日，8 条欧央行利差均为 15 基点，质量异常记录为 0。

下列回填命令会读取官方来源并写入指定的本机采集库。

```sh
npm run collect -- backfill .local/observed.sqlite fed-rates 2026-12
npm run collect -- backfill .local/observed.sqlite ecb-rates 2026-12
npm run collect -- backfill .local/observed.sqlite boj-rates 2026-12
npm run collect -- derive .local/observed.sqlite ea.mro_dfr 2026-12-17
```

## P3 的历史决议

2024–2026 年[美联储](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm)和欧洲央行各核到 24 次决议。欧洲央行[2024 年 6 月原稿](https://www.ecb.europa.eu/press/pr/date/2024/html/ecb.mp240606~2148ecdb3c.en.html)先列主要再融资利率，存款便利利率排第三。[9 月决定](https://www.ecb.europa.eu/press/pr/date/2024/html/ecb.mp240912~67cb23badb.en.html)分别说明三项利率及两段利差，历史表日期还带脚注。按当期字段名和生效日核实，不能沿用现今排列顺序。

日本银行[2024 年 7 月 31 日原稿](https://www.boj.or.jp/en/mopo/mpmdeci/mpr_2024/k240731a.pdf)把货币市场操作方针和国债购买计划合并发布。核对无担保隔夜利率段落及 8 月 1 日生效说明，至 2026 年 12 月共 20 份单点决议。此前的区间目标不取中点或端点补单值。
