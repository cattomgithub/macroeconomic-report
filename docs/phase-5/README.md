# 第五阶段 · 五类报告与独立审阅

[验收记录](verification.md)区分了本地故障测试、Mac mini 隔离回放和实际运行情况。阅读端仍使用第四阶段的只读接口。事件有快讯时可以先读事实，只有独立审阅通过的报告才有公开版号。

## 查一篇稿件

在仓库根目录用下列命令读本机数据库。命令不会触发模型。查看报告需使用出刊列表中的报告编号。read 会返回正式定稿，或达到三审条件后的附意见稿。

```sh
npm run research -- audit .local/phase5.sqlite
npm run research -- audit .local/phase5.sqlite US-CPI-2026-03
npm run research -- read .local/phase5.sqlite US-CPI-2026-03
```

cts4 已部署 015 版并启用[研究进程](agent.md)，可从开发机执行下列命令。最后两条分别停用及恢复研究进程，恢复会继续消耗模型额度。操作不更改采集器或单次核验任务。

```sh
npm run --silent cts4 -- research-agent
npm run --silent cts4 -- research
npm run --silent cts4 -- editions
npm run --silent cts4 -- report daily-2026-12-28
npm run --silent cts4 -- research-stop
npm run --silent cts4 -- research-start
```

| 看到的结果 | 含义 |
| --- | --- |
| queued / writing / reviewing / revising | 等待领取、撰稿、独立审阅、返修。审阅时仍读不到新稿 |
| ready / published | 已批准等待出刊、已正式出刊。定期稿的目标时间沿用第四阶段，事件稿通过即可发布 |
| retryable / failed | 允许后续领取、终止本次任务。查看 errorCode 和每次调用记录 |
| revise / blocked | 未够三次有效审阅、还未到目标时刻或存在数据冲突。正文暂不展示 |
| with_reservations | 已完成三次有效审阅仍有问题，可先读保留意见再看全文。没有正式版号 |
| superseded | 更新的证据批次已入队，不允许旧任务抢发 |

审计的时间戳为 UTC，时长为毫秒。事件的 discoveryMs 从官方发布算到首次发现，缺可靠时间时留空。elapsedMs 从核验算到批准发布或附意见可读，均未达到则留空。over30Minutes 单列超时事件，结合 queueMs、每轮 calls 和 delayReasons 排查长时间排队、CLI 中断、反复修订或审阅过慢。回放应以其虚拟时钟为准，不能把历史日期距今天的时间当作真实耗时。

## 研究流程

1. 第四阶段确定期次、覆盖窗口和数据截点。独立进程按 S、A、定期任务的优先级领取，租期 65 分钟，覆盖六次最长各十分钟的调用及提交时间。长稿执行中不会抢占。
2. [筛选公开证据](evidence.md)，把本次允许使用的事实、原文、日程、上期已审观点和缺口固化为 research_packets。没有合规观测且没有经核实的公告时停止。冻结后不补入晚到数据。
3. [Gemini 撰稿](templates.md)。程序用引用编号从冻结证据生成数值、单位、出处和时点，先做结构与内容检查。模型不得自行填数。无调查授权时不比较预期差。
4. [Codex 独立审阅](cli.md)。数字、口径、时点、引用、因果、反证、历史和不确定性八项须全部通过。返修时回查库内原始发布及修订记录，带上原稿和审阅意见；新会话复审整篇。存在未解冲突时停止，未实现按需联网寻找第二来源。
5. research_calls 在启动进程前记账。research_results 记录解析通过的稿件、审阅结论或拒绝原因。五类正式任务每期每个证据版本每款 CLI 最多调用三次，批准即停。隔离回放默认每款两次，超时、崩溃也计入。失败重领时能继续复核已保存的稿件。模型调用期间不持有 SQLite 写事务。
6. 最终稿与独立结论共同提交。批准后沿用原有定时发布、版本约束及快讯链接。题名、结论、正文、引用和图表数据属于同一稿件。普通只读 API 不提供中间稿件。来源核查针对已经保存的原稿定位和结构化事实，语言判断仍有误判风险。

