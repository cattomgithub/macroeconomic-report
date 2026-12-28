# 美国实际 GDP、PCE 与货物和服务贸易

数据来自 U.S. Bureau of Economic Analysis（BEA），贸易数据由 U.S. Census Bureau 和 BEA 联合发布。依据 [BEA 使用说明](https://www.bea.gov/about/policies-and-information/linking)保留机构与原稿链接，仅摘录统计数值和必要定位。[BEA National Accounts 历史归档](https://apps.bea.gov/histdata/histChildLevels.html?HMI=7&oldDiv=National%20Accounts)说明该库仅供研究，历史估计可能已被修订。本次采用公开定日新闻稿和对应发布版的表格，不需要 API 密钥。

## 实际 GDP 与贡献

[采集器](../../server/collection/bea.ts)逐版核对稿件标题、统计季、解禁时间与主表的季调环比折年率（SAAR）。[工作表解析](../../server/collection/beaTables.ts)读取同一发布日期的 NIPA 1.1.2 季表 `T10102-Q`，要求原表发布日期、期末季度、行号、序列码、单位和 GDP 总增速与本期原稿一致。第 1 行为增速，第 2、11、15 行为对实际 GDP 增长的贡献。表中的 `previous` 取本版上季列。GDP 总增速的 `before` 取本次原稿中同季上一版列，分项修订需对照各版本。若工作簿尚未归档，保留已核实的总增速，分项待同步。

| 2026 年一季度版本 | 美东解禁时刻 | GDP 折年率 | 个人消费贡献 | 设备投资贡献 | 净出口贡献 | 同版工作簿 |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| [初值](https://www.bea.gov/news/2026/gdp-advance-estimate-1st-quarter-2026) | 4 月 30 日 08:30 EDT | 2.0% | 1.08 个百分点 | 0.88 个百分点 | −1.30 个百分点 | [4 月 30 日归档](https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI/2026/Q1/Advance_April-30-2026/Section1all_xls.xlsx) |
| [第二次估计](https://www.bea.gov/news/2026/gdp-second-estimate-and-corporate-profits-1st-quarter-2026) | 5 月 28 日 08:30 EDT | 1.6% | 0.95 个百分点 | 0.88 个百分点 | −1.25 个百分点 | [5 月 28 日归档](https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI/2026/Q1/Second_May-28-2026/Section1all_xls.xlsx) |
| [第三次估计](https://www.bea.gov/news/2026/gdp-third-estimate-industries-corporate-profits-state-gdp-and-state-personal-income-1st) | 6 月 25 日 08:30 EDT | 2.1% | 0.37 个百分点 | 0.81 个百分点 | −0.37 个百分点 | [6 月 25 日归档](https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI/2026/Q1/Third_June-25-2026/Section1all_xls.xlsx) |

上述三项只覆盖部分增长贡献，不应相加为 GDP 总增速。三次估计后若有年度更新，原稿和归档仍按原发布日期保留，不追认后续现行序列为第三次估计。

### P3 历史 GDP

[历史发布核验](../../server/collection/beaGdpHistory.ts)覆盖 2024 年一季度至 2025 年三季度。2026 年 12 月 28 日另核实 20 份原稿及同日工作簿，增加 80 条观测。连同 2025 年四季度至 2026 年三季度，已有连续 11 个季度、32 个版本，四项指标逐版齐全。下表列实际 GDP 的季调环比折年率。每个百分数均链接当次原稿。

| 统计季 | 首次估计 | 第二次估计 | 第三次估计 | 更新估计 |
| --- | ---: | ---: | ---: | ---: |
| 2024-Q1 | [1.6%](https://www.bea.gov/news/2024/gross-domestic-product-first-quarter-2024-advance-estimate) | [1.3%](https://www.bea.gov/news/2024/gross-domestic-product-first-quarter-2024-second-estimate-and-corporate-profits) | [1.4%](https://www.bea.gov/news/2024/gross-domestic-product-third-estimate-corporate-profits-revised-estimate-and-gdp-industry) | — |
| 2024-Q2 | [2.8%](https://www.bea.gov/news/2024/gross-domestic-product-second-quarter-2024-advance-estimate) | [3.0%](https://www.bea.gov/news/2024/gross-domestic-product-second-estimate-corporate-profits-preliminary-estimate-second) | [3.0%](https://www.bea.gov/news/2024/gross-domestic-product-third-estimate-corporate-profits-revised-estimate-and-gdp-0) | — |
| 2024-Q3 | [2.8%](https://www.bea.gov/news/2024/gross-domestic-product-third-quarter-2024-advance-estimate) | [2.8%](https://www.bea.gov/news/2024/gross-domestic-product-third-quarter-2024-second-estimate-and-corporate-profits) | [3.1%](https://www.bea.gov/news/2024/gross-domestic-product-third-estimate-corporate-profits-revised-estimate-and-gdp-1) | — |
| 2024-Q4 | [2.3%](https://www.bea.gov/news/2025/gross-domestic-product-4th-quarter-and-year-2024-advance-estimate) | [2.3%](https://www.bea.gov/news/2025/gross-domestic-product-4th-quarter-and-year-2024-second-estimate) | [2.4%](https://www.bea.gov/news/2025/gross-domestic-product-4th-quarter-and-year-2024-third-estimate-gdp-industry-and) | — |
| 2025-Q1 | [-0.3%](https://www.bea.gov/news/2025/gross-domestic-product-1st-quarter-2025-advance-estimate) | [-0.2%](https://www.bea.gov/news/2025/gross-domestic-product-second-estimate-corporate-profits-preliminary-estimate-1st-quarter) | [-0.5%](https://www.bea.gov/news/2025/gross-domestic-product-1st-quarter-2025-third-estimate-gdp-industry-and-corporate-profits) | — |
| 2025-Q2 | [3.0%](https://www.bea.gov/news/2025/gross-domestic-product-2nd-quarter-2025-advance-estimate) | [3.3%](https://www.bea.gov/news/2025/gross-domestic-product-2nd-quarter-2025-second-estimate-and-corporate-profits-preliminary) | [3.8%](https://www.bea.gov/news/2025/gross-domestic-product-2nd-quarter-2025-third-estimate-gdp-industry-corporate-profits) | — |
| 2025-Q3 | [4.3%](https://www.bea.gov/news/2025/gross-domestic-product-3rd-quarter-2025-initial-estimate-and-corporate-profits) | — | — | [4.4%](https://www.bea.gov/news/2026/gross-domestic-product-3rd-quarter-2025-updated-estimate-gdp-industry-and-corporate) |

[BEA 关于第三季度发布的说明](https://apps.bea.gov/scb/issues/2026/01-january/0126-charting-economy.htm)确认，因联邦政府停摆，2025 年三季度原计划的初估和二估由 12 月 23 日的 Initial 取代，翌年 1 月 22 日发布 Updated。库内仅保存 `initial` 和 `updated` 两版，不把更新稿误记为第二或第三次估计。

历史原稿按各自的规范地址、标题、定日及纽约解禁时间核实。部分 2024 年初次估计网页的第一张表只讲平均修订或发布日期，增长率取正文并与同次季表核对。复核稿的上版值来自同一稿的相邻版本列，采集整季时再核上版原稿。工作簿仅采用当次原稿所列文件，并在一次下载中核对 Contents 发布日期与 [Table 2 季表](../../server/collection/beaTables.ts)的年度、季度、单位、行号和名称。表 2 对应第 1、2、30、43 行，和 NIPA 1.1.2 的行号不同。

另按已有 NIPA 归档命名查验，20 版中有 3 份可按该路径取得。[2024 年三季度二估](https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI/2024/Q3/Second_November-27-2024/Section1all_xls.xlsx)、[2025 年一季度初估](https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI/2025/Q1/Advance_April-30-2025/Section1all_xls.xlsx)、[2025 年三季度更新稿](https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI/2025/Q3/Updated_January-22-2026/Section1all_xls.xlsx)的本季和上季四项数值与原稿工作簿全部一致。其余路径返回缺页，故历史采集仅需原稿和对应发布包。未纳入后续年度修订的其他历史版本。用 `node server/collect.ts history-series .local/observed.sqlite us.gdp.annualized 2024-01 2026-09` 可离线复核。

## 月度数据

- [2026 年 3 月个人收入与支出](https://www.bea.gov/news/2026/personal-income-and-outlays-march-2026)于 4 月 30 日 08:30 EDT 解禁。PCE 物价指数环比 0.7%、同比 3.5%，剔除食品能源后分别为 0.3%、3.2%。环比按月变化，正文和表格须一致。上月环比均为 0.4%，稿内未列同比前值，留空。[BEA 口径说明](https://www.bea.gov/news/pio-release-additional-information)区分月度变化与金额的季调折年水平。
- [3 月货物和服务贸易](https://www.bea.gov/news/2026/us-international-trade-goods-and-services-march-2026)于 5 月 5 日 08:30 EDT 解禁。[当次工作簿](https://www.bea.gov/sites/default/files/2026-05/trad0326.xlsx) Exhibit 1 中当月季调出口、进口和差额为 320,859、381,165、−60,307 百万美元。分别与原稿十亿美元摘要核对，金额按国际收支口径，未经价格调整。出口减进口与公布差额相差 1 百万美元，符合表内取整说明，保留原差额。跳过累计行，前值取同表明确标为修订的相邻月。

### P3 历史 PCE

历史补采按 BEA 定日原稿的报告月、网页标题、解禁文本及价格段落分别核对总体与核心 PCE 价格指数环比、同比。2024 年 1 月至 2025 年 11 月共 23 个统计月、22 份原稿、92 条观测。2026 年 12 月 28 日取得其中 19 份网页，另复用同一天已读取的 2025 年 7、8、9 月稿。额外查阅 2 份同日链接的工作簿用于核验。原稿当时的公布时间、网页读取时间与本机完成解析的时间分开保留。后续版本可能修订，不能把上一期第一次公布的值填成这一版的前值。

| 时段 | 核验依据和处理 |
| --- | --- |
| 2024 年 1–11 月 | [1 月原稿](https://www.bea.gov/news/2024/personal-income-and-outlays-january-2024)等按五个月列、价格区块及环比和同比小标题取值，双方各自的同版前月列作前值。先定位总体与核心句首，再排除正文中的商品和服务分项 |
| 2024 年 12 月、2025 年 1 月 | [12 月](https://www.bea.gov/news/2025/personal-income-and-outlays-december-2024)和[1 月](https://www.bea.gov/news/2025/personal-income-and-outlays-january-2025)的 HTML 稿没有摘要表。仅在这两个明确日期的原稿使用四项完整正文数字，前值为空。[12 月联表](https://www.bea.gov/sites/default/files/2025-01/pi1224.xlsx)、[1 月联表](https://www.bea.gov/sites/default/files/2025-02/pi0125_0.xlsx)的表 5、7 对应数据与正文一致，但后者 Contents 页的年份写作 2024，未用作发布日依据 |
| 2025 年 2–9 月 | [9 月原稿](https://www.bea.gov/news/2025/personal-income-and-outlays-september-2025)等只有前月至本月的单列摘要，按表头核对起止月名及两项环比，前值为空 |
| 2025 年 10、11 月 | [BEA 合并公告](https://www.bea.gov/news/2026/personal-income-and-outlays-october-and-november-2025)于 2026 年 1 月 22 日 10:00 EST 解禁。表格按 October、November 分列并与两段正文核对。10 月没有同版前值，11 月用合并稿的 10 月列与同比段落作前值。两期均标注 BEA 对 10 月缺失的 BLS 价格采用估算，不补写 BLS CPI |

[2024 年 5 月](https://www.bea.gov/news/2024/personal-income-and-outlays-may-2024)总体与 [2025 年 3 月](https://www.bea.gov/news/2025/personal-income-and-outlays-march-2025)总体、核心的月环比共三项在原表按一位小数列为 0.0%。正文描述实际变化幅度低于 0.1%，只采用表中明确的舍入值，不能据此断言未舍入价格完全不变。

通常解禁时刻为纽约 08:30。仅对[2024 年 10 月](https://www.bea.gov/news/2024/personal-income-and-outlays-october-2024)、2025 年 3 月、2025 年 9 月及 10、11 月合并稿匹配已核实的四个 10:00 解禁日期。按美国东部时区校验星期、夏令时和解禁截点。离线复查使用 `node_modules/.bin/vitest run tests/phase-3/pceHistory.test.ts tests/phase-3/bea.test.ts`。

## 初次验证与限制

2026 年 12 月 28 日北京时间完成真实回放，样本仅保留 5 份发布的 19 条观测。原稿解禁时刻按美东时区核对，另记实际读取和完成核验时间。历史回填不能证明系统当时已看到发布。另以真实原稿验证了 2025 年四季度初值及 12 月跨年贸易和 PCE、2026 年三季度全部三版及 11 月 PCE、10 月贸易。未确认其他年份及版式。网址变更、合并期、缺少可核对的精确变化值或表头不匹配时不推测数据，403、429 立即停止，不用 FRED 补齐。

[工作簿读取器](../../server/collection/workbook.ts)限制 HTTPS、重定向、响应长度和超时。压缩体上限 8 MiB，预检 ZIP 目录声明的总大小不超过 64 MiB、条目不超过 512 个、单项不超过 16 MiB。只读指定工作表，拒绝宏字段，不写文件。按 npm 元数据核对的 `read-excel-file` 9.3.32 为 MIT，支持 Node 18 以上，2026-12-22 更新，解包约 2.25 MB。目录检查复用其已有的 `fflate` 0.8.4。两者均仅用于服务端，不进入浏览器。

第一条离线复测，第二条读取真实原稿及工作簿并输出发布数，不写库。

```sh
node_modules/.bin/vitest run tests/phase-3/bea.test.ts tests/phase-3/beaGdpHistory.test.ts --reporter=verbose
node --input-type=module -e "import {fetchUsGdp,fetchPce,fetchUsTrade} from './server/collection/bea.ts'; console.log((await fetchUsGdp('2026-Q1')).length,(await fetchPce('2026-03')).length,(await fetchUsTrade('2026-03')).length)"
```
