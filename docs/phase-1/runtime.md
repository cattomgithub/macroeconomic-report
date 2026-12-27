# Mac mini 运行核验与时延

最新批次见[六篇样稿与分段计时](reviewed-samples.md)，Gemini、Codex 各使用 9 次。两次真实读取窗口及后续汇总见[当前记录](follow-up.md)。下文为前三个批次的基线。

以下保留首轮合成样本和临时鉴权的历史记录。随后两次 CPI 回放各有两轮。第一次两轮均退修。12 月 27 日深夜开始的第二次回放在 281.192 秒内完成一次退修和独立复审，留下[374 字符的样稿](cpi-replay.md)。详见[四项缺口复测](follow-up.md)。三批生成次数均已用完。下方“未发现已配置的 MCP”等条目仅描述首次检查时的环境。

2026-12-27，北京时间。目标机在已登录用户的图形会话中完成了 3 次 AGY 撰写和 3 次 Codex 独立审阅，其中包含锁屏期间新启动的任务。每种场景只测一次，不能据此承诺真实事件的出稿时效。

## 合成样本实测

| 场景 | 本地排队 | AGY 撰写 | Codex 审阅 | 入队到结束 | 字符数 | 审阅结果 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 短点评 | 0.000 秒 | 83.357 秒 | 44.146 秒 | 127.503 秒 | 434 | 通过 |
| 长报告 | 127.503 秒 | 176.556 秒 | 21.161 秒 | 325.219 秒 | 2,941 | 要求修改 |
| 更正短稿并复审 | 197.717 秒 | 66.343 秒 | 24.182 秒 | 288.242 秒 | 444 | 要求修改 |

三组任务串行共约 **6 分 56 秒**。短稿和长稿同时入队，首篇短稿审阅结束后，返修任务排在长稿之后。总耗时包含重叠等待，不能把最后一列时长相加。各 CLI 时长含进程启动、网络和服务端等待，差异在毫秒级的部分来自计时和取整。返修自身执行约 90.5 秒，另有约 197.7 秒排队。后续调度应验证重大事件优先级。

- AGY 指定 `gemini-4-neon-high`、`--effort high`，Codex 指定 `gpt-6.3-astra`、`--effort high`。使用虚构经济体，返修针对短稿 CPI 的合成更正。长稿为独立样本，没有再做第四次调用。每次审阅使用单独的只读、临时会话，关闭网页搜索与历史记忆。
- 本轮脚本为比较时延自行设定短稿 250 至 400 字符、长稿 1800 至 2400 字符。三篇均超过目标，计数含标点和空白。运行时的脚本同时检查篇幅和审阅结果，三个样本均输出 `facts_only`，批次退出码为 1。**短稿的模型意见是通过**，篇幅条件来自测试脚本。未发布正文，也未向真实网站写入快讯。
- 本轮未保存正文和自由文本审阅意见，无法还原两次要求修改的具体原因。未推断为数字错误或篇幅问题。下方列出实测后的脚本调整。
- 该批次只验证合成数据的执行路径。没有真实发布发现、原文核验、获取共识、跨来源比对和正式发布耗时。无法据此判定真实事件达到 15 至 30 分钟目标。

**实测后调整。** 当前脚本将 `lengthInRange` 作为独立的篇幅标记，并要求审阅结果包含固定的 `issue` 类别。判定通过与篇幅是否落入预设区间分开记录。不会记录详细意见或稿件。此次调整只做了离线测试，未追加真实调用，也未重写上表的历史判定。

## 图形会话与锁屏

| 北京时间 | 证据和结果 |
| --- | --- |
| 23:01 至 23:05 | 现有 SSH 登录成功。普通 SSH 的 `launchctl managername` 为 Background，AGY 报未登录。已登录用户的临时任务处于 Aqua，`agy login --status` 返回 0，模型与用量可读。 |
| 23:05:59 | 模型自检通过，启动本次三组合成样本。 |
| 23:10:01 | 用户手动锁屏。系统会话的 `CGSSessionScreenLockedTime` 为 1798384201。23:10:08 及 23:10:22 均观测到已锁屏，长稿撰写继续。 |
| 23:10 至 23:11 | 锁屏后新建的一次性任务可读取两款 CLI 登录与 AGY 额度。长稿完成审阅。23:11:32 观测到返修撰写进程，23:11:45 再次自检成功。 |
| 23:13:14 | 返修和复审已结束。系统仍为锁屏状态，锁屏时间戳相同。两款 CLI 均可读取登录状态。 |

