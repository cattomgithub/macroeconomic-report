# 美联储 H.4.1 周三余额

数据来自 Board of Governors of the Federal Reserve System。按[2026 年 4 月 9 日 H.4.1 原稿](https://www.federalreserve.gov/releases/h41/20260409/)表 5 和续表核对 **4 月 8 日星期三的时点余额**。表 1 同一行另有 748,376 百万美元的周内日均值，不能用来替代财政部一般账户的周三余额。

| 指标 | 表 5 行名 | 原值（百万美元） | 项目换算（亿美元） |
| --- | --- | ---: | ---: |
| `us.fed.assets` | Total assets | 6,693,871 | 66,938.71 |
| `us.tga` | U.S. Treasury, General Account | 697,079 | 6,970.79 |

[采集器](../../server/collection/fed.ts)将百万美元除以 100。两条发布共用来源与观察日，各自保留行名。离线样本 `fedSample` 记录读完原稿的 UTC 时间 `2026-12-27T18:39:27.282Z`，用于 `firstSeenAt` 和 `knownAt`。原始精确发布时间留空，不能据此推算 4 月的发现延迟。

依据[美联储发布日程](https://www.federalreserve.gov/releases/h41/)，H.4.1 通常在周四下午发布，遇联邦假日可能推迟。按统计月枚举纽约当天之前的周三，只查询次日周四的固定归档，包括月末周三对应的下月首日。404 保留缺口，不自行猜测改期。正式模式下部分周可读时记录 `missing_week`，整月无数据则为 `no_data`。403、429 或其他错误立即停止当批读取，适配器不重试。

原稿会重复列示总资产与财政部一般账户。[第一阶段国家统计局解析器](../../scripts/phase-1/nbs-pmi.mjs)提供了按定日表头、栏目和行名核对的先例。这里限定为已核实的 H.4.1 模板，逐一校验标题日期、表 5 标题及续表标记、原始单位、周三列日期与单元格的表头引用。错列、缺值、重复匹配、模板变化转人工核查。未引入通用 HTML 解析依赖。

按[美联储网站使用说明](https://www.federalreserve.gov/disclaimer.htm)注明来源，仅摘录未另行标记权利限制的官方统计数字及出处。不使用标识、第三方素材或嵌入官方网页。计算结果由本项目负责。

## 复测

2026 年 12 月 28 日北京时间，Node.js 逐一访问 2026 年 4 月 2、9、16、23、30 日归档。5 次均为 HTTP 200，返回 5 个周三的 10 条余额记录。4 月 8 日两项与上表一致。403、429、节假日缺口和错误列以离线模拟覆盖，未验证实际改期。可从仓库根目录分别运行离线测试与联网只读核对。

```sh
node_modules/.bin/vitest run tests/phase-3/fed.test.ts --reporter=verbose
node --input-type=module -e "import {fetchFed} from './server/collection/fed.ts'; const rows = await fetchFed('2026-04'); console.log(rows.map(r => [r.period, r.family, r.observations[0].value]))"
```
