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

## 商业使用范围的核查依据

| 来源 | 需要另核的事项 |
| --- | --- |
| [ICE 指数数据服务条款](https://www.ice.com/publicdocs/IDI_-_Terms_and_Conditions_for_the_Index_Data_and_Custom_Index_Services_2026_Changes.pdf#page=5) | 核对账户适用的合同和产品附表，分别确认内部使用、保存和第三方展示权限。 |
| [Baltic Data Policy 第 4.4.2、4.4.4 条](https://www.balticexchange.com/en/site-services/data-policy.html) | 对通过行情商数据管道进行的非展示用途，自动读取和机器处理涉及单独的许可、申报及费用安排。具体供应商接口是否适用仍需确认。 |
| [上海航运交易研究所（筹）版权声明](https://www.sse.net.cn/indexIntro?indexName=copyright) | 发布方要求书面授权并注明来源。应检查现有渠道授权范围能否覆盖拟使用的字段和用途。 |
| [Drewry 标准授权条款](https://www.drewry.co.uk/maritime-research/maritime-research-related-content/standard-licence-terms) | 需结合订购产品和许可范围核对历史数据访问、处理与分享条件。 |

本页仅记录口径与核查依据。具体账号的数据使用范围仍按[项目分用途说明](../phase-1/sources.md)和[商业采集规则](p2.md)处理。未确认可留存的商业样本仅保留核验结论。
