# 美联储 H.4.1 周三余额

数据来自 Board of Governors of the Federal Reserve System。按[2026 年 4 月 9 日 H.4.1 原稿](https://www.federalreserve.gov/releases/h41/20260409/)表 5 和续表核对 **4 月 8 日星期三的时点余额**。表 1 同一行另有 748,376 百万美元的周内日均值，不能用来替代财政部一般账户的周三余额。

| 指标 | 表 5 行名 | 原值（百万美元） | 项目换算（亿美元） |
| --- | --- | ---: | ---: |
| `us.fed.assets` | Total assets | 6,693,871 | 66,938.71 |
| `us.tga` | U.S. Treasury, General Account | 697,079 | 6,970.79 |

[采集器](../../server/collection/fed.ts)将百万美元除以 100。两条发布共用来源与观察日，各自保留行名。离线样本 `fedSample` 记录读完原稿的 UTC 时间 `2026-12-27T18:39:27.282Z`，用于 `firstSeenAt` 和 `knownAt`。原始精确发布时间留空，不能据此推算 4 月的发现延迟。

依据[美联储发布日程](https://www.federalreserve.gov/releases/h41/)，H.4.1 通常在周四下午发布，遇联邦假日可能推迟。按统计月枚举周三，用美联储的[归档清单](https://www.federalreserve.gov/releases/h41/releaseDates.json)或官方日程核定改期。其他周仍按周四候选日期查询，404 保留缺口。正式模式下部分周可读时记录 `missing_week`，整月无数据则为 `no_data`。403、429 或其他错误立即停止当批读取，适配器不重试。

原稿会重复列示总资产与财政部一般账户。[第一阶段国家统计局解析器](../../scripts/phase-1/nbs-pmi.mjs)提供了按定日表头、栏目和行名核对的先例。这里限定为已核实的 H.4.1 模板，逐一校验标题日期、表 5 标题及续表标记、原始单位、周三列日期与单元格的表头引用。错列、缺值、重复匹配、模板变化转人工核查。未引入通用 HTML 解析依赖。

按[美联储网站使用说明](https://www.federalreserve.gov/disclaimer.htm)注明来源，仅摘录未另行标记权利限制的官方统计数字及出处。不使用标识、第三方素材或嵌入官方网页。计算结果由本项目负责。

## P3 历史回填

数据来自 Board of Governors of the Federal Reserve System。2026 年 12 月 28 日访问[公开发布页](https://www.federalreserve.gov/releases/h41/)、日期清单、[H.4.1 SDMX 历史包](https://www.federalreserve.gov/releases/h41/data/FRB_h41_xml.zip)和[11 月 27 日归档](https://www.federalreserve.gov/releases/h41/20261127/)。四次只读请求，无须账号。统计表与文件在本机的读取时刻分开记录。

| 表 5 对应目标 | SDMX 序列代码 | 核对项 |
| --- | --- | --- |
| 合并后总资产 | `RESPPMA_N.WW` | `DISTRIBUTION=TOTC`，排除合并抵销前的 `RESPPA_N.WW` |
| 美国财政部一般账户 | `RESPPLLDT_N.WW` | `COMPONENT=DEPUSTG`、`DISTRIBUTION=TOT`，排除周平均数 |

[批量读取](../../server/collection/fed.ts)只解压 `H41_data.xml`，复用 fflate 与项目 XML 解析器。按期次提取前检查正式发布标记、FRB 发送方、代码、分类、周三时点、单位倍数、美元币种和有效数据状态。保留零值，拒绝重复日期、非周三、非法数值或口径混用。一次最多五年。现行历史表用 `current`，定日表 5 用 `weekly`。两者均保留实际接收时间，不用文件编制时间还原历史首发。

- 历史包在 `2026-12-28T09:24:20.087Z` 读完。2024 年 1 月 3 日至 2026 年 12 月 16 日共 155 个周三、310 条记录，各周与官方归档清单逐一对应。取前 117 个周三的 234 项用于 2024 年 1 月至 2026 年 3 月回填。其余月份优先沿用已核原稿。
- 2026 年 4 月 8 日及 11 月 25 日两期的总资产和一般账户均与原稿表 5 一致。11 月 25 日对应感恩节后 27 日发布，定日原稿读完于 `2026-12-28T09:24:22.988Z`，新增两条 `weekly` 记录。
- 2024 至 2026 年 12 月 17 日的已核改期归档分别为 2024 年 7 月 5 日和 11 月 29 日，2025 年 1 月 10 日、6 月 20 日、11 月 28 日和 12 月 29 日，2026 年 1 月 2 日和 11 月 27 日。跨年仍按前一年的周三归属。
- [2026 年 12 月官方日程](https://www.federalreserve.gov/newsevents/2026-december.htm)明确 24 日停发，23 日的周三余额改至美东 28 日 16:30，即北京时间 29 日 05:30。核查时未到这一时刻，未取数、未记漏周。到时只允许查验对应原稿，日程本身不给出余额或实际首发时刻。

离线复测用 `node_modules/.bin/vitest run tests/phase-3/fedHistory.test.ts tests/phase-3/fed.test.ts`。纽约联储隔夜逆回购另见[按日对齐与结算差额](history-calendar.md)。

## P4 改期检查

[常驻计划](p4.md)保留周五的常规检查，并对上文已核实的非周四归档，在归档日后的第一个北京时间日 05:55 检查周三余额所属月。已知最早时刻晚于该检查时刻时不会提前请求。2026 年 12 月 23 日对应的额外检查安排在 12 月 29 日周二 05:55。只在原件确认两行后才计入当周。归档日不明时不依据假期自行移位。

## 首轮复测

2026 年 12 月 28 日北京时间，Node.js 逐一访问 2026 年 4 月 2、9、16、23、30 日归档。5 次均为 HTTP 200，返回 5 个周三的 10 条余额记录。4 月 8 日两项与上表一致。403、429、节假日缺口和错误列以离线模拟覆盖，未验证实际改期。可从仓库根目录分别运行离线测试与联网只读核对。

```sh
node_modules/.bin/vitest run tests/phase-3/fed.test.ts --reporter=verbose
node --input-type=module -e "import {fetchFed} from './server/collection/fed.ts'; const rows = await fetchFed('2026-04'); console.log(rows.map(r => [r.period, r.family, r.observations[0].value]))"
```
