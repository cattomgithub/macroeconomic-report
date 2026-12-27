# 美国 CPI 定日原稿

**本站访问仍待核实。** [第一阶段的 BLS 排障记录](../phase-1/bls-access.md)要求等站方实质回复后再复测。本阶段用公开检索结果核对[原稿出处](https://www.bls.gov/news.release/archives/cpi_04102026.htm)和[官方发布时间表](https://www.bls.gov/schedule/2026/)，开发机没有重试 BLS 直连。以下测试全部离线，不调用 FRED、模型或供应商。

## 回填规则

[适配器](../../server/collection/cpi.ts)复用[第一阶段解析器](../../scripts/phase-1/bls.mjs)。输入为美国劳工统计局新闻稿上的发布日期、统计月和包含首段与表 A 的 HTML 或纯文本。发布日期按美国东部当地日期填写，统计月须早于发布月。程序核对发布编号年份、星期和解禁时刻、标题、表头、当期列及总体环比方向。若原稿用不同表述或必要列缺失，转人工核查。

| 指标 | 取值 | 前值 |
| --- | --- | --- |
| `us.cpi.mom`、`us.core_cpi.mom` | 总体、剔除食品能源的季调月环比，% | 表 A 上一月季调环比 |
| `us.cpi.yoy`、`us.core_cpi.yoy` | 对应两项未季调 12 个月变动，% | 表 A 不提供上月同比。仅在正文含已核格式、月份与重叠数值均一致时取正文前值，否则缺项留空，已识别的冲突转人工核查 |

四项属于同一份发布。美东 08:30 按 `America/New_York` 转为 UTC，夏令时 12:30，冬令时 13:30。`releasedAt` 记录原稿解禁时间，`plannedAt` 只填[另有日历时刻依据](bls.md)的期次。`firstSeenAt` 和 `knownAt` 在本次解析通过时赋值，回填不会把今天才取得的材料提前放到历史截点。

导入前须核对本地材料的原始出处。程序按日期生成原稿链接，在 `locator` 里区分提供的文本与直连结果。`vintage=release` 标识这份定日发布，单凭文本不能认证首发版本或证明网站可直连。

例如，已核实的 2026 年 3 月 CPI 新闻稿保存为 `cpi_04102026.htm` 时，可以从标准输入回填到指定数据库。下面的命令会写库，不使用测试文本。

```sh
npm run collect -- cpi-file DB 2026-04-10 2026-03 < cpi_04102026.htm
```

## 离线复测

以下命令从仓库根目录运行，只打印[模拟结构样本](../../tests/phase-3/cpi-sample.ts)的规范化结果，不写库。两次解析的采集时刻可以不同。

```sh
node --input-type=module -e '
  import { parseCpi } from "./server/collection/cpi.ts"
  import { cpiSample } from "./tests/phase-3/cpi-sample.ts"
  console.log(JSON.stringify(parseCpi("2026-04-10", "2026-03", cpiSample), null, 2))
'
npm exec -- vitest run tests/phase-3/cpi.test.ts
TZ=America/Los_Angeles npm exec -- vitest run tests/phase-3/cpi.test.ts
```

测试覆盖夏冬令时、跨时区运行、解禁边界、错期与错版、正文同比前值、缺失、负值和零值。注入模拟请求确认只访问固定归档地址，禁止跳转，403、429、404 或错误页均停止本次取数，错误正文及底层异常不会写入结果。尚未实测站点恢复后的真实响应。
