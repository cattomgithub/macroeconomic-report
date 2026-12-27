# 欧洲央行欧元参考汇率

数据来自 European Central Bank（ECB）。[官方说明](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)以欧元为基准，通常在中欧时间约 16:00 更新，TARGET 关闭日除外。该日频值仅供信息参考，不能用作实时成交价或推断事件发生后数分钟的汇率变化。按[ECB 署名及再使用要求](https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html)保留出处。若计算美元兑日元，须注明由本项目将同日每欧元日元数除以每欧元美元数。

从 [ECB 数据接口 2026 年 4 月 CSV](https://data-api.ecb.europa.eu/service/data/EXR/D.USD+JPY.EUR.SP00.A?startPeriod=2026-04-01&endPeriod=2026-04-30&format=csvdata)取得 20 个日期、40 条正常观测。下列为[离线样本](../../server/collection/ecb.ts)摘录的原值。文件于 `2026-12-27T18:33:30.094Z` 读完，按该时间记录首次看到与可知时间，不用例行更新时刻推算历史发布时间。以新采集器于 `2026-12-27T18:34:55.264Z` 复测，三个日期的 6 项数值和定位均一致。

| 法兰克福参考日 | 每欧元折合美元，`EXR.D.USD.EUR.SP00.A` | 每欧元折合日元，`EXR.D.JPY.EUR.SP00.A` |
| --- | ---: | ---: |
| 2026-04-09 | 1.1685 | 185.7 |
| 2026-04-10 | 1.1711 | 186.43 |
| 2026-04-13 | 1.1684 | 186.75 |

以[共用月表读取器](../../server/collection/csv.ts)获取一份 CSV，复用美债采集的 `csv-parse`。按日期合并美元和日元，核对完整序列键、日频、欧元分母、报价币种、单位和倍数。只接收 `OBS_CONF=F`、`OBS_STATUS=A` 且数值为正的报价。缺行或状态 M、L 且没有数值时省略该币种，另一币种仍可保留。重复记录、状态冲突、异常日期及格式变动转人工核验。

在仓库根目录运行第一条命令离线复测。第二条仅访问 ECB 公开接口并输出日期数、观测数，无需密钥，不写库。

```sh
node_modules/.bin/vitest run tests/phase-3/ecb.test.ts --reporter=verbose
node --input-type=module -e "import {fetchEcb} from './server/collection/ecb.ts'; const rows = await fetchEcb('2026-04'); console.log(rows.length, rows.flatMap(r => r.observations).length)"
```
