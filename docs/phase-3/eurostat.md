# Eurostat 现行序列

**HICP 默认口径已在 [P3 补核](#地区口径复核)改为 EA**。下文首次实测及旧冲突记录保留当时的地区代码和核验时间。GDP、贸易、就业等地区代码保持不变。

[Eurostat 数据接口说明](https://ec.europa.eu/eurostat/en/web/user-guides/data-browser/api-data-access/api-introduction)明确常规接口只提供最新版。这里的时间截点从本地取得并核验结果时开始。重建历史初值仍要查[第一阶段的定日公告](../phase-1/README.md)或查询当时已留存的版本。

## 取数范围与实测

下表由本项目摘编自 Eurostat，取数日为 2026-12-27（UTC），单位均为百分比。链接指向滚动更新的现行序列。Eurostat 不对中文整理及解读负责。

| 序列与口径 | 统计期 | 实测值 | 取得时刻（UTC） | 数据集更新时间 |
| --- | --- | --- | --- | --- |
| [HICP 全项目同比](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?lang=en&time=2026-03&geo=EA21&unit=RCH_A&coicop18=TOTAL)，月度，ECOICOP 第 2 版 | 2026-03 | 欧元区 21 国 2.6 | 18:31:57.402 | 2026-12-17 11:00 +01:00 |
| [实际 GDP 季环比](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/namq_10_gdp?lang=en&time=2026-Q1&geo=EA21&geo=DE&geo=FR&unit=CLV_PCH_PRE&s_adj=SCA&na_item=B1GQ)，链式量，季节与日历调整，未折年 | 2026-Q1 | 欧元区 21 国 0，德国 0.4（p，暂定），法国 −0.2 | 18:31:58.405 | 2026-12-23 11:00 +01:00 |

[采集适配器与冻结样本](../../server/collection/eurostat.ts)只接受 2026 年起的月或季度。请求按统计期选择数据集，限制在表中对应的地区。按 [JSON-stat 2.0](https://json-stat.org/format/) 核对维度与索引，使用响应中的地区位置定位数值。保留零值，缺项跳过，整批无值返回空集合。错单位、错频率、错地区、重复位置或数值不是数字时整批转人工核对。

`locator` 记录数据集、报告期、地区、标志码及数据集更新时间。保留 `p` 等原始标志。数据集更新可涉及其他期次，不能用于推断某一统计期的官方发布时间。`releasedAt` 和 `plannedAt` 为空，`timeBasis` 为 `retrieval`，`knownAt` 与 `firstSeenAt` 取本机采集时刻。

离线执行 `npm exec -- vitest run tests/phase-3/eurostat.test.ts` 可核对实测样本、索引重排、稀疏缺值、临时与估算标志、无效维度、限流和错误响应。未测试所有历史期次或真实修订窗口。

## P3 历史范围

2026 年 12 月 28 日，按 [Eurostat Statistics API](https://ec.europa.eu/eurostat/en/web/user-guides/data-browser/api-data-access/api-getting-started/api) 的 `sinceTimePeriod` 和 `untilTimePeriod` 含首尾读取。每个请求限一个数据集下一个分组、最多 12 个月或 12 个季度。单期仍用 `time`。按维度顺序与成员索引同时还原系列、时间和状态，不能假定最后一维一定是时间。只有标签、单元格为空或时间轴缺期都不补值。

[HICP 口径说明](https://ec.europa.eu/eurostat/cache/metadata/en/prc_hicp_esms.htm)区分 2026 年生效的 ECOICOP 第 2 版、指数基期 2025=100 与以往的分类。此前月份可见重算历史，2024 年起也可见新分类的专表，但欧元区范围从 2026 年起才包括保加利亚。[2026 年 3 月月报](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-16042026-ap)列明 EA21 成员。本次仍从 2026 年开始，不回填 2024、2025 年重算行作为当时的 EA21 首发。所取 HICP 是全项目及三个特殊分组的年变化率，单位 %，没有从基期点数自行换算。

2026 年现行表一次读取 8 个分组，各分组 1 个请求。共 76 个有值的分组期次、14 个指标、124 条观测。以下时间均为 UTC。同一请求内所有期次共享收到整份响应的时间。它与数据库新增行数、原稿核查时间分别计量。

| 分组 | 可用期次 | 观测数 | 收到响应 |
| --- | --- | ---: | --- |
| HICP 全项目 | 1–11 月 | 11 | 09:17:14.119 |
| HICP 核心、能源、服务 | 1–11 月 | 33 | 09:17:16.834 |
| 欧元区、德国、法国实际 GDP | 一至三季度 | 9 | 09:17:19.639 |
| 失业率 | 1–10 月 | 10 | 09:17:21.888 |
| 零售量 | 1–10 月 | 10 | 09:17:24.453 |
| 德国制造业产出 | 1–10 月 | 10 | 09:17:27.085 |
| 欧元区区外出口、进口、差额 | 1–10 月 | 30 | 09:17:29.697 |
| 消费者信心 | 1–11 月 | 11 | 09:17:32.822 |

失业率和零售量的时间轴截至 11 月，但对应地区的 11 月观测为空。欧元区一季度、法国二季度 GDP 环比均为真实零值，德国三个季度均有暂定标记。与原有 8 组冻结样本重叠的观测及标志逐项一致。[Eurostat 标志表](https://ec.europa.eu/eurostat/data/database)中 `b` 为断点，`d` 为定义差异，`e` 和 `p` 分别为估算和暂定。按具体成员读取，支持[组合标志](https://ec.europa.eu/eurostat/en/web/user-guides/data-browser/data-selection-display/tables)。非空值附预测、缺失、保密或无法识别的状态时拒收。

## 快报、首次正式月报与现值

[按月核对模块](../../server/collection/euroHistory.ts)以 22 份定日原稿为快报和首次正式月报依据。每份取欧元区总项、剔除能源食品酒烟的核心项、能源、服务四个同比列，合计 88 个单元格。原稿可能随后更正，现有网页不能证明更正前一刻的页面内容。保留稿件日期和原始 URL，不推造解禁时分。原稿证据在本机核查完成时刻 `2026-12-28T09:24:03.000Z` 后才可见。早期快报和月报之差按两个发布阶段记录，Eurostat 不将此差异列为统计修订。

| 统计月 | 快报原稿 | 正式月报原稿 |
| --- | --- | --- |
| 2026-01 | [2026-02-04](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-04022026-ap) | [2026-02-25](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-25022026-ap) |
| 2026-02 | [2026-03-03](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-03032026-ap) | [2026-03-18](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-18032026-ap) |
| 2026-03 | [2026-03-31](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-31032026-ap) | [2026-04-16](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-16042026-ap) |
| 2026-04 | [2026-04-30](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-30042026-ap) | [2026-05-20](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-20052026-ap) |
| 2026-05 | [2026-06-02](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-02062026-ap) | [2026-06-17](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-17062026-ap) |
| 2026-06 | [2026-07-01](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-01072026-ap) | [2026-07-17](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-17072026-ap) |
| 2026-07 | [2026-07-31](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-31072026-ap) | [2026-08-19](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-19082026-ap) |
| 2026-08 | [2026-09-01](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-01092026-ap) | [2026-09-17](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-17092026-ap) |
| 2026-09 | [2026-10-02](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-02102026-ap) | [2026-10-16](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-16102026-ap) |
| 2026-10 | [2026-11-04](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-04112026-ap) | [2026-11-18](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-18112026-ap) |
| 2026-11 | [2026-12-01](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-01122026-ap) | [2026-12-17](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-17122026-ap) |

分别查询[首次发布专表](https://ec.europa.eu/eurostat/databrowser/product/page/prc_hicp_fpd)的全项目和三个分项，核对 `FLS`、`FIN` 和月度时间索引。另以明确的版本和期次参数对 2 至 7 月交叉核对现行表与专表各一次。连同前述 8 个请求，共 12 次 Statistics API 读取。专表与原稿的 88 个对应单元格中有 13 个不符，快报 7 个，月报 6 个。专表仅留差异旁证，不写入正式观测。以 [4 月快报](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-30042026-ap)和 [4 月月报](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-20052026-ap)为例，两者全项目均为 3.0%，本次专表两条均为 3.1%。[Eurostat 更正记录](https://ec.europa.eu/eurostat/web/hicp/information-data)另说明 1 月的首次发布专表曾被错误更新，4 月 24 日恢复原版本。

现行表的 44 条观测保留为 `current`。与最初正式月报不同的 6 条中，以下两条有明确的后续更正说明。

- 2 月服务同比从 3.4% 更新至 3.3%，见[7 月 1 日稿件的德国权重说明](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-01072026-ap)。
- 9 月能源同比从 18.9% 更新至 19.0%，见[11 月 18 日更正说明](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-18112026-ap)。

其余 4 条与后续定日稿重列的历史数也不一致。对本次具体版本标注冲突，不直接改数。警告同时核对统计期、指标、接收时刻、版本类型和数值，不自动延续至未来更正。

| 统计期与指标 | 定日正式稿及后续稿重列 | 本次现值 | 后续稿依据 |
| --- | ---: | ---: | --- |
| 5 月能源 | 10.8% | 10.9% | [10 月 16 日](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-16102026-ap) |
| 6 月能源 | 8.5% | 8.6% | [12 月 17 日](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-17122026-ap) |
| 6 月服务 | 3.2% | 3.3% | [12 月 17 日](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-17122026-ap) |
| 7 月全项目 | 2.9% | 3.0% | [12 月 17 日](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-17122026-ap) |

表格与说明由本项目摘编自 Eurostat，Eurostat 不对中文翻译、比较或处理结果负责。可运行 `node_modules/.bin/vitest run tests/phase-3/euroHistory.test.ts tests/phase-3/eurostat.test.ts tests/phase-3/euro-extension.test.ts` 离线复查。

## 地区口径复核

2026 年 12 月 28 日，使用同一请求中的两个 `geo` 成员复核 2026 年 1 至 11 月的总项、核心、能源、服务同比。单位 `RCH_A`、分类 `coicop18`、时间区间相同。[Eurostat HICP 方法手册表 11.4.28](https://ec.europa.eu/eurostat/documents/3859598/18594110/KS-GQ-24-003-EN-N.pdf#page=336)将 `EA` 列为随成员变化的官方欧元区总体，固定成员组供分析用。虽然 2026 年两者都含 21 国，同比仍涉及上年成员范围和链式计算。以前定日稿定位中的 EA21 指当年成员数，不能据此把统计接口也指定为固定成员。

| 2026 年复核 | 变动成员 EA | 固定 21 国 EA21 |
| --- | --- | --- |
| [首次发布专表，FLS 与 FIN](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_fpd?lang=en&sinceTimePeriod=2026-01&untilTimePeriod=2026-11&geo=EA&geo=EA21&unit=RCH_A&coicop18=TOTAL&coicop18=TOT_X_NRG_FOOD&coicop18=NRG&coicop18=SERV)，10:42:20.812 UTC | 与 22 份原稿的 88 个数值全部相同 | 与原稿有 13 项差异 |
| [现行表](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?lang=en&sinceTimePeriod=2026-01&untilTimePeriod=2026-11&geo=EA&geo=EA21&unit=RCH_A&coicop18=TOTAL&coicop18=TOT_X_NRG_FOOD&coicop18=NRG&coicop18=SERV)，10:42:17.233 UTC | 44 项中 42 项与首次正式稿相同，另两项有前述更正依据 | 同两项有更正依据，另四项重现前表差异 |

已单独用 EA 重取 3 月总项、10 月三个分项作为离线复测样本。再以全年已公布的 11 个月为区间，分别取[总项](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?lang=en&sinceTimePeriod=2026-01&untilTimePeriod=2026-11&geo=EA&unit=RCH_A&coicop18=TOTAL)和[三个分项](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?lang=en&sinceTimePeriod=2026-01&untilTimePeriod=2026-11&coicop18=TOT_X_NRG_FOOD&coicop18=NRG&coicop18=SERV&geo=EA&unit=RCH_A)。两组可知时间依次是 10:45:49.129 和 10:45:51.887 UTC。合计 6 次官方 API 访问。全量复核完成后，历史接口的 `evidence.fixedComposition` 保留原对照。未将地区差额写成统计修订。

仅对 HICP 四个指标新增 `current.ea`。该版优先于旧 `current`，两类后续重读独立留版。原稿仍用于快报和首次正式稿。按旧截点仍能重现原始警告。选到不同地区口径的混合窗口时返回 `basis_mismatch`，不静默拼接。区间仅有旧 EA21 任务成功时，`history-plan` 会把该期重新列入计划。本次未把分类切换前的现行重算历史加入主序列。

上述数据由本项目摘编自 Eurostat。地区比对与翻译由本项目负责。
