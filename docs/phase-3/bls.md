# 美国就业与 CPI 发布证据

**BLS 本站仍暂停复测。** 沿用[第一阶段访问记录](../phase-1/bls-access.md)的边界。已有原稿、公开索引中的表格片段、官方通知和国会整理资料分别保留来源及用途。未使用私人 PDF 或 FRED 下载。当前仅核查了[非农解析器](../../server/collection/bls.ts)与 [CPI 解析器](../../server/collection/cpi.ts)的离线样本和模拟响应，不能据此声称原稿在线入口已恢复。

## 日期和时间

[发布日历](../../server/collection/blsCalendar.ts)摘录美国白宫管理和预算办公室 [2026 年日历第 4 页](https://www.whitehouse.gov/wp-content/uploads/2025/09/pfei_schedule_release_dates_cy2026.pdf#page=4)与 [2027 年日历第 4 页](https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf#page=4)。两份年表均把这两类发布日期对应到上一个统计月。48 条计划中，46 条只有当地日期，状态为 `time_unconfirmed`。仅 2027 年 1 月 8 日就业和 1 月 13 日 CPI 有[第一阶段核过的月历时刻](../phase-1/wind-calendar.md)，对应 2026 年 12 月，均为美东 08:30、北京时间 21:30。年表可能改期，不能证明实际发布。

2026-12-27 18:59:40 UTC 单次读取美国劳工统计局 Bluesky 官方账号的公开通知，HTTP 200。核对了[10 月就业](https://bsky.app/profile/usbls.bsky.social/post/3mznin43ggk2l)、[11 月就业](https://bsky.app/profile/usbls.bsky.social/post/3n3tvlyaxh22z)和 [11 月 CPI](https://bsky.app/profile/usbls.bsky.social/post/3n4cyhc2zg22w)。没有访问通知中的链接。通知发布时间、平台索引时间和项目回查时间均不能用作原稿首次可用时间。

## 原稿核验和历史回放

非农支持定日 HTML，正文文本也可核验主项与修订。先核对解禁日、星期、08:30 美东时刻、发布编号年份和统计月。复用[第一阶段解析器](../../scripts/phase-1/bls.mjs)核对本月人数增减及前两个月修订的月份、方向与差额。主项的前值取上月本次修订后的增量。过去两个月分别保留各自的报告期、原值和新值。正文仅说“变化很小”时不自行填零。

就业分项仅从已识别的季调摘要 HTML 表读取。表 A 取全体失业率和劳动参与率，核对上期、当期和百分点变化。表 B 在月增减栏把千人换为人，核对总量与正文修订，再取私人部门。平均时薪限私人非农全体雇员，单位美元每小时。摘要表缺失时保留已核的主项与修订，未取到的分项不入库。已识别的错期、矛盾或单位错误转人工复核。

以下为项目摘编的 2026 年 10 月核对结果。依据 [BLS 11 月 6 日定日原稿](https://www.bls.gov/news.release/archives/empsit_11062026.htm)的公开检索片段、[国会联合经济委员会就业月报](https://www.jec.senate.gov/wp-content/uploads/Monthly-Employment-Update-website.html?v=20261218)表 1–3 及上述官方通知中可比的字段。原稿未完整取得，隔离回放标记 `vintage=indexed`、`firstSeenAt=null`，以解禁时间模拟可知截点，不认定为已核首发。同期非农 8 月由 133,000 人修订到 186,000 人，9 月由 29,000 人修订到 60,000 人。

| 季调指标 | 10 月 | 上月同版值 |
| --- | ---: | ---: |
| 非农新增（人） | 165,000 | 60,000 |
| 私人非农新增（人） | 159,000 | 78,000 |
| 失业率（%） | 4.1 | 4.2 |
| 劳动参与率（%） | 61.9 | 61.8 |
| 平均时薪（美元/小时） | 38.00 | 37.86 |

[JEC 旁证](../../server/collection/blsJec.ts)单独记录，私人就业上月一栏是人数水平，不能填作上月新增。2026 年 12 月 28 日北京时间，开发机单次读取 JEC 就业月表返回 403，停止该来源访问。月表网址滚动更新，解析时要求统计月匹配。JEC 通胀表仅在[公开检索的 PDF 表 1](https://www.jec.senate.gov/wp-content/uploads/Monthly-Inflation-Update-PDF.pdf#page=2)读到更高精度读数，未验证同口径 HTML。CPI 回放采用[第一阶段已核的 11 月定日原稿数字](../phase-1/reviewed-samples.md)。

## 复核命令

第一条只查看日历。另两条示例分别从本地标准输入导入已核实来源的 BLS 和 JEC 材料，需指定采集库。使用实际取得的原稿，测试夹具只供隔离回放。

```sh
npm run collect -- calendar
npm run collect -- nfp-file DB 2026-11-06 2026-10 < empsit_11062026.htm
npm run collect -- jec-file DB 2026-10 < employment_202610.html
```

离线运行 `npm exec -- vitest run tests/phase-3/cpi.test.ts tests/phase-3/bls.test.ts`。覆盖负数、前值、两期修订、日历跨年、解禁边界、错表、同名异口径栏目、旁证和访问拒绝。实际发布时延、日历后续调整和其他版式尚未验证。
