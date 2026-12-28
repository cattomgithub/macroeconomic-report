# 撰稿与审阅进程

[调用代码](../../server/research/cli.ts)沿用[第一阶段实测](../phase-1/runtime.md)的两款模型和结构化输出方式。每次撰稿、返修、审阅、复审都新建进程和独立临时目录。没有继续上一次会话的参数。复审需要的原始证据、稿件和意见由上层明确传入。

- **撰稿**用 AGY `gemini-4-neon-high`，推理强度 high。每次只接收一个[最终 JSON 结果](https://antigravity.google/docs/cli/headless/)。num_turns 是会话累计计数，不能据此认定本次返回了多篇稿件。使用计划模式、终端沙箱、独立服务，禁用斜杠命令。按[会话设置](https://antigravity.google/docs/cli/reference/)传入[拒绝规则](https://antigravity.google/docs/permissions/?tab=cli)，涵盖文件读写、网址、命令和 MCP。沿用 `-p` 时，本机可查看进程参数的人可能看到撰稿材料。只传经筛选的允许入模资料，不能放密钥或个人持仓。
- **审阅**用 Codex `gpt-6.3-astra`，推理强度 high。通过标准输入传递材料，[临时执行](https://developers.openai.com/codex/noninteractive/)时指定只读沙箱，忽略用户配置，关闭记忆读取、网页搜索、子代理、命令执行、应用、插件、钩子、图像读取与生成。只读取本次成功退出后的最终消息文件，拒绝符号链接和空文件。终端日志里的意见不能决定发布。
- **环境**只传 `HOME`、固定路径组合的 `PATH`、`LANG` 和本轮专用 `TMPDIR`。保留本机 CLI 正常登录所需的用户目录。两进程都使用当前账户，仍依赖其本机 CLI 和认证配置。临时目录清理不涵盖 CLI 自己在用户目录中的记录或服务端留存。Mac mini 要在已登录的 Aqua 图形会话运行，普通 SSH 可能无法读取 AGY 登录状态。

## 失败诊断

调用层每次只启动一个模型进程，无内部自动重试。两端各限 600 秒。超时或标准输出过大时终止进程组。只有验证完整稿件和审阅结论后，才由研究流程决定是否发布。

| 错误码 | 检查事项 |
| --- | --- |
| `cli_unavailable` | 可执行文件、工作目录或文件权限异常 |
| `cli_auth`、`cli_quota` | 检查目标会话的认证和剩余额度。分类来自诊断文本，不读取令牌 |
| `cli_timeout` | 本地达到时限或 CLI 报超时，额度可能已消耗 |
| `cli_input_limit`、`cli_output_limit` | 写作输入上限 192 KiB，审阅输入与审阅文件各 512 KiB，标准输出 4 MiB。不会截断后继续使用 |
| `cli_format` | 输出包装、终态或结果文件异常，后续仍须独立校验各业务字段 |
| `cli_error` | 其他进程或清理异常。不会把原始错误输出写入任务记录 |

## 离线检查

在开发机运行 `node_modules/.bin/vitest run tests/phase-5/cli.test.ts --cache=false` 和 `npm run build`。五项[测试](../../tests/phase-5/cli.test.ts)以本地 Node 子进程代替模型，覆盖会话隔离、参数和环境白名单、回执兼容、异常输出、错误脱敏、超时与目录清理。开发机另以 `agy --help`、`codex exec --help`、`codex features list` 核对 AGY 1.6.4、Codex CLI 0.180.0 的选项。离线检查不消耗额度，也不能据此确认目标机的登录状态或沙箱实际拦截效果。
