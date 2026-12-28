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

## 数据检查中的例外

- **节假日。** [LBMA 年末公告](https://www.lbma.org.uk/articles/market-and-lbma-price-auction-closing-times-2026)规定 2026 年 12 月 24 日、31 日取消黄金下午场，12 月 25 日、28 日及 2027 年 1 月 1 日不发布黄金基准。无法用上午场补足。按 [ICE Futures Europe 时刻表](https://www.ice.com/publicdocs/Trading_Schedule.pdf#page=10)，12 月 24 日 Brent 结算提前至 18:28–18:30 GMT。[ICE Endex 通告](https://www.ice.com/publicdocs/endex/circulars/E26021.pdf)将 12 月 24 日及 31 日结算窗口提前至 13:50–14:00 CET。
- **数值。** [CME 清算通知](https://www.cmegroup.com/notices/clearing/2020/04/Chadv20-160.html)说明 CL 支持零值和负值。核对能源数据时需分开处理数值符号、空值和供应商缺失标记。HG 的源单位若明确是美元/磅，乘 100 得美分/磅。如果原值已是美分/磅，则保留原单位。单位缺失时不按数量级推断。
- **使用边界。** [ICE 日终报告订阅](https://www.ice.com/report-center/data-subscription)按市场列示可订阅产品。[CME 网站行情说明](https://www.cmegroup.com/trading/market-data-explanation-disclaimer.html)对直接从其网站提取和建库有限制。[LME 非展示许可](https://www.lme.com/market-data/market-data-licensing/non-display)列有研究用途，[IBA 许可说明](https://www.ice.com/iba/lbma-precious-metals)另列基准使用条件。这些材料不能证明现有供应商账户已经覆盖自动读取、历史留存、派生或分发。该批商品沿用[项目的核验范围](p2.md)，仅保留核验结论。
