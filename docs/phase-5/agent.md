# 在 Mac mini 管理常驻研究进程

`local.macroeconomic-report.research` 与采集器使用同一台机器上的 `resident.sqlite`，各用独立的 LaunchAgent。研究进程按队列调用真实模型，可能消耗额度。安装即开启自动处理，包括已有待办。仅在确定要启用持续调用时安装。

## 确认路径和运行条件

在已登录图形会话的 Mac mini 上，以运行采集器的普通用户执行。先将第五阶段的服务端代码和管理脚本放到原应用目录，完成正式库备份、迁移并确认两款 CLI 已在目标会话登录。离线回放请用单独的测试库。

```sh
root="$HOME/Library/Application Support/macroeconomic-report"
node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
cd "$root/p4-20261228/app"
"$node" scripts/phase-5/agent.ts print
"$node" scripts/phase-5/agent.ts status
```

`print` 只输出配置。`status` 只显示服务名、是否有匹配配置和是否已被 launchd 加载。判断出刊是否正常还需核对研究记录、时间和任务结果。所有管理操作使用同一套 Node 绝对路径。若路径变更，先用原路径卸载旧配置。

## 启用和停用

| 命令 | 作用 |
| --- | --- |
| `"$node" scripts/phase-5/agent.ts install --enable-models` | 校验正式库和入口，安装并立即启动，后续登录时自动启动 |
| `"$node" scripts/phase-5/agent.ts stop` | 停止当前图形会话的研究服务，保留配置。再次登录时可自动运行 |
| `"$node" scripts/phase-5/agent.ts start` | 重新启动已安装的服务，恢复真实模型调用 |
| `"$node" scripts/phase-5/agent.ts uninstall` | 停止并删除匹配的研究服务配置，保留数据库、采集服务和其他计划任务 |

管理脚本使用 `~/Library/LaunchAgents/local.macroeconomic-report.research.plist`。在 Aqua 会话中通过 `/usr/bin/env -i` 启动 `"$node" "$root/p4-20261228/app/server/research.ts" run "$root/resident.sqlite" --enable-models`，只提供 HOME、PATH 和 LANG。模型调用限制见 [CLI 说明](cli.md)。进程退出由 launchd 负责重新启动，设有 60 秒节流间隔，停机预留 630 秒供进行中的调用结束。停用不会撤销服务端已经受理的模型请求。

安装和启动均复用采集器的正式库检查。缺库、回放库、版本过旧、非 WAL 模式或权限不符时停止，不生成空库。已有文件与预期内容不一致或同名服务来自其他路径时拒绝改动。配置文件权限为 0600。

## 离线核验

开发机执行 `npm run build`、`node_modules/.bin/vitest run tests/phase-5/agent.test.ts --cache=false`、`node scripts/phase-5/agent.ts print | /usr/bin/plutil -lint -`。五项测试使用临时目录、独立 SQLite 库与模拟的 launchctl，覆盖配置转义、显式授权、安装启停、卸载、异常数据库、同名冲突和装载失败回滚。macOS 的 plutil 实际解析了生成的配置。这些测试没有安装服务或调用模型。
