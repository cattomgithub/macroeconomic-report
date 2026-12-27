# 美国零售销售控制组

数据来自 U.S. Census Bureau [提前月度零售与餐饮销售调查（MARTS）历史归档](https://www.census.gov/retail/marts/historic_releases.html)。根据[普查局引用说明](https://www.census.gov/about/policies/citation.html)保留机构、报告号和统计期间。**控制组和环比均由本项目计算**。原表单位为百万美元，取同版季调后的当月提前估计及上月初步估计，未扣除物价变化。

[采集器](../../server/collection/retail.ts)核对发布 PDF 首页的统计期、解禁日期与时区、调整口径、两月总额和工作簿的来源日期。表 1 中的零售与餐饮总额减去汽车及零部件经销商（441）、建材及园艺用品（444）、加油站（447）和餐饮（722）。再独立加总剩余九个行业 442、443、445、446、448、451、452、453、454。两种结果必须精确相等，并核对总额减餐饮与零售小计一致。缺项、抑制标记、列错位或加总不一致均停止。环比按“当月减上月，再除以上月乘 100”计算，保留一位小数。

| 统计月 | 同版当月控制组金额 | 同版上月金额 | 环比 | 依据 |
| --- | ---: | ---: | ---: | --- |
| 2026 年 3 月 | 410,030 | 406,929 | 0.8% | [CB26-63](https://www2.census.gov/retail/releases/historical/marts/adv2603.pdf)、[表 1](https://www2.census.gov/retail/releases/historical/marts/rs2603.xlsx) |
| 2026 年 10 月 | 405,533 | 403,175 | 0.6% | [CB26-181](https://www2.census.gov/retail/releases/historical/marts/adv2610.pdf)、[表 1](https://www2.census.gov/retail/releases/historical/marts/rs2610.xlsx) |
| 2026 年 11 月 | 407,974 | 405,008 | 0.7% | [当前月报入口](https://www.census.gov/retail/sales.html)在 2026 年 12 月 28 日北京时间核到 CB26-203。链接随后会变化 |

11 月发布中的 10 月金额与 10 月首发不同，计算只使用各自版本。离线样本保留 3 月原稿，解禁时间为 4 月 21 日 08:30 EDT。真实联网复测通过上述三个统计期，未验证更早模板。当前链接只在查询紧邻上月且原稿月份准确匹配时使用。档案尚不可得时保留缺口。

```sh
node_modules/.bin/vitest run tests/phase-3/retail.test.ts --reporter=verbose
node --input-type=module -e "import {fetchRetail} from './server/collection/retail.ts'; console.log(await fetchRetail('2026-03'))"
```
