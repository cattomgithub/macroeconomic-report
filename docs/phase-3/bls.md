# 美国就业与 CPI 发布证据

**BLS 本站仍暂停复测。** 沿用[第一阶段访问记录](../phase-1/bls-access.md)的边界。已有原稿、公开索引中的表格片段、官方通知和国会整理资料分别保留来源及用途。已用[非农解析器](../../server/collection/bls.ts)在本机独立核对个人留存的原版 PDF。[CPI 解析器](../../server/collection/cpi.ts)已核原稿样本，归档入口仍未恢复验证。

## 日期和时间

[发布日历](../../server/collection/blsCalendar.ts)摘录美国白宫管理和预算办公室 [2026 年日历第 4 页](https://www.whitehouse.gov/wp-content/uploads/2025/09/pfei_schedule_release_dates_cy2026.pdf#page=4)与 [2027 年日历第 4 页](https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf#page=4)。两份年表均把这两类发布日期对应到上一个统计月。2026 年 12 月 28 日从公开索引逐条核对 [BLS 2026 年日历](https://www.bls.gov/schedule/2026/)和 [2027 年日历](https://www.bls.gov/schedule/2027/)。共 48 条，均标明美东 08:30。按纽约时区计算 UTC，自动区分夏令、冬令。2026 年 1 月就业和 CPI 的原定日期为 2 月 6 日和 11 日，BLS 更新为 2 月 11 日和 13 日。保留 OMB 的 `originalDate`，使用核过时刻的 BLS 日期调度。2027 年 1 月两项沿用[已核月历](../phase-1/wind-calendar.md)的来源链接。新增年份如果只有原定日期，保持 `time_unconfirmed`。日程仍可能改期，需要以原稿核定实际发布时间。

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

### 本机原版 PDF 核对

[3 月就业原版副本](../phase-1/bls-access.md)的前 5 页覆盖解禁时刻、首报、往期修订段和季调摘要表 A、B。本机 pdfplumber 解析确认 USDL-26-0580。表 A 的失业率 4.3%、参与率 61.9%，表 B 的私人部门新增 186,000 人、全体私人非农雇员平均时薪 37.38 美元。总量和前两月修订与第一阶段记录一致。核对摘要表中的月份、年份、千人单位和全体雇员口径，拒绝滚动三个月平均、错误工种或单位不明的行。

[本机校验命令](../../scripts/phase-3/check-nfp-pdf.ts)只输出核验字段。私人副本未放入项目。回放库按核对时刻补入这四个分项，早于补录时刻的查询仍只能看到原来保留的项目。采集库不写入上述回放值。

## JEC 独立旁证

按[美国国会联合经济委员会数据目录](https://www.jec.senate.gov/pages_rep/republicans/data/)的 [Employment Update](https://www.jec.senate.gov/pages_rep/republicans/data/republicans-employment-update/) 和 [Inflation Update](https://www.jec.senate.gov/pages_rep/republicans/data/republicans-inflation-update/) 定位各自的全国月报。开发机直连目录返回 403，未重试。以下记录来自公开 PDF 索引文本，核对时刻为北京时间 2026-12-28 14:15:48。滚动链接上的期次不同，不能用一份材料的月份代替另一份。

- [就业月报第 3、4 页](https://www.jec.senate.gov/wp-content/uploads/Monthly-Employment-Update-PDF.pdf#page=3)为 2026 年 10 月，表 1 至 3 提取五项当期读数及两个月的非农修订。核对部门合计、人数月差、修订净额和工资口径。上月私人就业人数是水平值，不能填作上月新增。
- [通胀月报第 2 页](https://www.jec.senate.gov/wp-content/uploads/Monthly-Inflation-Update-PDF.pdf#page=2)为 2026 年 11 月，表 1 的总体环比、核心环比、总体同比、核心同比分别为 −0.08%、0.24%、3.68%、2.89%。核对正文、两期列和百分点变化。表 2 的克利夫兰联储预测不进入调查共识。
- [旁证解析器](../../server/collection/blsJec.ts)只接受指定统计期、已核 BLS 日历和匹配表头。[事件证据](../../server/collection/evidence.ts)写入 `release_evidence`。事件接口的 `evidence[].checks` 单列每个核对值、单位、期间及缺失字段，`confirmsRelease` 始终为 false。旁证不能写成 BLS 观测，不能触发预期差。
- 按 `asOf` 只比对应期 BLS 首报及同稿补充。没有原稿时返回 `no_original`。CPI 采用各自公布精度，两位小数与一位小数的差绝对值小于 0.05 个百分点时可为 `rounded_match`，恰在边界返回 `rounding_boundary`，超出则转 `conflict`。不以复算值改写原值。
- `GET /api/events/US-CPI/2026-11` 和 `GET /api/events/US-NFP/2026-10` 可在采集库核对两份旁证。12 月事件的 `verification` 单列计划、原稿、首次发现时间、调查状态、供应商来源及有无同期 JEC 记录。未发现的旁证不会从上月沿用。

## 访问恢复与补查

`bls-pending` 只列已有官方通知、日期符合 BLS 计划、离开正常 48 小时窗口且缺原稿的月份。当前为 2026 年 11 月 CPI 和非农。通知里的外部链接不会用于联网。仅在明确确认恢复、显式设置 `BLS_ARCHIVE_ACCESS=restored` 并运行 `watch` 时，23:40 的空闲美国发布窗口才会补查最近一份，仍遵守同源 403、429 当天暂停规则。尚未开启这项联网补查。

## 复核命令

前两条只读。个人 PDF 命令只在本机比较。其余文件导入命令会写入指定库，执行前应核对文件来源和期次。实际测试使用了 JEC 的公开索引文本，未验证从 JEC 下载的 PDF 二进制在所有版式下的抽取效果。

```sh
npm run collect -- calendar
npm run collect -- bls-pending .local/observed.sqlite
node scripts/phase-3/check-nfp-pdf.ts 2026-04-03 2026-03 < bls_employnews_202603.pdf
npm run collect -- nfp-file DB 2026-11-06 2026-10 < empsit_11062026.htm
npm run collect -- jec-file DB 2026-10 < employment_202610.html
npm run collect -- jec-pdf DB nfp 2026-10 < employment_202610.pdf
npm run collect -- jec-pdf DB cpi 2026-11 < inflation_202611.pdf
```

离线复核使用 `node_modules/.bin/vitest run tests/phase-3/{cpi,bls,jec,windows,previews}.test.ts`。实际首发时延、BLS 现场恢复、后续改期和其他版式仍待验证。
