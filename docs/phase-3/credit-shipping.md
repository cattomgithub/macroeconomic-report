# HY OAS、MOVE 和三项航运指数的核对口径

2026 年 12 月 28 日核对编制机构公开资料。下表用于筛选[覆盖矩阵](coverage.md)里的候选序列。即使名称相似，也应同时检查指数范围、数值字段、单位和日期。表中代码均指编制方的标识，供应商自有代码另行记录。

## 品种与排除项

| 项目 ID | 目标序列及字段 | 频率与项目单位 | 应排除的近似序列 |
| --- | --- | --- | --- |
| `us.hy.oas` | ICE Data Indices 编制的 [ICE BofA US High Yield Index](https://www.ice.com/publicdocs/events/ICE_Fixed_Income_Indices.pdf#page=2)（`H0A0`）。选美元高收益公司债综合指数相对美国国债曲线的期权调整利差，取 `Govt OAS` | 日，基点 | [有效收益率](https://www.ice.com/insights/fixed-income-data/the-case-for-u-s-corporate-hybrids-higher-yields-with-investment-grade-roots)、总回报指数、互换曲线利差、全球高收益债 `HW00`、[发行人限权版及单评级分组](https://www.ice.com/publicdocs/BoA_Change_Reference_Data_Source.pdf#page=4) |
| `vol.move` | ICE Data Indices 的 [ICE BofA MOVE](https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-move-index) 标准一个月版本，取日终指数水平 | 日，指数点 | 盘中快照、三个月或六个月期限版本、单一期限美债波动率、互换波动率变体、涨跌幅 |
| `shipping.bdi` | [Baltic Exchange 的 Baltic Dry Index](https://www.balticexchange.com/en/data-services/routes.html)（BDI）。综合海岬型、巴拿马型和超灵便型船的期租均价，权重分别为 40%、30%、30% | 发布日，指数点 | 单船型 BCI、BPI、BSI，油轮 BDTI，美元/天期租价或美元/吨航次运价 |
| `shipping.scfi` | [上海出口集装箱运价指数](https://en.sse.net.cn/indices/fqaennew.jsp)（SCFI）。上海出口即期运价综合指数，以 2009 年 10 月 16 日为 1,000 点 | 周，指数点 | 全国口径 CCFI、[结算运价 SCFIS](https://en.sse.net.cn/indices/intro_scfistt.htm)、单条航线的美元报价或相应期货 |
| `shipping.wci` | [Drewry World Container Index](https://www.drewry.co.uk/logistics-executive-briefing/world-container-index-methodology)（WCI）。八条东西向航线按代表性贸易量加权的综合即期运价 | 周，美元/40 英尺标准箱（USD/FEU） | 单航线、美元/TEU、指数点、同比或环比变化、其他机构的全球运价指数 |

## 日期、单位与版本

- **HY OAS**。[ICE 债券指数方法](https://www.ice.com/publicdocs/data/Bond_Index_Methodologies.pdf)的 `Govt OAS` 按成分券全部市值加权。美国高收益债常规评估买价时点为美东 16:00。SIFMA 和纽交所同时提前收市时为 13:00，仅 SIFMA 提前收市时取 16:00 公允估值。遇周末月末可能沿用上个营业日价格并调整应计利息，应保留编制方的日期及说明。原值若明确以百分点表达，乘 100 得基点。原值已为基点则保持原单位，单位不明时不转换。
- **MOVE**。[ICE 收购公告](https://ir.theice.com/press/news-details/2019/Intercontinental-Exchange-Completes-Acquisition-of-the-Merrill-Lynch-Option-Volatility-Estimate-MOVE-Index-from-Bank-of-America-Merrill-Lynch/default.aspx)列出 2、5、10、30 年期美债对应的一个月场外期权，并说明当时以美东 15:00 为日终估值时点。现行开发者目录对基础资产另有利率互换表述，且同时提供盘中和日终版本。只见泛称或更新时间时，保留待核状态，不将历史时点写成当期的实际发布时间。按[指数创制者的解读](https://www.ice.com/insights/fixed-income-data/harley-bassman-a-bond-market-veteran-sees-opportunity-amid-the-higher-rates-backdrop)，读数反映收益率的隐含波动。项目保留原指数水平，不套用信用利差的百分比换算。
- **BDI**。[Baltic 市场基准指南附录](https://www.balticexchange.com/content/dam/balticexchange/consumer/documents/data-services/documentation/ocean-bulk-guides-policies/GMB.pdf#page=74)列出的常规发布时刻为伦敦当地 13:00，跨时区转换需按 `Europe/London` 处理。节假日另核公告。[2018 年 3 月 1 日调整](https://www.balticexchange.com/en/news-and-events/news/press-releases-/2018/Baltic-Exchange-applies-changes-to-BDI1.html)移除了灵便型船期租均价，历史回填不能把当前组成套到更早时期。
- **SCFI**。[编发主体调整公告](https://www.sse.net.cn/announcement/business)将 2026 年 6 月 18 日北京时间 18:00 起的编制和发布主体明确为上海航运交易研究所（筹），此前为上海航运交易所。两个网站均可提供查询。供应商若仍用旧称，应保留原标签并标出差异。通常在[公布日北京时间 15:00](https://en.sse.net.cn/indices/intro_scfitt.htm)发布。[2026 年日历](https://www.sse.net.cn/cninfo/notice/index/202512/t20251205_1411578.jsp)列出 12 月 25 日，[2027 年公告](https://www.sse.net.cn/cninfo/notice/index/202611/t20261124_1480695.jsp)又将元旦当期提前至 2026 年 12 月 31 日。两期相隔六天，不能据此认定错期。
- **WCI**。按 [Drewry 当期周报](https://www.drewry.co.uk/supply-chain-advisors/world-container-index-weekly-update)注明的评估日期记期次。未核到固定发布时刻时留空。运价来自承运方与托运人或货代达成的交易，不能按报价单重建。若供应商标签只有“美元/箱”，先核实箱型与综合口径。

上述日期均不替代实际接收时刻。回溯研究只能使用截点前已取得的记录。缺少当期样本时留空，周频数据不逐日复制。

## P2 复核补充

[上轮小样本](p2-supplement.md)来自 Wind Alice 万得金融数据服务。本轮沿用已核验的标识和样本日期，另用编制方与分发方的公开资料核对。没有将供应商候选序列改作正式观测。

### 信用与波动率

- **HY OAS 的目标字段已核清。** [ICE 高收益债报告第 9 页图 8](https://www.ice.com/publicdocs/Market_Pulse_High_yield_Index_Profiles_Report.pdf#page=9)在 `H0A0` 利差图中列出 OAS。[ICE 债券指数方法第 88 页](https://www.ice.com/publicdocs/data/Bond_Index_Methodologies.pdf#page=88)将 `Option-adjusted spread (OAS)` 与 `OAS vs Govt` 均指向 `Govt OAS`，另将 `OAS vs Swap` 指向互换曲线。[第 85 页](https://www.ice.com/publicdocs/data/Bond_Index_Methodologies.pdf#page=85)给出政府即期曲线、基点和全市值加权的定义。
- **公开目录标识为 [BAMLH0A0HYM2](https://fred.stlouisfed.org/series/BAMLH0A0HYM2)**。ICE Data Indices 经 FRED 提供的说明列明美国高收益债综合指数、即期美国国债曲线、日收盘和百分比。该目录可核对口径，不能证明 Wind `G1139859` 的上游就是这条序列。原来源仍标为“根据新闻整理”，未作数值比对、换算或历史下载。
- **MOVE 的标准版本与变体已区分。** [ICE 公告的代码表](https://ir.theice.com/press/news-details/2019/Intercontinental-Exchange-Completes-Acquisition-of-the-Merrill-Lynch-Option-Volatility-Estimate-MOVE-Index-from-Bank-of-America-Merrill-Lynch/default.aspx)与[创制者对期限的说明](https://www.ice.com/insights/market-pulse/fixed-income-with-harley-bassman-bad)支持一个月期 `MOVE`。排除债券期权的 `MOVE3M`、`MOVE6M` 以及互换期权的 `SMOVE1M`、`SMOVE3M`、`SMOVE6M`。此次查到的[现行 ICE 目录](https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-move-index)没有逐个代码列出当前估值时刻与报价单位。Wind `MOVE.GI` 的通用收盘字段标为“元”，仍缺少对标准日终序列及指数点的确认。

本轮 Wind 以 `H0A0`、`Govt OAS` 和 `BAMLH0A0HYM2` 精确检索返回 422，无匹配指标。Wind 证券资料另核到 `MOVE.GI` 的英文名称为 `ICE BOFAML MOVE INDEX`，资料页未解决趋势字段单位和官方收盘时刻。可在 `market-checks` 的 `references` 中独立查看目标字段与供应商身份，`mappingConfirmed` 仍为假。两项均没有新增原值。

### 航运日历

[离线日历](../../server/collection/commercial/shippingCalendar.ts)按编制方当地日期核对，每日各列一条 BDI、SCFI、WCI 记录。`scheduled` 和 `not_scheduled` 分别表示公告排期内、排期外，`unknown` 表示当时不能判断。公告日期 `noticeDate`、本机复核时刻 `verifiedAt`、商业回执时刻 `receivedAt` 用途各异。本版首次复核完成于 `2026-12-28T08:39:26.000Z`，更早截点不使用本版日历。不根据排期推断当天已发布、漏采或可访问，也不据此生成价格。

| 指数 | 本轮核实范围 | 特殊日期与限制 |
| --- | --- | --- |
| BDI | [波罗的海交易所工作日规则与版本日期](https://www.balticexchange.com/en/data-services/market-information0/holidays---non-publications.html)，[2026 年 PDF](https://www.balticexchange.com/content/dam/balticexchange/consumer/data-services-/market-information/Non-publication%20dates%202026.pdf)、[2027 年 PDF](https://www.balticexchange.com/content/dam/balticexchange/consumer/data-services-/market-information/Non-publication%20dates%202027.pdf)的 BDI 组。各年计划 250 日 | 两年均在 12 月 25 至 31 日停发。2026 年 12 月 24 日在排期内。不能套用同表亚洲或油轮品种的假期 |
| SCFI | [2026 年周指数公告](https://www.sse.net.cn/cninfo/notice/index/202512/t20251205_1411578.jsp)与[2027 年集装箱周指数公告](https://www.sse.net.cn/cninfo/notice/index/202611/t20261124_1480695.jsp)合计 7 次调期、3 次停发。按实际计划所在自然年各 51 日 | `movedFrom` 是原定日，`movedTo` 是调整后日期。2026 年 10 月 2 日提前至 9 月 30 日，2027 年 1 月 1 日提前至 2026 年 12 月 31 日。未采纳[另行发布的 SCFIS 结算指数日历](https://www.sse.net.cn/cninfo/notice/index/202612/t20261208_1481069.jsp) |
| WCI | [Drewry 周报](https://www.drewry.co.uk/supply-chain-advisors/world-container-index-weekly-update)在本次复核时注明 2026 年 12 月 17 日评估、综合运价和美元/40 英尺箱。页面会滚动更新 | 仅当日有 `assessmentConfirmed=true`。未核全年排期，状态仍为 `unknown`，不推断下一周停发。Wind `U7437067` 样本日期相同，但名称与“美元/标准箱”仍不足以确认编制方及箱型 |

按期复查时应同时保留供应商实际返回日和计划日。上述日历不外推至其他年份，后续如有变更公告须保留旧版及新证据的可知截点。[回归测试](../../tests/phase-3/shippingCalendar.test.ts)覆盖年度合计、月度分布、跨年调期、停发、截点以及日期校验。

## 商业使用范围的核查依据

| 来源 | 需要另核的事项 |
| --- | --- |
| [ICE 指数数据服务条款](https://www.ice.com/publicdocs/IDI_-_Terms_and_Conditions_for_the_Index_Data_and_Custom_Index_Services_2026_Changes.pdf#page=5)和[指数平台声明](https://indices.ice.com/) | 平台限制抓取和分发。需核对适用的合同和产品附表，分别确认内部使用、保存和第三方展示权限。 |
| [FRED 的 ICE 系列说明](https://fred.stlouisfed.org/series/BAMLH0A0HYM2) | 2026 年 4 月起该页历史窗口收窄至 3 年。日终数据仅供内部使用，复制和对第三方提供需事先取得 ICE 书面许可。未开启自动读取和建库。 |
| [Baltic Data Policy 第 4.4 节](https://www.balticexchange.com/en/site-services/data-policy.html)及[非展示用途说明](https://www.balticexchange.com/en/data-services/non-display.html) | 通过行情商数据流取得数据也要核对 Baltic 许可。非展示用途另涉申报和费用，生成衍生数据需另核单独许可。当前接口的适用范围待确认。 |
| [上海航运交易研究所（筹）版权声明](https://www.sse.net.cn/indexIntro?indexName=copyright)和[订阅问答](https://en.sse.net.cn/indices/fqaennew.jsp) | 问答列出订购用户可查询最近三年，非订购用户仅可延后查看最新综合指数。未经书面授权仅查看。网站查询范围不能证明 Wind 具备转授权，亦不据此推定 Wind 延迟。 |
| [Drewry 标准授权条款第 7 节](https://www.drewry.co.uk/maritime-research/standard-licence-terms) | 对该条款覆盖的资料，保存须限于站点许可，条款限制上传内部系统与互联网，并明确禁止输入 AI 应用或用于训练。需核实实际产品及渠道的许可，不能由公开周报推定可复制、自动读取或向模型提供商业数据。 |

本页仅记录口径与核查依据。具体账号的数据使用范围仍按[项目分用途说明](../phase-1/sources.md)和[商业采集规则](p2.md)处理。未确认可留存的商业样本仅保留核验结论。
