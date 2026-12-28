# 四项缺口复测

更新至 2026-12-28 12:57，北京时间。开发机为 MacBook Air，目标机为家庭 Mac mini。沿用[第一阶段计划](page://page_15e97d4ecf748191a42fb9412d519d06)。**经济日历以 Wind 宏观专用 MCP 为主，富途按匹配项交叉验证。** 已有[六篇独立审阅通过的样稿](reviewed-samples.md)和[3 月 CPI](cpi-replay.md)，共七篇。没有部署网站、数据库或常驻服务，没有发布报告。

| 问题 | 已验证 | 尚未验证或受限 |
| --- | --- | --- |
| 美国官方数据 | 两机均能发现 BLS 官方发布通知。另已核对两份[联储馆藏原版 PDF](bls-access.md) | 本站 403 等待官方回复。已启用 Outlook 每小时跟进，回复前暂停直连复测 |
| Wind 与富途 | 6 项指标前值相符。FOMC 时间一致。[PMI 的 49.45 已匹配万得一致预测](pmi-forecast.md)，4 家机构，范围 49.0～49.7。富途两个窗口均读取成功，盘中快照和分钟线时间差已记录 | 未取得四家明细及截止规则。富途两条预测的底层调查来源不明。令牌刷新和交易所到终端的行情传输延迟仍未证实 |
| 使用权限与密钥 | [来源表](sources.md)已按个人研究区分用途。原两项和新增的独立 Wind 日历钥匙串条目均可读 | 未证明所有品种批量留存、对外分发或账号上限。未修改原有钥匙串权限 |
| 研究与复审 | 本轮 6 篇均通过，其中 3 篇退修一次。社融和 HICP 已从目标机实取原稿开始计时 | 未覆盖真实发布窗口、生产队列与发布，不承诺线上 15～30 分钟出刊 |

## 12 月 28 日富途两个窗口实测

北京时间 12:57 在开发机运行 `sh scripts/phase-1/mac-windows.sh cts4 status`，通过 SSH 只读收取 Mac mini 已有的两份脱敏记录。计划 10:25 的一次性汇总延后执行，原因未核实。两项采样均按计划启动，退出码均为 0。两次均记录 `authenticated=true`、`restricted=true` 和 3 项工具。汇总没有重新查询行情、调用研究模型或改动目标机。

| 目标机接收时间（北京时间） | HK.00700 观察 | 工具调用耗时 | 接收时刻与数据时刻之差 |
| --- | --- | ---: | --- |
| 02:40:02.951 | 市场状态 `CLOSED` | 397 ms | 休市，不计算 |
| 10:15:11.639 | 市场状态 `MORNING` | 546 ms | 状态查询，不计算 |
| 10:15:12.085 | 盘中快照，更新时间 10:15:12.000 | 439 ms | 85 ms |
| 10:15:12.285 | 两根一分钟线，时间戳 10:14:00、10:15:00 | 197 ms | 末根 12.285 秒 |

**登录连续性。** 两个计划启动时点相隔 7 小时 35 分钟，均能在已授权会话中读取。没有令牌到期、刷新事件或期间是否再次登录的记录，不能推断自动续权已通过。

**行情时效。** 两根线相隔 60 秒，快照和分钟线均通过同一盘中时段检查。快照更新时间与分钟线时间戳含义不同，均需与各自接收时间比较。结果中没有可用的 SNTP 钟差及不确定度记录，也缺少独立的交易所事件时间。两项均为 `feedDelayVerified=false`，不能用 85 ms、12.285 秒或工具调用耗时认定交易所传输延迟。

## 12 月 28 日 02 时落实 PMI 预期差规则

中国官方制造业 PMI 使用[已保存的 Wind 一致预测](pmi-2026-12-observation.json)作主基准。4 家机构的范围为 49.0～49.7，三条来源预测的分歧区间为 49.3～49.5。按[逐项比较规则](pmi-forecast.md)，公布值在分歧区间内时，分别说明与 Wind、富途日历、富途宏观历史的差值与方向，等于端点时明确写持平。没有重取预测、改写原快照或启动研究模型。

北京时间 2026 年 12 月 31 日 09:40 已安排开发机本地 Codex 一次性核查并在原对话汇报。依赖开发机在线和国家统计局原稿可读。当前仍为 `pending_release`，所有示例值均为模拟。开发机已直连验证国家统计局 [3 月总指数 50.4](https://www.stats.gov.cn/sj/zxfb/202603/t20260331_1962889.html)和[11 月总指数 49.4](https://www.stats.gov.cn/sj/zxfbhjd/202611/t20261130_1965955.html)的正文及表格。12 月目录定位与公布后输出只做了模拟验证。

两机分别执行 `node --test scripts/phase-1/*.test.mjs`，各 125 项通过。开发机另执行以下命令及相对链接和 JSON 检查。没有项目 Web 界面改动或应用构建命令，未运行项目浏览器、VoiceOver、Playwright 或 axe-core 验收。

```sh
node scripts/phase-1/pmi-report.mjs --official docs/phase-1/pmi-2026-12-observation.json
node scripts/phase-1/pmi-report.mjs --scenario docs/phase-1/pmi-2026-12-observation.json 49.4
for script in scripts/phase-1/*.mjs; do node --check "$script"; done
for script in scripts/phase-1/*.sh; do sh -n "$script"; done
git diff --check
```

## 12 月 28 日 01:51 追查 PMI 预测

根据[本期快照](pmi-2026-12-observation.json)，Wind 日历的 49.45 与 EDB 一致预测 M0331594 相同，机构家数为 4，最小值 49.0、最大值 49.7。日历与 EDB 的 7 至 12 月读数连续六期相同。方法材料支持均值解释，无法还原各家报价。数据来源于 Wind Alice 万得金融数据服务。

富途日历的 49.5 来自搜索及详情 534。宏观系列 1003000042 的历史与摘要均为 49.3。12 个月中 9 个月可对照，5 个月不同。见[预测来源、方法依据和逐月对照](pmi-forecast.md)。不把它们当成两次独立调查，保留冲突与未知字段。按用户要求，未联系两家供应商。

实际运行 `node scripts/phase-1/pmi-forecast.mjs --personal-study cts4 2026-12-31`。另通过 Wind 的 `tools/list`、`economic_search_indicator`、`economic_get_indicator_series` 和富途的 `quote_economic_calendar_search`、`quote_macro_indicator_overview`、`quote_macro_indicator_summary`、`quote_macro_indicator_history` 核对。两机均运行 `node --test scripts/phase-1/*.test.mjs`，各 112 项通过。开发机的 `node --check`、`sh -n`、`git diff --check`、JSON 与相对链接检查通过。内置浏览器仅查看富途日历的公开历史表，未变更项目 Web 页面，没有应用构建命令。未运行项目浏览器、VoiceOver、Playwright 或 axe-core 验收。没有额外研究模型调用或 BLS 访问。

## 12 月 28 日 01:36 补充核验

Wind 仍为主源。富途搜索行的原始报告期、单位均为空，程序另存[口径证据及字段来源](wind-calendar.md)。本次三次实查均为 2026 年 12 月报告期，6 项前值均为 `equal`。中国 PMI 的月份来自富途同刻宏观记录，非农和四项 CPI 的月份来自此前核对的美国官方发布日程。没有用 Wind 的月份或读数猜测富途字段，也没有再次请求 BLS 本站。

| 北京时间 | 结果 |
| --- | --- |
| 01:36:01 至 01:36:05 | 中国官方制造业 PMI，前值 49.4。Wind 预测 49.45，富途日历 49.5，富途宏观历史 49.3。保留三者，预测标记 `source_conflict` |
| 01:36:14 至 01:36:19 | 美国非农，富途热门日历和详情图例给出万人。前值 −0.6 万人等于 Wind 的 −6 千人。富途预测 7 万人即 70 千人，Wind 预测仍为空 |
| 01:36:26 至 01:36:30 | 美国 CPI，四项百分数前值都与 Wind 相符。总体和核心季调环比分别为 −0.1%、0.2%，未季调同比分别为 3.7%、2.9% |

数据来源于 Wind Alice 万得金融数据服务、富途牛牛经济日历和宏观指标历史。此次未调用生成模型。已核实本地 Codex 的 Outlook 跟进任务启用。开发机在线时每小时检查一次排障邮件，有实质回复后继续诊断并汇报，无回复时不请求 BLS。

两机各通过 108 项离线测试。命令为 `node --test scripts/phase-1/*.test.mjs`、所有 mjs 的 `node --check`、所有 sh 的 `sh -n`、`git diff --check` 和本地链接检查。真实查询使用下方三条指标命令，另用 `sh scripts/phase-1/mac-session.sh cts4 futunn-cross <pmi|nfp|cpi> <日期>` 核对富途分项来源。在内置浏览器中读取六个富途详情页，核对标题、图例及前值。未改动项目网页，无项目构建命令，未运行项目页面、VoiceOver、Playwright 或 axe-core 验收。

## 12 月 28 日 01 时初次联调

使用 `node scripts/phase-1/calendar.mjs --mac cts4`，分别传入 `indicators 中国 2026-12-31`、`indicators 美国 2027-01-08`、`indicators 美国 2027-01-13` 及 `events 美国 2027-01-28`。四次 Wind 主查均成功。富途匹配一条 PMI、一条季调非农、四条 CPI 以及一次议息决定。议息时间一致，六个指标均保留候选及缺口。主源失败不会把旁证当作主日历，富途失败时保留 Wind。详见[实测结果](wind-calendar.md)。

BLS 归档仍为 403。已通过 Outlook 发给官网网站技术支持，已核对已发送记录。使用 `bls.mjs diagnose` 做一次目标机诊断，并用 `bls.mjs pdf` 核实两份个人研究副本。详见[排障与核对结果](bls-access.md)。本次没有调用研究模型。

两机均执行 `node --test scripts/phase-1/*.test.mjs`，各 103 项通过。开发机另执行所有 mjs 的 `node --check`、所有 sh 的 `sh -n`、`git diff --check` 和相对链接检查。Chrome 只用于查看 BLS 归档。没有项目页面或交互改动，无构建命令，未执行项目浏览器、VoiceOver、Playwright 或 axe-core 验收。

## 12 月 28 日 00 时实测

### Wind 日历已恢复取数

官网产品目录及 MCP 搜索都列出两种日历。使用同一凭据、同一天、同一地区复测，统一入口的 `market_call_tool` 仍报未知工具，改为官网按领域配置的 `vserver_edb_data`，两种日历均成功。详见[入口对照、命令和安装记录](wind-calendar.md)。旧程序的 `probe wind` 保留作对照。

**历史修订风险已证实。** Wind 的 4 月 3 日美国非农日历行现在显示 3 月新增 21.4 万人，当时 [BLS 首报](https://www.bls.gov/news.release/archives/empsit_04032026.htm)为 17.8 万人。两个月后才[修订至 21.4 万人](https://www.bls.gov/news.release/archives/empsit_06052026.htm)。新入口单独标注差异，保留首报。3 月美国 CPI 四项及前值共 8 项一致。数据来源于 Wind Alice 万得金融数据服务。

### 取稿与研究

- **BLS**。[官方说明](https://www.bls.gov/about-bls/dissemination.htm)列出 Bluesky 等通知渠道。两机执行[通知核验](../../scripts/phase-1/notice.mjs)收到 HTTP 200，核实了[11 月 CPI 通知](https://bsky.app/profile/usbls.bsky.social/post/3n4cyhc2zg22w)和[11 月非农通知](https://bsky.app/profile/usbls.bsky.social/post/3n3tvlyaxh22z)。发帖时间分别为北京时间 12 月 10 日 21:32:14 和 12 月 4 日 21:31:14。开发机另核实[10 月 CPI 的定日归档链接](https://bsky.app/profile/usbls.bsky.social/post/3mzxkejqbik2a)。脚本检查账号身份和链接，只读最近一页 80 条，区分发帖、索引和本机接收时刻。回查无法测量实时发现延迟。
- **联系信息复测**。按用户授权，经隐藏输入传入 `bls.mjs fetch US-CPI 2026-05-12 2026-04 --contact-stdin`，只送往 BLS 官方域名，禁止跳转。两机各一次仍为 403，因而停止，不在仓库或结果中记录邮箱。
- **双模型**。实际运行 `sh scripts/phase-1/mac-session.sh cts4 <样本> --quota-confirmed --show-reviewed`，依次分组启动 `cpi-april`、`nfp-march`、`cpi-november`、`pmi-march`、`afre-q1`、`hicp-march`。本轮每款最多 10 次，实际各 9 次，批次已结束。Gemini 周及短窗口剩余从批前 75%、92% 变为 73%、85%，Codex 主窗口已用从 28% 变为 32%。这些是账户窗口读数，期间有回升，不能归作单次扣量。未启用额外付费。
- **自动原稿核对**。[央行一季度社融](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html)从取稿到审阅通过 125.451 秒。Eurostat [初值](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-31032026-ap)和[终值](https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-16042026-ap)共用 242.857 秒，含一次退修。最初因 HTML 标签造成标点前空格而暂停；归一空格后重新核对，保留日期、地区、初终值及上期约束。[六篇样稿及分段时间](reviewed-samples.md)均为历史回放。
- **故障**。非农结果完整返回后，本地启动脚本报 127。运行期间文件曾被编辑，已改为执行前完整解析分支并由 SSH 接管，回归测试模拟文件尾部变化，覆盖成功和失败退出码。后续真实命令正常退出。用隔离的临时 HOME 和 CODEX_HOME 运行真实 `codex login status`，未登录返回 1，原登录未动。尚未触发真实令牌撤销或额度耗尽。

### 两个窗口的原始排期（历史记录）

2026-12-28 北京时间。已运行 `sh scripts/phase-1/mac-windows.sh cts4 selftest`、`schedule-20261228` 和 `status`。短演练按时执行并自动结束。以下保留凌晨排期时的状态，实测结果见本文开头。两项真实任务当时均在 Mac mini 已登录用户会话中等待，超过窗口 5 分钟不补报，退出后清理作业。重启或注销可能使作业丢失。结果文件位于目标机 `~/Library/Application Support/macroeconomic-report/observations-20261228/`。

| 时间 | 任务 | 排期时的证据 |
| --- | --- | --- |
| 02:40 | 最小行情读取 | 已排期。可验证跨通常两小时令牌时长的读取连续性。仅凭读取成功不能声称已观察到令牌刷新 |
| 10:15 | 港股盘中观察 | 已排期。[港交所](https://www.hkex.com.hk/news/trading-information?sc_lang=zh-hk)确认当日开市。临时进程限定市场状态、[行情快照](https://open.futunn.com/zh-cn/api/quote/realtime/market-snapshot)和两根分钟线。钟差用只读 SNTP，快照更新时间和分钟线时点分别比较。权限查询未列为可用 MCP 工具，时间差不能直接代表交易所传输延迟 |
| 10:25 | 开发机一次性汇总 | 已在本地 Codex 设置并核实仅运行一次。只收取已有两份结果，更新本文并汇报。依赖开发机在线和 SSH 可用 |

### 本轮测试与命令

两机各 85 项离线测试通过。开发机 Node.js 26.15.1，Mac mini Node.js 24.22.3。执行 `node --test scripts/phase-1/*.test.mjs`、所有 mjs 的 `node --check`、所有 sh 的 `sh -n`、`swiftc -typecheck` 和 `swiftc -typecheck -D WIND_CALENDAR`、`git diff --check` 及相对链接检查。测试还包括以下真实只读操作。

- `node scripts/phase-1/notice.mjs`、`node --input-type=module - US-CPI 2026-10 2026-11-10`，以及目标机通过 SSH 使用相同脚本的无参数入口。
- `node scripts/phase-1/official.mjs hicp-march` 和目标机通过标准输入运行的 `afre-q1`、`hicp-march`。两项在生成前再次请求原稿，失败即停止。
- `sh scripts/phase-1/mac-session.sh cts4 inspect`、`futunn-pmi-study`、`futunn-window`。休市预检正确保留空时间差。Wind 实测使用[专用入口与对照命令](wind-calendar.md)。Chrome 用于核对第三方官网，未改项目 Web 页面。无应用构建命令，未做项目浏览器、VoiceOver、Playwright 或 axe-core 验收。

---

## 上一批记录（12 月 27 日深夜至 28 日 00:13）

以下按当时的输入和入口保留。Wind 的报错仅指当时所用的统一入口，后续处理和当前结果见本文开头。

### 原稿交叉核对

经公开网页核实 BLS 同日两个版本的地址、发布编号、报告期及解禁时点。将 HTML 正文和表格片段、PDF 正文片段分别送入[解析器](../../scripts/phase-1/bls.mjs)，目标机通过 SSH 在内存中复核。两机各 4 组均为 `copies_agree`。两种版式来自同一机构，不提供独立的发布时间观测。

| 统计期与发布版本 | 编号 | 核对结果 |
| --- | --- | --- |
| 3 月 CPI，4 月 10 日 [HTML](https://www.bls.gov/news.release/archives/cpi_04102026.htm) 和 [PDF](https://www.bls.gov/news.release/archives/cpi_04102026.pdf) | USDL-26-0599 | 当月总体和核心季调环比 0.9%、0.2%，未季调同比 3.3%、2.6%。2 月两项同比 2.4%、2.5% 见正文第四段 |
| 4 月 CPI，5 月 12 日 [HTML](https://www.bls.gov/news.release/archives/cpi_05122026.htm) 和 [PDF](https://www.bls.gov/news.release/archives/cpi_05122026.pdf) | USDL-26-0721 | 当月总体和核心季调环比 0.6%、0.4%，未季调同比 3.8%、2.8%。上期四项与 3 月原稿一致 |
| 11 月 CPI，12 月 10 日 [HTML](https://www.bls.gov/news.release/archives/cpi_12102026.htm) 和 [PDF](https://www.bls.gov/news.release/archives/cpi_12102026.pdf) | USDL-26-1764 | 总体和核心季调环比 −0.1%、0.2%，未季调同比 3.7%、2.9%。两份正文都没有上月同比，保留两个空值 |
| 3 月非农，4 月 3 日 [HTML](https://www.bls.gov/news.release/archives/empsit_04032026.htm) 和 [PDF](https://www.bls.gov/news.release/archives/empsit_04032026.pdf) | USDL-26-0580 | 新增 178,000 人，1 月上修 34,000 人至 160,000，2 月下修 41,000 人至 −133,000。两版分别校验方向和差额 |

CPI 用两版正文核对当月四项和上月总体环比，另与 HTML 表 A 交叉检查。上月核心环比取自表 A，未从 PDF 表格推断列位置。双版本模式只识别已测试的文案。格式变化、日期或数值冲突时返回 `check_manually` 并退出 1。

在仓库根目录执行 `node scripts/phase-1/bls.mjs compare US-CPI 2026-05-12 2026-04`，通过标准输入传入一份 JSON。另三组参数为 `US-CPI 2026-04-10 2026-03`、`US-CPI 2026-12-10 2026-11` 和 `US-NFP 2026-04-03 2026-03`。输入格式如下，示例中的说明文字需要换成已核实的原文。

```json
{
  "html": { "url": "https://www.bls.gov/news.release/archives/cpi_05122026.htm", "text": "解禁行、编号、标题、正文及表 A" },
  "pdf": { "url": "https://www.bls.gov/news.release/archives/cpi_05122026.pdf", "text": "同日 PDF 的解禁行、编号、标题及正文" }
}
```

非农两份输入均须包含修订段。此入口接收提取后的文字，不接收 PDF 二进制。地址由调用者提供，程序只核对格式和内容，始终返回 `provenance: caller_supplied` 与 `confirmsFirstRelease: false`。手工核对记录不能清除直连的 `pending_sync`。两机本轮各直连一次 BLS 3 月 CPI 归档，均返回 403 后停止。目标机对[劳工部非农 PDF](https://www.dol.gov/newsroom/economicdata/empsit_04032026.pdf)的单次请求也返回 403，响应为 HTML。未抓取 FRASER，未把 FRED 或 ALFRED 序列送入模型。

### Mac mini 双模型回放

12 月 27 日 23:57:27 在 Aqua 会话通过自检。按本轮单独授权，Gemini Neon High 与 GPT-6.3 Astra High 各调用 2 次，已用完。范围仅限 BLS 3 月 CPI 公开材料。事实段由[脚本](../../scripts/phase-1/benchmark.mjs)固定生成，Gemini 只撰写判断、反证和下期验证条件。Codex 在独立只读临时会话中核对全文和原始证据。初审意见只给修订者，复审不传初稿及初审意见。

| 轮次 | 证据 | 排队 | 撰写 | 审阅 | 从开始累计 | 字符 | 结果 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 初审 | 当月四项及前值 | 0 | 117.477 秒 | 32.370 秒 | 149.848 秒 | 306 | 退修，`inference / conclusion / other` |
| 复审 | 同稿第二段及表 A 的能源、汽油涨幅和汽油近似贡献 | 0 | 110.907 秒 | 20.436 秒 | 281.192 秒 | 374 | 通过，`none / clear / clear` |

两轮均在 250～400 字符范围内。初审分类只能定位到结论推断，未保存详细原因，不推断具体句子。复审通过的[全文](cpi-replay.md)区分汽油对当月总体涨幅的贡献和对涨幅加快的贡献。默认日志只记分类和耗时。显式传入 `--show-reviewed` 时，仅返回复审通过且合篇幅的完整样稿。审阅失败仍保留独立的事实快讯。

Gemini 周、短窗口剩余分别为 76% → 75%、94% → 92%。Codex 主窗口已用 25% → 26%，第二窗口未返回。窗口读数可能包含同期其他使用。本次没有启用额外付费或更改套餐。

### 日历、行情和登录

- **Wind**。技能目录仍列出 `economic_query_indicator_releases` 和 `economic_query_financial_events`。按北京时间 4 月 10 日美国单日查询。目标机指标日历耗时 531 ms，HTTP 200、工具错误 400。开发机另查高重要性财经大事，同样为工具错误 400，提示未注册或不可用。本轮停止重试。数据来源于 Wind Alice 万得金融数据服务，仅记录目录和错误状态。
- **发布前候选**。引自[国家统计局网站 www.stats.gov.cn 的 2026 年日程表](https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html)，12 月采购经理指数计划 12 月 31 日 09:30 发布。12 月 28 日 00:09:33，Mac mini 通过富途查询一页 PMI，耗时 447 ms。30 条事件的事件时间均晚于接收时点，公布字段均空，8 条含数值预测。与官方日程同刻的 3 条中仅 1 条为中国制造业候选。初版仅匹配中文，后续补上英文及繁体标识，排除非制造业、综合和其他调查口径。
- **证据缺口**。该条有官方标识、前值、预测和详情链接，未见明确的 12 月标签、单位、调查时间或来源字段。公开的[长桥事件预告](https://longbridge.com/zh-CN/events/3498415)也没有足以核实调查形成时间和同口径样本的依据。只记录字段有无、接收时点和计数，不保存预测值。保留 `consensus: null`，不计算预期差。3 月美国 CPI、非农、中国 PMI 的历史样本不回填。
- **行情**。00:05:51 查询 HK.00700，状态为 `CLOSED`，耗时 376 ms。两根未复权分钟线耗时 128 ms，香港时间为 12 月 24 日 11:59 和 12:00。休市返回 `outside_session`、`lastBarAgeMs: null`。参照[富途市场状态](https://open.futunn.com/zh-cn/api/quote/basic-data/market-state)、[分钟线](https://open.futunn.com/zh-cn/api/quote/realtime/cur-kline)及[港交所交易时段](https://www.hkex.com.hk/Services/Trading-hours-and-Severe-Weather-Arrangements/Trading-Hours/Securities-Market?sc_lang=zh-cn)，仅当标的、香港交易日、同一连续交易时段和分钟间隔一致时，才计算接收时间与末根线时间戳之差。该差值包含分钟线统计口径及传输耗时，不能单独证明报价延迟。实际盘中仍需核对权限、时钟及独立的交易所时间依据。
- **续权**。普通 SSH 会话一次未列出可用工具，Aqua 会话仅列出原来三项。00:11:12 新会话以 `futunn-auth` 单次读取市场状态，397 ms，业务成功。[富途认证说明](https://open.futunn.com/zh-cn/mcp-docs/authentication)称访问令牌通常有效约两小时，超过 14 天默认失效。本次跨日复用间隔不足两小时，没有读取令牌或观察刷新。到期后应在未再次手动登录的前提下复测，区分读取成功、服务未列出、OAuth 未确认及工具范围变化。没有令牌生命周期证据时，不能把成功请求直接记成刷新成功。
- **钥匙串**。00:06 再查固定入口权限为 0700，Wind、Fuyao 均在新进程读回。系统未返回明确的锁屏标志，未把跨日读回计作锁屏读回。另开 SSH 曾因开发机代理未加载身份而被拒，用户恢复后续测。未重跑模型、重配密钥或修改登录策略。

### 本轮命令与验收

两机分别使用 Node.js 26.15.1 和 24.22.3。开发机在仓库根目录执行，目标机通过 SSH 把测试所需文件送入临时目录，运行相同离线测试后清理。

```sh
node --test scripts/phase-1/*.test.mjs
for script in scripts/phase-1/*.mjs; do node --check "$script"; done
for script in scripts/phase-1/*.sh; do sh -n "$script"; done
node scripts/phase-1/benchmark.mjs facts
git diff --check
```

两机各 58 项通过，含双版本差异、前值缺失、同刻预测隔离、错误业务码、交易时段边界、授权参数和复审稿显示条件。开发机另用 Python 检查了未跟踪文件在内的 20 个项目文件、38 处相对链接与 JSON 格式。00:13:25 在目标机核查，匹配本轮任务的作业和临时目录均为 0。仓库没有应用构建命令。无新增依赖或网页改动。使用公开网页和 PDF 文本核对来源，未运行项目页面的浏览器、VoiceOver、Playwright 或 axe-core 测试，不作 WCAG 2.2 AA 验收结论。

以下为本轮另行执行的真实操作记录，涉及已有登录或供应商请求，不属于离线测试。

- `node scripts/phase-1/bls.mjs fetch US-CPI 2026-04-10 2026-03` 及上文四组 `compare`。目标机以 `node --input-type=module -` 执行相同函数。另用 `curl` 检查劳工部响应类型。
- `sh scripts/phase-1/mac-source.sh cts4 probe wind`、`check wind`、`check fuyao`。Wind 技能目录中用 `WIND_SKILL_AUTO_UPDATE=0 node scripts/cli.mjs search` 及 `call economic_query_financial_events`。仅保留状态。
- `sh scripts/phase-1/mac-session.sh cts4 inspect`、`futunn-auth`、`futunn-market`、`futunn-pmi`。通过 `codex app-server` 的 `account/rateLimits/read`、`mcpServerStatus/list` 和 `mcpServer/tool/call` 读取用量、参数定义及脱敏检查结果。通过 `stat`、`ioreg`、`launchctl list` 和 `find` 核对权限、会话及临时资源。
- **本轮生成授权已耗尽，请勿重复执行。** 仅执行了一次 `sh scripts/phase-1/mac-session.sh cts4 cpi --quota-confirmed --show-reviewed`，进程退出码为 0。

---

## 12 月 27 日上轮记录

以下保留此前的实测数据、命令和局限。上轮的 44 项测试、两次退修与本轮分开统计。

### 一、美国数据的两条取数路径

在仓库根目录运行[按期核对入口](../../scripts/phase-1/sources.mjs)，依次传入指标、报告期、原稿发布日。此命令按需联网，不调用模型。

```sh
node scripts/phase-1/sources.mjs --personal-study US-CPI 2026-04 2026-05-12
```

Mac mini 另用 [4 月 CPI，5 月 12 日发布](https://www.bls.gov/news.release/archives/cpi_05122026.htm) 实测此命令。BLS 返回 403 后，脚本自动查询同日 ALFRED 截面，HTTP 200，取得环比和同比。该次只验证流程，未计入下方数值相符项数。结果保留原文 `pending_sync` 和序列 `series_only` 两个状态，退出码 1 表示官方原文仍待同步。若原文返回 200 但口径或格式不符，转 `check_manually`，不以替代数据覆盖。非农首报可用 `US-NFP 2026-03 2026-04-03`。复查后续修订用下方单期序列命令。

#### 带日期的原始发布

开发机通过公开网页检索读取 BLS 归档正文，按原文顺序提取所需段落及表 A，用标准输入送入[解析器](../../scripts/phase-1/bls.mjs)。Mac mini 经 SSH 在内存运行相同解析器，三个发布编号与关键数值均核对成功。输入模式 `stdin` 只验证文本结构和内容，调用者仍需核实文件出处。此模式返回的官方链接由预期日期生成，不代表脚本已联网验证该链接。

| 原文 | 核验结果 |
| --- | --- |
| [3 月 CPI，4 月 10 日](https://www.bls.gov/news.release/archives/cpi_04102026.htm) | USDL-26-0599。总体与核心季调环比 0.9%、0.2%，未季调同比 3.3%、2.6%。同批处理 |
| [11 月 CPI，12 月 10 日](https://www.bls.gov/news.release/archives/cpi_12102026.htm) | USDL-26-1764。总体与核心季调环比 −0.1%、0.2%，未季调同比 3.7%、2.9%。总体降幅符号与首段一致 |
| [3 月非农，4 月 3 日](https://www.bls.gov/news.release/archives/empsit_04032026.htm) | USDL-26-0580。新增 178,000 人。1 月修订至 160,000 人，2 月修订至 −133,000 人。两次修订方向和差额一致 |

`fetch` 模式只请求按日期确定的 BLS HTTPS 地址，不跟随跳转或自动重试。未识别的格式、时点或口径返回 `pending_sync`。目前只覆盖实测结构，不能保证处理所有历史文案和新表头。两机直连 BLS 新闻稿在首轮均为 403。本轮 Mac mini 的 BLS v1 单序列及批量文件均为 403。两机直接访问[美国劳工部 CPI 副本](https://www.dol.gov/newsroom/economicdata/cpi_04102026.pdf)也返回 403，开发机非农副本同样失败。没有把错误页当 PDF 解析。

#### FRED 与 ALFRED 个人学习核对

数据来源为美国劳工统计局，经圣路易斯联储 [FRED](https://fred.stlouisfed.org/) 或 [ALFRED](https://alfred.stlouisfed.org/series/downloaddata?seid=CPIAUCSL) 提供。访问日为 2026-12-27。根据[使用说明](https://fred.stlouisfed.org/legal/)，本次仅用于个人学习。此通道独立于模型输入、发布认定和正式归档。ALFRED 版本精度为日，不能证明具体解禁时刻或当时已有调查预期。

| 统计期 | 版本日期 | 对照依据 | 相符项 | Mac mini 耗时 |
| --- | --- | --- | ---: | ---: |
| 3 月 CPI | 4 月 10 日 | BLS 当月及前月各四项 | 8/8 | 1,349 ms |
| 3 月非农 | 4 月 3 日 | 首报 | 1/1 | 148 ms |
| 3 月非农 | 5 月 8 日 | [首次修订](https://www.bls.gov/news.release/archives/empsit_05082026.htm) | 1/1 | 521 ms |
| 3 月非农 | 6 月 5 日 | [再次修订](https://www.bls.gov/news.release/archives/empsit_06052026.htm) | 1/1 | 717 ms |
| 11 月 CPI | 12 月 10 日 | BLS 当月四项 | 4/4 | 801 ms |
| 3 月 CPI | 访问日现行版 | BLS 当月及前月各四项 | 8/8 | 1,223 ms |
| 11 月 CPI | 访问日现行版，单期命令 | BLS 当月四项 | 4/4 | 1,262 ms |

前六组共 23 项。另以单期命令验证最后一行 4 项，共 27 项，包含同一指标在不同截面的复核。批次与单期均仅取指定序列，原始下载不写入仓库。现行版日后可能修订，出现差异时需保留旧版。

- 环比用经季调的 [CPIAUCSL](https://fred.stlouisfed.org/series/CPIAUCSL) 与 [CPILFESL](https://fred.stlouisfed.org/series/CPILFESL)，同比用未季调的 [CPIAUCNS](https://fred.stlouisfed.org/series/CPIAUCNS) 与 [CPILFENS](https://fred.stlouisfed.org/series/CPILFENS)。按月份取对应基数，计算变动率并保留一位小数。舍入临界值和缺失基数转人工核对。
- [PAYEMS](https://fred.stlouisfed.org/series/PAYEMS) 为季调非农就业水平，单位千人。使用同一版本相邻月份的差乘 1,000。三个截面分别与 BLS 的 178,000、185,000、214,000 人一致。
- 初次检查 11 月时，脚本额外要求计算上一个月的同比，未通过。2025 年 10 月存在[官方说明的缺口](https://www.bls.gov/cpi/additional-resources/2025-federal-government-shutdown-impact-cpi-faq.htm)。现改为只检查预先指定的四项，未补零或放宽四项自身的要求。复测仅续跑未完成的两组，并单测现行版。服务可能返回更长历史，按日期取行，不用最后一行代表请求月份。

### 二、Mac mini 行情与事件日历

- **富途**。在用户原有 Codex 配置中追加 `futunn`。按[富途权限说明](https://open.futunn.com/zh-cn/mcp-docs/authentication)只请求 `quote:read`，用户在目标机浏览器确认，OAuth 进程退出码为 0。新 Aqua 任务确认登录，MCP 实际仅暴露下表三项。未读取令牌或尝试交易，未从开发机复制登录凭据。授权时点后首次复用成功，长期续期仍待实际到期验证。
- **Wind**。开发机用 Wind MCP 技能复核目录。目标机从钥匙串取凭据，只查 4 月 10 日美国经济日历。172 ms，HTTP 200，工具层错误 400，提示未注册或不可用。不能将 HTTP 成功视为日历取数成功。目标机安装的是固定查询入口，未安装通用 Wind 技能或开放任意工具。数据来源于 Wind Alice 万得金融数据服务，仅涉及目录和调用状态。
- **Fuyao**。从登录钥匙串在另一个进程读取后，只查询上证指数快照一次。101 ms，HTTP 200，业务码 0，标的、价格类型、毫秒时间戳和单条记录匹配。未测试额度上限或盘中延迟。

| 富途工具 | 查询范围 | 结果 | 耗时 |
| --- | --- | --- | ---: |
| `quote_market_state` | HK.00700 | CLOSED | 460 ms |
| `quote_cur_kline` | 同标的，两根未复权一分钟线 | 香港时间 12 月 24 日 11:59、12:00，相隔 60 秒。未见延迟字段 | 195 ms |
| `quote_economic_calendar_search` | CPI，最多五条 | 观察到 announce、previous、predictive、event_time。未见可核验的调查形成时间 | 482 ms |

上述时间为工具调用耗时。周日休市时的历史 K 线无法证明实时延迟。日历检查只证明样本出现过相应字段，不能证明每条记录都有值、属于指定统计期或符合本项目口径。

**共识证据。** 找到了[路透调查的中国官方制造业 PMI 发布前报道](https://finance.sina.com.cn/wm/2026-03-31/doc-inhsvshh5867907.shtml)，标注 3 月 31 日 07:30，早于统计局的 09:30。美国 [CPI](https://fixedincome.fidelity.com/ftgw/fi/FINewsArticle?id=202604100000RTRSNEWSCOMBINED_L1N40S10I_1) 与[非农](https://fixedincome.fidelity.com/ftgw/fi/FINewsArticle?id=202604030000RTRSNEWSCOMBINED_L1N40L0UX_1) 的路透预告只取得检索摘要，未能打开正文。三个样本均为事后查找，缺少本项目发布前已保存的同口径快照及相应用途许可。未把报道数值写入共识字段或发送给模型。后续按[证据要求](sources.md)核对。

### 三、密钥存储及维护边界

只在 Mac mini 的当前用户下安装 `~/.local/libexec/macroeconomic-report/source-check`，权限为 0700。[Swift 源码](../../scripts/phase-1/source-check.swift)使用系统 Security 框架和临时 URLSession。两个通用密码的服务名分别为 `local.macroeconomic-report.wind` 和 `local.macroeconomic-report.fuyao`。本机 Chrome 的 Fuyao 管理页用于复制已有密钥，弹窗已关闭，传输后清空了仍与密钥相同的剪贴板内容。Wind 读取开发机已有 API Key，原配置保持不变。

[传输脚本](../../scripts/phase-1/mac-source.sh)通过严格主机校验的 SSH 和私有命名管道向一次性 Aqua 任务提供输入。未写入密钥文件、命令参数或日志。工具的 `add` 拒绝覆盖已有条目，`check` 仅确认可读，`probe` 固定请求地址、标的或日期，不接受 URL 参数，不跟随重定向。它限制的是该入口可发起的操作，并未收窄供应商对 API Key 本身授予的权限。未更改系统钥匙串策略。

如需撤销，在目标机“钥匙串访问”中按上述服务名定位条目，并在相应供应商管理台处理密钥。富途可在官方控制台撤销授权，按需移除用户配置中的 `mcp_servers.futunn`。仅移除本地配置不能证明服务端已撤销。重新编译后钥匙串可能要求重新确认应用身份，不能把当前读回成功外推到新版本、重启或注销后。

工具明确选择当前用户的文件型登录钥匙串，禁用交互提示。开发机执行 `swiftc -typecheck` 时，SDK 对 5 个传统 `SecKeychain*` 调用给出弃用警告，目标机 macOS 26.7.3 实测可用。升级系统或改用其他钥匙串接口后需重新核对存储位置、锁屏读回与访问控制。本次未迁移已有条目。

### 四、真实 CPI 退修与复审

23:31:09 在 Mac mini 的 Aqua 会话完成自检。仅使用 BLS 的 3 月发布数值、出处及定位信息，证据截点为 4 月 10 日 08:30 美东夏令时。没有提交持仓、第三方日历、行情、FRED 下载或密钥。Gemini Neon High 和 GPT-6.3 Astra High 各两次，首轮审阅意见只提供给修订者，复审从新的只读临时会话开始。

| 轮次 | 新增证据 | 排队 | 撰写 | 审阅 | 从开始累计 | 字符 | 审阅结论 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 首轮 | 总体、核心的同比环比及前值 | 0 | 74.856 秒 | 24.824 秒 | 99.680 秒 | 2,131 | 退修，inference / energy_gasoline |
| 第二轮 | 同一稿件第二段的能源、汽油涨幅及汽油近似贡献 | 0 | 101.268 秒 | 26.529 秒 | 227.478 秒 | 3,242 | 退修，inference / energy_gasoline |

本次单任务直接启动，没有并发排队。两次均为能源与汽油相关的推断问题，未保存稿件或详细意见，无法断言具体句子或是否重复了同一错误。篇幅远超约 300 字的测试目标，未将其冒充审阅者给出的理由。脚本退出码为 1，结果为 `facts_only`，不发布正文。此次验证了退修和拦截，尚未得到通过复审的真实样稿。没有证据表明线上事件可在 15 到 30 分钟内出刊。

Gemini 周、五小时剩余比例分别从 77%、96% 变为 76%、95%。Codex 主窗口两次查询都为已用 24%，不代表零消耗。没有新增订阅或启用超额付费。两轮合计已用完本次每款模型两次的授权，与[前一次合成样本](runtime.md)分开记账。

**实测后的调整**。增加独立可读的事实快讯，明确首轮无分项时不得判定具体驱动，补充分项后不从涨幅反推权重、精确贡献或持久性。复核记录增加 `finding` 具体错误分类及 `lengthInRange`。仅离线验证这些变更，未用新字段追填本轮结果。

### 执行和复测

在仓库根目录执行。以下命令均不调用生成模型。

```sh
node --test scripts/phase-1/*.test.mjs
for script in scripts/phase-1/*.mjs; do node --check "$script"; done
for script in scripts/phase-1/*.sh; do sh -n "$script"; done
node scripts/phase-1/benchmark.mjs facts
git diff --check
```

本轮还执行了下列检查。需要联网或已有授权的操作与离线测试分开。

- `node scripts/phase-1/bls.mjs stdin US-CPI 2026-04-10 2026-03`、`stdin US-CPI 2026-12-10 2026-11`、`stdin US-NFP 2026-04-03 2026-03`。标准输入来自已核实出处的官方正文和表格。目标机用 SSH 和 Node 在内存复核相同片段。直连测试使用 `curl` 和 Node `fetch`，另保留脚本的 `fetch` 模式供网络恢复后复测。
- Mac mini 经 SSH 标准输入运行 `node --input-type=module - --personal-study`，修正缺失基数后用临时参数仅续跑最后两组。当前入口为 `node scripts/phase-1/study.mjs --personal-study`。单期用 `node scripts/phase-1/study.mjs --personal-study US-CPI 2026-11 latest`，已在 Mac mini 执行。历史单期可把末项改为日期，如 `US-NFP 2026-03 2026-04-03`。单期返回 `series_only`，不附加首发标签。
- `swiftc -suppress-warnings scripts/phase-1/source-check.swift -o <临时路径>` 在两机编译，目标机经 `install -m 700` 首次安装。使用了传统 macOS 登录钥匙串 API，未验证其他操作系统。已运行 `sh scripts/phase-1/mac-source.sh cts4 add wind` 和 `add fuyao`，仅通过非交互管道输入。两者的 `check` 和 `probe` 在不同任务执行，`probe` 涉及真实供应商调用，不在日常测试内。
- 在 Wind 技能目录运行 `WIND_SKILL_AUTO_UPDATE=0 node scripts/cli.mjs search`。用 Python 的 tomllib 检查并追加用户级富途配置，前后比对原有各项。执行 `codex mcp get futunn --json`、`codex mcp login futunn --scopes quote:read`、`sh scripts/phase-1/mac-session.sh cts4 futunn`。通过 `codex app-server` 的 `mcpServerStatus/list` 和 `mcpServer/tool/call` 验证，未启动生成轮次。
- 实际运行过一次 `sh scripts/phase-1/mac-session.sh cts4 cpi --quota-confirmed`。**不要复用已消耗的授权。** 额度通过 `account/rateLimits/read` 和 `sh scripts/phase-1/mac-session.sh cts4 inspect` 复核。用 `security find-generic-password` 只查条目存在性，未要求打印密码。经 `launchctl list` 和目标机临时目录检查，本轮残留任务及目录均为 0。

离线测试 44 项通过，包括原文时点与负值、非农修订、跨版本防混用、自动回退、错误及缺值、MCP 输出脱敏、四步中断与两轮审阅。语法、文档链接、空白检查通过。无新增第三方依赖，仓库无应用构建命令。本机 Chrome 仅用于供应商账号，富途由用户在 Mac mini 浏览器授权。项目没有 Web 页面或客户端改动。未执行项目页面浏览器、VoiceOver、Playwright 或 axe-core 测试，不作 WCAG 2.2 AA 验收结论。
