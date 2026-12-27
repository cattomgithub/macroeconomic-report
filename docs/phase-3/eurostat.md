# Eurostat 现行序列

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
