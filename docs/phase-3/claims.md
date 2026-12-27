# 美国初请、续请与前周修订

来源为美国劳工部就业培训署（U.S. Department of Labor，ETA）。按照[劳工部使用说明](https://www.dol.gov/general/aboutdol/copyright)标明出处，只保存必要的联邦统计数值和周报链接，不复制图片或第三方材料，不暗示机构背书。[全国周度数据入口](https://oui.doleta.gov/unemploy/claims.asp)提供同周的现行数据，首报以定日 PDF 为准。

## 两个统计周

[采集器](../../server/collection/claims.ts)按初请统计周周六归档。续请对应受保失业人数，落后一周。每份公告分别记录两种季调人数，另记各自的上一周比较值及原稿披露的修订前值。表中单位均为人。

| 周报及解禁时间（美东） | 初请统计周与首报 | 初请前周 | 续请统计周与首报 | 续请前周 |
| --- | --- | --- | --- | --- |
| [2026-04-09 08:30 EDT](https://oui.doleta.gov/press/2026/040926.pdf) | 4 月 4 日 219,000 | 3 月 28 日 202,000 → 203,000 | 3 月 28 日 1,794,000 | 3 月 21 日 1,841,000 → 1,832,000 |
| [2026-04-16 08:30 EDT](https://oui.doleta.gov/press/2026/041626.pdf) | 4 月 11 日 207,000 | 4 月 4 日 219,000 → 218,000 | 4 月 4 日 1,818,000 | 3 月 28 日 1,794,000 → 1,787,000 |

2026 年 12 月 28 日北京时间顺序核对 4 月全部四份 PDF。上述两份保存为最小样本。[4 月 23 日周报](https://oui.doleta.gov/press/2026/042326.pdf)将 4 月 4 日续请人数修订为 1,809,000。另以官方 National 表单读取 2026 年现行季调列，4 月 4 日初请 218,000、续请 1,809,000。该入口的 `fetchCurrentClaims` 只返回核对对象，不写入首报或修订历史。周报解析逐一核验初请、续请的实际日期、增减、前值和修订差额，跳过四周均值及失业率。

## 限制与复测

常规候选日为初请统计周末后第 5 天，美东 08:30 前不请求，仍以 PDF 自身的解禁日期和报告期作最终验证。节假日改期不猜测，404 留作缺口，遇 403 或 429 立即停止。未验证假日改期和其他历史模板。

[共用 PDF 入口](../../server/collection/pdfText.ts)沿用第一阶段的 Python 隔离进程，优先取本机已有的 Codex 运行环境，另可使用已安装 pdfplumber 的 python3。本机验证版本为 0.11.9。只经标准输入传入 PDF，限制 8 MiB、前 8 页、1 MiB 输出和 15 秒处理时间，不记录标准错误，缺组件返回 `pdf_unavailable`。周报仅读取首页。离线函数 `parseClaims` 可核验已确认来源的文本，不独立证明文本来源。

第一条仅使用离线样本，第二条联网只读对比原版和现行值。

```sh
node_modules/.bin/vitest run tests/phase-3/claims.test.ts --reporter=verbose
node --input-type=module -e "import {fetchClaims,fetchCurrentClaims} from './server/collection/claims.ts'; console.log((await fetchClaims('2026-04')).length,(await fetchCurrentClaims('2026-04')).rows)"
```
