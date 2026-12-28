# 备份、隔离恢复与回退

仅在同一台 Mac 的本人私有目录操作。恢复演练保留原库、原快照和复核回执，既不切换服务，也不领取任务。演练命令无网络请求和模型调用。生产库可能包含个人研究材料，整个目录应留在原机，排除网站静态目录、同步盘和共享盘。

## 演练命令

在 cts4 上进入已包含第八阶段脚本的应用目录，使用目标机的 Node。可先检查在线库，再检查已有每日快照。每日日期取自本机备份目录中的实际日期，按北京时间命名。示例取最近的日期。源库缺失时，`daily` 仍可用原路径定位备份。

```sh
umask 077
root="$HOME/Library/Application Support/macroeconomic-report"
node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
db="$root/resident.sqlite"
cd "$root/p4-20261228/app"
work=$(mktemp -d "$root/drill.XXXXXXXX")
"$node" scripts/phase-8/recovery.ts capture "$db" "$work/online" live
"$node" scripts/phase-8/recovery.ts verify "$work/online" live
day=$(find "$db.backups" -mindepth 1 -maxdepth 1 -type d -name '????-??-??' -exec basename {} \; | sort | tail -n 1)
"$node" scripts/phase-8/recovery.ts daily "$db" "$work/daily" "$day"
"$node" scripts/phase-8/recovery.ts verify "$work/daily" live
```

