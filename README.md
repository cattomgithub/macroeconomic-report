# macroeconomic-report
Macroeconomic Report

## 第八阶段

**[Mac mini 私有站点与验收记录](docs/phase-8/README.md)** 于北京时间 2026 年 12 月 29 日切换到 016。家庭 Mac mini（`cts4`）运行独立的采集、研究和只读网站进程。网站通过 Tailscale Serve 私网 HTTPS 访问，只允许本人登录身份。没有启用 Funnel。站点读取正式运行库，回放样稿不会导入。现有用户需保持图形会话登录。

在开发机查询服务和私网入口。最后一条通过开发机的独立浏览器验证本人已授权的站点。用 `read` 输入上一步显示的完整 HTTPS 地址。

```sh
npm run --silent cts4 -- site
npm run --silent cts4 -- check
npm run --silent cts4 -- monitor
npm run --silent cts4 -- research-agent
ssh -T cts4 /Applications/Tailscale.app/Contents/MacOS/Tailscale serve status
read -r READER_ORIGIN
node scripts/phase-8/verify-access.ts "$READER_ORIGIN"
```

详见[启停与访问控制](docs/phase-8/site.md)、[一致性备份、隔离恢复与回退](docs/phase-8/recovery.md)以及[阅读与无障碍复核](docs/phase-8/accessibility.md)。整机休眠、重启后重新登录、移动设备现场验收及系统旁白等项目仍待验证。

## 第七阶段

**[增量补稿、版本对照和配置观点复盘](docs/phase-7/README.md)** 按原稿引用与重要缺项确定受影响章节，核心判断改变时重做全文研究。独立审阅通过后生成新版本。补稿失败时继续提供上一份已批准稿及待复核范围。普通行情更新不改写历史图表。

