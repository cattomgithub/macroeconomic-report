# 日本季度 GDP 一次与二次速报

本项目摘编自日本内阁府经济社会综合研究所 ESRI 的[季度 GDP 年度档案](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/toukei_2026.html)，两项占比由本项目计算。[采集器](../../server/collection/jpGdp.ts)逐版核对年份、统计季度、2020 年基准、版次、日期、CSV 路径、日英表头、单位与季度连续性。每版只取相同目录下的三个支出法序列表。

| 文件前缀 | 读数及处理 |
| --- | --- |
| `kiyo-jk` | 实际季调系列的 GDP 列为环比百分数。国内需求、商品与服务净出口列为贡献百分点，合计与 GDP 的差额容许原表一位小数舍入。 |
| `nritu-jk` | 实际季调折年率采用原表 GDP 列。用环比的可能舍入区间交叉检查，不以已取整环比反推。 |
| `gaku-mg` | 名义原系列，当季十亿日元。民间最终消费支出、民间企业设备投资分别除以同版同季名义 GDP，再乘 100。两者均未季调。 |

## 开发机联网复核

北京时间 2026-12-28 14:09 读取年度目录、六个版本索引和十八份 CSV。表中均按一次速报至二次速报顺序列示，占比显示至两位小数。

| 统计期与链接 | 实际环比 % | 折年率 % | 内需贡献百分点 | 外需贡献百分点 | 私人消费占比 % | 企业设备占比 % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2026-Q1 [一次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261/gdemenuea.html) / [二次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261_2/gdemenuea.html) | 0.5 → 0.5 | 2.1 → 1.8 | 0.2 → 0.2 | 0.3 → 0.3 | 52.21 → 52.49 | 21.34 → 21.10 |
| 2026-Q2 [一次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe262/gdemenuea.html) / [二次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe262_2/gdemenuea.html) | 0.3 → 0.4 | 1.1 → 1.4 | −0.2 → −0.1 | 0.5 → 0.5 | 52.69 → 52.55 | 17.50 → 17.57 |
| 2026-Q3 [一次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe263/gdemenuea.html) / [二次](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe263_2/gdemenuea.html) | 0.0 → −0.2 | −0.1 → −0.8 | 0.6 → 0.5 | −0.6 → −0.7 | 53.35 → 53.39 | 19.40 → 19.50 |

`previous` 取本版上季列，`before` 取本季一次速报，未将下季的季调回溯修订写回旧速报。三季度一次速报的环比显示为零，折年率仍为负数。年度归档页只有日期，`releasedAt` 留空。计划时间按[上年四季度](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2025/qe254_2/pdf/gaiyou2542_e.pdf#page=18)、[一季度](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe261_2/pdf/gaiyou2612_e.pdf#page=18)、[三季度](https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/qe263_2/pdf/gaiyou2632_e.pdf#page=18)二次速报末页所列日本时间 08:50 记录。实际可知时间取本次取得并核完三表的时间。其他基准和版式未验证，实时发布延迟、后续改期和长期定时调取条件待核。

离线运行 `node_modules/.bin/vitest run tests/phase-3/jpGdp.test.ts`。如需从官方重新回填，可用 `npm run collect -- backfill .local/observed.sqlite jp-gdp 2026-Q1 2026-Q3`。
