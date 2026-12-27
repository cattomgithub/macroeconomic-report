# Wind 两种日历的接入与实测

2026 年 12 月 28 日，北京时间。数据来源于 Wind Alice 万得金融数据服务。**开发机与 Mac mini 均已取得两种日历的数据**。新入口绑定官网提供的宏观领域 MCP，原有统一入口和技能配置保留。

## 默认查询方式

在仓库根目录使用[统一入口](../../scripts/phase-1/calendar.mjs)。`--mac` 通过现有 SSH 主机别名调用 Mac mini 上的两种只读服务，按北京时间选择一个自然日。从 Wind 开始查询，全日主记录在 `rows`。只有对应的 Wind 记录具备可映射的指标或事件和具体时间时，才调用富途。查询不写入数据库，不调用研究模型。

```sh
node scripts/phase-1/calendar.mjs --mac cts4 indicators 中国 2026-12-31
node scripts/phase-1/calendar.mjs --mac cts4 indicators 美国 2027-01-08
node scripts/phase-1/calendar.mjs --mac cts4 indicators 美国 2027-01-13
node scripts/phase-1/calendar.mjs --mac cts4 events 美国 2027-01-28
```

若只用开发机的 Wind 凭据，将 `--mac cts4` 换成 `--personal-study`。可附加 `--cross-check <文件>` 读入独立的富途核验记录，或以 `--cross-check -` 从标准输入读取。仅整理已有 Wind 业务数组可用 `--normalize`，此时不能再从同一标准输入读取富途。离线整理不把本地处理时间视作 Wind 取数时刻。

当日历中唯一的中国官方制造业 PMI 行与已保存的事前快照同月、同发布时间时，`pmiExpectation.primary` 提供 Wind 一致预测和机构家数、最低值、最高值，`crossChecks` 保留两条富途预测，`disagreementRange` 为各来源的分歧区间。日历中当前的 `forecast` 和 `present` 原样保留，不能覆盖快照或替代统计局原稿。实际公布后用[点评入口](pmi-forecast.md)核对原稿并计算差值。

### 01:36 口径补充后的结果

下列各行来自上面的三条指标命令。报告期均为 2026 年 12 月。程序保留富途日历搜索返回的原始空值，另外存放口径和来源。原始值、单位换算和最终核对结果可分别查看。

