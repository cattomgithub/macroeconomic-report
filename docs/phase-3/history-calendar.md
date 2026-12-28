# P3 交易日历与历史窗口

2026 年 12 月 28 日核对。[日历](../../server/collection/historyCalendar.ts)以来源当地的报价或操作日期为键。`expected` 表示该日按已核日历应有观测，`closed` 表示周末或该来源明确停报，`unknown` 表示年份或品种未核。日历仅用于检查日期，实际收到的原稿、采集时间和可知截点仍决定某个值能否使用。查询历史窗口时不倒填日历对应的值。

## 规则与来源

| 适用序列 | 年份 | 依据及特殊日期 |
| --- | --- | --- |
| 美债名义与实际收益率 | 2022 至 2026 | 按 SIFMA [美国固收历史日历](https://www.sifma.org/resources/general/us-holiday-archive)与[当年安排](https://www.sifma.org/resources/general/holiday-schedule)区分整日休市和提前收盘。美国财政部的[2023 年 4 月](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?field_tdr_date_value_month=202304&type=daily_treasury_yield_curve)和[2026 年 4 月](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?field_tdr_date_value_month=202604&type=daily_treasury_yield_curve)均保留当年耶稣受难日读数。[2025 年 1 月 9 日](https://www.sifma.org/news/press-releases/sifma-recommends-early-market-close-on-january-9-2025-for-the-national-day-of-mourning-in-honor-of-former-president-carter)提前收盘，也保留报价 |
| 纽约联储隔夜逆回购 | 2022 至 2026 | 依据[公开市场操作安排](https://www.newyorkfed.org/markets/domestic-market-operations/monetary-policy-implementation/repo-reverse-repo-agreements)核对营业日。结合美债整日休市与纽约联储特别通知。除 2026 年 [7 月 3 日](https://www.newyorkfed.org/markets/opolicy/operating_policy_260618)等全天停做日外，[2023 年 4 月 7 日](https://www.newyorkfed.org/markets/opolicy/operating_policy_230308)和[2026 年 4 月 3 日](https://www.newyorkfed.org/markets/opolicy/operating_policy_260312)也无计划操作。[2025 年 1 月 9 日](https://www.newyorkfed.org/markets/opolicy/operating_policy_250102a)维持正常计划 |
| ECB 欧元参考汇率 | 2022 至 2026 | 依[ECB 参考汇率说明](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)和 [TARGET 运行日历](https://www.ecb.europa.eu/paym/target/t2/html/index.en.html)，排除周末、元旦、耶稣受难日、复活节星期一、5 月 1 日和 12 月 25、26 日。美元和日元均采用欧洲央行参考日 |
| 日本财务省 10 年与 30 年收益率 | 2022 至 2027 | 依据[日本银行假期规则](https://www.boj.or.jp/en/about/outline/holi.htm)，排除周末、国民祝日和补假、12 月 31 日至 1 月 3 日。按[财务省说明](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/qa.htm)，最早在次一营业日东京 09:30 接受报价。例 2026 年 9 月 18 日后有连休，最早 24 日 09:30。12 月 30 日对应次年 1 月 4 日。未核年份仍保留旧版周末下界，窗口不标记日历完整 |

日本法定假日逐年核对国立天文台《暦要項》的 [2022](https://eco2.mtk.nao.ac.jp/koyomi/yoko/2022/rekiyou221.html)、[2023](https://eco2.mtk.nao.ac.jp/koyomi/yoko/2023/rekiyou231.html)、[2024](https://eco2.mtk.nao.ac.jp/koyomi/yoko/2024/rekiyou241.html)、[2025](https://eco2.mtk.nao.ac.jp/koyomi/yoko/2025/rekiyou251.html)、[2026](https://eco2.mtk.nao.ac.jp/koyomi/yoko/2026/rekiyou261.html)及 [2027 年表](https://eco2.mtk.nao.ac.jp/koyomi/yoko/2027/rekiyou271.html)。2026 年 9 月 22 日处于两个国民祝日之间，按日本公告纳入假日。

## 公开文件逐日检查

本轮直接比较每类来源返回的日期集合与上述日历。表内按日期计数，两个期限或币种分别核对，不将同一天重复相加。2026 年以各文件最新实际日期为止，未计未来排期。

| 来源 | 2024 | 2025 | 2026 截至 | 2026 计划截至该日 |
| --- | ---: | ---: | --- | ---: |
| [美国财政部名义与实际曲线](treasury.md) | 各 250 | 各 249 | 12 月 24 日 | 各 246 |
| [ECB 美元与日元参考率](ecb.md) | 各 256 | 各 255 | 12 月 24 日 | 各 252 |
| [日本财务省日债](jgb.md) | 245 | 243 | 12 月 25 日 | 239 |
| 纽约联储 ON RRP | 250 | 249 | 12 月 24 日 | 245 |

本轮文件中的报价日符合已核排期。纽约联储 2026 年 4 月另有[首轮 21 天记录](README.md)，本轮不重复下载，其他 11 个月核到 224 天。对 2022 和 2023 年只核对日历与个别例外，不宣称已完整回填。

### 隔夜逆回购附注

[纽约联储说明](https://www.newyorkfed.org/markets/rrp_faq)将提交总额和中标总额分开。项目按中标额 `totalAmtAccepted` 除以一亿，另核 Treasury 分项。2026 年 9 月 21 日[官方结果](https://markets.newyorkfed.org/api/rp/results/search.json?startDate=2026-09-01&endDate=2026-09-30)附注称因未结算交易，实际结算额比成交额少 100 万美元。[采集器](../../server/collection/rrp.ts)保留中标额，另把结算差说明写入定位字段。只接受明确的附注格式、正差额且不超过中标额，其他说明转人工核实。仍排除小额演练。复核后 9 月有 21 个常规操作日。

© 2026 Federal Reserve Bank of New York. Content from the New York Fed subject to the [Terms of Use at newyorkfed.org](https://www.newyorkfed.org/privacy/termsofuse). 换算由本项目完成。

## 滚动窗口

[趋势和历史分位](../../server/collection/derived.ts)先通过[历史截点批量选版](../../server/data/store.ts)提取 2 至 252 个不同统计期，保留输入 ID 和最新可知时间。验证失败时返回空值与原因。趋势为末值减首值。历史分位包含当前值及并列值，分母为窗口内有效观测数。

- `calendar_checked` 表示窗口内的每个自然日均按日历核过。境内指数依据截点前同花顺最近一版逐日开市记录，须完整覆盖日期。一个漏采日和一个异常假日行情不能相互抵消。`period_checked` 表示周、月或季度序列逐期相邻。GDPNow 按目标季度选版。`observed_only` 仅按可见观测滚动，用于尚无完整日历的日频品种与非固定频率项目，不能据此认定日期齐全。
- 不足指定条数为 `insufficient_history`，窗口中缺期、停报日出现报价或已知观测被撤回为 `incomplete_window`。缺目标期为 `missing_input`。年初累计额与累计增量跨自然年返回 `cumulative_reset`，避免把年初归零当作本期变化。
- 同一窗口跨字典生效期或[中国价格指数 2026 年 1 月换基](nbs.md)返回 `basis_mismatch`。对 [Eurostat](eurostat.md) 分指标识别状态，定义差异 `d`、窗口中途的断点 `b` 同样阻断，允许自新段首期开始。已核实的未决 HICP 冲突自核实后返回 `source_conflict`，仅针对比对过的那个版本，后续更正需另核。

离线复测用 `node_modules/.bin/vitest run tests/phase-3/historyCalendar.test.ts tests/phase-3/derived.test.ts tests/phase-3/jgb.test.ts tests/phase-3/rrp.test.ts`。日历和窗口测试使用合成数据，实际库的回填与版本验收另见本轮阶段记录。

## 欧洲国债报价和交易日

本次复核期从 2024 年开始，早于 2024 年及晚于 2026 年的日历返回 `unknown`。两类日历独立于 ECB 参考汇率，也不将报价日期当作对外发布时刻。

| 观测来源 | 2024 年实有 / 应有 | 2025 年实有 / 应有 | 2026 年实有 / 应有 | 2026 年截止 |
| --- | ---: | ---: | ---: | --- |
| SWEA 德国 10 年 | 251 / 251 | 249 / 249 | 248 / 248 | 12 月 23 日 |
| SWEA 法国 10 年 | 251 / 251 | 249 / 249 | 248 / 248 | 12 月 23 日 |
| 意大利央行 BMK0200 | 251 / 254 | 252 / 253 | 234 / 234 | 11 月 30 日 |

- 德法按 [SWEA 国际市场利率说明](https://www.riksbank.se/en-gb/statistics/interest-rates-and-exchange-rates/explanations--interest-rates-and-exchange-rates/international-market-rates/)使用瑞典银行营业日。对照[瑞典法定假日](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-1989253-om-allmanna-helgdagar_sfs-1989-253/)和[中央银行对银行日的定义](https://www.riksbank.se/globalassets/media/nyheter--pressmeddelanden/pressmeddelanden/2020/bilagor/201117/general-terms-and-conditions-for-the-riksbanks-purchases-of-corporate-bonds-via-bid-procedure-2020_1.pdf#page=1)，另除仲夏节前夕、平安夜和除夕。德法每条序列分别核对所需报价。该日历仅说明 SWEA 的日期覆盖，不能代表德国或法国各交易场所的全部本地开休市安排。
- 意大利按 MTS Italy 现金债券 [2024 年交易日历](https://www.mtsdata.com/content/trading_calendars/2024/mtsitaly.php)、[2025 年交易日历](https://static-prod.mtsmarkets.com/public/2024-10/MTS_Cash%20Markets-Calendar-for-Website_301024%20%281%29.pdf#page=2)及 [2026 年交易日历](https://static-prod.mtsmarkets.com/public/2025-12/MTS_Cash%20Markets-Calendar-for-Website_051225.pdf#page=2)检查。平安夜和除夕可结算但不开市。按月发布日表，排除尚未结束的本月。
- 10:45:58.728 UTC 重读 [BMK0200](https://a2a.bancaditalia.it/infostat/dataservices/export/EN/CSV/ALL/CUBE/BANKITALIA/DIFF/BMK0200)，2024 年 3 月 4 日、8 月 15 日、12 月 23 日及 2025 年 8 月 15 日的六列均为空。未见 MTS 将这四天列为休市，故计为可核交易日缺报价。空白原因未确认，不用其他期限、其他来源或前值补齐。按原文件日期做利差交集，趋势和分位跨任一空日返回 `incomplete_window`。旧任务曾成功但日历复核不全时，历史计划会重新列出该月。

Source: Sveriges Riksbank。意大利数据由本项目摘自 Banca d’Italia 统计数据库。
