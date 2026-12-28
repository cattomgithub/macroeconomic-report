# 第三阶段 P2 后续核验

2026 年 12 月 28 日，北京时间。基线为 `6fc66d4` 和 [P2 补充核验](p2-supplement.md)。**黄金候选与铜有 4 个同日样本，WTI 指定合约有 2 天符合近月排期，20 项商业 PMI 有两个月的原稿证据。** 商业原值的使用范围沿用[P2 首轮](p2.md)。本次未新增可留存的商业指标，未更改铜金比公式或开启自动采集。

## 离线复查

下列命令只读本机采集库，不调用账号。日期区间含首尾，最长 31 个自然日。示例截点为本次核验之后。CLI 使用带毫秒的 UTC 时间，省略时取当前时间。

```sh
node server/collect.ts market-checks .local/observed.sqlite 2026-12-17 2026-12-31 2026-12-28T09:00:00.000Z
node server/collect.ts market .local/observed.sqlite 2026-12-24
node server/collect.ts pmi-checks .local/observed.sqlite 2026-03
node server/collect.ts channels .local/observed.sqlite
```

本机 API 对应 `GET /api/market-checks?from=2026-12-17&to=2026-12-31`、`GET /api/market?period=2026-12-24`、`GET /api/pmi-checks?period=2026-03` 和 `GET /api/channels`，均可附加 `asOf`。原稿和日历按项目核实时间过滤，账号证据按本机接收时间过滤。回放库能查静态目录和排期，不含实际采集库的商业回执。

## 九项进展和限制

