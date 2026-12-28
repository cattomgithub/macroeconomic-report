# Mac mini 私有阅读站

`local.macroeconomic-report.reader` 是独立的 Aqua 用户级 LaunchAgent。它在 Mac mini 的 `127.0.0.1` 上提供网站和 `/api/reader/*`，SQLite 连接只读。网站进程不会采集、改稿、补跑、调用模型或启动研究进程。原来的 `npm start -- FILE` 仍提供开发用查询接口，不要把它接到反向代理。

生产服务可选以下一种方式。先确认运行网站的 Mac mini 及其本机进程均可信。

| 模式 | 阅读入口 | 权限边界 |
| --- | --- | --- |
| `serve` | 本人的 Mac、iPhone 和 iPad 通过 Tailscale 私网 HTTPS 阅读 | 限定一个完整域名和一个用户。在 tailnet 策略里约束设备及端口，阅读站再检查 Serve 传入的本人身份 |
| `local` | 本机阅读，或在本人 Mac 上用 SSH 转发至相同回环端口 | 依赖本机账户和已有 SSH 权限，拒绝携带代理身份的访问。此模式不提供手机私网 HTTPS |

## 部署前检查

在 Mac mini 上，以运行采集器的普通用户登录图形会话。确认已经备份、迁移，且这一版的服务端、生产依赖、管理脚本及完整 `dist/` 都在应用目录中。沿用现有安装路径时可这样检查。

```sh
root="$HOME/Library/Application Support/macroeconomic-report"
node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
cd "$root/p4-20261228/app"
"$node" --version
"$node" scripts/phase-8/site.ts status
"$node" scripts/phase-8/site-smoke.ts
/usr/sbin/lsof -nP -iTCP:3310 -sTCP:LISTEN
```

- 用当前部署的 Node 绝对路径管理同一个服务。脚本从自己的位置确定应用目录，数据库参数接受家目录内的绝对路径。运行目录须归本人所有且组和其他用户不可写，不使用符号链接。数据库所在目录限本人访问，现有 live WAL 正式库及边车文件为 0600。预检验证版本、完整性、外键、入口文件和构建资源，不会创建替代空库或自动迁移。
- 首次安装时选择未占用的回环端口，示例用 3310。已在运行时核对监听进程。冒烟测试使用自己的临时空库和随机回环端口，执行后清理。
- 读站使用 `/usr/bin/env -i` 启动，传入 HOME、PATH 和 LANG。管理脚本不会继承登录会话的 API 密钥给阅读进程。不开请求日志，路由解析和运行错误只返回简短错误码。发送诊断记录时不要附带登录名、完整域名、SSH 设置、终端环境、私网状态原文或数据库文件。

## 通过 Tailscale Serve 阅读

