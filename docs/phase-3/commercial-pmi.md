# 商业 PMI 原稿与期次核验

2026 年 12 月 28 日核对[研究清单](../../Idea.md)与[覆盖矩阵](coverage.md)中的 20 项商业 PMI 目标。**2026 年 2 月和 3 月各核到 18 份原稿，覆盖 20 项指标、28 条指标与版本的对应关系。** 两个月共 36 份原稿、56 条对应关系。仅记录原稿位置、期次、字段和时间等元数据。20 项仍属权限受限，未保存指数读数，也未计入直连或复算覆盖。

## 如何核对

下列命令仅查看已有记录。报告期是调查月份，采用 `YYYY-MM`。同一月份的初稿与终稿保留在各自的 `releases` 条目中。

```sh
node server/collect.ts pmi-checks .local/observed.sqlite 2026-03
node server/collect.ts pmi-checks .local/observed.sqlite 2026-02 2026-12-28T08:42:38.310Z
```

只读 API 为 `GET /api/pmi-checks?period=2026-03`，可附加 `asOf`。编制方证据见[原稿目录](../../server/collection/commercial/pmi.ts)。供应商核验另列，两种证据分别按实际核验时间过滤。

- `checked_only` 表示已核到该期该字段的原稿。`not_checked` 表示截至查询时间没有对应证据。未核的月份不借用相邻期次。
- `source` 为编制方，`brand` 为该期原稿署名，`field` 是统一后的字段名。`flash` 和 `final` 分别指初值与终值。`monthly` 表示本次按月报核验，不据此认定没有其他版本。
- `releaseDate` 取稿件标示的日期。标普全球稿件的 `embargoAt` 为最早允许发布时刻，ISM 稿件的 `wireAt` 为通讯社标示的发稿时刻。两者都不能证明本机当时已经收到数据。原稿核验完成时间 `checkedAt` 为 `2026-12-28T08:42:38.310Z`，更早的截点不返回这些原稿证据。

## ISM 制造业与服务业

每份稿件单独核对本行业总指数、New Orders、Employment、Prices 四项。服务业使用 Services PMI，排除单项 Business Activity。价格取支付价格，订单取新订单，排除出口订单和积压订单。

