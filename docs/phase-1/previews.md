# 发布前调查报道核对

## 12 月 PMI 发布前观察

**01:51 更新。** 49.45 已核到万得一致预测系列，样本为四家机构。富途日历与宏观系列仍有分歧。详见[来源追查与历史对照](pmi-forecast.md)及[本期核验快照](pmi-2026-12-observation.json)。下表保留此前各轮观测。

Mac mini 于北京时间 **2026-12-28 00:32:47.628** 收到富途经济日历的一条中国官方制造业 PMI 候选。查询 `quote_economic_calendar_search`，关键词 `PMI`，取一页 30 条。与官方时点相符的有 3 条，排除非制造业和综合指标后剩余 1 条。下表保留本次个人研究所需的读数和出处。

| 证据 | 观察结果 | 能确认的内容 |
| --- | --- | --- |
| [Wind 宏观专用日历](wind-calendar.md) | 00:44:20 收到 M0017126，报告期 2026-12，预测 49.45，前值 49.4，公布值空，单位 % | 12 月 31 日 09:30，与官方日程一致。数据来源于 Wind Alice 万得金融数据服务 |
| 富途 MCP 单条候选 | 预测 49.5，前值 49.4，公布值空。事件时间为北京时间 12 月 31 日 09:30 | 预测在事件前可见。00:29:01 的第一次单条观察与本次相同 |
| [富途宏观历史](https://open.futunn.com/api/quote/macro-and-events/macro-indicator-history) | 01:36:05，系列 1003000042 的预测为 49.3，前值 49.4，公布值空 | 数据日期为 12 月 1 日，按月标记 2026 年 12 月，发布时间同为 12 月 31 日 09:30。该预测与富途搜索结果不同 |
| [长桥证券事件预告](https://longbridge.com/zh-CN/events/3498415) | 页面标注 12 月 24 日，预测 49.5，前值 49.4 | 两处读数相符，底层调查是否独立未知 |
| 引自国家统计局网站 www.stats.gov.cn 的[11 月原稿](https://www.stats.gov.cn/sj/zxfbhjd/202611/t20261130_1965955.html)及[日程表](https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html) | 11 月制造业 PMI 为 49.4%，12 月月报计划 12 月 31 日 09:30 发布 | 日程与前值均相符。统计局没有为供应商预测作背书 |

**01:36 联调**。Wind 预测 49.45、富途搜索 49.5、富途宏观历史 49.3。三个值并列记录，富途两个渠道标记为 `source_conflict`。日历搜索标题未明确标出月份，单位栏空，已通过富途同刻宏观历史和原始统计表[独立核实口径](wind-calendar.md)。国家统计局是统计发布机构。没有证据表明这些预测来自同一调查或只差四舍五入。仍缺调查机构、样本、汇总方式与实际调查时间，不能认定为调查共识或计算预期差。用 `node scripts/phase-1/calendar.mjs --mac cts4 indicators 中国 2026-12-31` 在发布前按需复查，旧的 `futunn-pmi-study` 只查搜索行。

## 历史预告回查

2026 年 12 月 28 日（北京时间）回查了四组路透预告正文。**报道早于官方发布，项目取得这些报道的时间晚于官方发布。** 这些资料用于验证调查口径、时间顺序和旧版前值。没有本项目事前保存的快照，不能据此回填 [发布样本](releases.json) 的 `consensus`、计算预期差或改写[已审 CPI 样稿](cpi-replay.md)。

### 报道与官方发布时间

日期均为 2026 年。美国官方时刻为美东夏令时（EDT，UTC−4），当日 08:30 对应北京时间 20:30。Investing.com 的下列页面未在时间旁标明时区，原样记录其钟点。同题转载站 MarketScreener 明示 EDT，仅用其可见标题和时间核对报道先后，两个站的时间分开记录。美国调查的开始、截止时刻和样本量未从这些预告中核实。

| 报告期与对象 | 可读的路透正文及网页标注时间 | 另一次转载的时间证据 | 官方时点 |
| --- | --- | --- | --- |
| 3 月中国官方制造业 PMI | [路透财经早报，新浪转载](https://finance.sina.com.cn/wm/2026-03-31/doc-inhsvshh5867907.shtml)，3 月 31 日 07:30 | [英文版](https://www.investing.com/news/standard/chinas-factory-activity-seen-returning-to-expansion-in-march-reuters-poll-4586790)，3 月 30 日 02:59 发布，03:07 更新 | [国家统计局](https://www.stats.gov.cn/sj/zxfb/202603/t20260331_1962889.html)，3 月 31 日 09:30 北京时间 |
| 3 月美国非农 | [就业预告](https://www.investing.com/news/economy-news/us-employment-growth-likely-rebounded-in-march-war-casting-shadow-over-labor-market-4596857)，4 月 3 日 00:11 发布，00:12 更新 | [同题时间](https://www.marketscreener.com/news/us-employment-growth-likely-rebounded-in-march-war-casting-shadow-over-labor-market-ce7e51ddde8aff22)，4 月 3 日 00:01 发布，00:12 更新（EDT） | [BLS 首报](https://www.bls.gov/news.release/archives/empsit_04032026.htm)，4 月 3 日 08:30 EDT |
| 3 月美国 CPI | [通胀预告](https://ca.investing.com/news/economy-news/us-consumer-inflation-expected-to-have-surged-in-march-amid-iran-war-4558402)，4 月 10 日 00:04 发布，05:29 更新 | [同题时间](https://www.marketscreener.com/news/us-consumer-inflation-expected-to-have-surged-in-march-amid-iran-war-ce7e50d8dc81f323)，4 月 10 日 00:03 发布，05:24 更新（EDT） | [BLS 表 A](https://www.bls.gov/news.release/archives/cpi_04102026.htm)，4 月 10 日 08:30 EDT |
| 4 月美国 CPI | [通胀预告](https://www.investing.com/news/economy-news/us-consumer-inflation-expected-to-have-increased-further-in-april-amid-iran-war-4678951)，5 月 12 日 00:05 发布，00:06 更新 | [同题时间](https://www.marketscreener.com/news/us-consumer-inflation-expected-to-have-increased-further-in-april-amid-iran-war-ce7f5bd9de8ef123)，5 月 12 日 00:02 发布，00:09 更新（EDT） | [BLS 表 A](https://www.bls.gov/news.release/archives/cpi_05122026.htm)，5 月 12 日 08:30 EDT |

### 口径及前值

**中国官方制造业 PMI。** 路透中文报道明确给出 28 家机构的预估中值 50.1，英文报道列出 2 月前值 49.0。独立的 RatingDog 调查不并入。引自[国家统计局网站 www.stats.gov.cn](https://www.stats.gov.cn/sj/zxfb/202603/t20260331_1962889.html)表 1，3 月官方制造业 PMI 经季节调整为 50.4%。预告按指数读数表述，官方按百分数列示。两者都不表示制造业产出的增长率。未核实调查收集的准确截止时间。

**美国非农。** [4 月 1 日 08:20 EDT 的路透报道](https://fixedincome.fidelity.com/ftgw/fi/FINewsArticle?id=202604010820RTRSNEWSCOMBINED_L1N40J11E_1)已写明对 3 月非农就业增加 60,000 人的调查预测，4 月 3 日的预告再次给出相同数值。同稿的 ADP 私营就业和 BLS 私营就业预测均不代替非农总量。官方口径为季调后非农就业人数的月度增减，各次发布时可知的数值如下。

| BLS 发布日 | 2 月就业增减（人） | 3 月就业增减（人） |
| --- | ---: | ---: |
| [3 月 6 日](https://www.bls.gov/news.release/archives/empsit_03062026.htm) | −92,000，预告采用的旧前值 | 尚未发布 |
| [4 月 3 日](https://www.bls.gov/news.release/archives/empsit_04032026.htm) | −133,000，随 3 月首报修订 | +178,000，首报 |
| [5 月 8 日](https://www.bls.gov/news.release/archives/empsit_05082026.htm) | −156,000，再次修订 | +185,000，首次修订 |
| [6 月 5 日](https://www.bls.gov/news.release/archives/empsit_06052026.htm) | 本稿修订段未涉及 | +214,000，再次修订 |

**美国 CPI。** 路透预告明确把总体环比与经济学家调查关联，另列总体同比和剔除食品、能源后的核心预测。没有逐项确认聚合方法和季调标记。下表按预告中的月份及比较周期摘录，官方数据采用 CPI-U 季调环比、未季调同比，前值取当次 BLS 原稿。

| 数值来源 | 总体环比 | 总体同比 | 核心环比 | 核心同比 |
| --- | ---: | ---: | ---: | ---: |
| 3 月原稿中的 2 月前值 | 0.3% | 2.4% | 0.2% | 2.5% |
| [3 月路透预告](https://ca.investing.com/news/economy-news/us-consumer-inflation-expected-to-have-surged-in-march-amid-iran-war-4558402) | 0.9% | 3.3% | 0.3% | 2.7% |
| [3 月 BLS 发布值](https://www.bls.gov/news.release/archives/cpi_04102026.htm)，亦为 4 月原稿前值 | 0.9% | 3.3% | 0.2% | 2.6% |
| [4 月路透预告](https://www.investing.com/news/economy-news/us-consumer-inflation-expected-to-have-increased-further-in-april-amid-iran-war-4678951) | 0.6% | 3.7% | 0.3% | 2.7% |
| [4 月 BLS 发布值](https://www.bls.gov/news.release/archives/cpi_05122026.htm) | 0.6% | 3.8% | 0.4% | 2.8% |

4 月预告提到核心环比存在向上舍入至 0.4% 的可能，报道的预测仍是 0.3%。不能因后来官方公布了 0.4% 而替换预告数字。

## 后续取证窗口

引自[国家统计局网站 www.stats.gov.cn 的日程表](https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html)和 [BLS 2027 年 1 月日历](https://www.bls.gov/schedule/2027/01_sched.htm)，2026 年 12 月中国 PMI、美国非农、美国 CPI 分别计划于北京时间 **12 月 31 日 09:30、2027 年 1 月 8 日 21:30、1 月 13 日 21:30** 发布。需在临近时复核日程。

发布前应把调查机构、统计期、指标、单位、调整方式、聚合方式、调查截止证据、报道时间、项目实际接收时间和出处分开保存。调查期不详时明确留空。网页发布时间最多能证明该预测当时已被报道，不能代替调查截止时间或本项目的接收时间。实际取证状态见[复测记录](follow-up.md)。