两种启动方式存在差异。AGY [认证文档](https://antigravity.google/docs/install/?tab=cli)说明本机会使用系统安全钥匙串。这里实测了会话差异，没有直接读取令牌，也没有改变钥匙串访问设置。此设备的 `/dev/console` 属主为 root，`scutil` 的 ConsoleUser 和系统会话均指向已登录的当前用户，故自检改用后者判断。后台运行应使用已登录用户的图形会话。尚未验证注销、睡眠、重启、无人登录及长期续期。

| 检查 | 开发机 MacBook Air | 家庭 Mac mini |
| --- | --- | --- |
| 运行环境 | macOS 27.3.1，Node.js 26.15.1 | macOS 26.7.3，Node.js 24.22.3。普通 SSH 的 PATH 没有 Node，使用现有 Codex 运行时 |
| AGY | 1.6.4，模型可见 | 1.6.4，Gemini 周额度剩余 78% → 77%，五小时额度剩余 100% → 96% |
| Codex | 0.180.0，ChatGPT 登录有效，模型缓存支持 High | 0.180.0，ChatGPT 登录有效，主窗口已用 22% → 23%，未取得第二窗口 |
| 生成次数 | 两款均为 0 | 两款各 3 次，已用完本轮授权的调用次数 |

以上是两次查询的窗口读数，可能受同时使用和显示精度影响，无法当作单次计费明细。没有新增订阅、启用超额付费或更换计费方式。另见 [AGY 套餐与额外点数说明](https://antigravity.google/docs/plans/)。

## 数据源实测

| 入口 | 开发机 | Mac mini |
| --- | --- | --- |
| BLS CPI 新闻稿 | 1833 毫秒，403 | 465 毫秒，403 |
| BLS v1 多序列 POST 和单序列 GET | 819、2870 毫秒，均为 403 | 未测 |
| Eurostat 欧元区 HICP | 复测 1316 毫秒 | 907 毫秒，200，期次、地区、单位、分类和正式值匹配 |
| ETFirst | 宏观列表 781、专题详情 2031、快讯 962 毫秒 | 快讯 339 毫秒，300 条 |
| 富途 MCP | 交易状态 451、分钟线 503、日历 518 和 242 毫秒 | 未发现已配置的 MCP |
| Wind MCP | 首次日历请求 507 毫秒后失败 | 未发现已安装的 Wind 技能 |
| Fuyao 指数快照 | 333 毫秒，1 条 | 146 毫秒，1 条 |
| Fuyao 期货商品指数日线 | 200 毫秒，5 条 | 94 毫秒，5 条 |
| Fuyao 快讯 | 82 毫秒，20 条 | 61 毫秒，20 条 |

两机直连 BLS 原文时均在 CPI 返回 403 后停止，未在同轮继续访问该站非农页面。Fuyao 的六次请求均为 HTTP 200、业务码 0。Chrome 中的管理页只显示百分比，本次用量前后均为 0%，未提供可验证的绝对上限。请求耗时、行情延迟和官方发布至首次发现的耗时分别记录，后两项仍待真实发布窗口或交易时段验证。

## 复测方法与执行记录

根目录执行以下离线检查，不消耗模型额度。

```sh
node --check scripts/phase-1/benchmark.mjs
node --check scripts/phase-1/sources.mjs
node --check scripts/phase-1/fuyao.mjs
sh -n scripts/phase-1/mac-session.sh
node --test scripts/phase-1/*.test.mjs
git diff --check
```

实际执行还包括下列命令和只读检查。

- `system_profiler SPHardwareDataType`、`sw_vers`、`Tailscale status --json`、`ssh -G`、`ssh-add -l`、`ssh -o BatchMode=yes`、`launchctl managername`、`scutil`、`ioreg -n Root -d1 -a` 及系统会话锁屏状态读取。SSH 保持现有主机校验。
- `agy --version`、`agy models`、`agy usage`、`agy login --status`、`codex --version`、`codex login status`、`codex exec --help`、`codex mcp list --json`、`codex app-server generate-json-schema --experimental`。使用本机 app-server 的 `account/rateLimits/read`、`mcpServerStatus/list` 和 `mcpServer/tool/call`。仅抽查富途行情状态、分钟线和经济日历。
- `node scripts/phase-1/benchmark.mjs inspect`、`node scripts/phase-1/sources.mjs`。在 Mac mini 经标准输入运行相同的官方数据源脚本和相应样本。来源脚本因 BLS 403 返回非零，Eurostat 独立完成。
- Wind 技能目录的 `WIND_SKILL_AUTO_UPDATE=0 node scripts/cli.mjs search`、`call economic_query_indicator_releases`。ETFirst 使用 `etfirst --json info` 下的 `macro-list`、`macro-detail`、`article-detail` 和 `flash-focus`。
- 通过本机 Chrome 操作 Fuyao 官方密钥管理页。将已核对的密钥仅通过标准输入传入本机和 SSH 临时进程，调用 [fuyao.mjs](../../scripts/phase-1/fuyao.mjs) 中的 `probe`。未落盘、未输出密钥，使用后清除相应剪贴板内容。该脚本同样支持从安全密钥提供程序通过管道向 `node scripts/phase-1/fuyao.mjs` 提供标准输入。每次最多三个 GET，遇到日额度耗尽即停止。
- 真实生成批次以临时的 `launchctl submit` 任务执行 `node --input-type=module - run --quota-confirmed`，结束后移除任务。已把同一启动方法整理进 [mac-session.sh](../../scripts/phase-1/mac-session.sh)，并在锁屏时实测 `sh scripts/phase-1/mac-session.sh cts4 inspect`。没有安装常驻任务或修改系统配置。

在有新授权且核对套餐后，可用 `sh scripts/phase-1/mac-session.sh cts4 run --quota-confirmed` 复测。该命令一次最多各调用 3 次，当前批次已经结束，请勿重复使用本轮额度。`inspect` 只核对环境与登录。脚本依赖目标机已有 Node、两个 CLI 和已登录的图形用户。

离线测试 26 项通过，覆盖来源样本、修订、排队计时、脱敏、退修类别、CLI 超时和 Fuyao 鉴权及限流处理。尚未触发真实凭据失效或耗尽账户额度，故障用例使用了离线注入和本地模拟进程。Chrome 仅用于供应商账户核验。本阶段未开发网站，无已有应用构建命令，未进行项目页面的浏览器、VoiceOver 或 axe-core 验收。