- `capture` 在 SQLite 只读事务中固定已提交数据，含已提交的 WAL 页面。通过[已有在线备份与恢复](../../server/recovery.ts)生成单文件 `snapshot.sqlite` 和独立 WAL 库 `restored.sqlite`。源文件及日志须归本人、为单链接普通文件且权限为 `0600`。新目录的直接父目录须已存在且仅本人可访问，推荐 `0700`。每次换用未占用的新子目录，失败时保留现场。
- 正式 `resident.sqlite` 旁仅允许随库在同机隔离恢复[跨日复查与三项发布核验](../phase-3/p4.md#三项独立发布核验)已生成的四种结果。固定清单为 `overnight-20261229-0915.json`、`release-cn-pmi-202612.json`、`release-us-nfp-202612.json`、`release-us-cpi-202612.json`。校验归属、权限、文件类型及基本身份，捕获到 `files/`，恢复至 `restored-files/`，按字节摘要比对。备份期间文件有变化会中止。其他相邻文件、模型登录态、钥匙串、服务配置和日志都不复制。图表、引文和审阅依据在数据库中，无须另存网页或远端原稿。
- `daily` 先用[原轮换校验器](../../server/collection/residentBackup.ts)复核日期、文件归属、清单与完整性，再对复制件核对 SHA-256。每日快照只包含数据库，附件数为零。历史快照不搭配今日的核验文件。需要保存附件时，在一次性任务完成后执行 `capture`。原轮换继续保留最近七个有备份的日期，演练目录独立保留。
- `verify` 复核演练目录，不依赖原库。只有逐表比对和下述检查完成后才发布 `recovery.json`。退出码 0 且 `ok` 为 true 方可采用。报错或缺少回执时停用这份副本，保留现场并重建到新目录。哈希用于检测意外损坏，回执与文件在同一权限域中。机内演练不覆盖整盘丢失。

## 核对口径

[恢复核验](../../scripts/phase-8/recovery.ts)复用[逐表对照](../../scripts/phase-3/verify-migration.ts)，在两个只读连接上执行完整性和外键检查。要求源为独立 DELETE 日志快照，目标为 WAL，数据集标记、迁移历史、表、索引、视图、触发器相符。逐表用 SQLite 集合差和行数核对原始列，包括研究证据、逐项引用、版本、任务键、租约、尝试和调用记录。只与同一快照比较，运行库后来新增的提交另行核对。

[汇总字段](../../server/operations/recoveryStats.ts)只输出数量。支持 009 起的仓库历史迁移，不升级源库或恢复库。旧版无相应表时字段为空或省略。

| 字段 | 读法 |
|---|---|
| `reports`、`publishedReports`、`publishedVersions` | 期次含只排队的项目。正式发表按不同报告和所有版次分别计数，检查版本连续、审批先于发布、必有摘要与正文 |
| `reservations` | 历史三审保留意见记录数，按数据库视图计数，单列于正式版以外。页面还会按时点、后续任务和冲突判断可见性 |
| `citations`、`charts`、`publishedCitations`、`publishedCharts` | 先统计全部稿件，再统计正式版。引用按章节与观测的关联计，图表按原稿图表段计。引用的可知时间不可晚于该稿截点 |
| `allocations`、`revisionPlans`、`revisionDecisions`、`allocationChecks` | 配置段数、修订计划、实际修订决策和后续验证记录。后三项从 016 开始 |
| `queued`、`running`、`retryable`、`failed`、`succeeded` | 任务表最后一次尝试的持久状态。运行中含尚未由进程回收的过期租约 |
| `unclaimedWindows`、`pendingResearch`、`approvedUnpublished` | 仍有效且未创建任务的采集窗口，最新一轮处于排队、在途或可重试的研究任务，以及已通过但未发表的稿件。三项与任务表统计存在交叉，不能相加 |
| `modelCalls`、`callsWithoutResult` | 模型调用预留数及缺结果数。中断仍消耗对应调用预算。恢复不得清空台账 |

## 升级失败与恢复顺序

1. **暂停领取。** 避开单次核验窗口，先查 `scripts/phase-3/release-checks.ts show` 和 `scripts/phase-3/overnight.ts show`。若处在执行窗口，先核对是否已完成。用同一 Node、原应用路径依次执行 `scripts/phase-5/agent.ts stop`、`scripts/phase-3/launchagent.ts stop`，有网站服务时执行 `scripts/phase-8/site.ts stop`。各自用 `status` 复查加载状态，等待正在运行的写入退出。暂停期间保持同一登录会话，防止重新登录拉起旧配置。
2. **留存现场。** 保存应用代码、锁文件、版本、配置和完整数据库文件组。正式切换前再做一次停写后的 `capture` 和 `verify`。若当前库已损坏，选最近成功且能与旧代码匹配的一份备份。保留失败库、原有一次性结果和全部 WAL 文件，不覆盖、不拆分。禁止在隔离副本上启动联网进程。
3. **另做候选库。** 在已验证的演练目录之外新建目标，用兼容版本执行以下操作。仅试升级时执行迁移，回退时使用原代码与其匹配的旧库。旧代码不支持反向迁移。回退旧快照可能丢失后续提交，先对照新旧期间的观测、发布、模型调用和一次性核验，再决定合入或补录。若无法确认缺失调用或已发版次，先保持研究停用。

```sh
source="$work/online/snapshot.sqlite"
candidate="$work/candidate.sqlite"
"$node" server/cli.ts restore "$source" "$candidate"
# 仅试升级时运行下一行
"$node" server/cli.ts migrate "$candidate" live
"$node" scripts/phase-3/verify-migration.ts "$source" "$candidate"
"$node" server/cli.ts check "$candidate"
```

4. **切到匹配版本。** 逐表比较必须通过，试迁移阶段不可启用 `--allow-append`。在原服务完全停止后，将原库和日志作为一组移到未占用的私有位置。只将已验证的正式候选库及相应日志放入配置指定的路径，应用目录一并切到兼容代码。需要恢复附属文件时，先确认备份与目标任务同一窗口且目标缺失，再逐份从 `restored-files/` 恢复为本人所有的 `0600` 普通文件。出现冲突保留两份，先查明哪份与任务台账对应。核验过期时不重新运行。
5. **逐项恢复。** 先恢复采集器，再核对 `server/resident.ts check "$db"`、`server/monitor.ts status "$db"`、`server/monitor.ts editions "$db"` 和 `server/research.ts audit "$db"`。确认无第二写入端、排期无重单、已发表版次与引用一致。之后恢复原有网站和原先获准的研究服务。管理命令按第 1 步各自使用 `start`。研究服务会处理积压并可能消耗模型额度。每个服务启动后单独核对，不要把 `loaded` 当成已完成出刊。
6. **确认补跑边界。** 采集窗口按既有任务键重放，最多回看七天，超过部分核实后另行回填。定期出刊从监测游标补排，保留原截点。等在途租约到期后，按已有任务键、冻结证据和剩余调用预算恢复。禁止清空租约或复制任务伪造重试。已有稿件按原版号读取，未发表稿仍需审批、时点和来源检查。保留实际发表时间，复查同一稿没有增加第二个版号。

## 开发机离线演练记录

2026 年 12 月 29 日北京时间，使用[五类报告样本](../../scripts/phase-6/seed.ts)与模拟审阅，未联网或调用模型。以下为临时目录复现命令。

```sh
work=$(mktemp -d /private/tmp/macro-drill.XXXXXXXX)
node scripts/phase-6/seed.ts "$work/replay.sqlite"
node scripts/phase-6/seed.ts "$work/replay.sqlite" update
node scripts/phase-8/recovery.ts capture "$work/replay.sqlite" "$work/online" replay
node scripts/phase-8/recovery.ts verify "$work/online" replay
node24="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
"$node24" scripts/phase-8/recovery.ts verify "$work/online" replay
node_modules/.bin/vitest run tests/phase-8/recovery.test.ts tests/recovery.test.ts tests/phase-3/verify-migration.test.ts tests/phase-3/residentBackup.test.ts --cache=false
TZ=America/New_York "$node24" node_modules/vitest/vitest.mjs run tests/phase-8/recovery.test.ts tests/recovery.test.ts tests/phase-3/verify-migration.test.ts tests/phase-3/residentBackup.test.ts --cache=false
node_modules/.bin/tsc --noEmit
git diff --check
```

- 迁移 015、016 分别对照 44、47 张表。两份样本均含 12 个期次、6 篇正式报告、7 个正式版本、1 份保留意见。全库引用 530 条、图表 8 段，其中正式版本 426 条和 7 段。另有 20 段配置、9 份冻结证据、19 次模拟调用。4 项排队、1 项可重试、16 项成功，最新待研究共 5 项。016 这份样本沿用第六阶段的手动补稿，三个新增表均为零。
- Node 26.15.1 与 24.22.3 各通过上述 4 个文件共 32 项，含[新增 7 项](../../tests/phase-8/recovery.test.ts)。类型检查和差异检查通过。在独立测试库验证 009 原样恢复、源库缺失时从每日备份恢复、两份模拟附件、同数行篡改、额外结构、文件链接、权限、清单、占用冲突、日志脱敏和失败中断。
- 模拟 2025 年 4 月 13 日至 2026 年 4 月 13 日北京 06:00 的 330 个定期出刊任务，含 261 期日报、53 期周报、12 期月报和 4 期季报。恢复前的未提交行未进入备份。恢复后原两个 HICP 版本逐项相同，重复计划新增 0 项。旧租约在期内阻止新领取，到期后旧令牌失效，未完成调用保留。再次恢复已审待发稿，第一次补发 1 版，第二次补发 0 版。此项验证排期、状态和发布去重，未生成 330 篇正文。
- 以上仅覆盖隔离恢复。未执行真实故障回退、抹盘恢复或物理断电测试。目标机与实际发布窗口需分别记录。
