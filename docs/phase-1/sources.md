# 来源能力与使用边界

后续进度见[第三阶段 P2 核验](../phase-3/p2.md)。本页保留第一阶段的授权及实测范围。P2 单独记录了四家只读查询、可保留字段、两条本机日线和行情访问限制，未开启商业服务持续轮询。

2026-12-28，北京时间。本项目用于本人非商业金融学习研究。本人同意用 Gemini 和 Codex 分析必要的小样本，结果只供本人阅读。模型调用、本地保存、个人网页和向他人分发分别判断。表中记录项目选择与公开依据，实际权利仍取决于具体数据产品、账号和适用条款。

**自用**指用本人获授权的工具查询、分析少量必要字段或自己编写的研究摘要。**条件**指须遵守下文的来源、署名和用途要求。**待核**仅指相应操作仍缺证据。个人网页仅限本人访问。个人导出归入本地历史，最后一列专指向他人提供内容。

| 来源 | 定时读取 | 本地历史 | Gemini 自用分析 | Codex 自用分析 | 个人网页 | 对外分享 |
| --- | --- | --- | --- | --- | --- | --- |
| 美国 BLS 官方统计 | 条件，归档直连曾返回 403 | 官方数值和发布版本 | 条件 | 条件 | 条件 | 条件 |
| FRED 与 ALFRED | 当前仅按需核对 | 仅记核对结论 | 官方连接器待接入 | 官方连接器待接入 | 仅出处与核对结论 | 按序列另核 |
| FRASER 馆藏 | OAI-PMH 元数据已验证，未启用定时采集 | 个人阅读副本，保留权利说明 | 改用 BLS 原稿 | 改用 BLS 原稿 | 目录链接 | 目录链接 |
| 国家统计局官方 PMI | 自动访问条件待核 | 统计事实与出处 | 自用，注明口径 | 自用，注明口径 | 条件，合理引用 | 条件，限合理引用 |
| 中国人民银行社融 | 自动访问条件待核 | 统计事实与出处 | 自用，区分累计和单月 | 自用，区分累计和单月 | 数值与出处 | 原文转载待核 |
| Eurostat 欧元区 HICP | 条件，API 实测 | 条件 | 条件 | 条件 | 条件 | 条件 |
| 日本内阁府 GDP | 待核 | 条件 | 条件 | 条件 | 条件 | 条件 |
| Wind Alice | 领域日历可用，自动调用额度待核 | 研究记录，整库待核 | 自用，官方入口 | 自用，官方入口 | 个人摘要，署名 | 原始数据待核 |
| 南方基金 ETFirst | 技能建议轮询间隔至少 5 秒 | 线索与时间，文章库待核 | 自用，资讯摘要 | 自用，资讯摘要 | 个人摘要与出处 | 转载待核 |
| 富途牛牛 MCP | 本轮限定两次定时只读检查 | 研究记录，行情归档待核 | 自用，个人研究摘要 | 自用，官方 MCP | 个人结论，原始行情展示待核 | 不转发原始市场数据 |
| 同花顺 Fuyao | 条件，按账号限流 | 支持指定品种的本地历史和增量 | 自用，公开接口 | 自用，公开接口 | 条件，标注来源 | 原始数据待核 |

**本轮执行边界。** 两款模型各获准最多调用 10 次，实际使用量与结果见[复测记录](follow-up.md)。表中模型栏是项目拟用路径，单元格不代表客户端已经接通或发生过调用。优先通过官方支持的 Agent 接口分析本人有权查询的数据。两款模型间传递资料时保留来源、报告期、口径、时间和必要的判断依据，避免转交整份行情响应、文章全文、账号资料或密钥。云端服务的留存和训练设置另按本人账号核对。本轮不训练模型、不公开发布。

## 本人研究使用的四个渠道

经济日历的默认入口为 [calendar.mjs](../../scripts/phase-1/calendar.mjs)。主记录由 Wind 宏观 MCP 提供，富途只交叉核对已映射的中国官方制造业 PMI、美国非农、CPI 及联储利率决议。两者的数据均不能覆盖已核实的定日官方发布。详细字段和状态见[使用说明](wind-calendar.md)。

### 富途牛牛

