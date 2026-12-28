# 亚特兰大联储 GDPNow 模型估计

来源为 **Federal Reserve Bank of Atlanta** 的 [GDPNow 说明](https://www.atlantafed.org/research-and-data/data/gdpnow)及[历次模型更新](https://www.atlantafed.org/en/research-and-data/data/gdpnow/current-and-past-gdpnow-commentaries)。按项目页的个人及教育用途许可和[网站使用条款](https://www.atlantafed.org/en/terms-of-use)，仅在个人非商业学习中留存署名、目标季度、更新日、模型值及出处。不复用 Blue Chip 调查、图表、第三方数据或原文段落，不向外分发。一般条款对转载另有向公共事务部门提供副本的要求，未进行对外转载或联系。未核实大规模定时抓取许可。

`us.gdpnow` 表示实际 GDP 季调环比折年增速的模型估计，单位为 %。该估计会随新信息变化，可能在目标季结束后更新。它与美国经济分析局（BEA）正式统计、官方预测及市场调查共识分开，不能用于填补实际 GDP、生成事实快讯或计算相对调查的预期差。

[采集器](../../server/collection/gdpNow.ts)一次读取公开历史页，仅从标明目标季、实际 GDP、季调年率及日期的估计句中取值。每个更新日单独保留为 `model.YYYY-MM-DD`。日程中的时间属于底层经济数据，无法确定模型的精确发布时间。因此计划发布和实际发布时刻均留空，按抓取时刻判断系统何时可用。重复日期、日期与正文不符、明确撤销或更正等异常停止该季写入并转人工核对。历史页移除旧记录本身不证明该估计已经撤销，已存记录不会自动删除。

2026 年 12 月 28 日北京时间在版本页实测，2026 年一至四季度分别识别出 15、20、21、13 次更新。三季度估计最后一次在 10 月 28 日，四季度第一次在 10 月 29 日。离线样本保留四季度 12 月 17 日的 1.5% 和 12 月 23 日的 0.8%，均在 `2026-12-27T19:20:51.304Z` 读到，后者与当时的项目首页一致。这些计数是该次页面可见的记录数，不证明所有历史变更均可复原。撤销和错误状态仅经离线模拟。

## P3 历史更新

按[亚特兰大联储 GDPNow 常见问题](https://www.atlantafed.org/research-and-data/data/gdpnow)核对[官方工作簿](https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/gdpnow/GDPTrackingModelDataAndForecasts.xlsx)。仅取上线后的 `TrackingArchives` 工作表，按 `Forecast Date`、`Quarter being forecasted` 与 `GDP Nowcast` 取模型日期、目标季末和估计值。排除 `TrackingDeepArchives` 回测、`TrackRecord` 对比表、黄金调整模型、BEA 实绩和调查值。数据来源为 Federal Reserve Bank of Atlanta，仅供本人非商业学习。

2026 年 12 月 28 日 09:41:48.024 UTC 收到用于核验的工作簿。2024 年各季分别 40、37、41、39 次，2025 年分别 38、41、44、23 次，2026 年前三季分别 30、40、38 次，11 个目标季度合计 411 条。原表保留模型精度，目标季末可以早于估计日。季度内每个模型更新单独留版，未载入 2026 年四季度。具体估计公布时分仍未知，不能按模型日倒填可知时间。

本次另用 09:39:44.867 UTC 收到的评述页交叉核对。2025 年四季度至 2026 年三季度的 69 个评述更新日均能与工作簿同目标季、同日期配对，按一位小数全部一致。更早的评述有缺期、重复日期及文字变化，沿用原有严格校验，没有以其他预测补数。两来源重叠的更新只计一次。

此次手动读取评述页 1 次、工作簿 4 次。原有工作簿读取器上限为 8 MiB，第一次未通过。第二、三次分别核对较大文件结构和筛选指定字段。工作簿共 11,021,186 字节，ZIP 目录 262 项，声明解压后 47,794,934 字节。第四次于 09:44:33.950 UTC 使用正式入口 `fetchGdpNowHistory('2024-Q1','2026-Q3')` 复查，411 条与第三次逐条一致。

历史入口限定一个固定地址，压缩文件不超过 16 MiB，拒绝重复文件名、宏、异常路径、超 512 项目录或总展开量超 128 MiB 的文件。按工作簿的关系表只提取指定工作表及必需元数据，重新打包后交给原有受限阅读器。共享上限和定时任务均未改动。`parseGdpNowArchive` 只处理核过的历史工作表或三列投影。普通 `fetchGdpNow` 仍只读评述页，不能由它自动复原全部 411 条。新增离线测试见[工作表测试](../../tests/phase-3/gdpNowArchive.test.ts)。

在根目录运行第一条命令离线复测。第二条只读一次公开页，输出指定目标季的模型更新数。

```sh
node_modules/.bin/vitest run tests/phase-3/gdpNow.test.ts --reporter=verbose
node --input-type=module -e "import {fetchGdpNow} from './server/collection/gdpNow.ts'; console.log((await fetchGdpNow('2026-Q4')).length)"
```
