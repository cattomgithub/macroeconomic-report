# Mac mini 私有运行与整体验收

2026 年 12 月 29 日，北京时间。依据[技术与产品方案](page://page_8bab8bf652c88191a006e4b777a1e313)及[第七、八阶段验收计划](page://page_15e97d4ecf748191a42fb9412d519d06)。本次已完成正式切换。保留私网试运行状态，尚未达到全部放行条件。

## 从已授权的 Mac 阅读

1. 在本人开发机运行以下命令查看私网地址和已加载状态。通过 Tailscale Serve 显示的 HTTPS 地址访问网站，不向外分享这个地址。
2. 首页和“研究报告”读取正式库。切换时只有 2026 年 12 月 28 日日报，三审后附意见，未取得正式版号。报告列表、详情均保留警示，强行请求第 1 版返回 404。未把历史回放、模拟研究或旧审核意见导入正式库。暂无配置报告时，“观点复盘”可先查看同口径指标变化。
3. 没有开启网页写入、任务重跑或模型管理。任务状态页可查看采集和研究进度。原有三个单次发布核验、跨日复查和常驻采集计划继续由原进程组管理。

```sh
ssh -T cts4 /Applications/Tailscale.app/Contents/MacOS/Tailscale serve status
npm run --silent cts4 -- site
npm run --silent cts4 -- agent
npm run --silent cts4 -- check
npm run --silent cts4 -- monitor
npm run --silent cts4 -- research-agent
npm run --silent cts4 -- editions
```

在开发机用 `npm run --silent cts4 -- site-restart` 可单独重启网站。`site-stop` 与 `site-start` 只管理已安装的配置。停用或回退时还应撤销该网站独占的 Serve 映射，避免端口被其他应用占用。详见[站点与代理](site.md)和[恢复与回退](recovery.md)。原研究服务的 `research-start` 会按剩余额度处理在队任务。

## 切换实录

家庭 Mac mini 使用 macOS 26.7.3、Node.js 24.22.3、Tailscale 1.104.7。已确认 Aqua 登录域存在，系统自动睡眠设置为 0。没有调整电源设置、账户、钥匙串、网络全局策略或模型登录。应用路径保持 `~/Library/Application Support/macroeconomic-report/p4-20261228/app`，正式库继续使用同一根目录的 `resident.sqlite`。安装文件与备份只在本人目录保存。

| 操作 | 结果 |
| --- | --- |
| 切换前 | 原采集和研究进程已加载，采集器无告警。正式库 015。6 份原有 LaunchAgent 配置记录摘要，未占用 3310 端口，未发现已有 Serve 或 Funnel 映射 |
| 在线及每日恢复 | 分别以在线已提交快照、12 月 29 日已存在的每日快照做独立恢复，均核对原 44 张表。原始运行库和每日快照未被改写 |
| 候选版验证 | 本地构建后仅上传运行文件及构建资源，逐一校验 186 个文件。复用原有 Node 服务端依赖。日期回退库已随 Vite 打入前端。目标机测试两个随机回环端口。独立恢复副本从 015 迁至 016，核对原 44 张表的定义及每一行，增加 3 张表。候选库读取首页、复盘与 8 个阅读接口均返回 200 和 no-store，再次恢复后 47 张表一致 |
| 00:27:37 至 00:27:39 | 确认无排队、在途、可重试的后台任务，停研究和采集，复查进程租约已释放。再次备份、恢复为独立候选库、迁移，核对后将原应用目录、旧库和日志作为一组保存。切换再核对后，先启动采集再启动研究。从下达停机到两项重新加载约 2 秒，未量测所有请求的不可用时长 |
| 升级后 | 28 项采集仍在，采集器启动计数为 8，监测无告警。再次在线备份和恢复，47 张表一致。旧的两项失败记录均为历史商业渠道任务，不是本轮失败或待重试。原六份服务配置摘要不变 |
| 私网站点 | 新增单独的 reader 用户服务。plutil 通过。仅绑定 127.0.0.1:3310，私网 HTTPS 443 独占转发，Funnel 关闭。另一台同身份 Mac 首次 HTTPS 请求 37.05 秒，证书校验成功。随后报告列表约 0.11 秒。该两次请求不代表长期延迟 |
| 00:30 左右 | 先重启网站确认采集和研究进程号不变。再单独停止并恢复研究，网站及采集进程号不变。前后均为 1 个研究任务、1 篇附意见稿、0 个正式版、6 笔已有模型调用及 6 份结果，无在途或待处理的研究。没有在验收中发起新的真实模型调用 |
| 00:34:32 | 三个服务均已加载，采集心跳 00:34:30，监测游标 00:34:24，无运行告警。复核 daily、before、after 三份恢复记录，原配置与 186 个运行文件摘要均匹配。下一期日报计划 12 月 29 日 06:00 截止、07:00 出刊，尚未到达该窗口 |

验收文件保存在 cts4 项目根目录的 `phase8-20261229/`。其中 `online/` 和 `daily/` 为在线快照及每日备份的恢复件，`trial-drill/` 为候选库恢复，`before/` 为停写后备份和恢复，`after/` 为正式升级后备份和恢复。每次恢复的 `recovery.json` 记录一致性摘要。最终候选核对以 `candidate-comparison.json`、`switched.json` 和 `active-comparison.json` 为准，早期预检目录仅作试验留档。`manifest.sha256` 核验运行文件，`agents.sha256` 核验原服务配置。原版为 `previous-app/`、`previous-db/`。若需回退，先停新任务并核对切换后新增数据、调用和发布，不能直接覆盖现有库。

| 隔离恢复对象 | 正式版本 / 附意见稿 | 引用 / 图表 | 其他核对 |
| --- | --- | --- | --- |
| cts4 正式 015 和 016 | 0 / 1 | 140 / 1 | 14,378 条观测，1 份冻结证据，6 笔调用，0 条缺失结果。0 个附件，跨日复查等一次性结果当时尚未生成 |
| 开发机五类报告回放 | 7 / 1 | 全库 530 / 8，正式版 426 / 7 | 6 篇正式样稿，5 项研究待办，模拟时钟和审阅 |
| 开发机第七阶段季报回放 | 3 / 0 | 332 / 3 | 15 段配置，2 份补稿计划、2 份实际决策、1 项后续验证，6 项研究待办。恢复和独立 verify 都通过 |

已测试在源库缺失时从每日快照恢复，在独立库核对两种模拟附件和损坏检测。每日备份轮换仍为七个日期。备份演练使用同一台机器的独立目录，不保证本机磁盘丢失后能恢复。

## 访问边界与数据权限

| 对象 | 本次启用和验证 | 未扩大或未验证 |
| --- | --- | --- |
| 阅读者 | 本人 Tailscale 账户，应用检查登录名摘要、域名、代理来源、HTTPS 和 Origin。设备使用相同账户且在私网中可访问 | 未改全网 ACL 或 grants，未设置逐设备白名单。应用信任 Mac mini 的本机进程。未用第二个真实账户、外网独立设备或关闭客户端私网做反向验证 |
| 网站 | 仅阅读路由与构建资源。真实请求首页和阅读 API 为 200，旧查询 API 为 404，异源 Origin 为 403。另一台 Mac 无法直连后端 3310。本机无代理、模拟其他登录身份均返回 403 | 未安装公网代理，未做公网入站实测。HTTPS 证书的机器域名可能见于证书透明度日志。无请求日志，测试检查路由及错误不回显身份、查询或文件路径 |
| 常驻采集 | 沿用[公开来源清单](../phase-3/p4.md)、[单次计划](../phase-3/p0-p1-update.md)及[各来源权限记录](../phase-1/sources.md)。只处理已有允许的原文和结构化观测 | BLS 归档、日本内阁府 GDP 等仍受原有范围约束。日本 GDP 的[政府网站数值使用说明](https://www.cao.go.jp/en/notice-e.html)与自动访问条件分开核对，未加入常驻抓取 |
| 商业渠道 | 仅在阅读站显示可公开的连接状态和获准信息。Wind、富途、ETFirst、同花顺未新增定时调用 | 不转发同花顺本机行情、未经授权调查、原始账户回包或持仓。无外部导出或分享 |
| 研究 | [证据范围](../phase-5/evidence.md)延续至补稿。每个输入版本每款模型最多 3 次，通过即停。局部升级全文共用额度，保留失败与中断的记账 | 真实补稿效果、实际新发布时延和长期可靠性仍需观察。未另开付费实测，未伪造凭据或耗尽真实额度 |

[Tailscale Serve 身份说明](https://tailscale.com/docs/features/tailscale-serve)及[HTTPS 证书说明](https://tailscale.com/docs/how-to/set-up-https-certificates)列出本机代理、身份标头和证书公开范围。服务切换与权限配置见[具体命令](site.md)。

## 可复核的验收命令

以下是本轮使用的命令和入口。目标机执行命令的前提是目录与库已按上述步骤部署。恢复演练在新目录运行，避免覆盖上次证据。实机检查只读，浏览器不导出截图、正文或登录信息。

```sh
# 开发机
npm test
npm run build
node_modules/.bin/vitest run tests/phase-7 --cache=false
npm run test:browser -- --output=.local/phase78-check/browser
node_modules/.bin/tsc --noEmit
sh -n scripts/phase-3/cts4.sh
git diff --check
node scripts/phase-7/seed.ts .local/phase78-check/revisions.sqlite
node scripts/phase-8/recovery.ts capture .local/phase78-check/revisions.sqlite .local/phase78-check/recovered replay
node scripts/phase-8/recovery.ts verify .local/phase78-check/recovered replay
# 以 Serve 报告的实际 HTTPS 地址为参数
node scripts/phase-8/verify-access.ts "$READER_ORIGIN"

# 目标机
root="$HOME/Library/Application Support/macroeconomic-report"
node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
stage="$root/phase8-20261229"
cd "$root/p4-20261228/app"
shasum -a 256 -c "$stage/manifest.sha256"
shasum -a 256 -c "$stage/agents.sha256"
"$node" scripts/phase-8/recovery.ts verify "$stage/after" live
"$node" scripts/phase-8/site.ts status
/usr/sbin/lsof -nP -iTCP:3310 -sTCP:LISTEN
"$node" server/resident.ts check "$root/resident.sqlite"
"$node" server/monitor.ts status "$root/resident.sqlite"
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve status --json
```

- Node.js 26.15.1（上海时区）和 24.22.3（纽约时区）均完成构建和 840 项测试，含第一阶段 125 项及 Vitest 100 个文件 715 项。无新增依赖。Vite 仍提示部分已有组件的 use client 指令在浏览器打包时忽略。
- 隔离模拟断网、重连、租约失效、凭据过期和模型额度不足。采集错误后按 1 分钟、5 分钟退避再成功。补稿在审阅阶段遇到令牌、额度或超时错误，备份恢复后仅再调用模拟审阅。没有重复撰写或发布。全年 330 期计划重放未重复入队。详见[恢复演练](recovery.md)和[补稿验收](../phase-7/README.md)。
- 两款浏览器共 62 条回放流程。真实 HTTPS 另在开发机的 Chromium 1366 × 900、WebKit 390 × 844 和 820 × 1180 各检查首页、研究报告、当前日报、日历、宏观数据、观点复盘、设置。合计 21 次均无失败响应、页面脚本异常、整页溢出和 axe 违规。第一次脚本把空的日期读屏提示区当成错误，修正为检查实际错误文字后复测通过。WebKit 两个移动尺寸为模拟视口。
- [逐项无障碍复核](accessibility.md)覆盖 WCAG 2.2 A 和 AA 的 55 条标准。系统旁白、实际手机和平板尚待验证，不能声明通过 WCAG 2.2 AA。首版放行仍需真实发布窗口及持续运行记录、未授权身份及外网反向验证、实体设备跨网络阅读、锁屏及按约定另行测试的休眠恢复和重启后重新登录。依用户本轮选择，未中断整机、未更改真实网络或账户来制造故障。
