# SQLite 迁移、备份与隔离恢复

在仓库根目录运行。以下命令只使用新建的本机临时目录。样本库和恢复库均标记为 `replay`，保留原库和快照。操作正式库时使用对应的 `live` 标记，跳过样本回放。

```sh
work=$(mktemp -d)
npm run db -- migrate "$work/replay.sqlite" replay
npm run replay -- "$work/replay.sqlite"
npm run db -- backup "$work/replay.sqlite" "$work/before-upgrade.sqlite"
npm run db -- check "$work/before-upgrade.sqlite"
npm run db -- restore "$work/before-upgrade.sqlite" "$work/isolated/restored.sqlite"
npm run db -- migrate "$work/isolated/restored.sqlite" replay
npm run db -- check "$work/isolated/restored.sqlite"
```

## 如何核对

- [备份工具](../../server/recovery.ts)在只读事务里固定已提交的数据库快照，再用 Node 内置的 `node:sqlite` 在线备份。运行中的写入可以继续。直接复制运行库的主文件可能漏掉仍在 WAL 中的提交。
- 备份为单文件，使用 `journal_mode=DELETE`。恢复从单文件生成独立的 WAL 库。两次操作都会检查迁移版本，在目标目录的私有临时目录中创建副本并执行 `integrity_check` 和 `foreign_key_check`。通过后关闭副本，以硬链接一次性创建新路径，文件权限为 `0600`。请使用支持硬链接的本地文件系统。
- 目标文件、同名 `-wal`、`-shm` 或 `-journal` 任一已存在时，改用新的隔离路径。恢复源旁有这些文件时也会拒绝恢复。保留原文件组，查清是否仍有写入进程或未合并的提交。不要单独删除日志。
- 比较快照与恢复库的报告期次、当前已发布版本、数据版本、分项引用和任务状态。在线原库可能已经有更新。备份仅含此 SQLite 库，外部文件、服务登录状态和系统钥匙串均不在其中。

## 升级和失败回退

1. 暂停任务领取和其他写入，记录代码版本与正在执行的任务。用与原库匹配的代码执行 `backup`、`check` 和隔离 `restore`，保留快照和原库。
2. 用目标版本在恢复库上运行 `migrate` 和 `check`。检查同一旧报告的速览、正文、图表和证据，核对未完成任务。通过后将 API 和后台进程一起切到已验证的库。
3. 若迁移失败，保留失败库排查，用原代码与原库恢复运行。原库不可用时，用原代码从快照另行恢复，核对快照之后的遗漏。先确认旧进程已停止，再按业务键和租约恢复任务，避免重复发布。已经在新库产生的提交需要另行核对和补回。

单独执行 `npm exec -- vitest run tests/recovery.test.ts` 可复测 WAL 写入期间的快照、恢复后独立写入、目标冲突、残留日志、损坏文件和外键失配。测试使用独立临时目录，不访问数据服务或模型。
