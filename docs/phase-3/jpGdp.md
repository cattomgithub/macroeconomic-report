# 日本季度 GDP 一次与二次速报

本项目摘编自日本内阁府经济社会综合研究所 ESRI 的[季度 GDP 年度档案](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/toukei_2026.html)，两项占比由本项目计算。[采集器](../../server/collection/jpGdp.ts)逐版核对年份、统计季度、2015 或 2020 年基准、版次、日期、CSV 路径、日英表头、单位与季度连续性。每版只取相同目录下的三个支出法序列表。

| 文件前缀 | 读数及处理 |
| --- | --- |
| `kiyo-jk` | 实际季调系列的 GDP 列为环比百分数。国内需求、商品与服务净出口列为贡献百分点，合计与 GDP 的差额容许原表一位小数舍入。 |
| `nritu-jk` | 实际季调折年率采用原表 GDP 列。用环比的可能舍入区间交叉检查，不以已取整环比反推。 |
| `gaku-mg` | 名义原系列，当季十亿日元。民间最终消费支出、民间企业设备投资分别除以同版同季名义 GDP，再乘 100。两者均未季调。 |

## 2024 至 2025 年原稿

北京时间 2026 年 12 月 28 日 18:49 完成补核。[2024 年目录](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2024/toukei_2024.html)和[2025 年目录](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2025/toukei_2025.html)共核对 17 个版本、51 份 CSV，补入 102 个观测。连同 2026 年前三季，六项指标各有 11 季、23 版。每组读数按一次、二次和另行修订的顺序列示。

| 统计期 | 实际环比 % | 折年率 % | 基准年 |
| --- | ---: | ---: | --- |
| 2024-Q1 | −0.5 → −0.5 → −0.7 | −2.0 → −1.8 → −2.9 | 2015 |
| 2024-Q2 | 0.8 → 0.7 | 3.1 → 2.9 | 2015 |
| 2024-Q3 | 0.2 → 0.3 | 0.9 → 1.2 | 2015 |
| 2024-Q4 | 0.7 → 0.6 | 2.8 → 2.2 | 2015 |
| 2025-Q1 | −0.2 → 0.0 | −0.7 → −0.2 | 2015 |
| 2025-Q2 | 0.3 → 0.5 | 1.0 → 2.2 | 2015 |
| 2025-Q3 | −0.4 → −0.6 | −1.8 → −2.3 | 2015 → 2020，跨基准 |
| 2025-Q4 | 0.1 → 0.3 | 0.2 → 1.3 | 2020 |

- **单独的修订稿**。2024 年一季度的[一次速报](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2024/qe241/gdemenuea.html)与[二次速报](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2024/qe241_2/gdemenuea.html)之后，7 月 1 日另有[二次速报修订](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2024/qe241_2/gdemenuear.html)。修订版只认带 `r` 后缀的三张表，单列为 `second.revised`，其 `before` 为原二次速报。较早版本即使晚到也不能覆盖。
- **同一季度换基**。2025 年三季度[一次速报](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2025/qe253/gdemenuea.html)用 2015 年基准，[二次速报](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2025/qe253_2/gdemenuea.html)从 12 月 8 日起采用 2020 年基准。两版均保留，二次速报的 `before` 留空。滚动计算按所选版本判断基准，跨基准返回 `basis_mismatch`。当季与上季读数仍取同一文件。
- **贡献表的单位**。2015 年基准版的贡献表只印 `(%)`，须同时核对日文寄与度、英文贡献标题及分项合计。换基首版印 `(%pt)`，2025 年四季度起印 `(%,%pt)`。GDP 列仍为环比百分比，分项贡献计百分点。
- **时间**。本次补入的版本只核到归档日期，计划与实际发布时间均留空。可知时间取本机核验完成的 UTC 时刻，不能按原稿日期回写为当时已知。后续各季再估算历史期的数值不写回上述原稿。

## 2026 年开发机联网复核

北京时间 2026-12-28 14:09 读取年度目录、六个版本索引和十八份 CSV。表中均按一次速报至二次速报顺序列示，占比显示至两位小数。

| 统计期与链接 | 实际环比 % | 折年率 % | 内需贡献百分点 | 外需贡献百分点 | 私人消费占比 % | 企业设备占比 % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2026-Q1 [一次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261/gdemenuea.html) / [二次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261_2/gdemenuea.html) | 0.5 → 0.5 | 2.1 → 1.8 | 0.2 → 0.2 | 0.3 → 0.3 | 52.21 → 52.49 | 21.34 → 21.10 |
| 2026-Q2 [一次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe262/gdemenuea.html) / [二次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe262_2/gdemenuea.html) | 0.3 → 0.4 | 1.1 → 1.4 | −0.2 → −0.1 | 0.5 → 0.5 | 52.69 → 52.55 | 17.50 → 17.57 |
| 2026-Q3 [一次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe263/gdemenuea.html) / [二次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe263_2/gdemenuea.html) | 0.0 → −0.2 | −0.1 → −0.8 | 0.6 → 0.5 | −0.6 → −0.7 | 53.35 → 53.39 | 19.40 → 19.50 |

`previous` 取本版上季列，`before` 取本季一次速报，未将下季的季调回溯修订写回旧速报。三季度一次速报的环比显示为零，折年率仍为负数。年度归档页只有日期，`releasedAt` 留空。计划时间按[上年四季度](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2025/qe254_2/pdf/gaiyou2542_e.pdf#page=18)、[一季度](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261_2/pdf/gaiyou2612_e.pdf#page=18)、[三季度](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe263_2/pdf/gaiyou2632_e.pdf#page=18)二次速报末页所列日本时间 08:50 记录。实际可知时间取本次取得并核完三表的时间。其他基准和版式未验证，实时发布延迟、后续改期和长期定时调取条件待核。

离线运行 `node_modules/.bin/vitest run tests/phase-3/jpGdp.test.ts`。只读查询用 `npm run collect -- history-series .local/observed.sqlite jp.gdp.qoq 2024-01 2026-09`。重新从官方读取并写入指定库可用 `npm run collect -- history-fill .local/observed.sqlite jp-gdp 2024-Q1 2026-Q3 --refresh`。