| 事项 | 新证据或实现 | 仍未确认 |
| --- | --- | --- |
| [黄金下午场](commodity-basis.md) | 新增 Wind S0031645 候选及 IBA 两年日历。12 月 18、21、22、23 日有金铜同日样本。24 日黄金有样本，但[官方没有下午场](https://www.lbma.org.uk/articles/market-and-lbma-price-auction-closing-times-2026)，单列冲突 | 该候选的 IBA 基准来源及冲突原因。正式 PM 配对 0 天，严格铜金比停算 |
| [美国 HY OAS](credit-shipping.md) | 目标明确为 H0A0 的 Govt OAS。另核公开目录编号 [BAMLH0A0HYM2](https://fred.stlouisfed.org/series/BAMLH0A0HYM2) | Wind G1139859 未明示对应关系，未换算为基点 |
| [MOVE](credit-shipping.md) | 核实 Wind MOVE.GI 英文名称及标准一个月期目标，区分其他期限与互换变体 | 通用收盘字段仍为“元”，未确认指数点和官方估值时刻 |
| [四种商品近月](commodity-basis.md) | 排期覆盖 2026 年 12 月至 2027 年 2 月，最后交易日仍查当月合约。WTI 的 CLG27E.NYM 在 12 月 17、18、21 日属于其他月，22、23 日符合近月 | 1 月 WTI、布油、TTF 和铜的指定合约样本，结算字段的单位与实际换月、复权证据。未用活跃或连续序列补值 |
| [WCI](credit-shipping.md) | Drewry 12 月 17 日周报明确评估日及美元/40 英尺箱 | 同日候选 U7437067 未注明 Drewry 和箱型，未确认完整周历 |
| [BDI 与 SCFI](credit-shipping.md) | 两年计划发布日历。2026 年 12 月 31 日 SCFI 对应从 2027 年元旦提前的期次 | 计划不能证明实际发布。未获持续读取、历史留存或再利用许可证明 |
| [商业 PMI](commercial-pmi.md) | 2 月和 3 月，共 36 份原稿和 56 条字段与版本对应关系。Wind 的 8 项 ISM 指标均有两个月的日期样本 | 供应商未明示单位和版本，未作数值一致性核对。其余 12 项未核到可用商业序列 |
| [富途](futu.md) | 现有 OAuth 会话读取 7 个品种的快照及市场状态、标普 500 的 5 个确切日线日期 | 权限工具不可用，延时未明。未重试日经或查询 TOPIX，未观察到实际续期 |
| [同花顺](fuyao.md) | 原助手静默调用成功。两条指数 5 个交易日收盘未变，周末有休市证据 | 本轮没有锁屏、重启或改变授权，不能推断其他系统状态下仍可用 |

### 查看结果时应分开的字段

- `market-checks.series` 从上轮 9 条扩为 10 条，含 8 条候选与 2 条只核可读性的航运序列。每条的 `dates` 保存确切的样本日，未以周频填充自然日。`references` 单列信用与波动率的识别依据。
- `frontMonths` 列出按交易所日历应查的月份，`contractChecks` 按实测日期列出活跃、连续与指定交割月证据。`shipping` 单列计划和例外。`copperGold` 的 `candidateDates`、`calendarConflicts`、`matchedDays` 分别指候选同日、冲突日期和正式同日配对。三者都不用于推算估值时刻。
- 单日 `market` 仍有 36 项日频研究目标。航运、金铜日历及合约证据另列。两条境内指数仅在本机命令显示收盘，阅读 API 返回 `local_only` 与空值。Wind、富途原价及 ISM 读数均未写库。
- `pmi-checks` 的 `documents` 统计原稿，`checkedTargets` 和 `vendorTargets` 分别统计有原稿证据和供应商日期样本的研究目标。两者可能重合，不能相加。原稿署名、初终值、解禁或发稿时间按版本列出。

## 实际调用

| 渠道 | 本轮授权与使用 | 新增回执 | 分品种核验 | 新增逐日记录 |
| --- | --- | ---: | ---: | ---: |
| Wind Alice | 20/20，包含工具发现和失败检索 | 3 | 11 | 31 |
| 富途牛牛 MCP | 5/5，含 1 次未发出业务请求的目录检查，实际 4 次业务请求 | 5 | 15 | 5 |
| 同花顺金融数据 API | 2/2，日历和批量日线各一次 | 1 | 2 | 0 |
| 合计 | 所有商业查询已停止 | 9 | 28 | 36 |

Wind 的第 1 次为工具检索，第 2、3 次定位金价和核对样本结构，第 4、8 次核对 MOVE 资料。第 5–7、9–12 次查找或核对 WTI 合约，第 13–15、17 次定位 PMI，第 16 次查 HY OAS 返回 422。第 18–20 次用[正式适配器](wind.md)取得金铜、指定月 WTI 和 ISM 回执。前 17 次检索和结构检查仅计入本轮调用次数。`recordedCalls` 只计已归档的请求，不代表额度余额或实际费用。

富途仅在用户另行授权后手动核验，原库当日暂停和拒绝记录仍在。早期的一次状态解析失败保留为 `invalid`，补齐枚举后复查成功。已知拒绝及限额情形只用合成测试复查，没有读取交易、资金或持仓。未调用 ETFirst，未更改钥匙串和常驻服务。

数据来源于 Wind Alice 万得金融数据服务。富途核验使用富途牛牛 MCP，境内日历与收盘来自同花顺金融数据 API。编制方资料和来源限制见各分项链接。

## 验收

- 在 `.local/p2-verification/` 用 `node server/cli.ts backup`、`restore` 和 `check` 验证。沿用迁移 009。8 份脱敏回执经 `node .local/p2-verification/load.mjs` 在隔离副本验证后写入实际库，重放全部识别为重复。同花顺通过 `node server/collect.ts commercial .local/observed.sqlite fuyao cts4 query 2026-12-21 2026-12-27` 直接归档。上述联网授权已结束。
- `node .local/p2-verification/compare.mjs` 核对恢复副本，26 张表全部一致。与执行前相比，19 张表未变，7 张表仅追加。回执 19 → 28，分品种核验 45 → 73，逐日记录 57 → 93，境内交易日历 5 → 12 条，覆盖 7 个不同日期。原始观测 703、派生结果 202、资讯线索 41 条均未变。
- `node scripts/phase-3/coverage.ts`、`npm run build`、`npm test`、`npm run test:phase3`、`git diff --check`。Node 26.15.1 默认时区与 Node 24.22.3 纽约时区均通过构建及全量测试，第一阶段 125、第二阶段 37、第三阶段 306，共 468 项。未新增依赖。另检查 50 份 Markdown 文档中的 574 处本地引用，路径均存在。30 个变更文件未匹配到本机 10 个收盘值或所查凭据特征。
- `node .local/p2-verification/http.mjs` 在本机临时端口完成 69 项 HTTP 检查，覆盖两轮收盘对照、毫秒截点、金铜冲突、合约对齐、日线空缺、PMI 版本、权限暂停、错误参数和价格隔离。服务已关闭。已清理两个临时库副本和一次性取数、导入脚本，保留核验前后的快照及执行记录。本机核验脚本和私有数据库不进 Git。仓库的对应测试均使用合成数据或公开元数据。
- 全程只改后端、CLI、测试与文档。未修改网页或客户端交互，未运行浏览器、axe-core、键盘或屏幕阅读器检查，不作 WCAG 2.2 AA 验收结论。
