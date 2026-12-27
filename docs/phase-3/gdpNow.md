# 亚特兰大联储 GDPNow 模型估计

来源为 **Federal Reserve Bank of Atlanta** 的 [GDPNow 说明](https://www.atlantafed.org/research-and-data/data/gdpnow)及[历次模型更新](https://www.atlantafed.org/en/research-and-data/data/gdpnow/current-and-past-gdpnow-commentaries)。按项目页的个人及教育用途许可和[网站使用条款](https://www.atlantafed.org/en/terms-of-use)，仅在个人非商业学习中留存署名、目标季度、更新日、模型值及出处。不复用 Blue Chip 调查、图表、第三方数据或原文段落，不向外分发。一般条款对转载另有向公共事务部门提供副本的要求，未进行对外转载或联系。未核实大规模定时抓取许可。

`us.gdpnow` 表示实际 GDP 季调环比折年增速的模型估计，单位为 %。该估计会随新信息变化，可能在目标季结束后更新。它与美国经济分析局（BEA）正式统计、官方预测及市场调查共识分开，不能用于填补实际 GDP、生成事实快讯或计算相对调查的预期差。

[采集器](../../server/collection/gdpNow.ts)一次读取公开历史页，仅从标明目标季、实际 GDP、季调年率及日期的估计句中取值。每个更新日单独保留为 `model.YYYY-MM-DD`。日程中的时间属于底层经济数据，无法确定模型的精确发布时间。因此计划发布和实际发布时刻均留空，按抓取时刻判断系统何时可用。重复日期、日期与正文不符、明确撤销或更正等异常停止该季写入并转人工核对。历史页移除旧记录本身不证明该估计已经撤销，已存记录不会自动删除。

2026 年 12 月 28 日北京时间在版本页实测，2026 年一至四季度分别识别出 15、20、21、13 次更新。三季度估计最后一次在 10 月 28 日，四季度第一次在 10 月 29 日。离线样本保留四季度 12 月 17 日的 1.5% 和 12 月 23 日的 0.8%，均在 `2026-12-27T19:20:51.304Z` 读到，后者与当时的项目首页一致。这些计数是该次页面可见的记录数，不证明所有历史变更均可复原。撤销和错误状态仅经离线模拟。

在根目录运行第一条命令离线复测。第二条只读一次公开页，输出指定目标季的模型更新数。

```sh
node_modules/.bin/vitest run tests/phase-3/gdpNow.test.ts --reporter=verbose
node --input-type=module -e "import {fetchGdpNow} from './server/collection/gdpNow.ts'; console.log((await fetchGdpNow('2026-Q4')).length)"
```
