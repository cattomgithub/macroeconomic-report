# 第三阶段 · 指标、采集和质量检查

[指标清单](../../Idea.md)列出研究范围、指标口径与观察重点。出刊节奏、研究顺序、首页与报告详情按[已确认的规划](page://page_8bab8bf652c88191a006e4b777a1e313)执行。报告从市场定价切入，先看领先指标，再用硬数据验证。下文的任务时刻只用于取数。四类定期报告的截止和出刊时间、重大事件点评的触发和审阅留在后续阶段。

**最新进度见 [P4 常驻采集与运行保障](p4.md)**。cts4 的用户级 LaunchAgent 接续完整历史库采集，开发机保留 P3 原库。用 `npm run cts4 -- status` 查看最新心跳、来源暂停、近期版本变化和每日备份。下文的开发机历史示例不反映 cts4 后续写入。

[P3 历史补核](p3-supplement.md)、[首轮验收](p3.md)和[人民币贷款差分估算](loan-estimates.md)记录历史核验。本机实际库的 [111 项历史明细](history-coverage.md)覆盖各来源可核实的日期。回填前可用 `history-plan` 检查分批范围。使用 [交易日历](history-calendar.md)和已核发布版本检查滚动窗口。

[P2 后续核验](p2-verification.md)新增[商业 PMI 期次](commercial-pmi.md)、[期货交割月与黄金下午场](commodity-basis.md)、[信用与航运日历](credit-shipping.md)，复测富途和同花顺。[上轮补充核验](p2-supplement.md)的两条境内指数仍有 10 次逐日对照按两位小数通过。授权和统计定义限制见[P2 首轮](p2.md)。

在 [P0 与 P1 补充验收](p0-p1-update.md)基础上，新增上证综合指数和沪深 300 日线。[覆盖矩阵](coverage.md)共 228 项，215 项原始目标中有 111 项已直连实测，另有 9 项仅有可复查的数值样本、11 项派生指标已用真实输入复算。46 项待同步、5 项来源缺失、46 项权限受限。四大经济体六维共 24 格，每格至少有一项直连实测。覆盖数表示至少一个期次实测，不保证全历史完整。

## 离线查看

在仓库根目录安装锁定依赖后执行。回放库含第二阶段的模拟报告、官方历史数据和本阶段摘取的少量官方观测。重复运行复用既有记录，不连接外部服务。

```sh
npm run collect -- coverage
npm run collect -- demo
npm run db -- check .local/phase3.sqlite
npm run collect -- derive .local/phase3.sqlite us.ust.10y_2y 2026-04-10
npm run collect -- derive .local/phase3.sqlite percentile.us.ust.2y 2026-04-13 2026-12-31T00:00:00.000Z 3
npm run collect -- derive .local/phase3.sqlite surprise.us.cpi.yoy 2026-03
```

- `derive` 的参数依次为库、指标 ID、统计期、可选 UTC 截点和可选窗口。CLI 时间带毫秒且以 Z 结尾。缺省截点为当前时间。原稿中的同一报告期可以有多个数据版本。
- 只读服务用 `npm start -- .local/phase3.sqlite` 启动。`GET /api/coverage` 返回矩阵和逐项清单，`GET /api/quality` 返回最近 100 行采集与异常记录，`GET /api/derived/us.ust.10y_2y?period=2026-04-10` 返回计算结果、公式、单位、窗口、输入版本 ID 和可知时点。分位与变化量可加 `window=3`。历史查询加 `asOf=2026-04-11T00:00:00Z`。
- 使用 `GET /api/observations/us.ust.10y?period=2026-04-10` 查看原始数据和来源。已知公式缺少可对齐的输入时，派生接口返回 `value: null` 及原因。无效参数为 400，不存在的公式为 404。
- 样本中的美国财政部、欧央行、日本财务省、美联储、纽约联储和 Eurostat 现行数据取实际采集时刻。2026 年 12 月才抓到的 4 月曲线，在 4 月截点下没有可用数据。第二阶段定日原稿和本次中国历史样本使用标明的回放时点，不能据此计算真实发现延迟。

## 公开来源采集

下列操作会联网。这里列出最初七个来源的复测示例，新增来源及实测期次见 [P0 与 P1 验收记录](p0-p1.md)。示例使用开发机独立测试库，拒绝写入回放库。已有数据库升级前按[备份与恢复步骤](../phase-2/recovery.md)保留快照，再用 `npm run db -- migrate FILE live` 或 `npm run db -- migrate FILE replay` 执行升级。

```sh
for feed in treasury ecb jgb fed rrp; do
  npm run collect -- backfill .local/manual.sqlite "$feed" 2026-04
done
npm run collect -- backfill .local/manual.sqlite hicp 2026-03
npm run collect -- backfill .local/manual.sqlite gdp 2026-Q1
npm run collect -- quality .local/manual.sqlite
```

| 来源和命令名 | 本次回填范围 | 结果及边界 |
| --- | --- | --- |
| [美国财政部](treasury.md) `treasury` | 2026 年 4 月 | 22 个交易日，66 个名义及实际收益率读数，另与同源 XML 逐项对照 |
| [欧洲央行](ecb.md) `ecb` | 2026 年 4 月 | 20 天，40 个欧元兑美元及日元参考汇率。交叉汇率由本项目计算 |
| [日本财务省](jgb.md) `jgb` | 2026 年 4 月 | 21 天，42 个 10 年及 30 年收益率读数，按当地交易日期配对 |
| [美联储](fed.md) `fed` | 2026 年 4 月 | 5 个周三，10 个资产与 TGA 时点余额。周四归档缺失时不推测假日改期 |
| [纽约联储](https://markets.newyorkfed.org/static/docs/markets-api.html) `rrp` | 2026 年 4 月 | 21 笔隔夜逆回购中标额，筛选条件见下 |
| [Eurostat](eurostat.md) `hicp` | 2026 年 3 月 | 1 个 EA21 全项目 HICP 同比，保留现行序列标识 |
| [Eurostat](eurostat.md) `gdp` | 2026 年一季度 | EA21、德国、法国 3 个实际 GDP 季调及日历调整环比，含真实零值及德国临时值标志 |

**纽约联储。** [操作结果](https://markets.newyorkfed.org/api/rp/results/search.json?startDate=2026-04-01&endDate=2026-04-30)同时含正、逆回购。只取常规、固定利率、同日结算、隔夜逆回购的最终结果，排除小额演习。用总中标额与国债担保明细核对，美元除以一亿。4 月 8 日为 177,000,000 美元。单位换算与流动性代理计算均由本项目完成。参见[纽约联储操作说明](https://www.newyorkfed.org/markets/desk-operations/reverse-repo)和[使用条款](https://www.newyorkfed.org/privacy/termsofuse)。© 2026 Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org.

**美国 CPI。** [定日原稿适配器](cpi.md)核对总体、核心、同比、环比和表 A 前值，保留首段方向检查。第一阶段的 [BLS 访问排障](../phase-1/bls-access.md)仍待站方实质回复，本轮未直连复测。可用 `npm run collect -- cpi-file .local/manual.sqlite 2026-04-10 2026-03 < cpi_04102026.htm` 导入已核实来源的本地原稿，回填从本次核验时起可见。联网命令 `cpi` 使用相同的发布日期和统计月，默认记为 `access_pending`，不自动请求。只有确认归档访问已恢复后才为单次请求设置 `BLS_ARCHIVE_ACCESS=restored`。不以历史序列、财经日历或模型预测代替原稿。

**中国历史样本。** 引自国家统计局网站 www.stats.gov.cn 的 [3 月 CPI](https://www.stats.gov.cn/sj/zxfb/202604/t20260410_1963264.html)和 [3 月 PPI](https://www.stats.gov.cn/sj/zxfb/202604/t20260410_1963263.html)均取全国当月同比。货币数据取[人民银行一季度金融统计数据报告](https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html)第三节月末可比口径同比，注 5 说明 M1 自 2025 年 1 月起包括个人活期存款和非银行支付机构客户备付金。字典拒绝将新 M1 定义套入生效前的统计期。上述 3 月样本只进入回放库。11 月数据已分别通过[国家统计局](nbs.md)和[人民银行](pbc.md)原稿直连核验。中国官方源的自动接入和商业渠道权限详见[分用途说明](../phase-1/sources.md)。

## 定时与恢复

- `backfill` 末尾可再加结束期，含首尾，单次至多 12 个月或 12 个季度。Eurostat 仅支持 2026 年起的指定统计范围。日本多月回填复用同一份历史文件。
- 常驻服务使用 [P4 公开来源清单](p4.md)。`once` 和 `watch` 保留为前台手工入口，使用比常驻服务更宽的候选计划，未应用常驻白名单、补跑和人工暂停。仅在单独核准范围及独立库中使用，不与 cts4 服务并行执行。
- [Croner 定时配置](../../server/collection/schedule.ts)按北京时间运行。每日 05:35 同步美债、欧央行汇率与纽约联储操作，周五 05:55 核对 H.4.1，每日 09:00 同步日债，19:30 核对 Eurostat 最近两个月或两个季度。日表月初前五日复查前月，首日只查前月。上述时间是本阶段的采集默认值，无法承诺当日出刊前所有来源均已更新。
- [持久化任务](../../server/collection/pipeline.ts)按来源、目标期、北京时间日期、手动或定时触发方式和 15 分钟窗口去重。403、429 的暂停范围仍按提供方和自然日计算。读取时不持有写锁，核验后在一个事务内写入版本、派生结果、任务结果和异常。不同日期数值及状态相同则沿用首个采集时点。改变时另存版本及修订前值，旧报告的引用保持不变。
- 403 和 429 暂停当天同一提供方后续请求，重启仍生效。HICP 与 GDP 共用 Eurostat 暂停状态。临时网络错误或 5xx 可重跑，按任务尝试上限控制。未发布、部分缺项和解析失败分别记录，失败日志只含分类，不含响应正文。审核过的早期数据可按旧截点取回。
- 同期新文件明确缺少某列时，记录 `missing_observation`，从该时点起停止依赖该列的计算。后续补齐即使数值未变也新增记录。整份文件不可用时保留先前已核实的版本及本轮失败记录。已核实的日历按来源逐日判断，其余不依工作日批量推测缺失日期。

## 计算及验收

[计算实现](../../server/collection/derived.ts)使用官方数值，校验输入单位、统计期、频率、定义生效日、季调和折年方式。固定公式在采集时存档，保存输入观测 ID、公式、单位、窗口和可知时间。历史查询按该时点重算。下表给出可以手算的结果。

| 样本 | 计算 | 结果 |
| --- | --- | --- |
| 4 月 10 日美债曲线 | (4.31 − 3.81) × 100 | 50 bp |
| 同日美国 10 年通胀补偿 | (4.31 − 1.95) × 100 | 236 bp |
| 同日美日 10 年利差 | (4.31 − 2.439) × 100 | 187.1 bp，收盘时刻不同 |
| 同日 USD/JPY | 186.43 ÷ 1.1711 | 每美元约 159.1922 日元 |
| 4 月 8 日美元净流动性代理 | 66,938.71 − 6,970.79 − 1.77 | 59,966.15 亿美元，不能等同于准备金 |
| 3 月 M1 与 M2 增速差 | 5.1 − 8.5 | −3.4 个百分点 |
| 3 月 PPI 与 CPI 同比差 | 0.5 − 1.0 | −0.5 个百分点 |
| 4 月 13 日美债 2 年历史分位 | 3.78、3.81、3.78 中两次不高于当前值 | 66.6667% |
| 首报预期差（合成共识） | 0.9% − 0.7% | 0.2 个百分点，真实样本共识为空 |

分位含当前值与并列值。趋势变化为窗口末值减首值。窗口取 2 至 252 个观测，默认 20，日频以有效交易观测为序，月、季、周检查连续性。明确缺项、跨口径或窗口不足均停止计算。预期差要求首报和同指标、同期间、同定义的事前调查。多个调查系列未选定主来源时停止计算。铜金比只用合成数据验证估值时刻和分母，实际行情权限待核。

### 首批七个任务的历史核验记录

以下为扩展 P0、P1 之前的基线，最新统计见[本轮记录](p0-p1.md)。

2026 年 12 月 28 日，北京时间。执行了上文 7 个真实回填任务，在 `.local/observed.sqlite` 中得到 118 批、183 条观测、90 条派生结果。重跑同日美债任务跳过请求。在线备份、隔离恢复后比对发布、观测、派生、采集任务和状态均一致。另在本机随机端口用 HTTP 核对真实零值、同日利差、可知截点、任务状态和覆盖矩阵，随后关闭服务。回放库 `.local/phase3.sqlite` 两次运行均有 48 条观测和 15 条固定公式结果。

新增 [Croner 11.2.1](https://github.com/Hexagon/croner) 和 [csv-parse 7.0.3](https://csv.js.org/parse/api/sync/)，均为 MIT，未新增运行时传递依赖。npm 元数据分别于 2026-12-27、2026-09-25 更新，解包约 0.25 MB 和 1.61 MB。前者提供时区调度，后者支持带引号和逗号的官方月表。两者仅用于后端。复用 Node 内置时区、HTTP、SQLite、既有任务和第一阶段 BLS 校验。

```sh
npm ci --ignore-scripts --offline --no-audit --no-fund
node scripts/phase-3/coverage.ts
npm run build
npm test
npm run test:phase3
npm audit --audit-level=moderate
npm run db -- backup .local/observed.sqlite "$work/back.sqlite"
npm run db -- restore "$work/back.sqlite" "$work/restored.sqlite"
npm run collect -- watch "$work/restored.sqlite"
git diff --check
```

其中 `work` 是新建的本机临时目录。开发机 Node 26.15.1 和独立安装的 Node 24.22.3（纽约时区）分别通过类型检查与 222 项测试，含第一阶段 125 项、第二阶段 37 项、第三阶段 60 项。依赖审计报告 0 项已知漏洞。定时器启动及停止已实测，到点执行、限流与中断用模拟时钟和本地响应验证。未持续运行跨真实发布窗口，未部署 Mac mini，未调用商业数据源或生成模型，未发布报告。本阶段无网页和客户端交互变更，未执行浏览器、Playwright、axe-core、键盘或 VoiceOver 验收，不作 WCAG 2.2 AA 结论。
