# 年初至季末社会融资规模增量

**稿件来源为中国人民银行网站。** [季度采集器](../../server/collection/afreYtd.ts)复用[金融统计数据报告的目录和文章校验](../../server/collection/pbc.ts)，按统计季定位 3、6、9 或 12 月报告，核实标题、页面日期、定日链接和北京时间。第二节标题和正文初步统计必须共同指向同一年初至季末累计额，单位为万亿元。单月流量、余额、同比增减额、分部门贷款均不能替代。

| 统计季 | 原稿与累计口径 | 累计万亿元 | 页面标注的北京时间 |
| --- | --- | ---: | --- |
| 2025-Q4 | [全年](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026011509294440745/index.html) | 35.60 | 2026-01-15 14:59:40 |
| 2026-Q1 | [一季度](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html) | 14.83 | 2026-04-13 17:00:00 |
| 2026-Q2 | [上半年](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026071512340454869/index.html) | 20.84 | 2026-07-15 15:00:09 |
| 2026-Q3 | [前三季度](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026101415422529740/index.html) | 27.46 | 2026-10-14 17:00:04 |

以上四份定日原稿于北京时间 2026-12-28 14:07 由开发机直连实测。以本次取得原文的时刻作为历史回填可知截点，前值留空。季度 `cn.afre.ytd` 与月度 `cn.afre.stock` 共用事件族，按报告期分别记录。独立的[月增量表](pbc.md)使用 `cn.afre.monthly`。新报告沿用现有目录发现逻辑，未核验目录外其他旧版及定时批量采集许可。

离线运行 `node_modules/.bin/vitest run tests/phase-3/afreYtd.test.ts tests/phase-3/pbc.test.ts`。如需从官方重新回填，可用 `npm run collect -- backfill .local/observed.sqlite cn-afre-ytd 2025-Q4 2026-Q3`。