[MCP 概述](https://open.futunn.com/zh-cn/mcp-docs/overview)明确列出 Codex 等 AI 客户端，[快速接入](https://open.futunn.com/zh-cn/mcp-docs/quick-start)说明其他兼容客户端的配置方法。[AI 接入问答第 4 题](https://open.futunn.com/zh-cn/api/qa/ai)说明定时任务的令牌刷新。本轮只用 `quote:read`。Mac mini 持久配置保留市场状态、当前 K 线和经济日历搜索三项工具。两次定时检查可在独立会话临时增加行情权限查询和行情快照，不增加交易、资金或持仓权限。

[通用问答第 5 题](https://open.futunn.com/zh-cn/api/qa/common)说明访问令牌有效期取决于 `expires_in`，通常 2 小时。刷新令牌默认 14 天，随客户端注册设置变化。跨时段读取成功可验证登录连续性，只有观测到刷新证据才能确认刷新机制。按[行情权限与额度](https://open.futunn.com/zh-cn/api/overview/api-authority)区分 API 与 App 权限，不从 App 行情等级推算实际延迟。[接口限频](https://open.futunn.com/zh-cn/api/overview/rate-limit)列出的 OpenAPI 入口限制为同一 IP 每类每分钟最多 100 次，另有动态业务限制，不能用作 MCP 账号的可用额度。即使 HTTP 200 也须核对业务错误。

[服务协议第五节及市场数据附表第 1.1、1.2 条](https://www.futunn.com/about/services?lang=zh-cn)限制原始市场数据的再发布与传播。项目区分本人在获授权的 AI 客户端内查询与把行情另行传给第三方。未核实交易所或服务商允许独立转发原始行情时，给其他模型的是本人整理的研究摘要和核验结果。经济日历预测的调查来源、原始快照留存条件和行情权限分别核实。

### Wind Alice

中国官方制造业 PMI 可另查[一致预测、最高、最低和机构家数](pmi-forecast.md)。这四条 Wind 自有序列与国家统计局发布的实际值分开。机构明细、调查或研报入样截止及本期权重未知，序列更新日期不可用于确定调查截止。

**当前取数采用[官网按领域接入](https://market.windalice.com/#/faq)的宏观 MCP。** [两机实测](wind-calendar.md)均能读取经济指标发布日历和财经大事日历。统一入口可发现两项工具，执行时仍报工具层 400。新程序独立使用登录钥匙串条目 `local.macroeconomic-report.wind-calendar`，与旧 Wind 入口共用同一供应商密钥和账号额度。日历中的预测按供应商分别记录，历史公布值可能已经修订。

[万得官方技能目录](https://github.com/Wind-Alice/AliceMarket)说明可通过 MCP 接入 AI Agent，范围含宏观 EDB。[Wind MCP 技能](https://github.com/Wind-Alice/AliceMarket/blob/main/skills/wind-mcp-skill/SKILL.md)要求使用实取数据时标明“数据来源于 Wind Alice 万得金融数据服务”。开发机通过 EDB 找到中国制造业 PMI 指标 M0017126，2 月、3 月实取数值与统计局原稿相符。经济日历此前仍报错。历史序列不提供发布前预期和原始版本证据。积分单价、无人值守查询额度和批量归档范围仍按账号核实。

### 南方基金 ETFirst

随本机 CLI 安装的 `etfirst` 和 `etfirst-info` 技能均说明可由 Agent 查询，监测时建议间隔至少 5 秒。该间隔不代表账号的每日额度。行情技能包括 ETF 列表导出示例，资讯技能支持宏观专题、文章详情和快讯查询。本项目只用资讯线索及必要摘要。保留文章来源名称，区分创建时间、修改时间、快讯异动时间和交易日。没有原始链接或机构发布时间时不补写。文章整库留存、转载和第三方内容授权未见明确的公开依据。

### 同花顺 Fuyao

[同花顺官方说明](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/README.md)列出 AI 对话、量化自动化、批量导出、个人本地 DuckDB 和网站后台集成。[Python 工作流](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/python/README.md)支持按配置增量更新，建议大结果在本地处理。[官方技能](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/skills/hithink-finance/SKILL.md)要求在实际数据附近标明“同花顺金融数据 API”、时间和自行计算的口径。代码仓库的 MIT 许可证只作为软件使用依据。

按[接口说明](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/docs/api/README.md)区分公开与端内专用能力。端外[期货行情](https://fuyao.aicubes.cn/docs/api-reference/futures-prices/)仅支持当日分时及日 K。[快讯](https://fuyao.aicubes.cn/docs/api-reference/news-flash/)有六个公开栏目，本项目抽查 A 股栏目 21103。端内资讯事件库不接入外部流程。HTTP 429 或业务码 4001 时检查原因，秒限额降频退避，日限额停止当日重试。账号具体上限、原始文件长期保存期限和向第三方批量分发的许可仍待确认。

## 美国数据的不同获取渠道

2026 年 12 月 28 日已实测 OAI-PMH 按馆藏标识读取元数据，并单次核对两份本人研究用 PDF。未申请新的联储 API 密钥、提交邮箱或批量获取馆藏。原稿直连与副本核验分别记录在 [BLS 访问核验](bls-access.md)。

- [FRED 使用条款](https://fred.stlouisfed.org/legal/)覆盖 ALFRED，区分个人研究和用于软件开发或模型训练等受限用途。专门的 MCP 连接器条款涉及 AI 宿主对请求与回答的处理，限制用连接器缓存、建库、归档或批量下载。尚未核实两款客户端在本人账号下能否使用官方连接器。现有 CSV 路径独立运行，注明 BLS 经 FRED 或 ALFRED 提供。仅保留核对结论，不将原始下载转交模型或作为程序测试数据。
- [FRASER 服务条款](https://fraser.stlouisfed.org/terms-of-use)允许按条件保留个人非商业阅读副本，保留版权和其他权利声明。普通访问禁止机器人抓取。另有专门的 API 条款及[元数据服务](https://fraser.stlouisfed.org/about/general-inquiries)，目录可用于查找[3 月 CPI](https://fraser.stlouisfed.org/title/consumer-price-index-6838/march-2026-721834)和[3 月非农](https://fraser.stlouisfed.org/title/employment-situation-144/march-2026-721619)。不从元数据访问权推断自动下载全文的权限。
- [BLS 发布政策](https://www.bls.gov/about-bls/dissemination.htm)说明其会在 Bluesky 等官方账号发布新闻稿链接和延迟通知。[Bluesky 官方说明](https://bsky.network/docs/rate-limits/)建议公开读取使用有缓存的公共端点，限流时退避。只把帖子用作发现和定位证据，时间戳不等同于官方原稿解禁时点。
- [美国劳工部经济数据页](https://www.dol.gov/newsroom/economicdata)说明其提供 BLS 发布后副本。开发机和目标机访问 CPI 副本均为 403。仅在取得带日期的 BLS 原文并核对出处后认定发布。能取得序列不能代替原文核验。

## 官方来源

- **BLS** 的[版权说明](https://www.bls.gov/opub/copyright-information.htm)确认官方发布属于公有领域，排除另有版权的图片等。引用 BLS，遵守[网站自动访问约束](https://www.bls.gov/bls/blsterms.htm)。[API 说明](https://www.bls.gov/developers/api_faqs.htm)列出未注册每日 25 次、注册后每日 500 次的请求限制。[API 条款](https://www.bls.gov/developers/termsOfService.htm)另要求注明取数日期、使用指定免责声明且不使用 BLS 标识。开发机 v1 多序列 POST、单序列 GET 及两机直连 CPI 新闻稿曾返回 403。遇阻后停止重试，保留官方链接，未核实的原文标为待同步。
- **中国官方统计**。[《中华人民共和国著作权法》第五条、第二十四条](https://ipc.court.gov.cn/zh-cn/news/view-6244.html)区分单纯事实消息和受保护作品，对个人学习研究使用已发表作品规定了署名、正常使用和权利人利益等条件。本项目选取少量可核对的统计事实并自行表述，不把个人用途解释为可以批量爬取、复制整篇文章或任意转交原始资料。
- **国家统计局**。按[服务条款](https://www.stats.gov.cn/wzgl/202302/t20230217_1912857.html)显著注明“引自国家统计局网站 www.stats.gov.cn”，保留原文链接。限免费、合理、忠实的资料性引用，排除署名文章、第三方内容、另行限制的资料和标识。
- **中国人民银行**。用[一季度金融统计数据报告](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html)等官方发布核对数据时点和口径，保留出处及初步数标志。社融累计增量和月末存量不得推作单月增量。自动访问及整篇转载条件仍待核实。
- **Eurostat** 依据[再利用声明](https://ec.europa.eu/eurostat/help/copyright-notice)注明来源，对翻译、加工另作标注和免责，排除第三方例外。[普通 API](https://ec.europa.eu/eurostat/en/web/user-guides/data-browser/api-data-access/api-introduction)用于核对现行值，历史版本依赖原先留存的发布。开发机已核对[2026 年 3 月 EA21 全项目同比](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?lang=en&time=2026-03&geo=EA21&unit=RCH_A&coicop18=TOTAL)的地区、期次、单位和分类。注意 [2026 年 ECOICOP 版本变更](https://ec.europa.eu/eurostat/cache/metadata/en/prc_hicp_esms.htm)。
- **日本内阁府**依据[使用条款](https://www.cao.go.jp/en/notice-e.html)区分单纯数值与文档，保留 ESRI 来源及编辑说明，排除第三方权利与特殊限制。可从[年度归档](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/toukei_2026.html)区分两次速报。未验证定时抓取条件。

## 首轮已有渠道的最小实测

首轮开发机核查四个渠道，Mac mini 另做 ETFirst、Fuyao 实测。下表为配置目标机前的基线。未取得供应商侧逐次扣费账单，不能承诺零消耗。

| 渠道 | 核验结果 | 影响与保留能力 |
| --- | --- | --- |
| Wind MCP | 目录的 `economic_query_indicator_releases` 要求地区与起止日期，最多 7 个北京时间自然日。3 月 31 日至 4 月 3 日查询失败，改为 12 月 31 日中国单日高重要性后返回 HTTP 400、工具未注册或不可用。重新搜索仍列出同名工具。 | 日历、预期、前值、修订、历史截点均未验证。先按官方日程和原文处理。查询次数、积分单价和归档许可待核。数据来源于 Wind Alice 万得金融数据服务，仅用其目录和错误信息。 |
| ETFirst 0.4.2 | 宏观列表无时间字段。抽取第一项专题，子记录创建时间覆盖 6 月 17 日 16:28:54 至 12 月 25 日 15:27:31。抽查文章创建时间为 12 月 22 日 21:49:42，有来源名称，来源字段和正文未找到可直达原文的 HTTP 链接。快讯覆盖 12 月 21 至 25 日，异动时刻范围为 12 月 21 日 09:30 至 25 日 17:00，列表未见原始出处字段。时间均为 2026 年北京时间。 | 仅供发现线索。创建、异动、交易日分别记录，不能代表机构发布时间。调用相隔至少 5 秒。未验证每日总额度、持续授权和原文转载许可。 |
| 富途牛牛 MCP | OAuth 可用。一次港股状态为休市。取未复权一分钟 K 线两根，交易所时间为 2026 年 12 月 24 日 11:59、12:00，间隔 60 秒。未见明确的延迟标记。经济日历搜“美国CPI”未返回条目，改搜 CPI 后发现公布、前值、预期及事件时间字段，预期部分缺失。 | 只调用行情读取，未核实账号是否仅有只读权限。未验证盘中时延、交易时段边界、自动续期和行情再利用许可。事件时间无法证明共识记录的生成时间。无合格证据时不归因公告后行情。 |
| Fuyao | [REST 鉴权](https://fuyao.aicubes.cn/docs/quickstart/)使用 `X-api-key`。两机分别取到 1 条[指数快照](https://fuyao.aicubes.cn/docs/api-reference/a-share-index/)、5 根[期货商品指数日线](https://fuyao.aicubes.cn/docs/api-reference/futures-prices/)和 20 条[快讯](https://fuyao.aicubes.cn/docs/api-reference/news-flash/)，均为 HTTP 200、业务码 0。 | 证明这三项能力可用。控制台在六次读取前后均显示当日已用 0%，次日北京时间零点重置。无法据此推断实际扣量、每秒限额或每日总量。未做压测。 |

Mac mini 上 ETFirst 抽查覆盖 5 个交易日、300 条快讯，最新异动时间为 2026 年 12 月 25 日 17:00。Fuyao 的上证指数快照取 `000001.SH`，外层时间戳对应查询时刻，未将其视作成交时间。期货商品指数 `850002.TI` 查询 12 月 21 至 25 日，日线日期截至 25 日。快讯栏目为 21103，最新创建时间为 12 月 27 日 22:44:01。时间均为北京时间。通过标准输入临时鉴权，未配置永久密钥。仅记录核验元数据。

首轮后，Wind 和 Fuyao 的密钥已存入 Mac mini 登录钥匙串。富途按[授权说明](https://open.futunn.com/zh-cn/mcp-docs/authentication)仅申请行情读取。详见[复测记录](follow-up.md)。

## 发布前证据

**已保留一条发布前预测观察。** 引自[国家统计局网站 www.stats.gov.cn](https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html)，计划发布时间为 2026-12-31 09:30。项目在 12 月 28 日 00:09:33 首次核对字段，本轮按本人研究用途在 00:32:47 核对单条读数、前值及事件时点。详见[预测观察与历史预告](previews.md)。仍缺调查机构与形成时间，不计算预期差。

01:36 的[六项交叉核对](wind-calendar.md)使用富途搜索、按日热门、宏观历史、经核实的指标详情和发布机构日程。保留富途搜索原始空字段，不用 Wind 填补。PMI 的两条富途预测有分歧。美国 CPI、美国非农和中国官方制造业 PMI 均缺少本项目发布前保存的同口径具名调查共识。分别显示供应商预测、调查共识及缺口。不将事后历史记录或事件时间当作调查时间。前值及修订以相应日期的原始发布核对。