ISM 的[历史月页](https://www.ismworld.org/supply-management-news-and-reports/reports/ism-pmi-reports/services/march/)已提示旧稿下线。本次查阅 ISM 在 PR Newswire 署名发布的原稿。原稿网址含指数读数，故按发稿号、时间和发行人目录定位。下表的链接指向核验时的目录页，新增稿件可能改变页码。时间为美东当地时间，换算为 UTC 时区分夏令时。

| 报告期 | 行业 | 发稿时间 | PR Newswire 发稿号 |
| --- | --- | --- | --- |
| 2026-02 | 制造业 | 03-02 10:00 EST | [302699883](https://www.prnewswire.com/news/institute-for-supply-management/?page=2) |
| 2026-02 | 服务业 | 03-04 10:00 EST | [302702978](https://www.prnewswire.com/news/institute-for-supply-management/?page=2) |
| 2026-03 | 制造业 | 04-01 10:00 EDT | [302730721](https://www.prnewswire.com/news/institute-for-supply-management/?page=2) |
| 2026-03 | 服务业 | 04-06 10:00 EDT | [302734026](https://www.prnewswire.com/news/institute-for-supply-management/) |

### Wind 月度样本

数据来源于 Wind Alice 万得金融数据服务。2026 年 12 月 28 日 16:48:54.420 北京时间，固定 `ism` 分组一次收到八条月序列，各自有 2026 年 2 月 28 日和 3 月 31 日的样本。

| 行业 | 总 PMI | 新订单 | 就业 | 支付价格 |
| --- | --- | --- | --- | --- |
| 制造业 | G0002323 | G0008345 | G0008347 | G0008351 |
| 服务业 | G0002324 | G0008356 | G0008357 | G0008360 |

来源标为“根据新闻整理”，未明示单位或版本。月末用于匹配调查月份，不能替代发稿时间。程序核对代码、名称、来源、月频、字段单位、日期和 0 至 100 的数值范围。保留原稿的 `releases` 和供应商的 `vendorCheck` 两列，`vendorTargets` 按有候选的指标计数。未核对首次公布值与后续修订值，也没有对稿件与 Wind 做数值比较。

从候选中排除了服务业 PMI 环比、服务业价格环比和中国官方调查。其余 12 项本轮仅核编制方材料，供应商一栏为空。没有把 16 条样本日期写成 16 个新指标。

## 标普全球编制的调查

下表链接直达各期原稿。时间均取当期原稿的 UTC 解禁时间，格式为月日、时分。横线表示该组只核对月报。

### 2026 年 2 月报告期

| 市场及原稿署名 | 联合初值 | 制造业终值或月报 | 服务业终值或月报 |
| --- | --- | --- | --- |
| 欧元区 · HCOB | [02-20 09:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/f17937773e05417f94f4a566932753f4) | [03-02 09:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/c4a5714a5217464b8f5bab98782645f0) | [03-04 09:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/2fda0e818e2047f3b5f1bc7e982f7249) |
| 德国 · HCOB | [02-20 08:30](https://www.pmi.spglobal.com/Public/Home/PressRelease/08ad255a1a0b409b9e647933e86baf7f) | [03-02 08:55](https://www.pmi.spglobal.com/Public/Home/PressRelease/d894e3c05bb04ca2b9e19359abc32af1) | [03-04 08:55](https://www.pmi.spglobal.com/Public/Home/PressRelease/87bb5fda782d437083bedf4e7ce2825f) |
| 法国 · HCOB | [02-20 08:15](https://www.pmi.spglobal.com/Public/Home/PressRelease/1d09236d4cb4464eb0a469167ba8e5ea) | [03-02 08:50](https://www.pmi.spglobal.com/Public/Home/PressRelease/e580442476a7487ca6cef56daa106982) | [03-04 08:50](https://www.pmi.spglobal.com/Public/Home/PressRelease/f1504ecff26b4490b3647ec3cbd77b13) |
| 印度 · HSBC | [02-20 05:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/08f81f78b62f40289c6d1c15691abf7a) | [03-02 05:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/0175a508562a4a85951223c4120becf1) | [03-04 05:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/49fe7e55020249aaade76de41beae1e3) |
| 中国 · RatingDog | — | [03-04 01:45](https://www.pmi.spglobal.com/Public/Home/PressRelease/3eb133c463354543a598a1c3cf37a091) | [03-04 01:45](https://www.pmi.spglobal.com/Public/Home/PressRelease/c0a20468aae04c6398bbc6f436ed343d) |
| 全球 · J.P.Morgan | — | [03-04 16:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/a0d2b851a1c7426a9252c088cd7888e9) | [03-05 16:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/432fc67d5912440eb8d677fa4f38762e) |

### 2026 年 3 月报告期

| 市场及原稿署名 | 联合初值 | 制造业终值或月报 | 服务业终值或月报 |
| --- | --- | --- | --- |
| 欧元区 · S&P Global | [03-24 09:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/2387a013fa0642028096de75a92101d6) | [04-01 08:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/fb07b69c22f443aa9b7ec52841c6ffc7) | [04-07 08:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/a319e0a783f040d0b760d719f6160326) |
| 德国 · S&P Global | [03-24 08:30](https://www.pmi.spglobal.com/Public/Home/PressRelease/1c454b08170e4161acc986fc25d1cb9a) | [04-01 07:55](https://www.pmi.spglobal.com/Public/Home/PressRelease/7bc61f70eb31435c9a90a3e5a5bc9698) | [04-07 07:55](https://www.pmi.spglobal.com/Public/Home/PressRelease/147fafe8c40c4d278ff93f040cb14177) |
| 法国 · S&P Global | [03-24 08:15](https://www.pmi.spglobal.com/Public/Home/PressRelease/f2173f3cd5514519ab100fcf34534664) | [04-01 07:50](https://www.pmi.spglobal.com/Public/Home/PressRelease/1b839ea31abf424892ad14abee12a7f8) | [04-07 07:50](https://www.pmi.spglobal.com/Public/Home/PressRelease/e29088a9d620420898ff931627970ebb) |
| 印度 · HSBC | [03-24 05:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/347e54bef3694c41ba7d5425d585d7ef) | [04-02 05:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/6030251beded4e3ab5fa9f5b8f9678c1) | [04-06 05:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/a13b23129be2438ab62da3443e8c06be) |
| 中国 · RatingDog | — | [04-01 01:45](https://www.pmi.spglobal.com/Public/Home/PressRelease/1992d4fdcca54d56be7bf90637ff6540) | [04-03 01:45](https://www.pmi.spglobal.com/Public/Home/PressRelease/160f0031d2214b8ebad5e538ac4f6bbd) |
| 全球 · J.P.Morgan | — | [04-01 15:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/e3be2292cc1d492c9f24226baf83ba4c) | [04-07 15:00](https://www.pmi.spglobal.com/Public/Home/PressRelease/f61dc7db28654fc3af4b417848b3a939) |

- **欧元区、德国、法国**。两个月的初稿和终稿都由标普全球编制。2 月稿署 HCOB，3 月稿署 S&P Global。沿用研究指标标识，逐份标明署名，不从名称变化推定方法或历史序列完全一致。
- **印度**。HSBC 联合初稿同时给出制造业 PMI、制造业生产指数和服务业商务活动指数。制造业取总 PMI，排除生产指数。3 月调查的两份终稿分别在 4 月 2 日、6 日解禁。
- **中国**。RatingDog 单独记录，排除国家统计局官方调查。2 月的两份稿件解禁时刻相同，不能仅以时间去重。关于此前财新冠名的沿革，仍以[研究清单](../../Idea.md#L36)为线索，未据这两期稿件推断历史衔接。
- **全球**。制造业取 J.P.Morgan 全球制造业 PMI。服务业取综合月报中的全球服务业商务活动指数，排除综合产出与制造业产出。欧元区服务业终值同样取综合稿中的服务业字段。

## 使用范围

[ISM 使用条款](https://www.ismworld.org/footer/terms-of-use/)对指数复制、分发及纳入其他作品设有书面授权要求。[标普全球初值原稿](https://www.pmi.spglobal.com/Public/Home/PressRelease/2387a013fa0642028096de75a92101d6)与[全球综合月报](https://www.pmi.spglobal.com/Public/Home/PressRelease/f61dc7db28654fc3af4b417848b3a939)末尾说明数据权利及使用限制。当前没有确认账号合同覆盖自动采集、历史归档、模型输入或再发布。[离线测试](../../tests/phase-3/commercialPmi.test.ts)只核验元数据、时间边界、报告版本和字段归属。
