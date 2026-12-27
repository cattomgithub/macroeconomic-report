# 日本两人及以上家庭实际消费支出

数据来自日本总务省统计局[家计调查长期表](https://www.stat.go.jp/data/kakei/longtime/index.html)，经 [e-Stat 表 1-1](https://www.e-stat.go.jp/stat-search/files?cycle=0&layout=datalist&page=1&stat_infid=000040270648&tclass1=000001228280&tclass2val=0&toukei=00200561&tstat=000000330001&year=20260)提供。本项目从[实际增减率月表 CSV](https://www.e-stat.go.jp/stat-search/file-download?fileKind=1&statInfId=000040270648)提取两人及以上家庭的消费支出总项，保留来源并按月整理。使用范围见[统计局说明](https://www.stat.go.jp/info/riyou.html)和 [e-Stat 利用条款](https://www.e-stat.go.jp/terms-of-use)。

## 实测与口径

2026-12-27 19:22:17.978 UTC，[适配器](../../server/collection/jpHousehold.ts)从官方现行表取得 2026 年 10 月实际消费支出同比 **−1.4%**，9 月为 **−6.8%**。两项与[总务省同期月报](https://www.stat.go.jp/data/kakei/sokuhou/tsuki/index.html)一致。月报另列 10 月季调环比 1.9%，[本期概要](https://www.e-stat.go.jp/stat-search/file-download?fileKind=2&statInfId=000040539063)还列出名义同比 1.3%，这些数值没有进入 `jp.spending`。

[官方日程](https://www.e-stat.go.jp/release-calendar/detail/00200561/202612080830)给出的 10 月结果计划发布时间为东京 12 月 8 日 08:30。该时刻只记入 `plannedAt`。长期表会更新，`knownAt` 与 `firstSeenAt` 记录本机核验时刻，`releasedAt` 留空。历史回填只能得到这次抓取所见的版本。

- 表格从 2000 年 1 月起列示。检查二人以上家庭、实际增减率、百分比单位、一级消费支出行、每列序号、年份和月份。排除名义金额、劳动者家庭子样本和再列项。用同版上一个自然月的同比作为前值。
- HTTP 响应头声明 UTF-8，实测字节须用 Shift_JIS 解码。先严格解码 UTF-8，失败时再试 Shift_JIS，之后仍核对全部表头。空项与缺值符号不补零，数值零正常保留。
- 同次请求还验证了 2026 年 4 月同比 −0.5%、2026 年 1 月同比 −1.1% 及其上月同比 −2.6%。2000 年 1 月所在列缺值，返回空集合。未逐月验证整段历史或持续监测发布。

离线执行 `npm exec -- vitest run tests/phase-3/jpHousehold.test.ts` 可验证错表、跨年、错误编码、缺失、零、负值、计划时刻和限流处理。

## 春斗工资的核验范围

[日本劳动组合总联合会 2026 年春斗结果](https://www.jtuc-rengo.or.jp/activity/roudou/shuntou/2026/yokyu_kaito/index.html)列出 3 月 23 日第 1 次回答和 7 月 3 日第 7 次最终回答。未核实该渠道的自动读取与长期归档使用范围，未接入 `jp.shunto`。[厚生劳动省春季加薪统计](https://www.mhlw.go.jp/stf/newpage_74889.html)的样本为满足资本额、雇员人数和工会条件的 428 家企业，不用于替代连合各轮统计。[每月勤劳统计的工资初报和确报](japan.md)另行保存，并区分名义与实际工资。