1. 确认本人设备已登录同一私网、Mac mini 在线，MagicDNS 和 HTTPS 可用。签发证书会将完整设备域名登记到公开的证书透明度日志，请先确认设备名可公开。见 [Tailscale 的 HTTPS 说明](https://tailscale.com/docs/how-to/set-up-https-certificates)。
2. 在管理后台核实，仅本人获准访问 Mac mini 的所选 TCP 端口。检查原有 grants、ACL、默认全放行和设备共享范围。一条较窄的新授权无法撤销其他规则已有的访问。可参考 [Tailscale 访问策略示例](https://tailscale.com/docs/reference/examples/grants)。如果只允许指定设备，需同时落实设备审批或相应设备限制。应用校验的是账户，无法单独区分该账户的设备。
3. 在目标机查看 `tailscale serve status` 和 `tailscale funnel status`，核对目标端口无其他映射，未启用公网转发。若系统只能通过 App 找到命令，可使用 `/Applications/Tailscale.app/Contents/MacOS/Tailscale`。以下示例使用独占 HTTPS 443，若端口已占用，换一个空闲 HTTPS 端口并同步调整策略、域名参数和 URL。
4. 在同一个终端设置 `dns` 为目标机完整小写 MagicDNS 名（去掉末尾的点）。使用非默认端口时带上端口，例如 `home.example.ts.net:8443`。把 `login` 设置为发起阅读的本人 Tailscale LoginName，精确匹配大小写，勿传密码、令牌、昵称或 API 密钥。下面用 `read` 避免把身份直接写入命令历史。

```sh
tailscale serve status
tailscale funnel status
read -r dns
read -r login
"$node" scripts/phase-8/site.ts print "$root/resident.sqlite" 3310 serve "$dns" "$login" | /usr/bin/plutil -lint -
"$node" scripts/phase-8/site.ts install "$root/resident.sqlite" 3310 serve "$dns" "$login"
unset login
"$node" scripts/phase-8/site.ts status
/usr/sbin/lsof -nP -iTCP:3310 -sTCP:LISTEN
curl --noproxy '*' -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3310/
```

等监听成功后确认只有 `127.0.0.1:3310`，且直接请求得到 403。脚本不更改私网设置。核对端口和授权无误后，单独启用以下私网 HTTPS 转发。

```sh
tailscale serve --bg --https=443 http://127.0.0.1:3310
tailscale serve status
tailscale funnel status
```

在本人已授权的另一台设备打开 `https://设备名.私网名.ts.net/`，核验有效证书与网站数据。不要用跳过 TLS 验证的选项。不要启用 Funnel、路由器端口映射或全网段监听。

[Serve](https://tailscale.com/docs/features/tailscale-serve) 会去掉外部传入的同名身份头并为经验证的用户添加身份。阅读端根据 [Serve 的反向代理行为](https://github.com/tailscale/tailscale/blob/main/ipn/ipnlocal/serve.go) 核对原始 Host、转发的主机、HTTPS、单个私网来源地址以及 `Tailscale-User-Login`。地址须在 Tailscale 的 [IPv4 网段](https://tailscale.com/docs/concepts/tailscale-ip-addresses)或 [IPv6 网段](https://tailscale.com/docs/concepts/ipv6)内。配置仅保留登录名的 SHA-256 摘要，认证由 Serve 完成。当前支持常见 ASCII 登录名。带标签设备、无身份、其他身份、Funnel 标志或多级代理均会被拒绝。两种模式都核对请求来源，拒绝异源 Origin 和跨站子资源。

本机回环上的任意进程都可能构造代理头，不能据此隔离不受信任的同机用户。请勿将本机端口交给其他代理或共享不受限的 SSH 转发权限。如果有效设备收到 403，先查发起设备身份、标签、域名、端口和代理版本，勿改为允许匿名。

## 本机与 SSH 转发

不用 Serve 时，在目标机按下列命令安装。若从 Serve 切换，先撤销专用映射，按下节卸载旧配置。

```sh
"$node" scripts/phase-8/site.ts install "$root/resident.sqlite" 3310 local
"$node" scripts/phase-8/site.ts status
curl --noproxy '*' -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3310/api/reader/reports
```

确认返回 200 后，在本人开发机执行以下命令，保留这个终端并访问 [回环首页](http://127.0.0.1:3310/)。端口须与目标端相同，不使用 `localhost` 别名。结束转发按 Ctrl+C。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3310:127.0.0.1:3310 cts4
```

## 启停、升级与回退

按需选择一条命令。安装和管理操作都只针对 `~/Library/LaunchAgents/local.macroeconomic-report.reader.plist`。服务登录后自动启动，异常退出由 launchd 节流重启。未验证注销后持续可用。

| 操作 | 命令 |
| --- | --- |
| 检查安装和加载状态 | `"$node" scripts/phase-8/site.ts status` |
| 暂停本次会话的阅读站，保留配置 | `"$node" scripts/phase-8/site.ts stop` |
| 启动已安装的阅读站 | `"$node" scripts/phase-8/site.ts start` |
| 校验应用和库，重启以加载构建产物 | `"$node" scripts/phase-8/site.ts restart` |
| 停止并卸载匹配的配置，保留数据库 | `"$node" scripts/phase-8/site.ts uninstall` |

`loaded` 仅表示 launchd 已加载，需另测监听、访问和数据。重复安装同一份配置不会重复启动。同名服务来源不明、配置内容不符、权限异常或数据库不合格时，脚本会停止操作。更换应用路径、Node 版本路径、模式、端口或登录身份前，用原应用和 Node 卸载旧配置。

Serve 后台映射独立存在。停用、改用本机模式或回退前，先核对映射仍属于本服务，避免端口重用。用原有参数加 `off` 删除本服务专用映射，再确认没有其他网站受影响。不要执行全局 reset。详见 [Serve 命令说明](https://tailscale.com/docs/reference/tailscale-cli/serve)。

```sh
tailscale serve --bg --https=443 http://127.0.0.1:3310 off
tailscale serve status
```

阅读站升级失败时保留正式库，先恢复兼容的服务端和整套构建文件，再验证后重启。若已涉及数据库升级和写入进程，依照[恢复说明](recovery.md)暂停新任务、隔离恢复并核验任务和版本。不要用旧服务读取未经核对的新库。

## 核验与证据范围

本地开发环境使用 macOS、Node 26.15.1 及 24.22.3，已有构建文件。执行了以下检查。

```sh
node_modules/.bin/tsc --noEmit
node_modules/.bin/vitest run tests/phase-8/private*.test.ts --cache=false
"$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node" node_modules/vitest/vitest.mjs run tests/phase-8/private*.test.ts --cache=false
node scripts/phase-8/site.ts print "$PWD/.local/test.sqlite" 3310 serve private.example.ts.net person@example.com | /usr/bin/plutil -lint -
node scripts/phase-8/site-smoke.ts
"$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node" scripts/phase-8/site-smoke.ts
```

类型检查和 plist 解析通过。两个 Node 版本的 9 项私有站点与管理脚本测试均通过。临时目录内模拟 launchctl 的配置冲突、安装回滚、启停、重启和卸载。两个 Node 版本均在临时空库启动实际 HTTP 子进程，确认页面、JS、CSS、阅读接口、异常身份、跨域与旧路由的响应，退出时未打印请求数据。Serve 请求头由测试构造。这些测试不涉及真实网络授权、实体设备、真实账号或系统重启。

部署验收请区分以下测试与本机模拟。逐次记录设备、网络、时间、现象和未完成项，不复制用户身份或原始响应。

- 在本人 Mac、iPhone、iPad 上分别经家中 Wi-Fi 和外部网络验证同一报告的首发、修订及来源链接。经身份验证的阅读接口应返回 200，`/api/jobs/test` 应返回 404。
- 经另一未授权身份访问应在网络层被拒绝，若已转发至站点则应仅返回 403。关闭客户端私网后用蜂窝网络重试，确认无法读取。另从局域网请求目标机局域网地址的 3310 端口，核实没有直连服务。
- 记录重启阅读站前后的已发布版本及待执行任务。独立重启研究进程，检查期间旧报告可读，恢复后不重复发布。用脱敏状态检查锁屏、休眠恢复及重启后重新登录，分别记录模型凭据失效、额度不足和断网时的行为。
