# 南方基金 ETFirst 资讯线索

[适配器](../../server/collection/commercial/etfirst.ts)通过本机已登录的 `etfirst --json info` 查询。每次只指定一个动作，详情 ID 来自相应的上游列表。详见[按来源和用途说明](../phase-1/sources.md)。本项目只把资讯用于定位可能值得回查的原始发布。它们不计入指标直连、市场调查或行情覆盖。

以下示例会联网，可能消耗账号额度。仅在授权范围内按需执行单条命令，至少间隔 5 秒。默认定时任务不会运行这些命令。

```sh
node server/collect.ts commercial .local/observed.sqlite etfirst macro-list
node server/collect.ts commercial .local/observed.sqlite etfirst macro-detail "$topicId"
node server/collect.ts commercial .local/observed.sqlite etfirst article-detail "$articleId"
node server/collect.ts commercial .local/observed.sqlite etfirst flash-focus
```

`topicId` 取自目录，`articleId` 取自专题中的文章列表。

| 动作及参数 | 可提取线索 | 时间含义 |
| --- | --- | --- |
| `macro-list` | 专题 ID 和短题名 | 返回的目录没有日期 |
| `macro-detail 专题ID` | 当前专题中各模块的文章 ID 和短题名 | `listedAt` 来自专题条目的 `ctime` |
| `article-detail 文章ID` | 文章 ID、短题名和来源名称 | `createdAt`、`modifiedAt` 分别来自文章详情的 `ctime` 和 `modifiedTime` |
| `flash-focus` | 快讯 ID、可用的短题名和所属交易日 | `tradeDate` 是分组交易日，`anomalyAt` 来自异动时间 `anomalyTime` |

专题中的纯文字条目和关联产品不作为文章。按标识核对详情，保留长整型的十进制原文。单次响应内相同条目只保留一份，同一标识出现冲突则排除。每次最多选 20 条，优先保留较新的记录，缺少日期时沿用列表顺序。达到主动选取的 20 条上限本身不报错。跳过异常条目且仍有可用数据时，状态为 `partial`。若没有可用条目，按原因区分 `empty` 与 `invalid`。

接收时刻 `receivedAt` 和单条线索时间分别记录。缺失的时刻、来源和原文链接留空，所有时间戳转换为带毫秒的 UTC，交易日保留原值。短题名过长、含敏感字段或不适合直接显示时留空。不用简报、正文、链接或解读填补。应用侧不记录原始响应、会话或错误详情。官方 CLI 管理本地登录状态，会话失效时可能自行重新登录并重放一次。每次 CLI 调用计为一次业务查询，不能据此判断服务端扣量。

## 2026 年 12 月 28 日核验

下表时间为北京时间。开发机通过已有账号调用 5 次，间隔均大于 5 秒。前两次只看字段结构，后三次由适配器投影为本地回执。没有启用连续轮询。

| 读取 | 结果 |
| --- | --- |
| 14:41:39、14:41:58 核对目录和首个专题 | 目录有 4 项，专题有 7 个模块，确认普通文字 ID 与文章 ID 分开 |
| 14:44:43 专题 | 取 20 条。专题条目时间从 12 月 24 日 14:38:59 至 12 月 28 日 13:44:11 |
| 14:44:50 文章详情 | ID 和题名与所选专题条目相同，来源有值。文章创建于 11:55:33，修改于 11:58:58，专题条目时间为 13:44:11 |
| 14:44:56 快讯 | 取 20 条，交易日均为 12 月 28 日，异动时间从 11:01:53 至 14:40:00。5 条有可用短题名 |

这次实测时专题与快讯因主动截取标为 `partial`，保留当时状态。后续已将主动限量与实际缺项分开。三份回执共 41 条，按线索类型和标识合计 40 个独立条目。专题和文章详情时间不同，因此将专题条目的时间单列为 `listedAt`，本地已验证回执也按此字段重标，时间值不变。各时刻都不足以确定机构原始发布时刻。未核验来源机构网页、每日额度、文章归档和对外转载权限。

运行 `node_modules/.bin/vitest run tests/phase-3/commercial-etfirst.test.ts` 和 `npm run build`，10 项合成测试与类型检查通过。测试覆盖动作限制、长 ID、跨模块去重、日期及时间校验、敏感内容过滤、空响应、认证、权限、超时与限额分类。
