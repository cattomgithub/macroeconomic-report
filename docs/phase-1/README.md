# 第一阶段核验记录

更新至 2026-12-28 凌晨，北京时间。范围见[已确认的实施计划](page://page_15e97d4ecf748191a42fb9412d519d06)。

**M1 仍有未验项。** [统一入口](../../scripts/phase-1/calendar.mjs)以 Wind 宏观专用 MCP 为主，富途核对匹配项。12 月六个指标的报告期、单位及前值均已核实，PMI 的两条富途预测分歧已保留。Mac mini 已累计完成 7 篇独立审阅通过的历史回放。BLS 本站 403 等待官方回复，本地 Codex 跟进 Outlook。[当前核验状态](follow-up.md)还包括具名调查、盘中时效及令牌刷新等待实证项目。

此前的三组合成材料用于[时延和锁屏基线](runtime.md)。所有回放均未正式发布。两次只读观察在现有会话中等待，不安装常驻服务。已在隔离空配置中验证 Codex 未登录检测，未主动撤销真实授权或耗尽额度。第三方数据依[来源清单](sources.md)逐用途管理。

| 交付物 | 可以核查的内容 |
| --- | --- |
| [原始发布样本](releases.json) | 6 类事件，8 份原文，保留发布时看到的口径和修订 |
| [来源能力、权限与缺口](sources.md) | 自动读取、本地留存、两款模型、个人展示、导出分别判断 |
| [运行记录与复测方法](runtime.md) | 目标机与开发机分列，包含分段计时、故障验证及实际命令 |
| [CPI 复审样稿](cpi-replay.md) | 2026 年 3 月美国 CPI 历史回放，374 字符，独立复审通过，未发布 |
| [最新六篇样稿](reviewed-samples.md) | CPI、非农、制造业 PMI、社融、HICP，含分段耗时和退修分类 |
| [Wind 经济与事件日历](wind-calendar.md) | 专用入口、两机命令、接入诊断、修订与首报差异 |
| [BLS 原稿访问与副本核对](bls-access.md) | 浏览器和目标机故障证据、站方排障进度、两份本地研究副本的复核方法 |
| [预测候选与调查预告](previews.md) | 12 月 PMI 事前观察和四组历史预告，区分供应商预测与调查共识 |
| [12 月 PMI 预测溯源](pmi-forecast.md) | Wind 一致预测、样本家数和极值，富途两个接口的分歧，逐月核查及复测命令 |
| [PMI 公布后点评](../../scripts/phase-1/pmi-report.mjs) | 校验国家统计局正文和表 1，按同一份事前快照列出相对 Wind 和两条富途预测的差值 |
| [自检与合成样本脚本](../../scripts/phase-1/benchmark.mjs) | 查看可用模型和登录状态，在目标机分开运行撰写与审阅 |
| [一次性 macOS 会话脚本](../../scripts/phase-1/mac-session.sh) | 经 SSH 在已登录用户的 Aqua 会话中执行，不安装开机任务 |
| [Fuyao 只读核验](../../scripts/phase-1/fuyao.mjs) | 通过标准输入接收凭据，输出状态、条数、时间和耗时 |
| [BLS 解析](../../scripts/phase-1/bls.mjs)和[个人学习比对](../../scripts/phase-1/study.mjs) | 区分原始发布、按日历史版本和当前序列 |
| [富途 MCP 核验](../../scripts/phase-1/futunn.mjs)和[钥匙串入口](../../scripts/phase-1/source-check.swift) | 目标机限定工具和用途，凭据不进入模型输入 |

## 已核对的发布

下表时间为北京时间。美国取新闻稿解禁时刻，中国取页面时间，欧元区和日本取官方日程的预计时刻。日程不能证明服务器实际可访问的时刻。历史样本不提供首次发现时间，也无法据此计算发现延迟。

| 统计期与对象 | 发布于 2026 年 | 原文核验结果 |
| --- | --- | --- |
| 3 月美国 CPI-U | 4 月 10 日 20:30 | [同一份 BLS 新闻稿](https://www.bls.gov/news.release/archives/cpi_04102026.htm)涵盖总体与剔除食品能源的核心指数。季调环比分别为 0.9%、0.2%，未季调同比分别为 3.3%、2.6%。按一批发布处理。 |
| 3 月美国非农 | 4 月 3 日 20:30 | [BLS 首报](https://www.bls.gov/news.release/archives/empsit_04032026.htm)季调新增 17.8 万人，同时将 1 月从 12.6 万修订为 16 万，2 月从 −9.2 万修订为 −13.3 万。两月合计下修 0.7 万人。 |
| 3 月中国官方制造业 PMI | 3 月 31 日 09:30 | [引自国家统计局网站 www.stats.gov.cn](https://www.stats.gov.cn/sj/zxfb/202603/t20260331_1962889.html)。季调后为 50.4%，较 2 月上升 1.4 个百分点。保留原文百分数单位，不解读为产出增长率。 |
| 一季度中国社融 | 4 月 13 日 17:00 | [中国人民银行](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html)页面标注初步数。1 至 3 月累计增量 14.83 万亿元，3 月末存量 456.46 万亿元。两者都不能填入 3 月单月增量。不能把这次的 17:00 用作未来固定发布时间。 |
| 3 月欧元区 HICP | 3 月 31 日、4 月 16 日，均预计 17:00 | Eurostat 全项目同比从[初值 2.5%](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-31032026-ap)修订为[正式值 2.6%](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-16042026-ap)。[发布手册](https://ec.europa.eu/eurostat/documents/3859598/18594110/KS-GQ-24-003-EN-N.pdf#page=344)规定当地 11:00，两个日期均处于夏令时。 |
| 一季度日本实际 GDP | 5 月 19 日、6 月 8 日，均预计 07:50 | 日本内阁府 ESRI [一次速报](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261/pdf/gaiyou2611_e.pdf)与[二次速报](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261_2/pdf/gaiyou2612_e.pdf)季调环比均显示 0.5%，折年率由 2.1% 修订为 1.8%。使用[官方日程](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2025/qe254_2/pdf/gaiyou2542_e.pdf#page=18)，折年率取公布值，不拿取整后的环比反算。 |

上述为本项目选取、翻译和整理的历史数据。Eurostat 不对本项目的整理、翻译或解读负责。日本内阁府资料由本项目摘编。BLS 数值来自带日期的新闻稿，未使用本次失败的 API 响应。

## 后续复核时应保留的区别

- **首发与后来修订。** 3 月非农在[5 月 8 日](https://www.bls.gov/news.release/archives/empsit_05082026.htm)修订至 18.5 万人，[6 月 5 日](https://www.bls.gov/news.release/archives/empsit_06052026.htm)再修订至 21.4 万人。两个链接供后续比对。样本中 4 月 3 日新闻稿仍保留 17.8 万人，随稿修订段只记录当时对 1、2 月的修订。
- **报告期与出刊期。** 按计划一季度季报 4 月 30 日出刊，当时日本 GDP 一次速报尚未发布。历史回放应先显示待更新，5 月、6 月先后补齐两个版本。
- **未知值与零。** 样本的 `previous` 是同口径上期数，`revisions` 是该份发布明确核对的修订，`null` 表示未取得或未单独核验。缺少事前快照的历史样本不补算预期差。中国官方制造业 PMI 有合格快照时按[各供应商基准](pmi-forecast.md)分别计算差值，`consensus` 保留给独立核实的调查共识。
- **时刻与证据。** `date`、`time` 均为发布机构当地时间，`zone` 指定时区。`timeBasis` 为 `embargo`、`page`、`schedule` 时分别表示解禁、网页标注、计划时刻。以上文件用于核验，未导入生产数据库。
