# 美国联邦财政赤字

[官方 Monthly Treasury Statement](https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/) 表 1 汇总美国政府的预算内外收支。[采集器](../../server/collection/usBudget.ts)以 [Fiscal Data API 表 1](https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/mts/mts_table_1?filter=record_date:eq:2026-11-30&page%5Bsize%5D=100) 统计月末为检索条件，选取**当月支出减收入**，赤字为正，盈余为负。该序列按月记录，单位百万美元，未经季调。

## 口径核对

- 表 1 同时列出两个财年以及各自的累计值。依财年标题、父行 ID、序列、月份、行号和记录类型定位当期。10 月切换到新财年，前值取同一份月报的上一财年 9 月行。其余月份的前值取同版上月行。后续报告出现的上月修订不覆盖历史月报。
- 月报 PDF 用百万美元，API 的三个金额字段实际为带两位小数的美元数。按美分整数核对各月支出减收入等于当月赤字，再逐项核对财年累计与各月总和。转换为百万美元后，财年累计单独标在来源定位中。收入或支出低于十亿美元时暂停复核，防止来源将数值改成百万美元后误缩小。
- 验证记录日期和日历月末、当前财年一致。接口没有提供本次月报的精确发布时间，`releasedAt` 留空。首次成功取到数据时记录可知截点。同一期后来重新取得的更正值由现有采集流程追加版本。

## 实际采集结果

北京时间 2026-12-28 14:15，开发机从财政部 API 连续取得 2025 年 12 月至 2026 年 11 月十二份月报，逐份通过收支与累计校验。以下均为百万美元，显示至小数点后三位。

| 统计期 | 当月赤字 | 本版中的上月赤字 | 本财年累计赤字 |
| --- | ---: | ---: | ---: |
| 2026-04 | −215,024.140 | 164,100.314 | 953,554.799 |
| 2026-09 | 26,900.347 | 166,778.812 | 1,992,473.224 |
| 2026-10 | 404,063.548 | 26,996.088 | 404,063.548 |
| 2026-11 | 182,577.698 | 404,063.548 | 586,641.246 |

与[财政部 4 月报告第 5 页](https://fiscaldata.treasury.gov/static-data/published-reports/mts/MonthlyTreasuryStatement_202604.pdf#page=5)和[11 月报告第 5 页](https://fiscaldata.treasury.gov/static-data/published-reports/mts/MonthlyTreasuryStatement_202611.pdf#page=5)交叉核对，表 1 中当月收支差额的方向与取整金额均相符。10 月月报的 9 月值与 9 月月报不同，因此应分别保留。

运行 `node_modules/.bin/vitest run tests/phase-3/usBudget.test.ts` 离线验证。需要从官方取数时可用 `npm run collect -- backfill .local/observed.sqlite us-budget 2025-12 2026-11`。未逐期验证更早财年的表式、真实发布时延或连续无人值守运行。