## 第三次审阅仍有保留意见

按用户在本阶段确认的补充规则，三次有效审阅均未批准时，报告列表、详情及对应事件链接展示最后一次审阅的正文。事件在审阅后可读，定期报告仍等到目标时刻。接口的 status 为 `with_reservations`，先展示 warning 和 reservations.findings，再展示 parts。revise 标明「附保留意见 · 未通过独立审阅」，blocked 另标「关键事实未核实」。审计查看每轮原始意见。前两稿和不完整的审阅不可见。

这类稿件使用 availableAt，version 和 publishedAt 均为空，不占正式版号，不写 publications，不进入下期已批准观点。需要正式历史版时显式指定版号。超时、CLI 失败、结构错误不计有效审阅，且照常占用调用额度。程序发现的无效证据、过期输入和来源冲突不会因模型给出意见放行。

## 开发机验证

```sh
npm run build
npm run test:phase5
npm test
node scripts/phase-5/trial.ts .local/phase5.sqlite init
npm run monitor -- editions .local/phase5.sqlite
```

初始化仅接受全新路径。五个任务采用历史公开观测，模拟发现、核验、时钟和排期。以上命令均不调用真实模型。仅在明确授权额度且已登录图形会话的机器上运行下列示例。每期一次，先完成事件再运行周报。两次运行之间改变资料时不能将结果算作同一轮。脚本可在最后传入先前退修的回放库，核对事实与截点一致后交给模型修订。

```sh
node scripts/phase-5/trial.ts .local/phase5.sqlite event --quota-confirmed
node scripts/phase-5/trial.ts .local/phase5.sqlite weekly --quota-confirmed
node scripts/phase-5/trial.ts .local/phase5.sqlite daily --quota-confirmed
node scripts/phase-5/trial.ts .local/phase5.sqlite monthly --quota-confirmed
node scripts/phase-5/trial.ts .local/phase5.sqlite quarterly --quota-confirmed
```

## 运行库升级

按[原恢复规程](../phase-3/p4.md#恢复与升级)先在线备份、恢复到独立文件，使用新版后台执行 `node server/cli.ts migrate 新文件 live` 和 `node scripts/phase-3/verify-migration.ts 备份 新文件`。切换前停采集器，确认没有在途写入，重新备份并迁移核对。保留原应用及整组数据库，确保新程序与新库配套，再启动采集和独立研究。旧程序无法使用 014。旧 009、010、013 仍能通过新版只读报告接口查原有已发布稿件，监测查询需要当前版本。不得把回放库替换到正式路径。

运行 `node scripts/phase-5/verify.ts 回放库路径` 检查五类可读样稿、时点查询、逐节引用和事件前后可见性。补验可以再传其他独立回放库，各期只取一份可读样稿，分别报告正式通过和附意见。缺任何一类都会列在 missing 中并以 2 退出，不足以确认五类全部通过。该检查验证应用行为，模型是否为实调要与启动记录一起核对。辅助脚本 `aqua.sh` 仅供远程已登录图形会话调用，参数依次为应用绝对目录、报告类型、`--quota-confirmed`、唯一任务标签、父目录下的回放库名（不带 .sqlite），可选末尾再加退修来源库名。不做登录或长期调度。

补验仅剩一次额度时，在调用试跑脚本的环境设置 `RESEARCH_SINGLE_PASS=1`，该期每款模型最多调用一次。此限制仅用于回放。可用 `node scripts/phase-5/samples.ts 回放库路径` 输出可读回放稿的 Markdown，附各章节观测编号、口径及原文索引。该命令拒绝正式库，附意见稿会在正文前显示第三次意见，未达到可读条件的稿件不会输出。
