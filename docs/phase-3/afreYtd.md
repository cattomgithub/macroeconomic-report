# 年初至季末社会融资规模增量

**稿件来源为中国人民银行网站。** [季度采集器](../../server/collection/afreYtd.ts)复用[金融统计数据报告的目录和文章校验](../../server/collection/pbc.ts)，按统计季定位 3、6、9 或 12 月报告，核实标题、页面日期、定日链接和北京时间。金融统计合并稿要求第二节标题和正文初步统计共同指向同一年初至季末累计额，单位为万亿元。更早的增量专稿另按下节规则核实。单月流量、余额、同比增减额、分部门贷款均不能替代。

| 统计季 | 原稿与累计口径 | 累计万亿元 | 页面标注的北京时间 |
| --- | --- | ---: | --- |
| 2025-Q4 | [全年](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026011509294440745/index.html) | 35.60 | 2026-01-15 14:59:40 |
| 2026-Q1 | [一季度](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html) | 14.83 | 2026-04-13 17:00:00 |
| 2026-Q2 | [上半年](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026071512340454869/index.html) | 20.84 | 2026-07-15 15:00:09 |
| 2026-Q3 | [前三季度](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026101415422529740/index.html) | 27.46 | 2026-10-14 17:00:04 |

以上四份定日原稿于北京时间 2026-12-28 14:07 由开发机直连实测。以本次取得原文的时刻作为历史回填可知截点，前值留空。季度 `cn.afre.ytd` 与月度 `cn.afre.stock` 共用事件族，按报告期分别记录。独立的[月增量表](pbc.md)使用 `cn.afre.monthly`。新报告沿用现有目录发现逻辑，未核验目录外其他旧版及定时批量采集许可。

离线运行 `node_modules/.bin/vitest run tests/phase-3/afreYtd.test.ts tests/phase-3/pbc.test.ts`。如需从官方重新回填，可用 `npm run collect -- backfill .local/observed.sqlite cn-afre-ytd 2025-Q4 2026-Q3`。

## P3 补充的 7 个季度

稿件来源为中国人民银行网站。补核后的累计序列从 2024 年一季度连续至 2026 年三季度。前 6 份是调查统计司的社融增量专稿，按标题、统计期、首次出现的累计总额、单位及增量定义核对。2025 年三季度使用金融统计数据报告第二节并核对小节标题和正文。下表为页面北京时间，实际读取时间为 2026 年 12 月 28 日 18:43 至 18:44 之间。均沿用当时原稿的初步统计，即使后来的年度增量表已调整过月度数据，也不将其重加后覆盖季稿。

| 定日稿 | 当年累计（万亿元） | 发布时间 |
| --- | ---: | --- |
| [2024 年一季度](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/cbaf9d4deb874483adeb72163ba97b7b/index.html) | 12.93 | 2024-04-12 18:42:00 |
| [2024 年上半年](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/b041fc0852834d2fb4badd164b3228dd/index.html) | 18.1 | 2024-07-12 17:00:00 |
| [2024 年前三季度](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/37fce88395f94291b223bde31bce878a/index.html) | 25.66 | 2024-10-14 17:00:00 |
| [2024 年全年](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/55758b7d91ee4fcf8b79adc16cc87b13/index.html) | 32.26 | 2025-01-14 15:07:30 |
| [2025 年一季度](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025080618505029659/index.html) | 15.18 | 2025-04-13 17:00:00 |
| [2025 年上半年](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025080618505047467/index.html) | 22.83 | 2025-07-14 15:00:00 |
| [2025 年前三季度](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/dded7449c74144a19171f582bec9ed36/index.html) | 30.09 | 2025-10-15 17:00:03 |

可以使用 `node server/collect.ts history-series .local/observed.sqlite cn.afre.ytd 2024-01 2026-09` 只读复查。不同自然年间的滚动差额仍按累计重置停算。