以下命令创建[三版季报回放](http://127.0.0.1:3100/read?id=quarterly-2026-Q1&version=3)，可以对照日本 GDP 初值和二次速报，并从[观点复盘](http://127.0.0.1:3100/review)追溯原始依据。样例文件须为新路径。使用已有回放时可直接启动。

```sh
npm run build
npm run reader:revisions -- .local/phase7.sqlite
npm start -- .local/phase7.sqlite
```

## 第六阶段

**[私有阅读网站](docs/phase-6/README.md)** 提供行情图、数据简报、五类报告、经济日历、指标序列、观点复盘和只读任务状态。已有真实采集库时优先使用[独立的只读副本](docs/phase-6/README.md#使用真实采集数据)。没有已发布稿件时可从同源观测比较长短期国债收益率、物价或景气指标。

下列命令用于复现五类报告和审阅流程。使用已有回放文件时跳过第二条，初始化不会覆盖文件。

```sh
npm run build
npm run reader:sample -- .local/phase6.sqlite
npm start -- .local/phase6.sqlite
```

打开[本机首页](http://127.0.0.1:3100/)。回放的市场时点、撰稿与审阅均为测试场景。服务只监听本机，网页不会触发采集、重新研究或模型调用。见[阅读站改版与 WCAG 复核记录](docs/phase-6/redesign.md)。早期样例若提示需要升级，先备份，在副本上执行 `npm run db -- migrate 副本路径 replay`。

## 第五阶段

**[五类报告与双模型独立审阅](docs/phase-5/README.md)** 提供日报、周报、月报、季报和事件点评。研究进程固定可用资料，Gemini 撰稿，Codex 独立审阅。正式任务每篇每款模型上限 3 次，通过即停。第三次有效审阅后仍未通过的正文附保留意见展示，关键事实未核实时显著标明，不占正式版号。超时和来源冲突不会公开未审正文。[验收记录](docs/phase-5/verification.md)列出 cts4 上的真实模型回放、各类稿件结果和实际部署状态。

```sh
npm run test:phase5
node scripts/phase-5/trial.ts .local/phase5.sqlite init
npm run monitor -- editions .local/phase5.sqlite
```

以上命令不调用模型。初始化只接受新文件。真实调用、审计查询和服务管理见[操作说明](docs/phase-5/README.md)。

## 第四阶段

**[出刊调度与三级事件监测](docs/phase-4/README.md)** 已于 2026 年 12 月 28 日晚在家庭 Mac mini（`cts4`）启动。沿用原来的 28 项常驻采集、跨日复查及三次单独核验。已核实的重大事件自动发事实快讯并加入研究队列。定期报告按北京时间 06:00 截止，正文须经独立审阅才发布。第四阶段交付时只建立研究任务，排队或逾期期间不会出现未审稿。

在开发机上查看 cts4 的监测状态、日历、出刊任务、快讯和具体事件。操作只读。原有 `cts4 -- check` 仍检查采集器，订阅与研究状态另查 `cts4 -- monitor`。

```sh
npm run --silent cts4 -- monitor
npm run --silent cts4 -- calendar
npm run --silent cts4 -- editions
npm run --silent cts4 -- flashes
npm run --silent cts4 -- event US-CPI 2026-12
```

参见 [S/A/B 规则和试行阈值](docs/phase-4/signals.md)、[美联储流动性措施](docs/phase-4/bulletins.md)、[美国财政部 OFAC 公告](docs/phase-4/sanctions.md)和[升级与验收记录](docs/phase-4/verification.md)。有排期的项目仍可能缺原文。日历本身不触发发稿。

在开发机离线回放，不会占用账号额度。最后一条启动本机只读 API，可对比同一条美国 CPI 事件在[审阅已超时](http://127.0.0.1:3100/api/events/US-CPI/2026-03?asOf=2026-04-10T13:02:00Z)和[模拟定稿后](http://127.0.0.1:3100/api/events/US-CPI/2026-03)的记录。

```sh
npm run monitor -- demo
npm run test:phase4
npm start -- .local/phase4.sqlite
```

## 第三阶段

**[P4 常驻采集与运行保障](docs/phase-3/p4.md)** 已在家庭 Mac mini（SSH 别名 `cts4`）启动。常驻写入端为该机的 `~/Library/Application Support/macroeconomic-report/resident.sqlite`。开发机 `.local/observed.sqlite` 保留迁移时的数据，以下 P3、P2 历史查询仍可离线运行，两机不自动同步。

在开发机仓库根目录执行下列命令。第一条只预览计划，后三条通过 SSH 读取实际服务、心跳、任务和备份状态。`check` 遇运行告警返回退出码 2。

```sh
npm run resident -- plan public
npm run cts4 -- agent
npm run cts4 -- status
npm run cts4 -- check
```

**跨日复查**安排在 2026 年 12 月 29 日北京时间 09:15，由 cts4 独立执行一次。用 `npm run --silent cts4 -- audit` 查看保存在 cts4 的结果。提前查看返回 `not_due`，不消耗复查机会。

常驻计划含 28 个公开采集项，排除 BLS 归档、自动访问条件待核的来源和商业渠道。中国 PMI、美国非农和 CPI 的[三次单独核验](docs/phase-3/p0-p1-update.md#三次一次性核验)由 cts4 的三个独立 LaunchAgent 定时执行并写入同一运行库。开发机原有三项任务已经暂停。用 `npm run --silent cts4 -- releases` 查看全部结果，或用 `npm run --silent cts4 -- release CN-PMI` 查看单项。启停、暂停来源和恢复方法见 [P4 操作说明](docs/phase-3/p4.md)。

[P3 历史补核](docs/phase-3/p3-supplement.md)补齐美国周度失业金历史，扩充中美日 GDP 版本、中国物价和信贷、日本工资与贸易，按各自来源核查欧洲国债日期。欧元区 HICP 默认查询改用与定日稿一致的 EA。中国新增贷款的[累计差分估算](docs/phase-3/loan-estimates.md)仅作参考。以下查询均离线读取。

```sh
npm run collect -- history-series .local/observed.sqlite us.claims.initial 2025-09 2025-11
npm run collect -- history-series .local/observed.sqlite cn.loans.rmb 2025-02 2025-02
npm run collect -- history-series .local/observed.sqlite ea.hicp.yoy 2026-07 2026-07
```

[P3 历史完整性与质量](docs/phase-3/p3.md)提供按月核查、历史版本和可断点续采的公开源回填。2024 年 1 月至 2026 年 12 月的[历史明细](docs/phase-3/history-coverage.md)按每个指标的不同统计期计数，同期多版与多个城市均不重复计期。下列命令只读已有数据，不发起采集。

```sh
npm run collect -- history .local/observed.sqlite 2024-01 2026-12
npm run collect -- history-series .local/observed.sqlite ea.hicp.yoy 2026-01 2026-11
npm run collect -- history-plan .local/observed.sqlite treasury 2024-01 2026-12
```

[P2 后续核验](docs/phase-3/p2-verification.md)支持按月查 [20 项商业 PMI 原稿](docs/phase-3/commercial-pmi.md)，按日核对黄金下午场、四种期货近月、航运排期和富途日线。[P2 补充核验](docs/phase-3/p2-supplement.md)记录两条境内指数逐日对照。[P2 首轮](docs/phase-3/p2.md)接入 Wind、富途、南方基金 ETFirst 和同花顺。四个渠道只按需读取。同花顺的上证综指、沪深 300 收盘序列仅供本人在本机查看。以下命令只读已有记录，不使用账号额度。

```sh
npm run collect -- pmi-checks .local/observed.sqlite 2026-03
npm run collect -- market-checks .local/observed.sqlite 2026-12-17 2026-12-31
npm run collect -- channels .local/observed.sqlite
npm run collect -- market .local/observed.sqlite 2026-12-23
npm run collect -- leads .local/observed.sqlite
```

[P0 与 P1 验收记录](docs/phase-3/p0-p1-update.md)覆盖发布前预期、JEC 旁证、非农分项、三家央行利率、欧洲主权利差、日本 GDP、中国累计社融和美国财政赤字。查看[逐项覆盖矩阵](docs/phase-3/coverage.md)或运行 `npm run collect -- coverage`。现有数据库先备份，再执行 `npm run db -- migrate 文件路径 live`，回放库用 `replay` 标记。

[Idea.md](Idea.md) 用于核对指标清单。出刊时间、阅读顺序、页面设计和独立审阅流程以[已确认的规划](page://page_8bab8bf652c88191a006e4b777a1e313)为准。参见[覆盖矩阵](docs/phase-3/coverage.md)和[采集、回填与验收说明](docs/phase-3/README.md)。

以下命令在 Node.js 24.22.3 或 26.15.1 下运行。安装后可离线复测，样本与实际采集分库。最后一条启动本机只读 JSON API，支持查阅[覆盖情况](http://127.0.0.1:3100/api/coverage)、[计算依据](http://127.0.0.1:3100/api/derived/us.ust.10y_2y?period=2026-04-10)和[近期采集记录](http://127.0.0.1:3100/api/quality)。

```sh
npm ci --ignore-scripts
npm run collect -- demo
npm run collect -- derive .local/phase3.sqlite us.ust.10y_2y 2026-04-10
npm run test:phase3
npm start -- .local/phase3.sqlite
```

联网回填和前台定时采集使用独立的 `live` 库。前台 `watch` 使用较宽的候选计划，勿与常驻进程共用运行库。BLS 归档访问仍待站方回复，默认不联网重试美国 CPI 及非农。

## 第二阶段

已实现本机只读 API、指标与发布版本、独立审阅记录、后台任务以及 SQLite 迁移和恢复。参见[职责与验收记录](docs/phase-2/README.md)、[指标字典](docs/phase-2/dictionary.md)和[备份与隔离恢复](docs/phase-2/recovery.md)。

在仓库根目录使用 Node.js 24.22.3 或 26.15.1。以下命令创建可重复运行的 `.local/replay.sqlite` 回放库，最后一条在前台启动只读 API。

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run replay
npm start -- .local/replay.sqlite
```

启动后可查[报告列表](http://127.0.0.1:3100/api/reports)、[欧元区 HICP 首版](http://127.0.0.1:3100/api/reports/EA-HICP-2026-03?version=1)和[修订版](http://127.0.0.1:3100/api/reports/EA-HICP-2026-03?version=2)。返回 JSON。官方数字来自第一阶段，报告、任务时间和审阅结果均为模拟。回放不联网，不调用模型，不发布正式报告。

## 第一阶段

经济日历以 **Wind 宏观专用 MCP 为主，富途只做交叉验证**。下列命令从开发机访问已经配置好的 Mac mini。日期按北京时间，运行时会使用两家数据服务的现有授权，不调用生成模型。

```sh
node scripts/phase-1/calendar.mjs --mac cts4 indicators 中国 2026-12-31
node scripts/phase-1/calendar.mjs --mac cts4 indicators 美国 2027-01-13
node scripts/phase-1/calendar.mjs --mac cts4 events 美国 2027-01-28
```

主日历在 `rows`，核对结果在 `crossCheck`。富途失败时保留 Wind。详见[支持范围和状态](docs/phase-1/wind-calendar.md)与[BLS 原稿排障记录](docs/phase-1/bls-access.md)。

中国官方制造业 PMI 使用[发布前快照](docs/phase-1/pmi-2026-12-observation.json)中的 Wind 一致预测作主基准，附机构家数和最高、最低值。富途日历与宏观历史分别对照。[预期差规则](docs/phase-1/pmi-forecast.md)按公布值减各来源预测计算，单位为指数点。以下第一条离线模拟，第二条到计划发布时刻后才查国家统计局，均不重新请求预测或调用模型。

```sh
node scripts/phase-1/pmi-report.mjs --scenario docs/phase-1/pmi-2026-12-observation.json 49.4
node scripts/phase-1/pmi-report.mjs --official docs/phase-1/pmi-2026-12-observation.json
```

[第一阶段核验记录](docs/phase-1/README.md)覆盖六类发布及修订。[四项缺口复测](docs/phase-1/follow-up.md)汇总 [Wind 两种日历](docs/phase-1/wind-calendar.md)、[发布前预测观察](docs/phase-1/previews.md)和 Mac mini 实测。[六篇新样稿](docs/phase-1/reviewed-samples.md)与此前的 [3 月 CPI 样稿](docs/phase-1/cpi-replay.md)均已独立审阅，未正式发布。另见[数据使用权限](docs/phase-1/sources.md)和[双模型与锁屏基线](docs/phase-1/runtime.md)。

在仓库根目录用 Node.js 运行离线测试，无需安装依赖或登录数据服务。

```sh
node --test scripts/phase-1/*.test.mjs
node scripts/phase-1/benchmark.mjs facts
```
