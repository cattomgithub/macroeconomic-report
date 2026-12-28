# 能源与金属的结算口径

2026 年 12 月 28 日核对。[研究清单](../../Idea.md#L107)列出关注品种，[覆盖矩阵](coverage.md)指定近月合约、LME 铜现货官方价和伦敦黄金下午定盘。本页用交易所与基准管理机构的公开文件核对品种定义。实际账户可查的字段、样本和权限另见 [Wind 核验记录](wind.md)。表中代码是交易所标识，不能直接用作 EDB 代码。

## 品种判别

时间均为交易所或管理机构所列当地时间。结算窗口、拍卖开始、结果发布和系统接收分别记录。以下常规时间不能直接写成某条行情的实际发布时间。

| 研究指标 | 对应产品和单位 | 常规定价依据 | 需要排除的混淆项 |
| --- | --- | --- | --- |
| `oil.brent` | [ICE Futures Europe Brent Crude Futures](https://www.ice.com/products/219/Brent-Crude-Futures)，合约符号 B，逻辑代码 BRN，美元/桶 | 按伦敦 19:28–19:30 成交加权计算日结算 | Dated Brent 现货、分钟标记价、期末现金结算用的 ICE Brent Index |
| `oil.wti` | [NYMEX 轻质低硫原油 CL](https://www.cmegroup.com/rulebook/NYMEX/2/200.pdf#page=2)，美元/桶 | [CME 日结算](https://cmegroupclientsite.atlassian.net/wiki/spaces/EPICSANDBOX/pages/457218849/NYMEX%2BCrude%2BOil)通常用美东 14:28–14:30 的成交或跨月价差。到期合约另见[最终结算规则](https://www.cmegroup.com/trading/energy/files/NYMEX_Energy_Futures_Final_Settlement_Procedure.pdf) | 库欣现货、ICE WTI、微型合约、活跃月或主力连续 |
| `gas.ttf` | [ICE Endex 荷兰 TTF 天然气 TFM](https://www.ice.com/products/27996665/Dutch-TTF-Natural-Gas-Futures)，月度实物交割合约，欧元/MWh | [ICE Endex 结算参数](https://www.ice.com/publicdocs/endex/ICE_Endex_Settlement_Parameters.pdf)列明天然气定价窗口为中欧 17:05–17:15 | [TFE 日合约](https://www.ice.com/products/45436633/Dutch-TTF-Natural-Gas-Daily-Futures)、[ICE Futures Europe 同名产品](https://www.ice.com/products/82843860/ICE-Futures-Europe-Dutch-TTF-Natural-Gas-Futures)、季节条带或美元/MMBtu 合约 |
| `metals.comex_copper` | [COMEX 铜 HG](https://www.cmegroup.com/rulebook/COMEX/1a/111.pdf#page=2)，项目单位为美分/磅 | [CME 铜结算方法](https://cmegroupclientsite.atlassian.net/wiki/spaces/EPICSANDBOX/pages/457415464/Copper)区分美东 12:59–13:00 的活跃月与 12:30–13:00 的跨月价差。近月可能按后者定价 | 主力、微型铜、LME 三个月期铜、未注明报价单位的数列 |
| `metals.copper` | [LME 铜](https://www.lme.com/en/metals/non-ferrous/lme-copper/contract-specifications)，美元/公吨 | [官方现货结算价](https://www.lme.com/Education/Online-resources/LME-Digest/How-are-the-LME-prices-referenced-in-physical-contracts)取伦敦第二轮场内交易的最后现货卖价，铜通常在 12:30–12:35 定价 | 现货买价、买卖中值、三个月期铜、收盘价 |
| `metals.gold` | [LBMA Gold Price PM](https://www.ice.com/iba/lbma-precious-metals)，IBA 管理，[美元/金衡盎司](https://www.lbma.org.uk/prices-and-data/about-lbma-dauly-auction-prices) | 伦敦 15:00 启动下午拍卖，取最终拍卖结果。开始时刻不能证明实际成交时刻 | 10:30 上午场、日均价、XAU/USD 即期、COMEX 黄金、其他币种参考价 |

**铜金比的时间约束。** 同一天的 LME 铜现货结算和 LBMA 黄金下午拍卖通常相隔两个多小时。[既有公式](../../server/collection/derived.ts)要求两条输入都提供相同估值时刻。两种基准即使都可读，仍不能据日期相同、同批取数或同一更新时刻填入该公式。[P2 补充](p2-supplement.md)已按用户确认的方案单独核对同一伦敦日期能否配对。仅记录可配对性，不计算非同步比值。

## 到期与换月

近月核验需要交易日、交易所、交割年月和结算字段。遇到连续合约，另核底层合约、切换日期、换月规则和是否调整了历史价格。只能确认品种名或“连续”标签时，保留候选状态。合约到期日给出该合约最后可交易的边界，供应商可能在此之前换月。

| 品种 | 正常最后交易日 | 2026 年 12 月核对样例 |
| --- | --- | --- |
| Brent | 交割月前第二个月的最后一个营业日。若落在圣诞节或元旦前一个营业日，按规则再提前 | [ICE 到期表](https://www.ice.com/products/219/Brent-Crude-Futures/expiry)列出 2027 年 2 月合约最后交易日为 12 月 30 日，最终结算日为 31 日 |
| WTI | 交割月前一个月 25 日向前数第三个营业日。若 25 日休市，先把基准日移至此前最近的营业日 | [CME 原油日历](https://www.cmegroup.com/markets/energy/crude-oil/light-sweet-crude/calendar)列出 CLF27 最后交易日为 12 月 21 日，CLG27 为 2027 年 1 月 20 日。结算用的活跃月在近月到期前两个营业日已切换 |
| TTF | 交割月首个自然日之前第二个英国营业日，中欧时间 18:00 停止交易 | [ICE Endex 到期表](https://www.ice.com/products/27996665/Dutch-TTF-Natural-Gas-Futures/expiry)列出 2027 年 1 月合约最后交易日为 12 月 30 日，最终结算日为 31 日 |
| HG | 交割月倒数第三个营业日。结算用的活跃月另按指定月份和首次持仓日判断 | [CME 铜日历](https://www.cmegroup.com/markets/metals/base/copper/calendar)列出 HGZ26 最后交易日为 12 月 29 日，HGF27 为 2027 年 1 月 27 日 |

四张日历会随时间滚动。回查旧样本还要核对当时适用的交易所日历和临时公告。12 月 21–23 日的 WTI 样本横跨 CLF27 到期，不能把三天都标为该合约。ICE 的两份表中，最后交易日与最终结算日也差一天。

## 从交易日查应核对的合约

在 `market-checks` 的 `frontMonths` 中，[近月日历](../../server/collection/commercial/frontMonth.ts)按**最后交易日仍计入当期合约**的规则选出应查月份。这里的近月是交易所仍允许交易的最近月度合约，包含已进入交割月但仍在交易的铜。到期日之后，从下一次有日结算安排的交易日开始查下一份合约。此规则只用于定位研究目标。连续序列必须另查供应商采纳的实际合约、换月日和复权方式。

以 [P2 补充核验](p2-supplement.md)取得的五个日期为例，按上表交易所日历逐日定位。WTI 按 [CME 原油日历中的 2027 年 1、2 月交割行](https://www.cmegroup.com/cn-s/markets/energy/crude-oil/light-sweet-crude/calendar)核对。ICE 保留交易所的品种代码和月份标签，CME 保留完整合约代码。

| 目标 | 2026 年 12 月 17、18、21 日应查 | 12 月 22、23 日应查 | 12 月最后交易日之后的核对月份 |
| --- | --- | --- | --- |
| Brent | B Feb27 | B Feb27 | 30 日之后查 B Mar27 |
| WTI | CLF27 | CLG27 | 21 日之后查 CLG27 |
| 荷兰 TTF | TFM Jan27 | TFM Jan27 | 30 日之后查 TFM Feb27 |
| COMEX 铜 | HGZ26 | HGZ26 | 29 日之后查 HGF27 |

日历在 `2026-12-28T08:39:47.000Z` 完成本轮核对，查询截点早于此时返回 `not_known`。覆盖交易日期为 2026 年 12 月 1 日至 2027 年 2 月 28 日。请求全部落在此范围内为 `covered`，部分相交为 `partial`，不相交为 `outside_calendar`。超出范围的日期不推算。若出现临时公告，须重新核对并按获知时刻保留旧版。

- `products[].contracts[]` 分列交割月、上一份合约的最后交易日、本合约最后交易日和最终结算日。每个品种在表中的首份合约未收录上一份日期，`previousLastTradeDay` 留空。最终结算日仅供辨认，不能用最终现金结算价、交割价或签发日替代每日结算记录。
- 按交易所当地日期划分，`dates` 列出截点所在日期之前的核对日，`plannedDates` 列出当天及以后的排期。日历层的 `calendarOnly` 恒为真。两组日期都不确认实际开市、行情发布和供应商映射。已获供应商样本仍须查 `series` 下的对应条目。
- `excludedDates` 分开标明周末和没有日结算的假日。周日晚盘若属于周一交易日，按周一核对。2026 年 12 月 25 日与 2027 年 1 月 1 日，[ICE Futures Europe](https://www.ice.com/publicdocs/Trading_Schedule.pdf#page=3) 和 [ICE Endex](https://www.ice.com/publicdocs/ICE_Endex_Trading_Schedule.pdf) 休市，CME 在[圣诞节](https://www.cmegroup.com/tools-information/holiday-calendar/files/2026/christmas-holiday-settlement-times-2026.pdf#page=2)和[元旦](https://www.cmegroup.com/tools-information/holiday-calendar/files/2026/new-years-eve-holiday-settlement-times-2027.pdf)不发布 NYMEX 和 COMEX 日结算。CME 的 [2027 年 1 月 18 日](https://www.cmegroup.com/tools-information/holiday-calendar/files/2027/mlk-day-holiday-settlement-times-2027.pdf)和 [2 月 15 日](https://www.cmegroup.com/tools-information/holiday-calendar/files/2027/presidents-day-holiday-settlement-times-2027.pdf)停发安排只适用于这里的 WTI 和铜。停发日结算不能单独证明全天休市。

## 指定月份与黄金下午场实测

数据来源于 Wind Alice 万得金融数据服务。以下为 2026 年 12 月 28 日[后续核验](p2-verification.md)保留的读数日期和匹配结论。

- **WTI**。Wind 返回的 `CLG27.NYM` 只有区间外记录，未使用。`CLG27E.NYM` 的名称为 WTI 原油 2702，合约资料标明美元/桶，趋势响应为 USD，字段却为“结算价(元)”。[适配器](../../server/collection/commercial/wind.ts)单独读结算字段，拒绝以收盘代替，不换算单位。12 月 17、18、21 日仍应查 CLF27，2 月合约属于其他月份。22、23 日该合约符合近月排期。未取得 1 月合约可用身份，也未证明 Wind 活跃合约实际切换日。
- **区间输出**。`contractChecks` 只列有样本的品种日期。交易所排期中的 `expectedContract` 与活跃或连续序列的 `rolling`、具体合约的 `specific` 分开。具体样本的 `front_month` 仅指交割月对齐，`other_month` 表示不同月，`calendar_conflict` 表示周末或停发日，无法判别时为 `unknown`。所有具体样本仍标为候选。
- **黄金**。Wind `S0031645` 为伦敦贵金属现货基准价格的黄金、美元、下午 3 点序列，单位为美元/金衡盎司，来源标为“根据新闻整理”。未明示 [IBA 的 LBMA Gold Price PM](https://www.ice.com/iba/lbma-precious-metals)。[黄金日历](../../server/collection/commercial/goldCalendar.ts)按 IBA 的 [2026 年表](https://status.ice.com/publicdocs/Gold_Holiday_Calendar_2026.pdf)和 [2027 年表](https://status.ice.com/publicdocs/Gold_Holiday_Calendar_2027.pdf)核对。2026 年 12 月 24 日无下午场，2027 年同日全天停拍。两版可知截点分别为 2026 年 12 月 28 日 08:49:07 和 08:55:08 UTC。超出范围或截点前为 `unknown`。不将结算起息日当作定盘日期。
- **配对**。S0031645 与 LME 铜现货结算 `S0029751` 各返回五天。12 月 18、21、22、23 日计入 `candidateDates`。24 日列入 `calendarConflicts`，不能判断是沿用价格、其他时段或日期标记差异。候选配对 4 天，正式配对 0 天。候选和正式同日证据都不能证明估值时刻相同。

## 数据检查中的例外

- **节假日。** [LBMA 年末公告](https://www.lbma.org.uk/articles/market-and-lbma-price-auction-closing-times-2026)规定 2026 年 12 月 24 日、31 日取消黄金下午场，12 月 25 日、28 日及 2027 年 1 月 1 日不发布黄金基准。无法用上午场补足。按 [ICE Futures Europe 时刻表](https://www.ice.com/publicdocs/Trading_Schedule.pdf#page=10)，12 月 24 日 Brent 结算提前至 18:28–18:30 GMT。[ICE Endex 通告](https://www.ice.com/publicdocs/endex/circulars/E26021.pdf)将 12 月 24 日及 31 日结算窗口提前至 13:50–14:00 CET。
- **数值。** [CME 清算通知](https://www.cmegroup.com/notices/clearing/2020/04/Chadv20-160.html)说明 CL 支持零值和负值。核对能源数据时需分开处理数值符号、空值和供应商缺失标记。HG 的源单位若明确是美元/磅，乘 100 得美分/磅。如果原值已是美分/磅，则保留原单位。单位缺失时不按数量级推断。
- **使用边界。** [ICE 日终报告订阅](https://www.ice.com/report-center/data-subscription)按市场列示可订阅产品。[CME 网站行情说明](https://www.cmegroup.com/trading/market-data-explanation-disclaimer.html)对直接从其网站提取和建库有限制。[LME 非展示许可](https://www.lme.com/market-data/market-data-licensing/non-display)列有研究用途，[IBA 许可说明](https://www.ice.com/iba/lbma-precious-metals)另列基准使用条件。这些材料不能证明现有供应商账户已经覆盖自动读取、历史留存、派生或分发。该批商品沿用[项目的核验范围](p2.md)，仅保留核验结论。