| 项目及富途指标详情 | Wind 前值 | 富途前值 | 核对依据 |
| --- | ---: | ---: | --- |
| [中国官方制造业 PMI，534](https://news.futunn.com/new-calendar/detail?indicatorId=534) | 49.4% | 49.4 | 宏观系列 1003000042 同刻记录，报告期为 2026-12，按 0～100 指数读数核对 |
| [美国季调非农，75](https://news.futunn.com/new-calendar/detail?indicatorId=75) | −6 千人 | −0.6 万人 | 热门日历的 `10,000 people` 与详情图例一致。万人乘 10 转为千人 |
| [总体季调环比，230](https://news.futunn.com/new-calendar/detail?indicatorId=230) | −0.1% | −0.10% | 详情页明确月率和百分号 |
| [核心季调环比，233](https://news.futunn.com/new-calendar/detail?indicatorId=233) | 0.2% | 0.20% | 详情页明确核心月率和百分号 |
| [总体未季调同比，234](https://news.futunn.com/new-calendar/detail?indicatorId=234) | 3.7% | 3.70% | 热门日历和详情页均标明百分号 |
| [核心未季调同比，232](https://news.futunn.com/new-calendar/detail?indicatorId=232) | 2.9% | 2.90% | 详情页明确核心年率和百分号 |

**报告期**。中国 PMI 用[富途宏观指标清单](https://open.futunn.com/zh-cn/api/quote/macro/macro-indicators)定位系列，用[宏观历史](https://open.futunn.com/api/quote/macro-and-events/macro-indicator-history)中唯一匹配的 `release_time` 关联 `data_time`，并对照[国家统计局日程](https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html)。美国宏观历史在本次访问中只到 11 月，未把最新一行当作 12 月。使用此前保存的 [BLS 2027 年 1 月日程](https://www.bls.gov/schedule/2027/01_sched.htm)，按发布类型、精确时刻与已确认的富途指标编号核对。1 月 8 日和 13 日美东 08:30 分别列明 12 月非农和 CPI。此映射只对已核实的期次生效，改期或新增月份需另有证据，不按日期减一个月。

**单位**。[富途日历搜索](https://open.futunn.com/zh-cn/api/quote/basic-data/economic-calendar-search)允许 `unit` 为空。另核对[热门日历](https://open.futunn.com/zh-cn/api/quote/basic-data/economic-calendar-hot)和已目视核实的官方详情编号。富途 PMI 历史的 `VALUE` 没有自带百分号。仅对该指数，在同一时点的宏观记录和搜索前值一致时，按指数读数与[国家统计局表 1](https://www.stats.gov.cn/sj/zxfbhjd/202611/t20261130_1965955.html)的百分数列示直接对照，不乘 100，不解释为增长率。非农单位不能从两个来源的数值比例反推。

**证据与异常**。见[口径处理](../../scripts/phase-1/futuBasis.mjs)。`crossCheck.rows[].futunn.evidence.raw` 保存富途原始字段，`periodSource`、`unitSource`、`history`、`hot`、`detail` 和 `schedule` 说明来源。非农原数保留在 `fields.*.futunn`，换算另列 `futunnInWindUnit`。同一来源有多条矛盾预测时保留差异，缺值不回填。遇到编号不符、单位冲突、没有核实报告期或辅助来源不可用且无其他可靠依据时保留候选。历史接口中的小数百分比不代替日历搜索的读数。

### 01:12 至 01:15 的原始基线

| 2026-12-28 北京时间实测 | Wind 主记录 | 富途核对 |
| --- | --- | --- |
| 01:12:51，中国 12 月 31 日 | 当日 5 行。官方制造业 PMI 前值 49.4、预测 49.45 | 同一计划时点找到前值 49.4、预测 49.5。报告期及单位未明示，保留候选 |
| 01:12:59，美国 1 月 13 日 | 当日 73 行。总体及核心 CPI 的季调环比前值 −0.1%、0.2%，未季调同比前值 3.7%、2.9% | 第二页找到四个对应项目，前值数值逐项相同。两家预测均空，富途缺报告期及单位 |
| 01:13:07，美国 1 月 8 日 | 当日 25 行。季调非农总量前值 −6 千人，预测空 | 排除私营非农和生产率。富途返回前值 −0.6、预测 7，未给单位和报告期。不换算，不填入 Wind 空值 |
| 01:15:02，美国 1 月 28 日 | 美联储公布利率决议，03:00 | 富途决议时间为前一天 19:00 UTC，换算一致。同刻声明和稍后记者会没有算成另一场决议 |

交叉核对来源为富途牛牛 MCP。美国发布日程另见 [BLS 2027 年 1 月日历](https://www.bls.gov/schedule/2027/01_sched.htm)和[美联储 FOMC 会议日程](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm)。联储会议日程可变，精确时刻是两家日历本次提供的计划值。

### 如何读交叉核对结果

- `primary: wind` 始终保留。主源无数据、未命中地区或发生错误时，`crossCheck.result` 为 `skipped_primary`，不会改用富途填主表。没有对应规则时为 `not_applicable`。富途不可用时记录 `unavailable`，Wind 已取得的行仍可读。
- 数值指标按国家、具体口径和事件时间定位候选，再核对统计期、月频及单位。缺失或不一致时记录 `candidate_only` 和 `gaps`。只有足够可比的字段才显示 `equal` 或 `different`。预测值另要求双方均在公布前采到。对照后不修改主记录、调查共识或首报标签。
- `compared` 表示已经比较，仍需查看具体字段或 `timeResult`。`ambiguous` 表示存在多条候选。`no_match` 只描述本次搜索范围。富途使用既有 `quote_economic_calendar_search` 权限，每主题最多取 3 页、每页最多 30 条。分页未完成时显示 `truncated`。中英文标题或字段变更可能影响识别。
- 富途交叉核对仅在临时 `quote:read` 会话中使用日历搜索、热门日历和宏观历史。按需查一次目标日热门日历，并为有对应清单编号且缺报告期的指标各查至多 3 期。辅助查询失败会标记 `enrichmentIncomplete`。永久配置和已排期的两项检查均未修改。

## 为什么能搜到却报错

[Alice Market 首页](https://market.windalice.com/#/home)的 MCP「宏观与行业」列出两张日历卡片。[使用方法](https://market.windalice.com/#/faq)分别给出统一接入和按领域接入。使用 Chrome 登录状态核对了宏观与行业配置预览，只提取服务地址，未重新生成密钥。个人账户页显示免费版，未更改订阅。

| 入口 | 做了什么 | 结果 |
| --- | --- | --- |
| 统一服务 `https://mcp.windalice.com/vserver_wind_tools/mcp/` | 官方技能 4.0.0 通过 `market_search_tools` 搜索两个名称 | 都能找到，返回的 `serverId` 均为 `vserver_edb_data` |
| 同一统一服务 | 经 `market_call_tool` 调用指标日历和财经大事日历 | 都返回 `TOOL_ERROR`，工具码 400，提示工具未知、未注册或不可用。此处的 400 为工具层状态 |
| 统一服务对照 | `economic_search_indicator` 和 `economic_get_indicator_series` | 开发机取得 M0017126 月度序列，2 月和 3 月均匹配[国家统计局表 1](https://www.stats.gov.cn/sj/zxfb/202603/t20260331_1962889.html) |
| 宏观服务 `https://mcp.windalice.com/vserver_edb_data/mcp/` | 直接请求 MCP `tools/list` | 返回 5 项，含两种日历 |
| 同一宏观服务 | 通过 `tools/call` 直接传日历工具名及参数对象 | 两项均为 HTTP 200，业务成功。两机均读到非空记录 |

对照保持账号凭据、国家和查询日期一致，省略可选重要性参数。指标日历查中国 12 月 31 日，财经大事日历查美国 12 月 10 日。故障可定位到统一入口执行这两项工具的路径。仅凭客户端响应无法确定 Wind 内部的注册、路由或版本部署原因。现有权限已经可以在专用入口取数，没有依据要求升级套餐或换密钥。

## 两种日历分别解决什么问题

- **经济指标发布日历** `economic_query_indicator_releases`。能取得指标、报告期、公布时间、前值、预测和公布值等。返回地区分组的 `ecoIndexBeanList`。中国查询可能带其他地区，程序只保留名称完全相符的组。
- **财经大事日历** `economic_query_financial_events`。能取得政策发布、会议等事件，分组内为 `events`。中国 12 月 31 日查询为成功的空数组。美国 12 月 10 日查询返回两条 03:00 的议息记录，其中一条没有事件 ID。一条描述决议，另一条还提到经济预期摘要。对照美联储[12 月 9 日 14:00 EST 声明](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm)，是同一发布窗口。保留两条来源记录，不据此认定有两次利率决议。

官方目录的上限分别为 7 和 31 个北京时间自然日。项目入口按研究所需固定为单日、单一地区，允许中国和美国。跨日事件按北京时间传参。源服务的地区、日期或字段不符时转人工复核。单行缺单位时保留空值，禁止据此换算。

### 发布前观察

| 计划时点 | 统计期与代码 | 本轮观察 |
| --- | --- | --- |
| 2026-12-31 09:30 | 中国 12 月官方制造业 PMI，M0017126 | 开发机 00:44:20 收到，Mac mini 00:45:53 完成复核。月频，单位 %，来源为国家统计局，前值 49.4，预测 49.45，公布值空 |
| 2027-01-08 21:30 | 美国 12 月季调非农增减，G0000070 | 00:46:44 收到。单位千人，前值 −6，预测及公布值空 |
| 2027-01-13 21:30 | 美国 12 月 CPI | 00:46:49 Mac mini 结果完成整理。总体与核心季调环比前值 −0.1%、0.2%，未季调同比前值 3.7%、2.9%。四项预测和公布值均空 |

时点另与[国家统计局日程](https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html)和[BLS 2027 年 1 月日程](https://www.bls.gov/schedule/2027/01_sched.htm)核对。Wind 的 PMI 预测与[富途单条观察](previews.md)分别保留。指标发布机构与预测调查机构须分开。没有查到调查样本、形成时间及聚合方式，使用 `vendor_forecast`，不写入 `consensus`。

### 历史日历的修订风险

| 美国 2026 年 3 月 | Wind 指标代码 | 对照带日期的 BLS 原稿 |
| --- | --- | --- |
| CPI 总体季调环比、未季调同比 | G0000032、G0000027 | 当月及前值均一致 |
| CPI 核心季调环比、未季调同比 | G0000034、G0000029 | 当月及前值均一致 |
| 非农季调月增减 | G0000070 | 4 月 3 日日历行回查为 214 千人、前值 −156 千人。4 月 3 日原稿为 178 千人、前值 −133 千人 |

非农首报以 [4 月 3 日 BLS 稿](https://www.bls.gov/news.release/archives/empsit_04032026.htm)为准。2 月的 −156 千人见[5 月 8 日稿](https://www.bls.gov/news.release/archives/empsit_05082026.htm)，3 月的 214 千人见[6 月 5 日稿](https://www.bls.gov/news.release/archives/empsit_06052026.htm)。回查行仍标注 4 月 3 日，数值已包含后来修订。程序对这两份美国历史样本按代码、报告期、时间、单位核对，分别返回当期和前值是否匹配。即使相符，日历也不替代首报。

## 核验命令

开发机在项目根目录运行。凭据由本人已安装的 Wind 技能定位，固定使用官网宏观服务，不接受另传地址或密钥参数。

```sh
node scripts/phase-1/wind.mjs --personal-study
node scripts/phase-1/wind-calendar.mjs --personal-study indicators 中国 2026-12-31
node scripts/phase-1/wind-calendar.mjs --personal-study events 美国 2026-12-10
node scripts/phase-1/wind-calendar.mjs --personal-study indicators 美国 2026-04-03
node scripts/phase-1/wind-calendar.mjs --personal-study indicators 美国 2026-04-10
node scripts/phase-1/wind-calendar.mjs --personal-study indicators 美国 2027-01-08
node scripts/phase-1/wind-calendar.mjs --personal-study indicators 美国 2027-01-13
```

Mac mini 使用独立的登录钥匙串条目。下列管道在开发机执行查询及整理，原始取数发生在目标机。后段 `--normalize` 只整理标准输入，输出本地整理时间，不伪造供应商接收时间。建议在 zsh 中启用管道失败传播。

```sh
set -o pipefail
sh scripts/phase-1/mac-source.sh cts4 check wind-calendar
sh scripts/phase-1/mac-source.sh cts4 calendar indicators cn 2026-12-31 | node scripts/phase-1/wind-calendar.mjs --normalize indicators 中国 2026-12-31
sh scripts/phase-1/mac-source.sh cts4 calendar events us 2026-12-10 | node scripts/phase-1/wind-calendar.mjs --normalize events 美国 2026-12-10
```

## 目标机安装记录

使用 `swiftc -suppress-warnings -D WIND_CALENDAR` 编译[同一 Swift 源文件](../../scripts/phase-1/source-check.swift)中的独立版本，以 `install -m 700` 安装至 `~/.local/libexec/macroeconomic-report/wind-calendar`。新程序首次尝试读取原条目时被系统拒绝，状态 −25293。经用户单独授权后切换到独立服务名 `local.macroeconomic-report.wind-calendar`，通过 `sh scripts/phase-1/mac-source.sh cts4 add wind-calendar` 和受保护的 SSH 标准输入、私有管道写入同一把已有 Wind 密钥。未创建新 API Key，未改变旧条目权限，未覆盖 `source-check`。独立进程验证三个条目均可读。

旧命令 `probe wind` 仍用于诊断统一入口。日常单日核验改用 `calendar`。今后轮换密钥时，两个 Wind 条目需要分别维护，删除本地条目不能替代供应商侧撤销。
