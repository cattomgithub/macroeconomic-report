# BLS 原稿访问与个人副本核对

2026 年 12 月 28 日，北京时间。**BLS 归档本站直连仍为 403。** 已向 BLS 网站技术支持提交一次核查请求。两份经用户指定的个人研究副本可以在本地核对，尚未证明联储馆藏会随 BLS 发布即时更新。

**等候站方回复。** 01:27 查询已连接的 Outlook，仅见原发件。已启用开发机本地 Codex 每小时跟进同一邮件会话。未收到实质回复前不复测本站。自动回执继续等待，明确退信会提示，实际答复到达后按核实的建议恢复排查、复测和记录。该任务需要开发机在线和 Outlook 连接有效，不自动向外发信。处理完成或用户叫停后停止。

## 本站诊断

以 [2026 年 4 月 CPI 的 BLS 归档页](https://www.bls.gov/news.release/archives/cpi_05122026.htm)为共同目标。

| 时间 | 环境 | 结果 |
| --- | --- | --- |
| 01:04 | MacBook Air，普通 Chrome | 出现 Access Denied 页面，附站方参考编号 |
| 01:07:47 | Mac mini，Node.js | 携带用户批准的联系方式，单次 HTTPS 请求返回 403，未取得可解析的重试间隔 |
| 01:08:31 | 已连接的 Outlook | 已向 [BLS 官网列出的网站技术支持](https://www.bls.gov/ooh/about/ooh-faqs.htm)发信并核实已发送记录。提供网址、UTC 时间、错误编号、访问方式及个人研究用途，请求核查或建议原始发布的受支持访问方式 |

普通浏览器与脚本均失败，无法将问题单独归于脚本的请求头或解析器。Mac mini 的系统 HTTP、HTTPS、SOCKS 及自动代理开关均关闭，未发现代理环境变量。这不能证明站方的具体拦截原因。参考编号和私人邮箱未写入仓库。没有改系统网络设置或建立自动重试。

遵循[BLS 网站访问说明](https://www.bls.gov/bls/blsterms.htm)。仅在站方回复或访问条件改变后，按需从仓库根目录执行一次 `node scripts/phase-1/bls.mjs diagnose US-CPI 2026-05-12 2026-04`。如要附带联系邮箱，用受保护的标准输入配合 `--contact-stdin`，不要将地址写入命令参数。脚本仅请求固定 BLS 归档地址，禁止跳转。拒绝访问时输出状态和有限的排障信息，不输出错误页。HTTP 200 还须通过内容核对。

## 两份个人研究副本

按圣路易斯联储[开放元数据说明](https://fraser.stlouisfed.org/about/general-inquiries)，使用 OAI-PMH 的 `Identify`、`GetRecord` 核对馆藏标识、标题、出刊日期和 PDF 文件位置。两份均为美国劳工统计局发布，取得自圣路易斯联储 FRASER 馆藏。仅在本人电脑上单次读取两份指定文件，保留原页与来源，不进行自动批量下载或模型传输。副本位于仓库外的私人目录。联储不为本项目背书。

| 样本 | 馆藏与 BLS 定日原稿 | 本机独立核对 |
| --- | --- | --- |
| 2026 年 3 月 CPI，USDL-26-0599 | [FRASER 721834](https://fraser.stlouisfed.org/title/consumer-price-index-6838/march-2026-721834) · [BLS 4 月 10 日](https://www.bls.gov/news.release/archives/cpi_04102026.htm) | HTTP 200，38 页。第 1 页的解禁时点、当期四项、上期总体环比与两项同比相符。第 2 页表 A 是图片，人工核实上期核心环比 0.2%，程序留空 |
| 2026 年 3 月非农，USDL-26-0580 | [FRASER 721619](https://fraser.stlouisfed.org/title/employment-situation-144/march-2026-721619) · [BLS 4 月 3 日](https://www.bls.gov/news.release/archives/empsit_04032026.htm) | HTTP 200，39 页。第 1 页首报新增 17.8 万人，第 3 页两次修订至 16.0 万人及 −13.3 万人，方向、幅度和修订值均相符 |

非农馆藏记录的元数据日期为 4 月 7 日，原稿解禁日为 4 月 3 日。前者不能证明首次收录时刻。只按原稿上印刷的报告期、发布编号、当地解禁时点和当时数值识别版本。

### 本地复测

把已经合法取得的 PDF 通过标准输入交给[解析器](../../scripts/phase-1/bls.mjs)，以下示例假设当前目录已有两份文件。命令不联网。

```sh
node scripts/phase-1/bls.mjs pdf US-CPI 2026-04-10 2026-03 < cpi_20260410.pdf
node scripts/phase-1/bls.mjs pdf US-NFP 2026-04-03 2026-03 < bls_employnews_202603.pdf
```

本机用 `pdfinfo` 确认页数，`pdftoppm` 渲染上述各页做目视检查，并用已有 Python 环境中的 `pdfplumber` 0.11.9 复核文本。PDF 模式优先使用本机 Codex 运行时，其次使用已装该包的 Python 3。未安装新包。上限 16 MiB，CPI 只读第 1 页，非农只读前 3 页。没有文本层、缺少解析环境、格式变化或内容冲突时转人工复核。

两次都返回 `copy_parsed` 和 `available_fields_match`。该结果仅表示能提取的内容与仓库已有样本一致，不能验证任意输入文件的来源，不能标记本站恢复，也不自动认证首发。将非农 PDF 作为 CPI 输入、将拒绝访问文本作为 PDF 输入均被拦截。无已核实的对照样本时只返回 `no_reference`，不可作为新一期自动签发依据。
